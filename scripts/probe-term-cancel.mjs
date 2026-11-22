/**
 * 终端「命令卡住能不能停手」的无头 Chrome 实测。
 *
 * 为什么必须真跑浏览器：
 * 这个缺陷的形状不是「某一行代码写错了」，而是**一串状态互相咬死**——
 * 命令悬挂 → `busy` 恒真 → 输入框与快捷命令全部 `disabled` → 屏幕上
 * 一个能点的控件都没有。静态读代码只能看到「没有 signal」，看不出
 * 「用户眼前还剩什么可点」。只有真挂载视图、真敲一条永不返回的命令、
 * 真去数有哪些按钮没被禁用，才能把「卡死了」变成观测值。
 *
 * 被测的是什么：
 *   `TerminalView` 是 README 承诺的**最后自救通道** —— AMP 里写着
 *   「DPI 改坏、界面点不动时，这一条是最后的自救手段」。可它自己的命令
 *   一旦挂住（`logcat`、`top`、`dumpsys gfxinfo`、设备侧 shell 卡住），
 *   连那三个「把显示参数拉回物理值」的快捷按钮也一起被禁用 ——
 *   自救通道自己先死，用户只剩刷新，而刷新会丢掉本次会话的
 *   工作目录、命令历史与全部输出，那些恰恰是排查时最需要的东西。
 *
 * 判据分五组：
 *   1. 基线：终端本来就能正常执行一条命令（避免「全红」被误读成缺陷）
 *   2. 悬挂：输入框被禁用（现状如此，属预期）—— 但**必须存在一个能点的停止键**
 *   3. 停手：点它之后 3 秒内回到可输入状态
 *   4. 保留：中止不清空历史（排查现场不能跟着一起蒸发）
 *   5. 不污染：操作级中止不该废掉整条连接，随后还能正常跑一条
 *
 * 用法：node scripts/probe-term-cancel.mjs
 * 退出码：0 全过；1 有失败项
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { createProfile, teardown } from './lib/temp-profile.mjs';
import { fileURLToPath } from 'node:url';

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

/* ── 起 vite dev：必须用 dev，模块注册表按 URL 键，才能拿到页面内同一份实例 ── */
const VITE_PORT = 5202;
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

/* ── 起 Chrome ──
 * profile 目录用 mkdtemp：固定名字的目录在异常退出后留 SingletonLock，
 * 下一轮表现为「启动超时」，而真因是残留（T-022 记过这一条）。
 */
