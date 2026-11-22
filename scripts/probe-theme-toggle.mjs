/**
 * 顶栏主题按钮的行为实测（真浏览器）。
 *
 * 为什么必须真跑：
 * 「点一次按钮，界面变不变」这件事，静态读代码只能看到
 * `updatePreferences({ theme: prefs.theme === 'dark' ? 'light' : 'dark' })`
 * 这一行 —— 它读的是**偏好值**，而界面上实际是深是浅由 `data-theme` 决定。
 * 两者在 `auto` 模式下可以不同，类型全对、lint 全过、构建也过。
 *
 * 被实测的缺陷（T-043）：
 * 偏好为 `auto` 且系统是深色时，界面已经是深色。此时点一次按钮：
 * `auto → dark`，解析结果仍是深色 —— **界面一像素都不变**。
 * 用户看到的是「按钮坏了」，再点第二次才变浅色。而图标在那一刻显示
 * 月亮（含义是「点击切到深色」），指向的正是屏幕当前的样子。
 *
 * 四条被验的路径：
 *   1. auto + 系统深色 → 点一次必须变浅；
 *   2. auto + 系统浅色 → 点一次必须变深；
 *   3. 显式 light → 点一次变深；
 *   4. 显式 dark → 点一次变浅。
 *
 * 另有一条可读性判据：图标必须与「点击后会变成什么」一致，
 * 否则用户无从预判自己这一下会把界面弄成什么样。
 *
 * 模拟手法：`Emulation.setEmulatedMedia` 的 `prefers-color-scheme` 在本场景
 * 有效（应用读的正是这条媒体查询），所以不必注入垫片 ——
 * 被测量的始终是应用自己的按钮逻辑。
 *
 * 用法：node scripts/probe-theme-toggle.mjs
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
const profileDir = createProfile('probe-theme-toggle');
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
 * 读三样东西：偏好里的模式、DOM 上实际生效的主题、按钮图标与文案。
 *
 * `dom` 才是用户看到的那一层 —— 判据一律以它为准。
 * 图标用 path 前缀认：太阳还是月亮，决定了用户对「点一下会怎样」的预期。
 */
const READ = `(() => {
  const buttons = [...document.querySelectorAll('.titlebar__right button')];
  const btn = buttons[buttons.length - 1];
  const path = btn?.querySelector('path')?.getAttribute('d') ?? '';
  let pref = null;
  try { pref = JSON.parse(localStorage.getItem('webroit:preferences') || '{}').theme ?? 'auto'; } catch { pref = 'error'; }
  return {
    pref,
    dom: document.documentElement.dataset.theme ?? null,
    icon: path.startsWith('M12 3v1') ? 'sun' : path.startsWith('M21 12.8') ? 'moon' : 'other',
    label: btn?.getAttribute('aria-label') ?? null,
    title: btn?.getAttribute('title') ?? null,
  };
})()`;

const CLICK = `(() => {
  const buttons = [...document.querySelectorAll('.titlebar__right button')];
  const btn = buttons[buttons.length - 1];
  if (!btn) return false;
  btn.click();
  return true;
})()`;

