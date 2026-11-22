/**
 * 分区路由：地址栏能不能记住「我在哪一屏」。
 *
 * 为什么必须真跑浏览器：
 * 「切分区要不要动地址栏」这件事，静态读代码只能看到 `switchModule()` 里
 * 有 `activeModule.set()` 与 `updatePreferences()`，看不出地址栏一辈子没被写过。
 * 类型全对、lint 全过、构建也过 —— 因为没人 `throw`，只是那件事没做。
 *
 * 被实测的六件事：
 *   1. 点导航后地址栏是否记下这一屏（分享 / 收藏 / 贴给别人看的前提）；
 *   2. 浏览器后退键是否回到上一屏（而不是直接退出站点）；
 *   3. 前进键是否回得去；
 *   4. 刷新后是否停在地址所指的那一屏（不是靠 localStorage 侥幸）；
 *   5. 直接打开 `#/battery` 这类地址是否直达（外链与书签的前提）；
 *   6. 应急页 `#/reset-display` 是否仍然优先（不能为了加路由把它挤掉）。
 *
 * 为什么这算缺陷而不是设计选择：
 * README 6.1 的技术选型表写着「路由 | hash 路由 | 约 20 行 | 静态托管无需
 * 服务端 rewrite，应急页靠 `#/reset-display` 直达」。而 hash 只被用来判定
 * 应急页，九个分区一个都没进地址。用户在「应用管理」核对完包名、去终端敲了
 * 一条命令，想按后退回到列表 —— 浏览器会把他送出站点，WebUSB 会话当场断掉。
 *
 * 假服务注入手法与 `probe-hydrate` 一致：只为让视图有数据可读，
 * 本探针断言的是地址与分区，不碰设备侧。
 *
 * 用法：node scripts/probe-route.mjs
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
const VITE_PORT = 5216;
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
const profileDir = createProfile('probe-route');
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
/* 桌面宽度：本探针测地址与分区，不让抽屉的展开态混进来 */
await browser.send(
  'Emulation.setDeviceMetricsOverride',
  { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false },
  sessionId,
);

const BASE = `http://127.0.0.1:${VITE_PORT}/`;