const profileDir = createProfile('probe-term');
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
await browser.send(
  'Emulation.setDeviceMetricsOverride',
  { width: 375, height: 812, deviceScaleFactor: 1, mobile: true },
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
 * 注入真服务。
 *
 * 与 probe-hydrate 的差别：这里用的是**真的** `ShellContext`，只把驱动换成假的。
 * 必须如此 —— 本轮要测的正是 `runScoped()` 这条取消通路，如果连 shell 也换成
 * 手写的假对象，那测的就只是「假对象有没有 abort 方法」，与产品代码无关。
 *
 * 驱动约定：命令里带 `HANG` 就永不兑现，其余立刻成功。
 * 这是「链路活着但命令不返回」的最小形状 —— 拔线那种情形已有 probe-cancel 覆盖，
 * 而 `logcat` / `top` / 设备侧 shell 卡住走的恰恰是这一条，不是拔线。
 */
const INJECT = `
  (async () => {
    const state = await import('/src/ui/state/app-state.ts');
    const servicesMod = await import('/src/services/index.ts');
    const { ShellContext } = await import('/src/core/shell.ts');

    const sent = [];
    const driver = {
      serial: 'PROBE-TERM',
      label: '终端探针设备',
      connected: true,
      async exec(command) {
        sent.push(command);
        if (command.includes('HANG')) return new Promise(() => {});
        return { stdout: 'ok-from-device', stderr: '', exitCode: 0 };
      },
      async openTerminal() { throw new Error('探针不支持'); },
      async write() {},
      async read() { return new Blob(); },
      async control() { return ''; },
      async reboot() {},
      async close() {},
    };

    const shell = new ShellContext({ driver });
    const PROPS = {
      'ro.product.brand': 'Xiaomi',
      'ro.product.model': 'probe',
      'ro.build.version.release': '14',
      'ro.build.version.sdk': '34',
    };
    const capabilities = {
      sdk: 34, release: '14', brand: 'Xiaomi', model: 'probe', props: PROPS,
      canWriteSecureSettings: true, canUseDumpsys: true, canUseWmSize: true,
      canUseWmDensity: true, canUseSettings: true, canUsePm: true,
      canUseCmdPackage: true, canUseScreenshot: true, canUseInput: true,
      canUseMonkey: true, canUseSync: true, vendorNote: null,
    };
    const vendor = servicesMod.detectVendor ? servicesMod.detectVendor(capabilities) : null;
    const built = {
      shell, capabilities, vendor,
      device: new servicesMod.DeviceService(shell, capabilities),
      apps: new servicesMod.AppService(shell, 34),
      display: new servicesMod.DisplayService(shell),
      files: new servicesMod.FileService(shell, 34),
      system: new servicesMod.SystemService(shell),
      battery: new servicesMod.BatteryService(shell),
      vendorService: new servicesMod.VendorService(shell, vendor),
      rollback: new servicesMod.RollbackService(shell),
    };

    window.__termProbe = { shell, sent, built };
    state.services.set(built);
    state.phase.set('ready');
    state.activeModule.set('terminal');
    return true;
  })()
`;

/** 在终端输入框里敲一条命令并回车。用真按键，不派发合成事件 */
async function typeCommand(text) {
  await evaluate(`(() => {
    const field = document.querySelector('.terminal-view__field');
    if (field) { field.focus(); field.setSelectionRange(field.value.length, field.value.length); }
    return Boolean(field);
  })()`);
  await browser.send('Input.insertText', { text }, sessionId);
  await new Promise((r) => setTimeout(r, 60));
  const base = { windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, key: 'Enter', code: 'Enter' };
  await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base }, sessionId);
  await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, sessionId);
}

/** 读终端当前的可交互状态 —— 这是本探针的核心观测量 */
const readTerminal = () =>
  evaluate(`(() => {
    const root = document.querySelector('.terminal-view');
    if (!root) return { mounted: false };
    const field = document.querySelector('.terminal-view__field');
    const buttons = [...root.querySelectorAll('button')].map((b) => ({
      text: (b.textContent || '').trim(),
      disabled: b.disabled,
      visible: b.getBoundingClientRect().width > 0 && b.getBoundingClientRect().height > 0,
      height: Math.round(b.getBoundingClientRect().height),
    }));
    return {
      mounted: true,
      fieldDisabled: field ? field.disabled : null,
      fieldValue: field ? field.value : null,
      buttons,
      enabledButtons: buttons.filter((b) => !b.disabled && b.visible).map((b) => b.text),
      lines: [...root.querySelectorAll('.tv-line')].map((el) => el.textContent.trim()),
      bodyText: (document.querySelector('.terminal-view__body')?.textContent || '').replace(/\\s+/g, ' ').trim(),
    };
  })()`);

/* ── 注入 ── */
await evaluate(INJECT);
for (let i = 0; i < 60; i++) {
  const mounted = await evaluate('Boolean(document.querySelector(".terminal-view__field"))');
  if (mounted) break;
  await new Promise((r) => setTimeout(r, 100));
}
await settle();

const initial = await readTerminal();
check('终端在连接后渲染出输入框', initial.fieldDisabled === false, initial.mounted ? '' : '未挂载');

/* ── 1. 基线：一条正常命令 ── */
await typeCommand('echo ok');
for (let i = 0; i < 60; i++) {
  const text = await evaluate(
    '(document.querySelector(".terminal-view__body")?.textContent || "")',
  );
  if (text.includes('ok-from-device')) break;
  await new Promise((r) => setTimeout(r, 100));
}
await settle();

const afterNormal = await readTerminal();
check(
  '基线：一条正常命令能拿到设备输出',
  afterNormal.bodyText.includes('ok-from-device'),
  afterNormal.bodyText.slice(0, 80),
);
check('基线：正常命令结束后输入框恢复可输入', afterNormal.fieldDisabled === false);

/* ── 2. 悬挂：命令不返回时，屏幕上还剩什么能点 ── */
await typeCommand('HANG-forever');
for (let i = 0; i < 60; i++) {
  const disabled = await evaluate(
    'document.querySelector(".terminal-view__field")?.disabled ?? null',
  );
  if (disabled === true) break;
  await new Promise((r) => setTimeout(r, 100));
}
await settle();