/** 设定系统配色 + 偏好，然后重载页面，得到一个确定的起点 */
async function reset(scheme, theme) {
  await browser.send(
    'Emulation.setEmulatedMedia',
    { features: [{ name: 'prefers-color-scheme', value: scheme }] },
    sessionId,
  );
  await browser.send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await browser.send('Page.navigate', { url: `http://127.0.0.1:${VITE_PORT}/` }, sessionId);
  for (let i = 0; i < 150; i++) {
    if (await evaluate('Boolean(document.querySelector(".app"))')) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  await settle();
  /* 偏好必须在页面加载之后再写，否则会被启动时的 loadPreferences 覆盖 */
  await evaluate(`(() => {
    const raw = localStorage.getItem('webroit:preferences');
    const prefs = raw ? JSON.parse(raw) : {};
    prefs.theme = ${JSON.stringify(theme)};
    localStorage.setItem('webroit:preferences', JSON.stringify(prefs));
    return true;
  })()`);
  await browser.send('Page.reload', {}, sessionId);
  for (let i = 0; i < 150; i++) {
    if (await evaluate('Boolean(document.querySelector(".titlebar__right"))')) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  await settle();
  await new Promise((r) => setTimeout(r, 120));
  await settle();
}

/** 点一次，等界面稳定，返回点击前后 */
async function toggleOnce() {
  const before = await evaluate(READ);
  await evaluate(CLICK);
  await settle();
  await new Promise((r) => setTimeout(r, 120));
  await settle();
  const after = await evaluate(READ);
  return { before, after };
}

/* ── 1. auto + 系统深色 ── */
await reset('dark', 'auto');
const autoDark = await evaluate(READ);
check(
  '起点：跟随系统 + 系统深色 → 界面是深色',
  autoDark.dom === 'dark' && autoDark.pref === 'auto',
  `偏好 ${autoDark.pref}，界面 ${autoDark.dom}`,
);
check(
  '起点：图标指向「点击后会变成的样子」',
  autoDark.icon === 'sun',
  autoDark.icon === 'sun'
    ? '深色时显示太阳（点它变浅）'
    : `深色时显示 ${autoDark.icon} —— 正是屏幕当前的样式，用户没有理由点它`,
);

const first = await toggleOnce();
check(
  '跟随系统 + 系统深色：点一次界面就变浅',
  first.after.dom === 'light',
  first.before.dom === first.after.dom
    ? `点了没反应（偏好 ${first.before.pref} → ${first.after.pref}，界面仍是 ${first.after.dom}）`
    : `${first.before.dom} → ${first.after.dom}`,
);
check(
  '点击后偏好落到显式模式（不再停留在 auto）',
  first.after.pref === 'light' || first.after.pref === 'dark',
  `偏好现在是 ${first.after.pref}`,
);

const second = await toggleOnce();
check(
  '再点一次回到深色（来回都灵）',
  second.after.dom === 'dark',
  second.before.dom === second.after.dom
    ? `第二次点击同样没反应（界面仍是 ${second.after.dom}）`
    : `${second.before.dom} → ${second.after.dom}`,
);

/*
 * ── 5. 系统配色自己变了（auto 模式）──
 *
 * 这条不是「锦上添花」，是 macOS / Windows 上的日常：系统按日出日落自动
 * 换深浅色，多数人不会手动去点主题按钮。
 *
 * 两个后果，缺一样都是错的：
 *   a) 界面必须跟着变 —— `applyTheme` 的 matchMedia 监听负责这一半；
 *   b) **图标必须跟着变** —— 图标表达的是「点一下会怎样」。系统从浅变深后，
 *      屏幕已成为深色，图标若还留着月亮，含义就变成「点它变深」，
 *      正是屏幕当下的样子。用户看着深色界面、深色图标，无从下手。
 *      b 这一半要求界面订阅渲染主题，而不是挂载时读一次。
 */
const systemSchemeSway = async () => {
  await reset('light', 'auto');
  const start = await evaluate(READ);
  const shiftTo = async (scheme) => {
    await browser.send(
      'Emulation.setEmulatedMedia',
      { features: [{ name: 'prefers-color-scheme', value: scheme }] },
      sessionId,
    );
    await settle();
    await new Promise((r) => setTimeout(r, 200));
    await settle();
    return evaluate(READ);
  };
  const darker = await shiftTo('dark');
  const lighter = await shiftTo('light');
  return { start, darker, lighter };
};

const sway = await systemSchemeSway();
check(
  '系统配色变深时界面跟着变（auto 模式）',
  sway.start.dom === 'light' && sway.darker.dom === 'dark',
  `${sway.start.dom} → ${sway.darker.dom}`,
);
check(
  '系统配色变深时图标翻成太阳',
  sway.darker.icon === 'sun',
  sway.darker.icon === 'sun'
    ? '界面转深色后显示太阳，含义仍是「点它变浅」'
    : `界面已是 ${sway.darker.dom}，图标仍是 ${sway.darker.icon} —— 图标指向屏幕当前的样子`,
);
/*
 * 必须**两个方向**都查。
 *
 * 只查「变深」那一趟是漏的：把渲染主题写死成 `'dark'` 时，深色侧图标
 * 恰好是太阳，那两项照样绿（反向探针实测 12 项里只红 3 项，都不在这条上）。
 * 「变浅这一趟图标要翻回月亮」才真正分辨得出「订阅」与「写死」。
 */
check(
  '系统配色变浅时界面跟着变，图标翻回月亮',
  sway.lighter.dom === 'light' && sway.lighter.icon === 'moon',
  `${sway.darker.dom} → ${sway.lighter.dom}，图标 ${sway.lighter.icon}`,
);

/* ── 2. auto + 系统浅色 ── */
await reset('light', 'auto');const autoLight = await evaluate(READ);
check(
  '起点：跟随系统 + 系统浅色 → 界面是浅色',
  autoLight.dom === 'light',
  `界面 ${autoLight.dom}`,
);
/*
 * 浅色这一侧也必须查图标。
 *
 * 只查深色那侧是不够的：把渲染主题写死成 `'dark'` 时，深色侧的图标
 * 恰好是对的（太阳），四项判据里有一大半照样绿 —— 反向探针实测
 * 「12 项 9 过 3 红」，红的都不在这条上。
 * 真正能分辨「订阅了渲染主题」与「写死一个值」的，是浅色屏幕上必须显示月亮。
 */
check(
  '起点：浅色界面下图标是月亮（点它变深）',
  autoLight.icon === 'moon',
  autoLight.icon === 'moon'
    ? '浅色时显示月亮（点它变深）'
    : `浅色界面上显示 ${autoLight.icon} —— 图标没有跟着屏幕颜色走`,
);
const fromAutoLight = await toggleOnce();
check(
  '跟随系统 + 系统浅色：点一次界面就变深',
  fromAutoLight.after.dom === 'dark',
  `${fromAutoLight.before.dom} → ${fromAutoLight.after.dom}`,
);

/* ── 3. 显式浅色 / 4. 显式深色 ── */
await reset('dark', 'light');
const explicitLight = await toggleOnce();
check(
  '显式浅色：点一次变深',
  explicitLight.after.dom === 'dark',
  `${explicitLight.before.dom} → ${explicitLight.after.dom}`,
);

await reset('dark', 'dark');
const explicitDark = await toggleOnce();
check(
  '显式深色：点一次变浅',
  explicitDark.after.dom === 'light',
  `${explicitDark.before.dom} → ${explicitDark.after.dom}`,
);

/*
 * 最后一条：按钮必须说清自己会做什么。
 * 这个按钮此前只有 `title`，读屏用户拿不到任何信息 ——
 * 而它改变的是整屏配色，属于「按错了会困惑」的那一类。
 */
const labelled = await evaluate(READ);
check(
  '按钮对读屏有可读的名字',
  Boolean(labelled.label && labelled.label.length > 0),
  labelled.label ? labelled.label : '没有 aria-label，读屏只会念「按钮」',
);

/* ── 收尾 ── */
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);

browser.close();
await teardown({ children: [child, vite], profiles: [profileDir] });
process.exit(failed.length === 0 ? 0 : 1);
