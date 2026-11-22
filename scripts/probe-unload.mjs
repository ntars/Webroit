/**
 * 「离开守卫」与「立即刷新」的在途保护实测（真浏览器）。
 *
 * 为什么必须真跑浏览器：
 * 这一轮的缺陷是「事件监听有没有接上、判断条件在不在」——
 * 静态读代码只能看到 `addEventListener('beforeunload', …)` 这一行存在，
 * 看不出它在**空闲时会不会误拦**、也看不出点「立即刷新」时到底走没走确认。
 * 而这两件事恰恰是这一个功能的全部价值：
 *   - 空闲时也拦 → 用户学会无脑点「离开」→ 真在传文件时拦不住
 *   - 在途时不问 → 这一层等于没写
 * 只有真挂载、真改信号、真派发事件、真点按钮，才能把它们变成观测值。
 *
 * 被测链路：
 *   1. 空闲态：派发 `beforeunload` → 不得被拦（`defaultPrevented` 为假）
 *   2. 在途态：登记一件操作 → 派发 `beforeunload` → 必须被拦
 *   3. 多件并行：两件都结束时才回到空闲（用布尔会提前放开）
 *   4. 在途时点「立即刷新」→ 弹出确认、且**页面没有真的刷新**
 *   5. 确认框里选「取消」→ `onApply` 没被调用（页面没重载）
 *   6. 确认框里选「仍要刷新」→ `onApply` 被调用一次
 *   7. 忙完之后再点「立即刷新」→ 不再问，直接调用
 *
 * 用法：node scripts/probe-unload.mjs
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createProfile, teardown } from './lib/temp-profile.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!CHROME) {
  console.error('找不到 Chrome，请用 CHROME_PATH 指定');
  process.exit(1);
}

/* ── 起 vite dev ── */
const VITE_PORT = 5206;
const vite = spawn(
  process.execPath,
  [join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(VITE_PORT), '--strictPort', '--host', '127.0.0.1'],
  { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
);

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('vite 启动超时')), 30000);
  const onData = (chunk) => {
    const text = chunk.toString();
    if (text.includes('ready in') || text.includes('Local:')) {
      clearTimeout(timer);
      resolve();
    }
  };
  vite.stdout.on('data', onData);
  vite.stderr.on('data', onData);
});
await new Promise((r) => setTimeout(r, 800));

/* ── 起 Chrome ── */
const profileDir = createProfile('probe-unload');
const child = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    `--user-data-dir=${profileDir}`,
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);

const browserWs = await new Promise((resolve, reject) => {
  let buf = '';
  const timer = setTimeout(() => reject(new Error('Chrome 启动超时')), 15000);
  child.stderr.on('data', (chunk) => {
    buf += chunk.toString();
    const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
    if (m) {
      clearTimeout(timer);
      resolve(m[1]);
    }
  });
});

function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    let id = 0;
    const pending = new Map();
    socket.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const { ok, fail } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? fail(new Error(msg.error.message)) : ok(msg.result);
      }
    });
    socket.addEventListener('error', reject);
    socket.addEventListener('open', () =>
      resolve({
        send(method, params = {}, sessionId) {
          const mid = ++id;
          return new Promise((ok, fail) => {
            pending.set(mid, { ok, fail });
            socket.send(JSON.stringify({ id: mid, method, params, sessionId }));
          });
        },
        close: () => socket.close(),
      }),
    );
  });
}

const browser = await connect(browserWs);
const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });

async function evaluate(expression) {
  const result = await browser.send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true },
    sessionId,
  );
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? '求值异常');
  }
  return result.result.value;
}

await browser.send('Page.enable', {}, sessionId);
await browser.send('Runtime.enable', {}, sessionId);
/*
 * 桌面宽度而不是手机宽度。
 *
 * 窄屏（≤768）下侧边栏是 `position: fixed` 的抽屉，默认收起 ——
 * 「断开连接」按钮在 DOM 里但不可见，`querySelector` 找得到却点不动。
 * 这一项要测的是按钮背后的确认门，不是抽屉的展开逻辑，所以用宽视口。
 */