const hang = await readTerminal();
const hangSent = await evaluate('window.__termProbe.sent.length');

check(
  '悬挂：命令确实发出去了（不是根本没跑）',
  typeof hangSent === 'number' && hangSent >= 2,
  `已发 ${hangSent} 条`,
);
check('悬挂：输入框被禁用（现状如此，属预期）', hang.fieldDisabled === true);
check(
  '悬挂：屏幕上有可点的「停止」入口',
  hang.enabledButtons.some((t) => /停止|中止|取消/.test(t)),
  hang.enabledButtons.length > 0 ? `可点的有：${hang.enabledButtons.join(' / ')}` : '一个能点的按钮都没有',
);

/*
 * 这一条是本轮缺陷的最坏一层，单独量。
 *
 * 三个快捷命令是 AMP 里写明的自救手段（「DPI 改坏、界面点不动时」）。
 * 命令一挂住，它们和自己的停止键一起被禁用 —— 自救通道在需要它的时候消失。
 */
const quickUsable = hang.buttons.filter((b) => /还原显示|当前显示|字体复位/.test(b.text));
const hasStopEntry = hang.enabledButtons.some((t) => /停止|中止|取消/.test(t));
check(
  '悬挂：自救快捷命令被禁用时必须另有一个能点的出口',
  quickUsable.length === 0 || quickUsable.some((b) => !b.disabled) || hasStopEntry,
  quickUsable.length === 0
    ? '快捷命令区未渲染'
    : `${quickUsable.map((b) => `${b.text}:${b.disabled ? '禁用' : '可点'}`).join(' ')}；停止入口：${hasStopEntry ? '有' : '无'}`,
);

/*
 * ── 2b. 停止键自己得够大、够显眼 ──
 *
 * 加了这个按钮不等于能用。375px 下终端顶栏一行要装下：路径 + 三个快捷命令
 * + 停止 + 清空 —— 全是 `btn--sm`。如果停止键被挤到 26px 或者被挤出屏幕，
 * 它和不存在没区别，而这正是 T-025 记过的「点得到 ≠ 够大」。
 */
const stopGeom = await evaluate(`(() => {
  const root = document.querySelector('.terminal-view');
  const btn = [...root.querySelectorAll('button')].find(
    (b) => /停止|中止|取消/.test((b.textContent || '').trim()),
  );
  if (!btn) return null;
  const r = btn.getBoundingClientRect();
  const vw = window.innerWidth;
  return {
    w: Math.round(r.width), h: Math.round(r.height),
    left: Math.round(r.left), right: Math.round(r.right), vw,
    clipped: r.right > vw + 1 || r.left < -1,
    font: getComputedStyle(btn).fontSize,
  };
})()`);

check(
  '停止键的命中区 ≥ 44×44px',
  Boolean(stopGeom) && stopGeom.h >= 44 && stopGeom.w >= 44,
  stopGeom ? `${stopGeom.w}×${stopGeom.h}px` : '未渲染',
);
check(
  '停止键在 375px 下没被挤出屏幕',
  Boolean(stopGeom) && !stopGeom.clipped,
  stopGeom ? `右边缘 ${stopGeom.right} / 视口 ${stopGeom.vw}` : '未渲染',
);

/*
 * 桌面档也要量。
 *
 * 44px 那条媒体查询是 `(max-width: 768px), (pointer: coarse)` —— 桌面不覆盖它。
 * 而这一档恰恰是「用外接键盘敲 logcat」的主场，停止键被压成 26px 一样点不中。
 * 判据不套用 44px（桌面的 34px 是 Apple HIG 常规尺寸），只断「不低于同排其他按钮」
 * 与「没被挤出屏幕」—— 它不该比旁边的快捷命令更难点。
 */
