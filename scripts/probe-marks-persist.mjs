/**
 * 批量结果与列表状态能否跨分区存活（真浏览器）。
 *
 * 为什么必须真跑：
 * 「切换分区会不会丢东西」这件事，静态读代码只能看到 `useState` 在组件里，
 * 看不出它连着谁的命 —— `ModuleView` 用 `switch` 换组件、Preact 卸载整棵子树，
 * 视图里的 `useState` 随之归零。类型全对、lint 全过、构建也过。
 *
 * 被实测的两件事（它们同根，都挂在「视图本地状态」上）：
 *   1. 上一次批量留下的「哪几行没成功」标记，切走再回来是否还在；
 *   2. 已经读到的列表数据（300+ 行的 4 条 `pm list` 结果）是否要重读一遍。
 *
 * 为什么这算缺陷而不是设计选择：
 * 应用管理 → 品牌专区 → 应用管理 是这台工具箱里最自然的一条路（先看应用、
 * 再清预装）。回来的时候如果列表空了、失败标记没了，等于用户被要求把
 * 「刚才那次批量动了哪几个」重新回忆一遍 —— 而提示条早在 5 秒后就消失了。
 *
 * 假服务注入手法与 `probe-audit` / `probe-hydrate` 一致：只写 `services` 信号，
 * 视图读到的东西与真连上时相同；命令回显由假 shell 按前缀给出。
 *
 * 用法：node scripts/probe-marks-persist.mjs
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
const VITE_PORT = 5212;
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
const profileDir = createProfile('probe-marks');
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
  { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false },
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
 * 注入一套假服务并切进「应用管理」。
 *
 * 20 个包，其中 3 个已停用 —— 停用的那一行显示「启用」按钮，
 * 用它制造一次失败标记：「启用」是 risk 1，不弹确认弹层，路径最短。
 * 假 shell 让 `pm enable` 返回 `Failure [DENIED]`，`assertCommandSuccess()`
 * 会抛错，视图的 catch 分支就把标记落到行上。
 */
const FAKE_PACKAGES = Array.from({ length: 20 }, (_, i) => `com.demo.app${i}`);
const FAKE_DISABLED = ['com.demo.app2', 'com.demo.app7', 'com.demo.app15'];

await evaluate(`
  (async () => {
    const state = await import('/src/ui/state/app-state.ts');
    const servicesMod = await import('/src/services/index.ts');
    const builtin = await import('/src/tools/builtin.ts');

    const ALL = ${JSON.stringify(FAKE_PACKAGES)};
    const DISABLED = ${JSON.stringify(FAKE_DISABLED)};

    let seq = 0;
    const recent = [];
    window.__probeCommands = recent;

    const list = (names) => names.map((n) => 'package:' + n).join('\\n');
    const respond = (command) => {
      if (command.includes('pm list packages -d')) return list(DISABLED);
      if (command.includes('pm list packages -s')) return list(ALL.slice(0, 4));
      if (command.includes('pm list packages -u')) return list(ALL);
      if (command.includes('pm list packages')) return list(ALL);
      return '';
    };

    const shell = {
      driver: { serial: 'probe-serial', label: 'Probe', connected: true },
      text: async (c) => { recent.push({ seq: ++seq, command: c }); return respond(c); },
      shell: async (c) => ({ stdout: respond(c), stderr: '', exitCode: 0 }),
      /*
       * 真 ShellContext.mutation() 的契约是「命令失败即抛」——
       * 它内部会过一遍 assertCommandSuccess()。假 shell 必须照这个契约写，
       * 直接返回字符串的话，act() 的错误分支永远走不到，
       * 探针会得出「标记落不到行上」这种假结论（本轮首跑正是这样）。
       */
      mutation: async (c) => {
        recent.push({ seq: ++seq, command: c });
        // 这一条让「启用」必然失败，从而验证失败标记落得到行上
        if (c.includes('pm enable')) throw new Error('Failure [DENIED]');
        return respond(c);
      },
      probe: async () => '',
      info: () => {}, reportProgress: () => {}, abort: () => {},
      runScoped: (_signal, fn) => fn(),
      commandMark: () => seq,
      commandsSince: (mark) => recent.filter((i) => i.seq > mark).map((i) => i.command),
    };
    const capabilities = {
      sdk: 34, release: '14', brand: 'generic', model: 'probe-model', props: {},
      canWriteSecureSettings: true, canUseDumpsys: true, canUseWmSize: true,
      canUseWmDensity: true, canUseSettings: true, canUsePm: true,
      canUseCmdPackage: true, canUseScreenshot: true, canUseInput: true,
      canUseMonkey: true, canUseSync: true, vendorNote: null,
    };
    const built = {
      shell, capabilities, vendor: 'generic',
      device: new servicesMod.DeviceService(shell, capabilities),
      apps: new servicesMod.AppService(shell, 34),
      display: new servicesMod.DisplayService(shell),
      files: new servicesMod.FileService(shell, 34),
      system: new servicesMod.SystemService(shell),
      battery: new servicesMod.BatteryService(shell),
      vendorService: new servicesMod.VendorService(shell, 'generic'),
      rollback: new servicesMod.RollbackService(shell),
    };
    builtin.bindServices(() => built);
    state.services.set(built);
    state.phase.set('ready');
    state.activeModule.set('apps');
    return true;
  })()
`);

