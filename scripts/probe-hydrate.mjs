/**
 * 「先浏览，后连接」主链路的无头 Chrome 实测。
 *
 * 为什么必须真跑浏览器：
 * 这个缺陷是「effect 依赖数组漏了一个值」—— 静态读代码只能看到 `[]`，
 * 看不出它在什么时序下失效；单测更测不到，因为它是挂载顺序问题。
 * 只有真挂载组件、真改信号、真数 DOM 行数，才能把「列表一直是空的」变成观测值。
 *
 * 被测链路的形状（README 第 3 节承诺的主路径）：
 *   1. 访客打开页面，没插线 —— 导航全部可点，各分区照常渲染
 *   2. 访客点「应用管理」，看到连接提示 + 工具卡片（列表区不可用，正常）
 *   3. 访客插线、点「连接设备」、手机允许
 *   4. **同一屏应当自己长出应用列表** —— 不需要切到别的分区再切回来
 *
 * 第 4 步是判据。第 3 步用的是探针自己注入的假服务（真设备进不了 CI），
 * 但注入方式与真实连接完全一致：只写 `services` 信号。
 *
 * 用法：node scripts/probe-hydrate.mjs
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

/* ── 起 vite dev ── */
const VITE_PORT = 5201;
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
const profileDir = createProfile('probe-hydrate');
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
 * 注入假服务。
 *
 * 与真实连接的差别只有「数据从哪来」这一层：`services` 信号是唯一入口，
 * 视图读的就是它。所以注入之后视图看到的世界与真连上时一致。
 * 包名刻意带上可数的前缀，方便断言行数。
 */
const INJECT = `
  (async () => {
    const state = await import('/src/ui/state/app-state.ts');
    const builtin = await import('/src/tools/builtin.ts');
    const servicesMod = await import('/src/services/index.ts');

    const PROPS = {
      'ro.product.brand': 'Xiaomi',
      'ro.product.model': 'fake-model',
      'ro.build.version.release': '14',
      'ro.build.version.sdk': '34',
    };
    const APPS = [
      'com.probe.alpha', 'com.probe.beta', 'com.probe.gamma', 'com.probe.delta',
    ];
    const respond = (command) => {
      // 四个筛选开关必须先于通用分支判掉，否则会把「系统应用清单」答成全部包名
      if (command.includes('pm list packages -d')) return '';  // 无已停用
      if (command.includes('pm list packages -s')) return '';  // 无系统应用
      if (command.includes('pm list packages -u')) return '';  // 无已卸载残留
      if (command.includes('pm list packages')) {
        return APPS.map((p) => 'package:' + p).join('\\n');
      }
      if (command.includes('getprop')) {
        return Object.entries(PROPS).map(([k, v]) => '[' + k + ']: [' + v + ']').join('\\n');
      }
      return '';
    };
    const shell = {
      driver: { serial: 'probe-serial', label: 'Probe', connected: true },
      text: async (c) => respond(c),
      shell: async (c) => ({ stdout: respond(c), stderr: '', exitCode: 0 }),
      mutation: async (c) => respond(c),
      probe: async (c) => respond(c),
      info: () => {}, reportProgress: () => {}, abort: () => {},
      runScoped: (_signal, fn) => fn(),
    };
    const capabilities = {
      sdk: 34, release: '14', brand: 'Xiaomi', model: 'fake-model', props: PROPS,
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
    builtin.bindServices(() => built);
    state.services.set(built);
    state.phase.set('ready');
    return true;
  })()
`;

/* ── 1. 未连接时先浏览「应用管理」 ── */
await evaluate(`
  (async () => {
    const state = await import('/src/ui/state/app-state.ts');
    state.activeModule.set('apps');
    return true;
  })()
`);
await settle();

const before = await evaluate(`(() => ({
  hasNeedsDevice: Boolean(document.querySelector('.needs-device')) ||
                  document.body.textContent.includes('读取应用列表需要先连接设备'),
  rows: document.querySelectorAll('.apps__list tbody tr').length,
  footer: document.querySelector('.apps__footer')?.textContent?.trim() ?? null,
}))()`);

check('未连接时给出连接提示而不是空表', before.hasNeedsDevice, before.hasNeedsDevice ? '有提示' : '没有');
check('未连接时列表为空（正常）', before.rows === 0, `${before.rows} 行`);

/* ── 2. 连接（只写 services 信号，与真实链路一致） ── */
await evaluate(INJECT);

// 给异步加载留出足够时间：真机上 300 个包要几秒，这里 4 行只要一两帧
for (let i = 0; i < 60; i++) {
  const rows = await evaluate('document.querySelectorAll(".apps__list tbody tr").length');
  if (rows > 0) break;
  await new Promise((r) => setTimeout(r, 100));
}
await settle();

const after = await evaluate(`(() => ({
  rows: document.querySelectorAll('.apps__list tbody tr').length,
  footer: document.querySelector('.apps__footer')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
  stillNeedsDevice: document.body.textContent.includes('读取应用列表需要先连接设备'),
  emptyText: document.querySelector('.apps__list .empty')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
}))()`);

check(
  '连接后同一屏自动长出应用列表',
  after.rows > 0,
  after.rows > 0 ? `${after.rows} 行` : `0 行，列表区文案：${after.emptyText ?? '（空）'}`,
);
check('连接后连接提示消失', !after.stillNeedsDevice, after.stillNeedsDevice ? '仍在' : '已消失');
check('底部统计已更新', /共 4 个应用/.test(after.footer ?? ''), after.footer ?? '未渲染');

/* ── 3. 切走再切回来应当能读到（对照组：证明数据通路本身是好的） ── */
await evaluate(`
  (async () => {
    const state = await import('/src/ui/state/app-state.ts');
    state.activeModule.set('device');
    return true;
  })()
`);
await settle();
await evaluate(`
  (async () => {
    const state = await import('/src/ui/state/app-state.ts');
    state.activeModule.set('apps');
    return true;
  })()
`);
for (let i = 0; i < 60; i++) {
  const rows = await evaluate('document.querySelectorAll(".apps__list tbody tr").length');
  if (rows > 0) break;
  await new Promise((r) => setTimeout(r, 100));
}
await settle();

const revisit = await evaluate('document.querySelectorAll(".apps__list tbody tr").length');
check('切走再切回来能读到列表', revisit > 0, `${revisit} 行`);

/* ── 4. 设备总览同一形态 ── */
await evaluate(`
  (async () => {
    const state = await import('/src/ui/state/app-state.ts');
    state.activeModule.set('device');
    return true;
  })()
`);
await settle();

const overview = await evaluate(`(() => ({
  hasMetrics: Boolean(document.querySelector('.metrics')),
  stillLoading: document.body.textContent.includes('正在读取设备信息'),
  needsDevice: document.body.textContent.includes('读取硬件信息与运行状态需要先连接设备'),
}))()`);

check(
  '设备总览在连接后已渲染指标',
  overview.hasMetrics,
  overview.hasMetrics ? '有指标区' : overview.needsDevice ? '仍停在连接提示' : '仍停在读取中',
);

/* ── 收尾 ── */
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);

browser.close();
await teardown({ children: [child, vite], profiles: [profileDir] });
process.exit(failed.length === 0 ? 0 : 1);