await browser.send(
  'Emulation.setDeviceMetricsOverride',
  { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
  sessionId,
);
await new Promise((r) => setTimeout(r, 200));
await settle();

const wideGeom = await evaluate(`(() => {
  const root = document.querySelector('.terminal-view');
  const btn = [...root.querySelectorAll('button')].find(
    (b) => /停止|中止|取消/.test((b.textContent || '').trim()),
  );
  if (!btn) return null;
  const r = btn.getBoundingClientRect();
  const siblings = [...root.querySelectorAll('.terminal-view__bar button')]
    .filter((b) => b !== btn)
    .map((b) => Math.round(b.getBoundingClientRect().height));
  return {
    w: Math.round(r.width), h: Math.round(r.height),
    right: Math.round(r.right), vw: window.innerWidth,
    siblingMin: siblings.length ? Math.min(...siblings) : 0,
  };
})()`);

check(
  '1440px 桌面档：停止键不比同排按钮更难命中',
  Boolean(wideGeom) && wideGeom.h >= wideGeom.siblingMin,
  wideGeom ? `${wideGeom.w}×${wideGeom.h}px，同排最小 ${wideGeom.siblingMin}px` : '未渲染',
);
check(
  '1440px 桌面档：停止键没被挤出屏幕',
  Boolean(wideGeom) && wideGeom.right <= wideGeom.vw + 1,
  wideGeom ? `右边缘 ${wideGeom.right} / 视口 ${wideGeom.vw}` : '未渲染',
);

// 回到 375，后续判据按手机档判
await browser.send(
  'Emulation.setDeviceMetricsOverride',
  { width: 375, height: 812, deviceScaleFactor: 1, mobile: true },
  sessionId,
);
await new Promise((r) => setTimeout(r, 200));
await settle();

/* ── 3. 停手：点停止键，必须在秒级回到可输入 ── */
const stopClicked = await evaluate(`(() => {
  const root = document.querySelector('.terminal-view');
  if (!root) return { clicked: false, reason: '终端未挂载' };
  const target = [...root.querySelectorAll('button')].find(
    (b) => !b.disabled && /停止|中止|取消/.test((b.textContent || '').trim()),
  );
  if (!target) return { clicked: false, reason: '没有可点的停止键' };
  window.__termProbe.stopAt = performance.now();
  target.click();
  return { clicked: true, text: (target.textContent || '').trim() };
})()`);

let recoverMs = null;
if (stopClicked.clicked) {
  for (let i = 0; i < 50; i++) {
    const disabled = await evaluate(
      'document.querySelector(".terminal-view__field")?.disabled ?? null',
    );
    if (disabled === false) {
      recoverMs = await evaluate(
        'Math.round(performance.now() - window.__termProbe.stopAt)',
      );
      break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}
await settle();

check(
  '停手：点了停止键之后 3 秒内回到可输入状态',
  recoverMs !== null && recoverMs < 3000,
  stopClicked.clicked ? `${recoverMs ?? '未恢复'} ms` : stopClicked.reason,
);

/* ── 4. 保留：中止不清空排查现场 ── */
const afterStop = await readTerminal();
check(
  '保留：中止后历史输出仍在（没有跟着一起蒸发）',
  afterStop.bodyText.includes('ok-from-device'),
  afterStop.bodyText.includes('ok-from-device') ? '仍在' : '被清空了',
);
check(
  '保留：中止给出了可读的说明而不是静默恢复',
  /停止|取消|中止/.test(afterStop.bodyText.slice(-200)),
  afterStop.lines.slice(-3).join(' | ') || '末尾无新增行',
);

/* ── 5. 不污染：操作级中止不该废掉整条连接 ── */
const aborted = await evaluate('window.__termProbe.shell.aborted');
check('不污染：操作级中止没有把整条连接废掉', aborted === false, `aborted=${aborted}`);

await evaluate(`(() => {
  const field = document.querySelector('.terminal-view__field');
  if (field) { field.focus(); field.setSelectionRange(field.value.length, field.value.length); }
  return true;
})()`);

let reusable = false;
if (afterStop.fieldDisabled === false) {
  await typeCommand('echo again');
  for (let i = 0; i < 40; i++) {
    const text = await evaluate(
      '(document.querySelector(".terminal-view__body")?.textContent || "")',
    );
    const count = (text.match(/ok-from-device/g) || []).length;
    if (count >= 2) {
      reusable = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}
check('不污染：停手之后还能继续执行命令', reusable, reusable ? '第二条也拿到了输出' : '第二条无输出');

/* ── 收尾 ── */
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);

browser.close();
await teardown({ children: [child, vite], profiles: [profileDir] });
process.exit(failed.length === 0 ? 0 : 1);
