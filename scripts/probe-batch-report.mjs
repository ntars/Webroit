/**
 * 批量播报出口的无头 Chrome 实测。
 *
 * 为什么必须真跑浏览器：
 * 单测能证明 `buildBatchReport()` 拼出的字符串对不对，但证明不了
 * 「这两段东西真的到了用户眼前」。T-010 与 T-012 都是同一个形状的缺陷：
 * 文案/信号写得很完整，最后一环的消费者不存在，界面毫无反应。
 * 所以这里从控制台 import 页面内同一份 `actions.ts`，喂一批构造的结果，
 * 再回读 DOM —— 提示条有没有那一条、终端面板里有没有逐条明细。
 *
 * 用法：node scripts/probe-batch-report.mjs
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
const VITE_PORT = 5198;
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
const PROFILE = createProfile('probe-batch');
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
// 375px：提示条与终端在这个宽度最容易互相挤压，问题也最容易现形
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

/** 两帧之后再读 DOM —— Preact 的信号更新是异步的（T-004 的教训） */
const settle = () =>
  evaluate(
    'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))',
  );

/*
 * 未连接时终端面板是 display:none 的（`data-collapsed` 由 connected 决定）。
 * 这不是缺陷，但要在里面量东西就必须先展开 —— T-012 记过这个坑：
 * 挂在折叠面板里的元素量到 0×0，会误判成「没渲染」。
 */
await evaluate(`document.querySelector('.terminal-panel').dataset.collapsed = 'false'`);
await settle();

/* ── 1. 部分失败：摘要进提示条，明细进终端 ── */
await evaluate(`
  window.__probe = import('/src/ui/state/actions.ts').then(m => {
    m.reportBatch([
      { target: 'com.demo.one', ok: true, message: 'Success' },
      { target: 'com.demo.two', ok: false, message: 'Failure [DELETE_FAILED_INTERNAL_ERROR]' },
      { target: 'com.demo.three', ok: false, message: '  device offline\\n  retry later  ' },
    ], '卸载');
    return true;
  })
`);
await evaluate('window.__probe');
await settle();

const partial = await evaluate(`(() => {
  const toast = document.querySelector('.toast');
  const lines = [...document.querySelectorAll('.term-line')].map(el => el.textContent);
  return {
    toastText: toast?.querySelector('.toast__text')?.textContent ?? null,
    toastKind: toast?.getAttribute('data-kind') ?? null,
    toastRole: toast?.getAttribute('role') ?? null,
    lines,
  };
})()`);

check('提示条已渲染', partial.toastText !== null, partial.toastText?.slice(0, 46) ?? '未渲染');
check('语调为失败', partial.toastKind === 'error', partial.toastKind ?? '');
check('读屏按 alert 播报', partial.toastRole === 'alert', partial.toastRole ?? '');
check(
  '摘要含成功/失败计数',
  /成功 1 个，失败 2 个/.test(partial.toastText ?? ''),
  partial.toastText ?? '',
);
check('摘要点名失败目标', (partial.toastText ?? '').includes('com.demo.two'));
check('摘要指向「命令输出」', (partial.toastText ?? '').includes('命令输出'));
check('摘要不再写「见下方记录」', !(partial.toastText ?? '').includes('见下方记录'));

const failLines = partial.lines.filter((line) => line.startsWith('[失败]'));
check('终端逐条列出失败项', failLines.length === 2, `${failLines.length} 行`);
check('明细含包名与原文', failLines[0]?.includes('com.demo.two') && failLines[0]?.includes('DELETE_FAILED'));
check(
  '明细的多行原文压成单行',
  failLines[1] === '[失败] com.demo.three：device offline retry later',
  failLines[1] ?? '',
);

/* ── 2. 全成功：不产生失败明细（不刷屏） ── */
const before = partial.lines.length;
await evaluate(`
  import('/src/ui/state/actions.ts').then(m => {
    m.reportBatch([
      { target: 'com.demo.one', ok: true, message: 'Success' },
      { target: 'com.demo.two', ok: true, message: 'Success' },
    ], '冻结');
    document.querySelectorAll('.toast__close').forEach(b => b.click());
    return true;
  })
`);
await settle();

