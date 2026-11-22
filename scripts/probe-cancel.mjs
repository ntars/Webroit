/**
 * 「断线即中止」的无头 Chrome 实测。
 *
 * 为什么必须真跑浏览器：
 * 这个缺陷的形状是**时间**上的 —— 拔线那一刻，`batch()` 正在 await 第 3 条命令，
 * 后面还有 7 条。单测能证明 `aborted` 为真时循环会 break，但证明不了
 * 「拔线真的会让它变成真」，也证明不了「正在等的这一条真的会被打断」。
 * 后者恰恰是最难的一环：底层 spawn 的 Promise 在链路死掉时可能永远不兑现，
 * 光靠循环里的布尔检查会一直卡在那一条上。
 *
 * 所以这里用页面内**真实的** ShellContext + AppService，配一个「第 3 条开始
 * 永不返回」的假驱动，然后触发 abort —— 量三件事：
 *   1. `batch()` 在取消后极短时间内返回（不等到超时）
 *   2. 剩余项被标成 skipped，而不是 failed
 *   3. 第 4 条之后**一次命令都没再发出去**（假驱动记了发送次数）
 *
 * 用法：node scripts/probe-cancel.mjs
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
const VITE_PORT = 5197;
const vite = spawn(
  process.execPath,
  [join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(VITE_PORT), '--strictPort', '--host', '127.0.0.1'],
  { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
);

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('vite 启动超时')), 30000);
  const onData = (chunk) => {
    if (chunk.toString().includes('ready in') || chunk.toString().includes('Local:')) {
      clearTimeout(timer);
      resolve();
    }
  };
  vite.stdout.on('data', onData);
  vite.stderr.on('data', onData);
});
await new Promise((r) => setTimeout(r, 800));

/* ── 起 Chrome ── */
const PROFILE = createProfile('probe-cancel');
const child = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--user-data-dir=' + PROFILE,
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
  { width: 375, height: 780, deviceScaleFactor: 1, mobile: true },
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

/*
 * 装一个假驱动：第 3 条命令（index 2）开始「永不返回」——
 * 这正是拔线的真实形状。数据线拔了，谁来兑现那个 Promise？
 * 其余命令立刻成功，并记录每一条**真的发出去过**的命令。
 */
await evaluate(`
  window.__probeSetup = (async () => {
    const { ShellContext } = await import('/src/core/shell.ts');
    const { AppService } = await import('/src/services/app.service.ts');

    const sent = [];
    let hangingResolve = null;

    const driver = {
      serial: 'PROBE0001',
      label: '探针设备',
      connected: true,
      async exec(command) {
        sent.push(command);
        // 第 3 条起挂住：模拟链路死掉、底层 Promise 永不兑现
        if (sent.length >= 3) {
          return new Promise((resolve) => { hangingResolve = resolve; });
        }
        return { stdout: 'Success', stderr: '', exitCode: 0 };
      },
      async openTerminal() { throw new Error('探针不支持终端'); },
      async write() {},
      async read() { return new Blob(); },
      async control() { return ''; },
      async reboot() {},
      async close() {},
    };

    const shell = new ShellContext({ driver });
    const apps = new AppService(shell, 33);
    // 卸载路径会先查是否系统应用，探针里统一回答「不是」，少一次读
    apps.isSystemPackage = async () => false;

    window.__probe = { shell, apps, sent, releaseHang: () => hangingResolve?.() };
    return true;
  })()
`);
await evaluate('window.__probeSetup');

/* ── 1. 中途 abort：必须立刻返回 ── */
/*
 * 页面内自带超时守卫。
 *
 * 这条不是防御性代码，是被反向探针逼出来的：把 `raceAbort` 去掉之后
 * `batch()` 永不返回，整个探针就**挂死**在那里而不是判失败 —— 一个会挂死的
 * 校验脚本比没有更糟，它既跑不完也报不出原因。所以这里 20 秒等不到结果
 * 就返回 `timedOut: true`，由断言把它判成失败。
 */