/** 等列表真的出到 DOM：`pm list` 是异步的 */
for (let i = 0; i < 60; i++) {
  const rows = await evaluate(`document.querySelectorAll('.apps__list tbody tr').length`);
  if (rows > 0) break;
  await new Promise((r) => setTimeout(r, 100));
}
await settle();

const initial = await evaluate(`({
  rows: document.querySelectorAll('.apps__list tbody tr').length,
  // 只数应用列表自己的那几条，设备总览的 getprop 等不计入
  listCommands: window.__probeCommands.filter((i) => i.command.includes('pm list packages')).length,
  footer: document.querySelector('.apps__footer')?.textContent?.trim() ?? null,
})`);
check('应用列表读出来了', initial.rows > 0, `${initial.rows} 行`);

/* ── 1. 制造一条失败标记 ── */
const clicked = await evaluate(`(() => {
  const rows = [...document.querySelectorAll('.apps__list tbody tr')];
  for (const row of rows) {
    const button = [...row.querySelectorAll('button')].find((b) =>
      b.textContent.trim() === '启用',
    );
    if (button) { button.click(); return row.querySelector('.table__mono').textContent.trim(); }
  }
  return null;
})()`);
await settle();
await new Promise((r) => setTimeout(r, 300));
await settle();

const marked = await evaluate(`({
  failed: document.querySelectorAll('.apps__list tbody tr[data-outcome="failed"]').length,
  bar: Boolean(document.querySelector('.apps__marks-bar')),
  toggle: document.querySelector('.apps__marks-bar button')?.textContent?.trim() ?? null,
})`);
check('失败落在行上', marked.failed >= 1, `${marked.failed} 行（点了 ${clicked} 的「启用」）`);
check('标记条随之出现', marked.bar, marked.toggle ?? '未出现');

/* ── 2. 打开「只看未成功」 ── */
await evaluate(`document.querySelector('.apps__marks-bar button')?.click()`);
await settle();
const filtered = await evaluate(`({
  rows: document.querySelectorAll('.apps__list tbody tr').length,
  pressed: document.querySelector('.apps__marks-bar button')?.getAttribute('aria-pressed'),
  text: document.querySelector('.apps__marks-bar button')?.textContent?.trim() ?? null,
})`);
check(
  '「只看未成功」筛出标记行',
  filtered.rows >= 1 && filtered.rows === marked.failed,
  `筛后 ${filtered.rows} 行 / 标记 ${marked.failed} 行`,
);
check('开关读得出当前态', filtered.pressed === 'true', `${filtered.text}`);

/* ── 3. 切走再回来 ── */
await evaluate(`
  (async () => {
    const state = await import('/src/ui/state/app-state.ts');
    state.activeModule.set('device');
    return true;
  })()
`);
await settle();
await new Promise((r) => setTimeout(r, 200));
await settle();

await evaluate(`
  (async () => {
    const state = await import('/src/ui/state/app-state.ts');
    state.activeModule.set('apps');
    return true;
  })()
`);
await settle();
await new Promise((r) => setTimeout(r, 400));
await settle();

const back = await evaluate(`({
  rows: document.querySelectorAll('.apps__list tbody tr').length,
  failed: document.querySelectorAll('.apps__list tbody tr[data-outcome="failed"]').length,
  bar: Boolean(document.querySelector('.apps__marks-bar')),
  pressed: document.querySelector('.apps__marks-bar button')?.getAttribute('aria-pressed') ?? null,
  empty: document.querySelector('.apps__list .empty')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
  listCommands: window.__probeCommands.filter((i) => i.command.includes('pm list packages')).length,
  footer: document.querySelector('.apps__footer')?.textContent?.trim() ?? null,
})`);

check(
  '回到应用管理后列表还在',
  back.rows > 0,
  back.rows > 0 ? `${back.rows} 行` : `0 行（空态：${back.empty ?? '无'}）`,
);
check(
  '回到应用管理后失败标记还在',
  back.failed === marked.failed && back.failed > 0,
  `${back.failed} 行（切走前 ${marked.failed} 行）`,
);
check(
  '回到应用管理后筛选态还在',
  back.pressed === 'true',
  back.bar ? `aria-pressed=${back.pressed}` : '标记条整条消失',
);
/*
 * 这一条不是本轮的缺陷判据，而是一次计量：切回来是否重读了设备。
 *
 * 重读本身**是正确行为** —— 离开分区期间设备上的应用可能被别处改过，
 * 拿一份旧快照渲染等于骗人。但代价要可量化：300+ 个包是 4 条 `pm list`，
 * 一次切回就重发一遍，而「应用管理 → 品牌专区 → 应用管理」是这台工具的
 * 主路径。数字记下来供后续决策（是否做短时缓存 + 显式刷新），
 * 本轮不改。
 */
console.log(
  `  · 计量：一次往返重发了 ${back.listCommands - initial.listCommands} 条 pm list（${initial.listCommands} → ${back.listCommands}）`,
);

/* ── 收尾 ── */
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);

browser.close();
await teardown({ children: [child, vite], profiles: [profileDir] });
process.exit(failed.length === 0 ? 0 : 1);