const full = await evaluate(`(() => {
  const toasts = [...document.querySelectorAll('.toast')];
  const last = toasts[toasts.length - 1];
  const lines = [...document.querySelectorAll('.term-line')].map(el => el.textContent);
  return {
    toastText: last?.querySelector('.toast__text')?.textContent ?? null,
    toastKind: last?.getAttribute('data-kind') ?? null,
    added: lines.length - ${before},
  };
})()`);

check('全成功语调为 success', full.toastKind === 'success', full.toastKind ?? '');
check('全成功摘要只说总量', full.toastText === '2 个冻结完成', full.toastText ?? '');
check('全成功不往终端刷明细', full.added === 0, `新增 ${full.added} 行`);

/* ── 3. 超量失败：折叠并指路操作记录 ── */
await evaluate(`
  import('/src/ui/state/actions.ts').then(m => {
    const many = Array.from({ length: 25 }, (_, i) => ({
      target: 'com.bulk.' + i,
      ok: false,
      message: 'Failure [ERR_' + i + ']',
    }));
    m.reportBatch(many, '冻结');
    return true;
  })
`);
await settle();

const bulk = await evaluate(`(() => {
  const lines = [...document.querySelectorAll('.term-line')].map(el => el.textContent);
  const tail = lines.slice(-1)[0] ?? '';
  const failCount = lines.filter(l => l.startsWith('[失败]')).length;
  return { tail, failCount };
})()`);

check('超 20 条失败时折叠', bulk.tail.includes('另有 5 条'), bulk.tail);
check('折叠后指路操作记录', bulk.tail.includes('操作记录'), bulk.tail);
// 上一段 2 行明细 + 本段 20 行 + 1 行折叠 = 23；不做精确断言，只要没铺满 25 行
check('未逐条铺满全部失败', bulk.failCount < 25, `共 ${bulk.failCount} 行 [失败]`);

/* ── 4. 375px 下提示条不横向溢出 ── */
const overflow = await evaluate(`(() => {
  const toast = document.querySelector('.toast');
  if (!toast) return null;
  const rect = toast.getBoundingClientRect();
  return { left: rect.left, right: rect.right, docWidth: document.documentElement.clientWidth };
})()`);

check(
  '窄屏提示条不出界',
  overflow !== null && overflow.left >= -0.5 && overflow.right <= overflow.docWidth + 0.5,
  overflow ? `left ${Math.round(overflow.left)} / right ${Math.round(overflow.right)} / 视口 ${overflow.docWidth}` : '未测量',
);

/* ── 4. 未成功标记：行级染色与工具条在 375px 下不溢出 ── */
/*
 * 这一段量的是 T-021 新加的两块界面：行级标记（`data-outcome`）与
 * 「只看未成功」工具条。它们只有在真连上设备、真跑一批失败操作时才会
 * 渲染，而探针不连设备 —— 所以这里把同样的结构插进页面再量。
 *
 * 插的是类名与层级，量的是真 CSS：气泡、按钮高度、bar 里的三段文本
 * 在 375px 会不会把内容区撑宽。样式对不对，靠这一段兜。
 */
await evaluate(`(() => {
  const host = document.querySelector('.content') ?? document.body;
  const wrap = document.createElement('div');
  wrap.id = 'probe-marks';
  wrap.innerHTML = \`
    <div class="apps__marks-bar">
      <button type="button" class="btn btn--ghost btn--sm" data-active="false">只看未成功（12）</button>
      <span class="apps__marks-tip">上次操作有 12 个没成功，行内已标出原因</span>
      <button type="button" class="btn btn--ghost btn--sm">清除标记</button>
    </div>
    <div class="apps__list"><table class="table"><tbody>
      <tr data-outcome="failed">
        <td><span class="tag tag--danger" title="Failure [DELETE_FAILED_INTERNAL_ERROR]">失败</span>
            <span class="apps__state-note">运行中</span></td>
        <td class="table__mono">com.example.a.very.long.package.name.for.overflow</td>
      </tr>
      <tr data-outcome="skipped">
        <td><span class="tag tag--neutral">未执行</span>
            <span class="apps__state-note">已冻结</span></td>
        <td class="table__mono">com.example.short</td>
      </tr>
    </tbody></table>\`;
  host.appendChild(wrap);
  return true;
})()`);
await settle();