const cancelled = await evaluate(`
  (async () => {
    const { shell, apps, sent } = window.__probe;
    const names = Array.from({ length: 10 }, (_, i) => 'com.probe.' + i);

    const started = performance.now();
    const running = apps.batch(names, 'uninstall');

    // 等第 3 条真的发出去了，再模拟拔线
    for (let i = 0; i < 60 && sent.length < 3; i++) {
      await new Promise(r => setTimeout(r, 20));
    }
    const atAbort = sent.length;
    shell.abort(new Error('设备连接已结束'));

    const outcome = await Promise.race([
      running,
      new Promise(r => setTimeout(() => r(null), 20000)),
    ]);
    const elapsed = performance.now() - started;

    if (outcome === null) return { timedOut: true, elapsed, atAbort, totalSent: sent.length, results: [] };

    return {
      timedOut: false,
      elapsed,
      atAbort,
      totalSent: sent.length,
      results: outcome.map(r => ({
        name: r.name,
        success: r.success,
        skipped: Boolean(r.skipped),
        unknown: Boolean(r.unknown),
      })),
    };
  })()
`);

check('batch() 在取消后返回（未挂死）', cancelled.timedOut === false, cancelled.timedOut ? '20 秒内未返回' : '');
// 5 秒是「明显不是等超时」的量级：USB 传输超时按秒计，这里应当毫秒级返回
check(
  '取消后立即返回',
  cancelled.timedOut === false && cancelled.elapsed < 5000,
  `${Math.round(cancelled.elapsed)} ms`,
);

/*
 * 挂死时后面的断言全部没有意义（结果数组是空的）。
 * 与其让它们各自崩一个 TypeError 糊住输出，不如在这里一次性说清。
 */
if (cancelled.timedOut) {
  console.log('  … 因 batch() 未返回，跳过后续明细断言');
} else {
check('结果条数与目标数一致', cancelled.results.length === 10, `${cancelled.results.length} 条`);
check(
  '已完成的前两条如实记成功',
  cancelled.results[0]?.success === true && cancelled.results[1]?.success === true,
  cancelled.results.slice(0, 2).map((r) => r.success).join(','),
);
check(
  '正在跑的第三条被中止，不算成功',
  cancelled.results[2]?.success === false,
  String(cancelled.results[2]?.success),
);
check(
  '剩余 7 条标为「未执行」而不是「失败」',
  cancelled.results.slice(3).every((r) => r.skipped === true),
  `${cancelled.results.slice(3).filter((r) => r.skipped).length} / 7`,
);
check(
  '取消后没有再发一条命令',
  cancelled.totalSent === cancelled.atAbort,
  `发出 ${cancelled.totalSent} 条，取消时 ${cancelled.atAbort} 条`,
);
check(
  '没有朝死链路空转（远少于 10 条）',
  cancelled.totalSent <= 4,
  `${cancelled.totalSent} 条`,
);
}

/* ── 2. 播报把「未执行」说成中断，而不是「失败 7 个」 ── */
const report = await evaluate(`
  (async () => {
    const { buildBatchReport } = await import('/src/ui/state/batch-report.ts');
    const outcomes = ${JSON.stringify(cancelled.results)}.map(r => ({
      target: r.name,
      ok: r.success,
      skipped: r.skipped,
      unknown: r.unknown,
      message: r.skipped ? '连接已中断，这一条没有执行'
        : r.unknown ? '命令已发出但没有等到回应，这一条的结果未知'
        : 'Failure',
    }));
    return buildBatchReport(outcomes, '卸载');
  })()
`);

check('语调为失败态', report.tone === 'error', report.tone);
check(
  '摘要说明连接中断与剩余数量',
  report.summary.includes('中途连接中断') && report.summary.includes('剩余 7 个没有执行'),
  report.summary.slice(0, 60),
);
check(
  '摘要不把未执行算成失败',
  !/失败 7 个/.test(report.summary),
  report.summary.slice(0, 60),
);
check(
  '摘要指向「重新插线再来一次」',
  report.summary.includes('数据线') && report.summary.includes('不会重复生效'),
  '',
);
check(
  '终端有一行 [未执行] 点名剩余项',
  report.lines.some((line) => line.startsWith('[未执行]') && line.includes('com.probe.3')),
  report.lines[0]?.slice(0, 50) ?? '',
);
/*
 * 「正在跑的那条」不能被算进「没有执行」。
 *
 * 它的命令已经发出去了（探针等到第 3 条发出才 abort），说成「没执行」
 * 会让用户放心重试 —— 而 `clearData` 不幂等，重跑会清掉中断之后新产生的
 * 数据。这条判据守的是数字：7 个没执行，第 3 条单独说成结果未知。
 */