await browser.send(
  'Emulation.setDeviceMetricsOverride',
  { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
  sessionId,
);
await browser.send('Page.navigate', { url: `http://127.0.0.1:${VITE_PORT}/` }, sessionId);

for (let i = 0; i < 120; i++) {
  const ready = await evaluate('Boolean(document.querySelector(".app"))');
  if (ready) break;
  await new Promise((r) => setTimeout(r, 100));
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? `：${detail}` : ''}`);
};

/** 两帧之后再读 DOM —— Preact 的信号更新是异步的 */
const settle = () =>
  evaluate(
    'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))',
  );

/**
 * 派发一次 beforeunload 并回报「是否被拦」。
 *
 * 用合成事件而不是真让浏览器关页：合成事件同样会走完全部监听器，
 * `preventDefault()` 的调用是可见的；而真关页在无头环境里会直接杀掉目标，
 * 后面的断言全都跑不成。
 */
const fireUnload = () =>
  evaluate(`(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return { prevented: event.defaultPrevented, returnValue: String(event.returnValue ?? '') };
  })()`);

/* ── 1. 空闲态：不该被拦 ── */
const idle = await fireUnload();
check(
  '空闲时关页不被拦',
  !idle.prevented,
  idle.prevented ? '被拦了 —— 空闲也问一句会训练用户无脑点离开' : '未拦',
);

/* ── 2. 在途态：必须被拦 ── */
await evaluate(`(async () => {
  const busy = await import('/src/ui/state/busy.ts');
  window.__release = busy.markBusy('推送 update.zip');
  return true;
})()`);

const busyOnce = await fireUnload();
check(
  '在途时关页被拦下',
  busyOnce.prevented,
  busyOnce.prevented ? `returnValue：「${busyOnce.returnValue}」` : '没拦 —— 守卫没接上',
);

/* ── 3. 多件并行：只结束一件仍是忙 ── */
const parallel = await evaluate(`(async () => {
  const busy = await import('/src/ui/state/busy.ts');
  window.__release2 = busy.markBusy('批量卸载 200 个');
  window.__release();           // 先结束第一件
  const hint = busy.busyHint();
  const stillBusy = busy.isBusy();
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return { stillBusy, hint, prevented: event.defaultPrevented };
})()`);
check(
  '两件并行时结束一件仍是忙',
  parallel.stillBusy && parallel.prevented,
  `isBusy=${parallel.stillBusy}，提示「${parallel.hint}」`,
);
check(
  '提示语点出剩余那件事的名字',
  /批量卸载 200 个/.test(parallel.hint),
  parallel.hint,
);

/* ── 4. 全部结束 → 回到空闲 ── */
await evaluate(`window.__release2(); true`);
const afterRelease = await fireUnload();
check(
  '全部结束回到空闲，关页不再拦',
  !afterRelease.prevented,
  afterRelease.prevented ? '计数泄漏 —— 之后每次关页都白问一句' : '未拦',
);

/* ── 5. 在途时点「立即刷新」→ 弹确认，且没有真刷新 ── */
await evaluate(`(async () => {
  const state = await import('/src/ui/state/app-state.ts');
  const busy = await import('/src/ui/state/busy.ts');
  window.__applied = 0;
  state.pendingUpdate.set({ apply: () => { window.__applied += 1; } });
  window.__release3 = busy.markBusy('传输 boot.img');
  return true;
})()`);
await settle();

const bannerShown = await evaluate(`Boolean(document.querySelector('.update-banner'))`);
check('新版本横幅已渲染', bannerShown, bannerShown ? '在' : '不在');

await evaluate(`document.querySelector('.update-banner button').click()`);
await settle();
await new Promise((r) => setTimeout(r, 200));

const asked = await evaluate(`(() => ({
  sheet: Boolean(document.querySelector('.confirm-sheet')),
  title: document.querySelector('.confirm-sheet h2, .confirm-sheet__title')?.textContent?.trim() ?? '',
  body: document.querySelector('.confirm-sheet')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
  applied: window.__applied,
}))()`);

check('在途点立即刷新会弹确认', asked.sheet, asked.sheet ? asked.title : '直接刷新了');
check(
  '确认文案说清在跑什么、会丢什么',
  /传输 boot\.img/.test(asked.body) && /终端输出|传输进度/.test(asked.body),
  asked.body.slice(0, 90),
);
check('确认期间页面并未刷新', asked.applied === 0, `onApply 调用 ${asked.applied} 次`);

/* ── 6. 选「取消」→ 不刷新，横幅仍在 ── */
await evaluate(`(() => {
  const buttons = [...document.querySelectorAll('.confirm-sheet button')];
  const cancel = buttons.find((b) => b.textContent.trim() === '取消') ?? buttons[0];
  cancel.click();
  return true;
})()`);
await settle();
await new Promise((r) => setTimeout(r, 200));

const cancelled = await evaluate(`(() => ({
  applied: window.__applied,
  sheet: Boolean(document.querySelector('.confirm-sheet')),
  banner: Boolean(document.querySelector('.update-banner')),
}))()`);
check('取消后没有刷新', cancelled.applied === 0, `onApply 调用 ${cancelled.applied} 次`);
check('取消后横幅还在（可忙完再点）', cancelled.banner && !cancelled.sheet, '横幅在、弹层已关');

/* ── 7. 选「仍要刷新」→ 真的调用 ── */
await evaluate(`document.querySelector('.update-banner button').click()`);
await settle();
await new Promise((r) => setTimeout(r, 200));
await evaluate(`(() => {
  const buttons = [...document.querySelectorAll('.confirm-sheet button')];
  const go = buttons.find((b) => b.textContent.includes('仍要刷新'));
  if (!go) throw new Error('确认键不见了');
  go.click();
  return true;
})()`);
await settle();
await new Promise((r) => setTimeout(r, 200));

const confirmed = await evaluate(`window.__applied`);
check('确认后放行刷新', confirmed === 1, `onApply 调用 ${confirmed} 次`);

/* ── 8. 空闲时点立即刷新：不再问 ── */
await evaluate(`(async () => {
  const busy = await import('/src/ui/state/busy.ts');
  window.__release3();
  const state = await import('/src/ui/state/app-state.ts');
  window.__applied = 0;
  state.pendingUpdate.set({ apply: () => { window.__applied += 1; } });
  return busy.isBusy();
})()`);
await settle();
await evaluate(`document.querySelector('.update-banner button').click()`);
await settle();
await new Promise((r) => setTimeout(r, 200));

const freeRun = await evaluate(`(() => ({
  applied: window.__applied,
  sheet: Boolean(document.querySelector('.confirm-sheet')),
}))()`);
check(
  '空闲时点立即刷新不再问一句',
  freeRun.applied === 1 && !freeRun.sheet,
  `onApply 调用 ${freeRun.applied} 次，弹层${freeRun.sheet ? '在' : '未出现'}`,
);

/* ── 9. 在途时点「断开连接」→ 也弹确认 ──
 *
 * 这一项要「已连接」才测得到：未连接时侧边栏根本没有这个按钮。
 * 用与 `probe-hydrate` 完全一致的方式注入假服务 —— 只写 `services` 与
 * `session` 两个信号，视图看到的世界与真连上时一致。
 * 不注入就跳过的话，这一条会以「没测到」的姿态混在「通过」里，
 * 而它恰恰是「刷新」之外第二个会丢现场的地方。
 */
await evaluate(`(async () => {
  const state = await import('/src/ui/state/app-state.ts');
  const servicesMod = await import('/src/services/index.ts');
  const registry = await import('/src/tools/registry.ts');
  const shell = {
    driver: { serial: 'probe-serial', label: 'Probe', connected: true },
    text: async () => '',
    shell: async () => ({ stdout: '', stderr: '', exitCode: 0 }),
    mutation: async () => '',
    probe: async () => '',
    info: () => {}, reportProgress: () => {}, abort: () => {},
    runScoped: (_signal, fn) => fn(),
    commandMark: () => 0,
    commandsSince: () => [],
  };
  const capabilities = {
    sdk: 34, release: '14', brand: 'Xiaomi', model: 'fake-model', props: {},
    canWriteSecureSettings: true, canUseDumpsys: true, canUseWmSize: true,
    canUseWmDensity: true, canUseSettings: true, canUsePm: true,
    canUseCmdPackage: true, canUseScreenshot: true, canUseInput: true,
    canUseMonkey: true, canUseSync: true, vendorNote: null,
  };
  const vendor = registry.detectVendor(capabilities);
  state.services.set({
    shell, capabilities, vendor,
    device: new servicesMod.DeviceService(shell, capabilities),
    apps: new servicesMod.AppService(shell, 34),
    display: new servicesMod.DisplayService(shell),
    files: new servicesMod.FileService(shell, 34),
    system: new servicesMod.SystemService(shell),
    battery: new servicesMod.BatteryService(shell),
    vendorService: new servicesMod.VendorService(shell, vendor),
    rollback: new servicesMod.RollbackService(shell),
  });
  state.session.set({ driver: { serial: 'probe-serial' }, capabilities, close: async () => {} });
  state.phase.set('ready');
  return true;
})()`);
await settle();
await new Promise((r) => setTimeout(r, 150));

const hasDisconnect = await evaluate(`(() => {
  const buttons = [...document.querySelectorAll('.sidebar__footer button')];
  return Boolean(buttons.find((b) => b.textContent.trim() === '断开连接'));
})()`);

check('已连接时侧边栏有断开连接', hasDisconnect, hasDisconnect ? '在' : '未找到');

if (hasDisconnect) {
  await evaluate(`(async () => {
    const busy = await import('/src/ui/state/busy.ts');
    window.__release4 = busy.markBusy('批量冻结 12 个');
    return true;
  })()`);
  await settle();

  await evaluate(`(() => {
    const buttons = [...document.querySelectorAll('.sidebar__footer button')];
    buttons.find((b) => b.textContent.trim() === '断开连接').click();
    return true;
  })()`);
  await settle();
  await new Promise((r) => setTimeout(r, 200));

  const disconnectAsk = await evaluate(`(() => ({
    sheet: Boolean(document.querySelector('.confirm-sheet')),
    body: document.querySelector('.confirm-sheet')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
    stillConnected: Boolean(document.querySelector('.sidebar__footer button')),
  }))()`);
  check(
    '在途点断开连接会弹确认',
    disconnectAsk.sheet && /批量冻结 12 个/.test(disconnectAsk.body),
    disconnectAsk.sheet ? disconnectAsk.body.slice(0, 70) : '一句不问就断了',
  );

  // 取消掉，确认连接没被断在这
  await evaluate(`(() => {
    const buttons = [...document.querySelectorAll('.confirm-sheet button')];
    (buttons.find((b) => b.textContent.trim() === '取消') ?? buttons[0]).click();
    return true;
  })()`);
  await settle();
  await new Promise((r) => setTimeout(r, 150));

  const stayConnected = await evaluate(`(() => ({
    connected: Boolean(document.querySelector('.sidebar__footer button')),
    busy: Boolean(document.querySelector('.confirm-sheet')),
  }))()`);
  check(
    '取消断开后连接仍在',
    stayConnected.connected && !stayConnected.busy,
    stayConnected.connected ? '仍在' : '已经断了',
  );
  await evaluate(`window.__release4()`);
}

/* ── 收尾 ── */
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);

browser.close();
await teardown({ children: [child, vite], profiles: [profileDir] });
process.exit(failed.length === 0 ? 0 : 1);