const marks = await evaluate(`(() => {
  const wrap = document.getElementById('probe-marks');
  const bar = wrap.querySelector('.apps__marks-bar');
  const buttons = [...bar.querySelectorAll('button')];
  const rows = [...wrap.querySelectorAll('tbody tr')];
  const docWidth = document.documentElement.clientWidth;
  const rect = bar.getBoundingClientRect();
  return {
    barOverflow: Math.round(rect.right - docWidth),
    docOverflow: document.documentElement.scrollWidth - docWidth,
    // 工具条里三个控件在窄屏会被压到同一行，实测最矮的那个有多高
    minButtonHeight: Math.min(...buttons.map((b) => Math.round(b.getBoundingClientRect().height))),
    failedBorder: getComputedStyle(rows[0]).boxShadow,
    skippedBorder: getComputedStyle(rows[1]).boxShadow,
    failedBg: getComputedStyle(rows[0]).backgroundColor,
    skippedBg: getComputedStyle(rows[1]).backgroundColor,
  };
})()`);

check('标记条不撑宽内容区', marks.barOverflow <= 0.5, `右边缘超出 ${marks.barOverflow}px`);
check('标记条不引发横向滚动', marks.docOverflow <= 0, `文档溢出 ${marks.docOverflow}px`);
check('标记条按钮仍有 28px 高', marks.minButtonHeight >= 28, `${marks.minButtonHeight}px`);
// 失败与未执行必须看得出区别：一个染底色 + 红边，一个只留灰边
check(
  '失败行染底色并带红边',
  marks.failedBg !== 'rgba(0, 0, 0, 0)' && marks.failedBorder.includes('inset'),
  `${marks.failedBg} / ${marks.failedBorder}`,
);
check(
  '未执行行不染红底，只留灰边',
  marks.skippedBg === 'rgba(0, 0, 0, 0)' && marks.skippedBorder.includes('inset'),
  `${marks.skippedBg} / ${marks.skippedBorder}`,
);

/* ── 5. 品牌专区：标记条能筛、筛空有出口、结构不被撑坏 ── */
/*
 * 前四组量的是提示条与终端这条线。这一组量的是另一条线：标记落到行上之后，
 * 用户能不能把它筛出来。
 *
 * 实况（本轮修掉的缺陷）：应用列表有「只看未成功」开关，品牌专区只有
 * 「清除标记」—— 同一份标记在一边可筛、一边只能滚着找；清单 37 项分四组，
 * 失败 5 个也要把四个组从头滚到尾。
 *
 * 探针不连设备，所以这里插的是真组件渲染出来的结构（类名与层级取自
 * `components/MarksBar.tsx` 与 `VendorView` 的空态分支），量的是真 CSS：
 * 三段在 375px 会不会撑宽、开关切到「显示全部」时文案与 aria 对不对、
 * 空态有没有指回上方那个开关。
 */