check(
  '正在跑的那条不算进「没有执行」',
  report.summary.includes('剩余 7 个没有执行') && !report.summary.includes('剩余 8 个'),
  report.summary.slice(0, 70),
);
check(
  '结果未知的那条单独点名，并提示先去设备确认',
  /另有 1 个命令已发出但没等到回应，结果未知/.test(report.summary) &&
    report.lines.some(
      (line) => line.startsWith('[结果未知]') && line.includes('com.probe.2'),
    ),
  report.lines.find((line) => line.startsWith('[结果未知]'))?.slice(0, 50) ?? '无 [结果未知] 行',
);

/* ── 3. 未取消时行为不变：全成功仍报 success ── */
const normal = await evaluate(`
  (async () => {
    const { ShellContext } = await import('/src/core/shell.ts');
    const { AppService } = await import('/src/services/app.service.ts');
    const driver = {
      serial: 'PROBE0002', label: '正常设备', connected: true,
      async exec() { return { stdout: 'Success', stderr: '', exitCode: 0 }; },
      async openTerminal() { throw new Error('x'); }, async write() {}, async read() { return new Blob(); },
      async control() { return ''; }, async reboot() {}, async close() {},
    };
    const apps = new AppService(new ShellContext({ driver }), 33);
    apps.isSystemPackage = async () => false;
    const out = await apps.batch(['com.probe.a', 'com.probe.b', 'com.probe.c'], 'disable');
    return out.map(r => ({ ok: r.success, skipped: Boolean(r.skipped) }));
  })()
`);

check(
  '未取消时三条全部成功且无 skipped',
  normal.every((r) => r.ok && !r.skipped),
  JSON.stringify(normal),
);

/* ── 4. 单条路径同样能被打断（不是只有批量才管） ── */
/*
 * 这一条守的是「收口有没有落在正确的那一层」。
 *
 * 上一轮只修了批量循环，单条冻结 / 启用、显示调节、文件传输走的还是裸 await。
 * 它们数量占绝对多数（services 层 76 处命令调用里绝大部分是单条），
 * 只是单次卡住的时长不像批量那样一眼可见 —— 用户会以为是「这条命令本来就慢」。
 *
 * 这里直接量 service 的单条方法，不再经过 batch()：如果取消只做在批量那一层，
 * 这个用例会挂死（20 秒守卫判失败）。
 */
const single = await evaluate(`
  (async () => {
    const { ShellContext } = await import('/src/core/shell.ts');
    const { AppService } = await import('/src/services/app.service.ts');
    let sent = 0;
    const driver = {
      serial: 'PROBE0003', label: '死链路设备', connected: true,
      async exec() {
        sent += 1;
        return new Promise(() => {});   // 链路已死：永不兑现
      },
      async openTerminal() { throw new Error('x'); }, async write() {},
      async read() { return new Blob(); }, async control() { return ''; },
      async reboot() {}, async close() {},
    };
    const shell = new ShellContext({ driver });
    const apps = new AppService(shell, 33);
    apps.isSystemPackage = async () => false;

    const started = performance.now();
    const running = apps.disable('com.probe.single');
    for (let i = 0; i < 50 && sent === 0; i++) await new Promise(r => setTimeout(r, 20));
    shell.abort(new Error('设备连接已结束'));

    const outcome = await Promise.race([
      running.then(() => 'ok', () => 'rejected'),
      new Promise(r => setTimeout(() => r('hung'), 20000)),
    ]);
    return { outcome, elapsed: performance.now() - started, sent };
  })()
`);

check('单条变更不挂死在死链路上', single.outcome !== 'hung', single.outcome);
check(
  '单条变更在取消后立即返回',
  single.outcome === 'rejected' && single.elapsed < 5000,
  `${single.outcome} / ${Math.round(single.elapsed)} ms`,
);