/** 打开某个地址并等应用挂载完成 */
async function open(url) {
  await browser.send('Page.navigate', { url }, sessionId);
  for (let i = 0; i < 150; i++) {
    const ready = await evaluate('Boolean(document.querySelector(".app, .emergency"))');
    if (ready) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  await settle();
}

/** 两帧之后再读 DOM —— Preact 的信号更新是异步的 */
const settle = () =>
  evaluate(
    'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))',
  );

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? `：${detail}` : ''}`);
};

/** 读当前观测量：地址 hash + 界面上的活动分区 */
const readRoute = () =>
  evaluate(`(() => {
    const active = document.querySelector('.nav-item[data-active="true"] .nav-item__text');
    return {
      hash: location.hash,
      search: location.search,
      title: document.querySelector('.titlebar__title')?.textContent?.trim() ?? null,
      module: active ? active.textContent.trim() : null,
      emergency: Boolean(document.querySelector('.emergency')),
    };
  })()`);

/** 按标题点导航项（用真点击，不直接改状态） */
async function clickNav(title) {
  const hit = await evaluate(`(() => {
    const items = [...document.querySelectorAll('.nav-item')];
    const target = items.find((el) => el.textContent.trim() === ${JSON.stringify(title)});
    if (!target) return false;
    target.click();
    return true;
  })()`);
  await settle();
  await new Promise((r) => setTimeout(r, 250));
  await settle();
  return hit;
}

/** 等某个条件成立，最多 3 秒 */
async function waitFor(expression, timeout = 3000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

/* ── 1. 冷启动：地址栏该记下默认分区 ── */
await open(BASE);
const boot = await readRoute();
check(
  '冷启动后地址栏记下了当前分区',
  /^#\/(device|apps|display|files|system|battery|vendor|terminal|audit)$/.test(boot.hash),
  boot.hash ? `现在地址是 ${boot.hash}` : '地址里没有任何分区标记（hash 为空）',
);

/* ── 2. 点导航：地址要跟着变 ── */
const clickedApps = await clickNav('应用管理');
check('导航项「应用管理」点得到', clickedApps);
const afterApps = await readRoute();
check(
  '点「应用管理」后地址变成 #/apps',
  afterApps.hash === '#/apps',
  `现在地址是 ${afterApps.hash || '（空）'}，界面在「${afterApps.module}」`,
);

const clickedFiles = await clickNav('文件传输');
check('导航项「文件传输」点得到', clickedFiles);
const afterFiles = await readRoute();
check(
  '点「文件传输」后地址变成 #/files',
  afterFiles.hash === '#/files',
  `现在地址是 ${afterFiles.hash || '（空）'}，界面在「${afterFiles.module}」`,
);

/* ── 3. 后退键：回上一屏，不是退出站点 ── */
/*
 * 先确认历史里真的多了条目再按后退：历史是空的（或只有一条）时按后退
 * 会把页面导航走、整页卸载，后面的断言全部测不到东西 —— 那种「测不到」
 * 很容易被误读成「通路坏了」。
 */
const historyLength = await evaluate('history.length');
await evaluate('history.back()');
const wentBack = await waitFor(
  `location.hash === '#/apps' && document.querySelector('.titlebar__title')?.textContent?.trim() === '应用管理'`,
);
const afterBack = await readRoute();
check(
  '后退键回到上一屏（应用管理）',
  wentBack,
  wentBack
    ? `地址 ${afterBack.hash}，界面「${afterBack.module}」`
    : `地址 ${afterBack.hash || '（空）'}，界面「${afterBack.module ?? '已卸载'}」，history.length=${historyLength}`,
);

await evaluate('history.forward()');
const wentForward = await waitFor(
  `location.hash === '#/files' && document.querySelector('.titlebar__title')?.textContent?.trim() === '文件传输'`,
);
const afterForward = await readRoute();
check(
  '前进键回到「文件传输」',
  wentForward,
  wentForward ? `地址 ${afterForward.hash}` : `地址 ${afterForward.hash || '（空）'}`,
);

/* ── 4. 刷新：停在地址所指的那一屏 ── */
/*
 * 刷新后不能直接等 `.app` —— 重载是异步的，旧文档里的 `.app` 还在，
 * 循环第一轮就命中了，随后文档被换掉，读到的是一片空白。
 * 先埋一个哨兵，再等它消失（证明新文档已经接管），然后才等挂载完成。
 */
await evaluate('window.__routeProbeMarker = true');
await browser.send('Page.reload', {}, sessionId);
await waitFor('typeof window.__routeProbeMarker === "undefined"', 10000);
for (let i = 0; i < 150; i++) {
  const ready = await evaluate('Boolean(document.querySelector(".app"))');
  if (ready) break;
  await new Promise((r) => setTimeout(r, 100));
}
await settle();
const afterReload = await readRoute();
check(
  '刷新后仍停在 #/files（不靠 localStorage 侥幸）',
  afterReload.hash === '#/files' && afterReload.module === '文件传输',
  `地址 ${afterReload.hash || '（空）'}，界面「${afterReload.module ?? '未渲染'}」`,
);

/* ── 5. 直接打开某个分区地址（外链 / 书签） ── */
await open(`${BASE}#/battery`);
const direct = await readRoute();
check(
  '直接打开 #/battery 直达电池管理',
  direct.hash === '#/battery' && direct.module === '电池管理',
  `地址 ${direct.hash || '（空）'}，界面「${direct.module ?? '未渲染'}」`,
);

/* ── 6. 未知分区：不许白屏，要回落到可用分区 ── */
await open(`${BASE}#/not-a-module`);
const unknown = await readRoute();
check(
  '未知分区回落到可用界面（不白屏）',
  unknown.emergency === false && unknown.module !== null && unknown.module !== '',
  unknown.module ? `回落到「${unknown.module}」` : '主区域没有任何分区被选中',
);
check(
  '未知分区不把自己的坏地址留在栏里',
  !unknown.hash.includes('not-a-module'),
  `现在地址是 ${unknown.hash || '（空）'}`,
);

/* ── 7. 应急页仍优先：加路由不能把它挤掉 ── */
await open(`${BASE}#/reset-display`);
const emergency = await readRoute();
check(
  '应急页 #/reset-display 仍然优先进得去',
  emergency.emergency === true,
  emergency.emergency ? '' : '进了普通界面（逃生通道被路由改造挤掉了）',
);

/* ── 8. 应急页仍出得来 ── */
await evaluate(`document.querySelector('.emergency__exit')?.click()`);
const left = await waitFor(`Boolean(document.querySelector('.app')) && !location.hash.includes('reset-display')`);
const afterExit = await readRoute();
check(
  '应急页「返回主界面」仍能退出，且清掉地址标记',
  left,
  left ? `地址 ${afterExit.hash || '（空）'}` : `地址 ${afterExit.hash}，仍在应急页 ${afterExit.emergency}`,
);

/* ── 收尾 ── */
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);

browser.close();
await teardown({ children: [child, vite], profiles: [profileDir] });
process.exit(failed.length === 0 ? 0 : 1);