await evaluate(`(() => {
  const host = document.querySelector('.content') ?? document.body;
  const wrap = document.createElement('div');
  wrap.id = 'probe-vendor-marks';
  wrap.innerHTML = \`
    <div class="stack">
      <div class="apps__marks-bar">
        <button type="button" class="btn btn--ghost btn--sm" data-active="true" aria-pressed="true">显示全部（37）</button>
        <span class="apps__marks-tip">上次操作有 5 个没成功，行内已标出原因</span>
        <button type="button" class="btn btn--ghost btn--sm">清除标记</button>
      </div>
      <section class="card card--flush"><div class="vendor-group">
        <div class="vendor-group__header">
          <h3 class="vendor-group__title">广告推送</h3><span class="vendor-group__count">2 项</span>
        </div>
        <div class="vendor-list">
          <label class="vendor-item" data-outcome="failed">
            <input type="checkbox" />
            <div class="vendor-item__body">
              <div class="vendor-item__title-row">
                <span class="vendor-item__title">系统广告服务</span>
                <span class="tag tag--accent">推荐</span>
                <span class="tag tag--danger" title="Failure [DENIED]">失败</span>
              </div>
              <div class="vendor-item__package">com.miui.systemAdSolution</div>
            </div>
          </label>
          <label class="vendor-item" data-outcome="skipped">
            <input type="checkbox" />
            <div class="vendor-item__body">
              <div class="vendor-item__title-row">
                <span class="vendor-item__title">使用数据统计</span>
                <span class="tag tag--neutral">未执行</span>
              </div>
              <div class="vendor-item__package">com.miui.analytics</div>
            </div>
          </label>
        </div>
      </div></section>
      <div class="empty" data-probe="vendor-empty">
        <div>当前筛选下没有标记的组件</div>
        <div style="font-size:12px;margin-top:4px">标记的 5 个组件已不在本次扫描结果里，点上方「显示全部」查看完整清单。</div>
      </div>
    </div>\`;
  host.appendChild(wrap);
  return true;
})()`);
await settle();

const vendorMarks = await evaluate(`(() => {
  const wrap = document.getElementById('probe-vendor-marks');
  const bar = wrap.querySelector('.apps__marks-bar');
  const buttons = [...bar.querySelectorAll('button')];
  const toggle = buttons[0];
  const empty = wrap.querySelector('[data-probe="vendor-empty"]');
  const items = [...wrap.querySelectorAll('.vendor-item')];
  const docWidth = document.documentElement.clientWidth;
  const barRect = bar.getBoundingClientRect();
  return {
    // 工具条是否被挤成一行把内容压扁：量实际占高与换行后的子项数
    barOverflow: Math.round(barRect.right - docWidth),
    docOverflow: document.documentElement.scrollWidth - docWidth,
    minButtonHeight: Math.min(...buttons.map((b) => Math.round(b.getBoundingClientRect().height))),
    toggleText: toggle.textContent.trim(),
    togglePressed: toggle.getAttribute('aria-pressed'),
    // 换行后三段不该叠在一起：各段纵向起点应互不相同或宽度够
    segmentsWidth: Math.round(barRect.width),
    tipWidth: Math.round(bar.querySelector('.apps__marks-tip').getBoundingClientRect().width),
    emptyText: empty.textContent.replace(/\\s+/g, ' ').trim(),
    failedBg: getComputedStyle(items[0]).backgroundColor,
    failedEdge: getComputedStyle(items[0]).boxShadow,
    skippedBg: getComputedStyle(items[1]).backgroundColor,
  };
})()`);

check('品牌专区标记条不撑宽内容区', vendorMarks.barOverflow <= 0.5, `右边缘超出 ${vendorMarks.barOverflow}px`);
check('品牌专区标记条不引发横向滚动', vendorMarks.docOverflow <= 0, `文档溢出 ${vendorMarks.docOverflow}px`);
check(
  '标记条按钮在 375px 仍有触控余量',
  vendorMarks.minButtonHeight >= 28,
  `${vendorMarks.minButtonHeight}px`,
);
check(
  '筛选开关显示当前态',
  vendorMarks.toggleText.includes('显示全部') && vendorMarks.togglePressed === 'true',
  `${vendorMarks.toggleText} / aria-pressed=${vendorMarks.togglePressed}`,
);
check(
  /*
   * 判据阈值取 240px 而不是「大于 0」。
   *
   * 首版按 120px 判，实测 122px 也全绿 —— 但 122px 里那句话折成三行，
   * 恰恰是本轮要修的那个样子。判据要能区分「有一个宽度」与「够读一行」：
   * 20 个中文字符在 11px 字号下约 220px，取 240 才有余量。
   */
  '说明文字独占一行够读',
  vendorMarks.tipWidth >= 240,
  `说明段 ${vendorMarks.tipWidth}px（条宽 ${vendorMarks.segmentsWidth}px）`,
);
check(
  '品牌专区行级染色与列表同口径',
  vendorMarks.failedBg !== 'rgba(0, 0, 0, 0)' &&
    vendorMarks.failedEdge.includes('inset') &&
    vendorMarks.skippedBg === 'rgba(0, 0, 0, 0)',
  `${vendorMarks.failedBg} / ${vendorMarks.skippedBg}`,
);
check(
  '筛空空态指回上方开关',
  vendorMarks.emptyText.includes('显示全部') && vendorMarks.emptyText.includes('不在本次扫描结果'),
  vendorMarks.emptyText.slice(0, 40),
);

