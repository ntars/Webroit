/**
 * 终端会话能否跨分区存活（真浏览器）。
 *
 * 为什么必须真跑：
 * 「切分区会不会丢东西」这件事，静态读代码只能看到 `useState` 写在组件里，
 * 看不出它连着谁的命 —— `ModuleView` 用 `switch` 换组件、Preact 卸载
 * 整棵子树，视图里的 `useState` 随之归零。类型全对、lint 全过、构建也过。
 *
 * 被实测的三件事（它们同根，都挂在「视图本地状态」上）：
 *   1. 输出记录：敲过几条命令、看到过哪些回显，切走再回来是否还在；
 *   2. 工作目录：`cd` 过的路径是否还在（不在的后果是下一条命令跑错位置）；
 *   3. 命令历史：↑ 键能否翻出刚才敲过的命令。
 *
 * 为什么这算缺陷而不是设计选择：
 * README 第 137 行把这个分区描述为「交互式 shell 会话，带工作目录、命令历史」，
 * 第 706 行在讲停止键时又写「历史一行不清」。而「终端 → 应用管理 → 终端」
 * 是排查时的常态路径（敲 dumpsys 看一眼包状态，去应用列表核对，再回来接着敲）。
 * 回来发现路径回到 /sdcard、输出空了、↑ 翻不出任何东西 ——
 * 那些恰恰是排查要用的现场。
 *
 * 与本项目 T-039（批量标记随切分区丢失）的关系：
 * 同根不同枝。T-039 修的是「批量结果标记」，这里修的是「终端会话」。
 * 修法方向一致 —— 跨导航存活的东西不能住在视图里 —— 但能不能共用一份
 * 状态层要看生命周期：标记跟着「上一次批量」走，终端会话跟着「这条连接」走，
 * 断开连接时必须清空（否则重连到另一台设备还带着上一台的 cwd）。
 *
 * 假服务注入手法与 `probe-term-cancel` 一致：用**真的** `ShellContext`，
 * 只把驱动换成假的。必须如此 —— 要测的是视图与状态层之间的接线，
 * 如果连 shell 也换成手写假对象，测的就只是「假对象有没有那个方法」。
 *
 * 用法：node scripts/probe-term-session.mjs
 * 退出码：0 全过；1 有不达标项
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

/* ── 起 vite dev：必须用 dev，模块注册表按 URL 键，才能拿到页面内同一份实例 ── */
const VITE_PORT = 5214;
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
const profileDir = createProfile('probe-term-session');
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

/** 两帧之后再读 DOM —— Preact 的信号更新是异步的（T-004 的教训） */
const settle = () =>
  evaluate(
    'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))',
  );

/**
 * 注入真 ShellContext + 假驱动，并切进终端分区。
 *
 * 驱动约定：
 * - `[ -d "<path>" ] && echo ok || echo no` → 目录存在性判定，认 `/sdcard` 与 `/data`
 * - 其余命令统一回 `ok-from-device:<原文>`，方便断言「哪一条命令的回显在不在」
 */
