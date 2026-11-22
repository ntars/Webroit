/**
 * 安装入口的状态订阅实测（真浏览器）。
 *
 * 为什么必须真跑：
 * 「装完之后按钮还在不在」这件事，静态读代码只能看到 `useState(...)` 这一行，
 * 看不出它到底是快照还是订阅 —— 两者写法都合法、类型都对、lint 都过。
 * 唯一的区别只在时间轴上：状态变化之后，界面有没有跟着变。
 *
 * 这一份探的就是那条时间轴，四条路径：
 *   1. 未安装且浏览器确认可安装 → 按钮出现
 *   2. 切进 standalone 模式（`display-mode` 的 change）→ 按钮必须消失
 *   3. 派发 `appinstalled`（iOS Safari 的唯一信号）→ 按钮必须消失
 *   4. 用户在安装面板里点了「取消」→ 按钮必须消失（事件已消费，再点无反应）
 *
 * 为什么第 4 条也算缺陷：`promptInstall()` 里 `installPrompt = null` 是
 * 「这个事件只能用一次」的正确实现，但界面那边 `available` 仍是 `true` ——
 * 于是按钮留着，点下去 `promptInstall()` 立刻 return false，界面一声不响。
 * 用户看到的正是「安装按钮点了没反应」，于是反复点。
 *
 * 模拟手法：`Emulation.setEmulatedMedia` 对 `display-mode` 这个特性无效
 * （实测 matches 恒为 false、也不派发 change），所以改在页面脚本之前注入
 * 一层 matchMedia 垫片，只接管 `(display-mode: standalone)` 这一条查询，
 * 其余查询原样透传。垫片是「让浏览器可被操控」，不是「测一个假实现」——
 * 被测量的仍然是应用自己的订阅逻辑。
 *
 * 用法：node scripts/probe-install.mjs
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

/* ── 起 vite dev ── */
const VITE_PORT = 5210;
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
const profileDir = createProfile('probe-install');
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
 * 垫片：只接管 `(display-mode: standalone)` 这一条查询。
 *
 * 必须用 `addScriptToEvaluateOnNewDocument` 在应用脚本之前注入 ——
 * `isStandalone()` 在模块加载与组件挂载时都会读它，注入晚了就测的是一半。
 */
await browser.send(
  'Page.addScriptToEvaluateOnNewDocument',
  {
    source: `
      (() => {
        const real = window.matchMedia.bind(window);
        const TARGET = '(display-mode: standalone)';
        let standalone = false;
        const listeners = new Set();
        const fake = {
          get matches() { return standalone; },
          get media() { return TARGET; },
          onchange: null,
          addEventListener(type, cb) { if (type === 'change') listeners.add(cb); },
          removeEventListener(type, cb) { if (type === 'change') listeners.delete(cb); },
          addListener(cb) { listeners.add(cb); },
          removeListener(cb) { listeners.delete(cb); },
          dispatchEvent() { return true; },
        };
        window.matchMedia = (query) => (query === TARGET ? fake : real(query));
        // 供探针操控：切换模式并按真实 MediaQueryList 的行为派发 change
        window.__setStandalone = (next) => {
          standalone = next;
          const event = new Event('change');
          for (const cb of listeners) cb(event);
          return listeners.size;
        };
        window.__standaloneListenerCount = () => listeners.size;
      })();
    `,
  },
  sessionId,
);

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

/** 顶栏里的安装按钮：用 title 认，避免把齿轮 / 主题键算进来 */
const installedButton = () =>
  evaluate(`Boolean(document.querySelector('.titlebar button[title^="安装为桌面应用"]'))`);

/**
 * 派发一次 `beforeinstallprompt`。
 *
 * 这个事件只有浏览器能派发，但它就是个普通 Event 加上两个属性，
 * 构造出来派发即可 —— 应用读的正是这两个属性。
 * `prompt()` 的返回值由 `__promptOutcome` 控制，用来测「用户取消」那条路。
 */
const fireInstallPrompt = (outcome = 'accepted') =>
  evaluate(`(() => {
    window.__promptCalled = 0;
    const event = new Event('beforeinstallprompt', { cancelable: true });
    event.prompt = async () => { window.__promptCalled += 1; };
    event.userChoice = Promise.resolve({ outcome: '${outcome}' });
    window.dispatchEvent(event);
    return true;
  })()`);

/* ── 1. 未安装、可安装 → 按钮出现 ── */
await fireInstallPrompt('accepted');
await settle();
const shown = await installedButton();
check('可安装时顶栏出现安装按钮', shown, shown ? '在' : '不在 —— 起点就不成立，后面几项没有意义');

/* ── 2. 切进 standalone → 按钮立刻消失 ── */
const listenerCount = await evaluate('window.__standaloneListenerCount()');
check(
  '订阅了 display-mode 的变化',
  listenerCount > 0,
  listenerCount > 0 ? `${listenerCount} 个监听` : '一个都没有 —— 组件只在挂载时读了一次快照',
);

await evaluate('window.__setStandalone(true)');
await settle();
const afterStandalone = await installedButton();
check(
  '切进独立窗口后按钮消失',
  !afterStandalone,
  afterStandalone ? '按钮还在 —— 用户会在自己装好的应用里看到「安装自己」' : '已消失',
);

/* ── 3. 退回浏览器模式 → 按钮回来（订阅是双向的，不是一次性关掉） ── */
await evaluate(`window.__setStandalone(false)`);
await fireInstallPrompt('accepted');
await settle();
const backToBrowser = await installedButton();
check(
  '退回浏览器模式且可安装时按钮回来',
  backToBrowser,
  backToBrowser ? '在' : '不在 —— 说明订阅写成了「一旦装上就永久隐藏」',
);

/* ── 4. appinstalled（iOS 唯一信号）→ 按钮消失 ── */
await evaluate(`(() => { window.dispatchEvent(new Event('appinstalled')); return true; })()`);
await settle();
const afterAppInstalled = await installedButton();
check(
  '派发 appinstalled 后按钮消失',
  !afterAppInstalled,
  afterAppInstalled ? '还在 —— Safari 的「添加到主屏幕」不改变 display-mode，只能靠这条' : '已消失',
);

/* ── 5. 用户取消安装 → 按钮也消失（事件已消费，留着就是死键） ── */
await evaluate(`window.__setStandalone(false)`);
await fireInstallPrompt('dismissed');
await settle();
const beforeClick = await installedButton();
if (!beforeClick) {
  check('用户取消安装后按钮消失', false, '前置不成立：按钮没出现，这一条无从测起');
} else {
  await evaluate(`document.querySelector('.titlebar button[title^="安装为桌面应用"]').click()`);
  await settle();
  await new Promise((r) => setTimeout(r, 200));
  const afterDismiss = await evaluate(`({
    button: Boolean(document.querySelector('.titlebar button[title^="安装为桌面应用"]')),
    calls: window.__promptCalled,
  })`);
  check(
    '用户取消安装后按钮消失',
    !afterDismiss.button,
    afterDismiss.button
      ? `按钮还在，再点 ${afterDismiss.calls} 次也只会静默返回 —— 这就是「点了没反应」`
      : '已消失',
  );
}

/* ── 收尾 ── */
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);

browser.close();
await teardown({ children: [child, vite], profiles: [profileDir] });
process.exit(failed.length === 0 ? 0 : 1);