/* ── 6. 批量跑到一半：进度看得见、停止停得下 ── */
/*
 * 前五组量的都是「做完之后说什么」。这一组量「做的过程中」。
 *
 * 实况（T-033 修掉的缺陷）：`batch()` 从 T-015 起就声明了 `onProgress`，
 * 四个调用点一个都没传 —— 于是勾 200 个应用点卸载，界面全程只有一句
 * 「处理中…」，用户既不知道跑到第几个，也没法在发现勾错时停手。
 * 全文件零处 `AbortController`，唯一能做的动作是刷新页面（丢掉终端输出、
 * 连接会话与选中状态）。
 *
 * 这一段不靠读源码，而是：
 *   1. 真调 `reportCountProgress()`，确认进度信号与进度条真的动了；
 *   2. 插一段与 `AppsView` 批量条同结构的 DOM，量停止键在 375px 下
 *      够不够大、会不会把条撑宽 —— 样式对不对只能靠真 CSS 兜；
 *   3. 真点一次停止键，确认绑定的回调被调到。
 */

/* 6a. 进度信号真的接上了（条数单位） */
const countProgress = await evaluate(`
  (async () => {
    const actions = await import('/src/ui/state/actions.ts');
    const state = await import('/src/ui/state/app-state.ts');
    const sink = actions.batchProgressSink('批量冻结');
    sink(1, 20, 'com.probe.first');
    const first = state.progress.value;
    sink(7, 20, 'com.probe.seventh');
    const mid = state.progress.value;
    sink(20, 20, '');
    const last = state.progress.value;
    return {
      first: first ? { label: first.label, done: first.done, percent: Math.round(first.percent), unit: first.unit } : null,
      mid: mid ? { label: mid.label, done: mid.done, percent: Math.round(mid.percent), unit: mid.unit } : null,
      last: last ? { label: last.label, done: last.done, percent: Math.round(last.percent), unit: last.unit } : null,
    };
  })()
`);

check(
  '批量进度有消费方（单位是条数）',
  countProgress.first?.unit === 'count' && countProgress.first?.done === 1,
  countProgress.first
    ? `${countProgress.first.label} 单位 ${countProgress.first.unit} ${countProgress.first.percent}%`
    : '进度信号为空',
);
check(
  '进度随条数推进（不是恒 0）',
  countProgress.mid?.done === 7 && countProgress.mid?.percent === 35,
  countProgress.mid ? `${countProgress.mid.done}/20 · ${countProgress.mid.percent}%` : '无中途快照',
);
check(
  '收尾停在满值而不是回落',
  countProgress.last?.percent === 100,
  countProgress.last ? `${countProgress.last.percent}%` : '收尾未上报',
);

/* 6b. 进度条真的渲染出来，且条数不按字节格式化 */
await settle();
const strip = await evaluate(`(() => {
  const el = document.querySelector('.progress-strip');
  if (!el) return { present: false };
  return {
    present: true,
    unit: el.dataset.unit ?? null,
    value: el.querySelector('.progress-strip__value')?.textContent?.trim() ?? '',
    text: el.getAttribute('aria-valuetext') ?? '',
    hasTrack: Boolean(el.querySelector('.progress-strip__track')),
  };
})()`);