const INJECT = `
  (async () => {
    const state = await import('/src/ui/state/app-state.ts');
    const servicesMod = await import('/src/services/index.ts');
    const { ShellContext } = await import('/src/core/shell.ts');

    const sent = [];
    const driver = {
      serial: 'PROBE-SESSION',
      label: '会话探针设备',
      connected: true,
      async exec(command) {
        sent.push(command);
        if (/\\[ -d /.test(command)) {
          // cd 的存在性校验：/sdcard 与 /data 认，别的都说不存在
          const ok = /\\/sdcard|\\/data(?!\\w)/.test(command);
          return { stdout: ok ? 'ok' : 'no', stderr: '', exitCode: 0 };
        }
        return { stdout: 'echo:' + command, stderr: '', exitCode: 0 };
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

    window.__sessionProbe = { shell, sent, built };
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

/** 按一次上箭头（翻命令历史） */
async function arrowUp() {
  const base = { windowsVirtualKeyCode: 38, nativeVirtualKeyCode: 38, key: 'ArrowUp', code: 'ArrowUp' };
  await browser.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base }, sessionId);
  await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, sessionId);
}

/** 读终端当前观测量 —— 本探针的核心观测量 */
const readTerminal = () =>
  evaluate(`(() => {
    const root = document.querySelector('.terminal-view');
    if (!root) return { mounted: false };
    const field = document.querySelector('.terminal-view__field');
    return {
      mounted: true,
      path: document.querySelector('.terminal-view__path')?.textContent?.trim() ?? null,
      fieldValue: field ? field.value : null,
      lineCount: root.querySelectorAll('.tv-line').length,
      lines: [...root.querySelectorAll('.tv-line')].map((el) => el.textContent.trim()).slice(-8),
      bodyText: (document.querySelector('.terminal-view__body')?.textContent || '').replace(/\\s+/g, ' ').trim(),
    };
  })()`);

/** 切到某个分区并等界面稳定 —— App 的 switch 是同步的，但信号广播是异步的 */
async function switchTo(module) {
  await evaluate(`
    (async () => {
      const state = await import('/src/ui/state/app-state.ts');
      state.activeModule.set(${JSON.stringify(module)});
      return true;
    })()
  `);
  await settle();
  await new Promise((r) => setTimeout(r, 250));
  await settle();
}

/* ── 注入 ── */
await evaluate(INJECT);
for (let i = 0; i < 60; i++) {
  const mounted = await evaluate('Boolean(document.querySelector(".terminal-view__field"))');
  if (mounted) break;
  await new Promise((r) => setTimeout(r, 100));
}
await settle();

const initial = await readTerminal();
check('终端在连接后渲染出输入框', initial.mounted, initial.mounted ? '' : '未挂载');
check(
  '基线：初始工作目录是 /sdcard',
  initial.path === '/sdcard',
  initial.path ?? '未渲染',
);

/* ── 1. 制造会话现场：敲两条命令 + 换一次目录 ── */
await typeCommand('echo first');
for (let i = 0; i < 60; i++) {
  const text = await evaluate(
    '(document.querySelector(".terminal-view__body")?.textContent || "")',
  );
  if (text.includes('echo:') && text.includes('echo first')) break;
  await new Promise((r) => setTimeout(r, 100));
}
await settle();

await typeCommand('cd /data');
for (let i = 0; i < 60; i++) {
  const path = await evaluate(
    'document.querySelector(".terminal-view__path")?.textContent?.trim() ?? null',
  );
  if (path === '/data') break;
  await new Promise((r) => setTimeout(r, 100));
}
await settle();

const built = await readTerminal();
check(
  '现场已建立：输出里有刚才那两条命令的回显',
  built.bodyText.includes('echo first'),
  built.bodyText.slice(0, 120) || '无输出',
);
check('现场已建立：工作目录切到了 /data', built.path === '/data', built.path ?? '未渲染');
check('现场已建立：输出行数 > 1', built.lineCount > 1, `${built.lineCount} 行`);

/* ── 2. 切到别的分区再切回来 ── */
await switchTo('apps');
const away = await evaluate('Boolean(document.querySelector(".terminal-view"))');
check('离开后终端视图真的被卸载了', away === false, away ? '仍在 DOM 里（那本探针测不到东西）' : '已卸载');

await switchTo('terminal');
const back = await readTerminal();

check(
  '切回来后输出还在',
  back.mounted && back.bodyText.includes('echo first'),
  back.mounted ? (back.bodyText.includes('echo first') ? '仍在' : `被清空了（${back.lineCount} 行）`) : '未挂载',
);
check(
  '切回来后工作目录还在',
  back.path === '/data',
  back.mounted ? `现在在 ${back.path}` : '未挂载',
);

/* ── 3. 命令历史：↑ 能翻出刚才敲的命令 ── */
await evaluate(`(() => {
  const field = document.querySelector('.terminal-view__field');
  if (field) { field.focus(); field.setSelectionRange(field.value.length, field.value.length); }
  return true;
})()`);
await arrowUp();
await settle();
await new Promise((r) => setTimeout(r, 120));
const recalled = await readTerminal();
check(
  '切回来后 ↑ 还能翻出刚才的命令',
  recalled.fieldValue === 'cd /data' || recalled.fieldValue === 'echo first',
  recalled.fieldValue === '' || recalled.fieldValue === null
    ? '输入框是空的（历史丢了）'
    : `翻出「${recalled.fieldValue}」`,
);

/* ── 4. 断开连接后必须清空：不能带着上一台设备的 cwd 去连下一台 ── */
await evaluate(`
  (async () => {
    const state = await import('/src/ui/state/app-state.ts');
    state.services.set(null);
    state.phase.set('idle');
    return true;
  })()
`);
await settle();
await new Promise((r) => setTimeout(r, 200));
await settle();
const disconnected = await evaluate(
  'document.querySelector(".terminal-view__field") === null',
);
check(
  '断开后终端回到未连接形态（不再显示输入框）',
  disconnected === true,
  disconnected ? '' : '输入框仍在',
);

/* ── 收尾 ── */
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);

browser.close();
await teardown({ children: [child, vite], profiles: [profileDir] });
process.exit(failed.length === 0 ? 0 : 1);