/* ── 5. 用户点「中止」也要能停到底层（操作级取消） ── */
/*
 * 这一组守的是另一条取消源。
 *
 * 前面 4 组测的都是「拔线」—— 由 `resetConnection()` 调 `shell.abort()` 触发，
 * 连接级、不可逆。而工具卡片上的「中止」按钮走的是完全另一套：卡片自己
 * `new AbortController()`，原本只把 signal 交给 `tool.run()`。
 *
 * 实测缺口：26 个工具里只有 2 个真的把 signal 往下传，其余 24 个写
 * `run({ input })`，直接 `requireServices().apps.disable(...)`。命令走 `shell()`，
 * 而 `shell()` 只认自己的信号 —— 点中止，卡片停了转圈，命令继续跑到 USB 超时，
 * 设备照旧被改。用户以为停住了，其实没有。
 *
 * 这里直接量 `runScoped()`：作用域内先跑一条，再模拟用户点中止，
 * 然后确认三件事 —— 立刻返回、不再发命令、连接级状态没被污染。
 */
const scoped = await evaluate(`
  (async () => {
    const { ShellContext } = await import('/src/core/shell.ts');

    const sent = [];
    let hangResolve = null;
    const driver = {
      serial: 'PROBE0004', label: '可中止设备', connected: true,
      async exec(command) {
        sent.push(command);
        if (sent.length >= 1) return new Promise((resolve) => { hangResolve = resolve; });
        return { stdout: 'Success', stderr: '', exitCode: 0 };
      },
      async openTerminal() { throw new Error('x'); }, async write() {},
      async read() { return new Blob(); }, async control() { return ''; },
      async reboot() {}, async close() {},
    };
    const shell = new ShellContext({ driver });

    const controller = new AbortController();
    const started = performance.now();

    /*
     * 模拟 tool.run() 的内部形状：先发一条命令，中间还有一段不经过命令的等待
     * （文件分块上传、采样间隔都属于这一类），然后再发下一条。
     * 中止之后那一条必须被拦在出口 —— 否则界面已经说「已取消」，日志里还在出新命令。
     */
    const running = shell.runScoped(controller.signal, async () => {
      await shell.mutation('pm disable-user --user 0 com.probe.scoped');
      await new Promise(r => setTimeout(r, 400));
      await shell.text('echo should-not-send').catch(() => null);
      return 'done';
    });

    for (let i = 0; i < 50 && sent.length === 0; i++) await new Promise(r => setTimeout(r, 20));
    const atAbort = sent.length;
    // 这正是卡片「中止」按钮做的事
    controller.abort(new Error('用户已取消'));

    const outcome = await Promise.race([
      running.then(() => 'ok', () => 'rejected'),
      new Promise(r => setTimeout(() => r('hung'), 20000)),
    ]);
    const outerElapsed = performance.now() - started;

    // 等内层那段等待自然走完，看它那条命令有没有真的发出去
    await new Promise(r => setTimeout(r, 600));

    return {
      outcome,
      elapsed: outerElapsed,
      atAbort,
      totalSent: sent.length,
      connectionAborted: shell.aborted,
      waitingOnDriver: Boolean(hangResolve),
    };
  })()
`);

check('用户中止后卡片执行不挂死', scoped.outcome !== 'hung', scoped.outcome);
check(
  '用户中止后立即返回',
  scoped.outcome === 'rejected' && scoped.elapsed < 5000,
  `${scoped.outcome} / ${Math.round(scoped.elapsed)} ms`,
);
check(
  '中止只发出一条命令，之后不再空转',
  scoped.totalSent === scoped.atAbort,
  `中止时 ${scoped.atAbort} 条，结束时 ${scoped.totalSent} 条`,
);
check(
  '操作级中止不污染连接：shell 仍可用',
  scoped.connectionAborted === false,
  `aborted=${scoped.connectionAborted}`,
);

/* ── 输出 ── */
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);

browser.close();
await teardown({ children: [child, vite], profiles: [PROFILE] });
process.exit(failed.length === 0 ? 0 : 1);