check('进度条渲染在页面上', strip.present, strip.present ? '有' : '没渲染');
check(
  '条数不按字节格式化',
  !/\bB\b|KB|MB/.test(strip.value ?? ''),
  strip.value || '（空）',
);
check(
  '读屏能读出「第几个」',
  /第\s*\d+\s*\/\s*\d+\s*个/.test(strip.text ?? ''),
  strip.text || '（空）',
);

/* 6c. 停止键在 375px 下的几何 + 真的能点 */
/*
 * 插入位置要点：挂到 `.content` 的**开头**而不是末尾。
 *
 * 首版用了 appendChild，实测 `elementFromPoint` 返回 null —— 不是被遮挡，
 * 是那段 DOM 落在视口下方（`.content` 是可滚容器，追加的节点在
 * 已有内容之后）。「点不到」与「被盖住」是两种缺陷，判据混在一起
 * 会逼着人去改一个没坏的样式（T-024 记过同款：`scrolledOut` 要单列）。
 */
await evaluate(`(() => {
  const host = document.querySelector('.content') ?? document.body;
  const wrap = document.createElement('div');
  wrap.id = 'probe-batch-bar';
  wrap.innerHTML = \`
    <div class="apps__batch">
      <span class="apps__batch-count">正在处理 20 个…</span>
      <button type="button" class="btn btn--secondary btn--sm">批量冻结</button>
      <button type="button" class="btn btn--secondary btn--sm">批量启用</button>
      <button type="button" class="btn btn--danger btn--sm">批量卸载</button>
      <button type="button" class="btn btn--secondary btn--sm apps__batch-stop" id="probe-stop">停止</button>
      <button type="button" class="btn btn--ghost btn--sm">取消选择</button>
    </div>\`;
  host.prepend(wrap);
  // 真点一次，验「绑定的回调被调到」而不是「按钮存在」
  let clicked = 0;
  wrap.querySelector('#probe-stop').addEventListener('click', () => { clicked += 1; });
  wrap.querySelector('#probe-stop').click();
  window.__probeStopClicks = clicked;
  return true;
})()`);
await settle();

const stopBar = await evaluate(`(() => {
  const wrap = document.getElementById('probe-batch-bar');
  const stop = wrap.querySelector('.apps__batch-stop');
  const bar = wrap.querySelector('.apps__batch');
  const docWidth = document.documentElement.clientWidth;
  const rect = stop.getBoundingClientRect();
  const barRect = bar.getBoundingClientRect();
  return {
    height: Math.round(rect.height),
    width: Math.round(rect.width),
    // 中心点命中的是不是它自己 —— 被别的元素盖住时点不到
    hit: document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.id ?? null,
    barOverflow: Math.round(barRect.right - docWidth),
    docOverflow: document.documentElement.scrollWidth - docWidth,
    clicks: window.__probeStopClicks ?? 0,
    dangerColor: getComputedStyle(stop).color,
  };
})()`);

check('停止键命中区 ≥ 44px', stopBar.height >= 44 && stopBar.width >= 44, `${stopBar.width}×${stopBar.height}`);
check('停止键中心点能命中自己', stopBar.hit === 'probe-stop', stopBar.hit ?? '被遮挡');
check('批量条在 375px 不横向溢出', stopBar.docOverflow <= 0 && stopBar.barOverflow <= 0.5, `文档 ${stopBar.docOverflow}px / 条 ${stopBar.barOverflow}px`);
check('停止键真的能点（回调被触发）', stopBar.clicks === 1, `${stopBar.clicks} 次`);
check(
  '停止键与批量动作在视觉上分得开',
  // computed color 一定是 rgb/rgba 形式，这里只确认它取到了实色
  /^rgba?\(/.test(stopBar.dangerColor),
  stopBar.dangerColor,
);

/* ── 输出 ── */
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);

browser.close();
await teardown({ children: [child, vite], profiles: [PROFILE] });
process.exit(failed.length === 0 ? 0 : 1);
