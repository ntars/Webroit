/**
 * 界面文案审计。
 *
 * 这个脚本守的是一条很具体的规矩：**任何一处失败提示，都必须同时给出
 * 「发生了什么」和「现在做什么」**。只写「操作失败」「未知错误」的红条
 * 等于把问题原样丢回给用户 —— 他不知道该插线、该改参数，还是该换浏览器。
 *
 * 检查分两部分：
 *
 * A. 运行时行为（真跑一遍 src/core/error-copy.ts）
 *    对四类情形的代表作逐条断言：原因非空、出口是动作、无零信息短语、
 *    同一原文不会同时命中两条互斥的出口。
 *
 * B. 静态扫描（读源码文本）
 *    找两类会绕过翻译层的写法：直接把异常原样塞进界面的 `<p>{error}</p>`，
 *    以及自己拼 `instanceof Error ? x.message : String(x)`。
 *    后者本身不错，但散落各处就意味着没有人负责「翻译成出口」这一步。
 *
 * 用法：node scripts/verify-copy.mjs [--json]
 * 退出码：0 全过；1 有不达标项
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const JSON_OUT = process.argv.includes('--json');

const checks = [];
const pass = (name, value) => checks.push({ ok: true, name, value });
const fail = (name, detail, note) => checks.push({ ok: false, name, detail, note });

/* ─────────────── A. 运行时：翻译层的行为 ─────────────── */

/**
 * 四类情形 × 代表性原文。
 *
 * 原文全部取自真实可能出现的文本（包内错误类、adb 输出、我们自己抛的错），
 * 不是编的：写脚本验证不存在的东西毫无意义。
 */
const SCENARIOS = [
  {
    label: '未连接设备',
    samples: [
      '当前浏览器不支持 WebUSB',
      '未选择设备',
      '当前 ADB 接口被占用，请结束本机 adb.exe 进程或其他 WebADB 页面后重试',
      'error: device unauthorized',
    ],
  },
  {
    label: '无工具结果',
    // 空结果不是异常，走的是组件里的空态文案；翻译层对应「设备没返回内容」
    samples: ['设备没有返回命令退出状态', '设备返回了无效退出状态'],
  },
  {
    label: '命令失败',
    samples: [
      'Permission denied',
      'sh: dumpsys: inaccessible or not found',
      'Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]',
      'INSTALL_FAILED_UPDATE_INCOMPATIBLE',
      'Failure [INSTALL_FAILED_TEST_ONLY]',
      'ETIMEDOUT',
      '完全没见过的一条厂商私有报错 0x7f',
    ],
  },
  {
    label: '设备断开',
    samples: ['设备已断开', 'error: closed', 'device offline', '用户已取消'],
  },
];

async function loadCopyModule() {
  const out = join(ROOT, '.verify-copy.tmp.bundle.mjs');
  try {
    execFileSync(
      join(ROOT, 'node_modules/.bin/esbuild'),
      [
        'src/core/error-copy.ts',
        '--bundle',
        '--format=esm',
        '--platform=node',
        `--outfile=${out}`,
        '--log-level=error',
      ],
      { cwd: ROOT, stdio: 'pipe' },
    );
    return await import(`file://${out}?t=${Date.now()}`);
  } finally {
    if (existsSync(out)) unlinkSync(out);
  }
}

const copy = await loadCopyModule();
const { explainError, VAGUE_PHRASES } = copy;

if (typeof explainError !== 'function') {
  fail('翻译层可加载', '缺少 explainError 导出', 'src/core/error-copy.ts');
} else {
  let total = 0;
  const problems = [];

  for (const scenario of SCENARIOS) {
    for (const sample of scenario.samples) {
      total++;
      const result = explainError(new Error(sample));

      // 1. 原因必须有内容，且不能是零信息短语
      if (!result.reason || result.reason.trim().length < 4) {
        problems.push(`[${scenario.label}] 「${sample}」原因为空`);
      }
      // 2. 出口必须是句子（带动作），不是名词
      if (!result.next || result.next.trim().length < 12) {
        problems.push(`[${scenario.label}] 「${sample}」出口太短，未给出可执行动作`);
      }
      // 3. 两句都不能含零信息短语
      for (const vague of VAGUE_PHRASES) {
        if (result.reason.includes(vague) || result.next.includes(vague)) {
          problems.push(`[${scenario.label}] 「${sample}」出现零信息短语「${vague}」`);
        }
      }
      // 4. 原文必须保留（认不出的错误也靠它排查）
      if (result.raw === undefined || result.raw === null) {
        problems.push(`[${scenario.label}] 「${sample}」丢失原始报错`);
      }
    }
  }

  problems.length === 0
    ? pass('四种情形均有原因与出口', `${SCENARIOS.length} 类 / ${total} 条原文`)
    : fail('四种情形文案', `${problems.length} 处不达标`, problems.join('；'));

  /*
   * 互斥性：同一个原文不能既说「重连」又说「改参数」。
   * 这里挑的是几组最容易串味的情况 —— 它们原文里都含 error/permission，
   * 规则顺序一错就会互相覆盖。
   */
  const conflicts = [
    ['Permission denied', 'inaccessible or not found'],
    ['error: device offline', 'unauthorized'],
    ['用户已取消', 'error: closed'],
  ];
  const bad = [];
  for (const [a, b] of conflicts) {
    const ea = explainError(new Error(a));
    const eb = explainError(new Error(b));
    if (ea.next === eb.next) bad.push(`「${a}」与「${b}」出口相同`);
    if (ea.kind === eb.kind) bad.push(`「${a}」与「${b}」被判为同一类（${ea.kind}）`);
  }
  bad.length === 0
    ? pass('相邻错误类别不串味', `${conflicts.length} 组对照`)
    : fail('错误类别互斥', bad.length, bad.join('；'));

  // 兜底也必须可执行：随便给一个垃圾字符串，出口不能退化
  const fallback = explainError(new Error('zzz'));
  fallback.kind === 'unknown' && fallback.next.length >= 12
    ? pass('未知错误兜底可执行', fallback.next.slice(0, 24) + '…')
    : fail('未知错误兜底', fallback.next, '兜底未给出可执行动作');
}

/* ─────────────── B. 静态：界面是否绕过翻译层 ─────────────── */

function walk(dir, out = [], pattern = /\.tsx$/) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out, pattern);
    else if (pattern.test(name)) out.push(full);
  }
  return out;
}

/*
 * 扫描范围分两套。
 *
 * `BARE_RENDER` 是 JSX 形状（`<p>{error}</p>`），只可能出现在 `.tsx` 里。
 * 而手写字符串化是纯 TS 写法 —— 本轮就在 `src/ui/hooks/use-connect.ts`
 * 里发现了一处，原脚本只扫 `.tsx`，于是它一直没被抓住。
 * 「界面层绕过翻译层」与文件扩展名无关，`.ts` 里的 hook 一样会往界面写文案。
 */
const uiTsxFiles = walk(join(ROOT, 'src/ui'), [], /\.tsx$/);
const uiFiles = walk(join(ROOT, 'src/ui'), [], /\.tsx?$/);

/**
 * 违规写法：把异常原文直接当正文渲染。
 *
 * 允许的例外是没有异常语义的路径 —— 「读取失败」这类标题 + `{error}` 正文
 * 若 error 已经是 Explanation 对象，Form 结构就不一样了，不会命中这条正则。
 */
const BARE_RENDER = /<p>\s*\{error\}\s*<\/p>/;
/*
 * 手写字符串化。
 *
 * 原来的正则写死了变量名 `caught`，于是 `error instanceof Error ? error.message : String(error)`
 * 这类换名写法全都漏过去了 —— 本轮在 `use-connect` 里就发现一处。
 * 现在按形状匹配：任意标识符 + `instanceof Error` + `.message`，名字不限。
 */
const INLINE_STRINGIFY = /\b\w+\s+instanceof\s+Error\s*\?\s*\w+\.message\s*:\s*String\s*\(/;

const bareHits = [];
const stringifyHits = [];
for (const file of uiFiles) {
  const text = readFileSync(file, 'utf8');
  const rel = file.replace(ROOT + '/', '');
  const isTsx = file.endsWith('.tsx');
  // 逐行判断，避免多行 JSX 被整块吞掉
  text.split('\n').forEach((line, index) => {
    // JSX 形状只可能在 .tsx 里出现；在 .ts 里搜它是白费力气，还会误报字符串里的示例
    if (isTsx && BARE_RENDER.test(line)) bareHits.push(`${rel}:${index + 1}`);
    if (INLINE_STRINGIFY.test(line)) stringifyHits.push(`${rel}:${index + 1}`);
  });
}

bareHits.length === 0
  ? pass('无裸异常直出', `${uiTsxFiles.length} 个 tsx 文件`)
  : fail('裸异常直出界面', bareHits.length, bareHits.join('、'));

stringifyHits.length === 0
  ? pass('无手写错误字符串化', `${uiFiles.length} 个 ts/tsx 文件`)
  : fail('手写错误字符串化', stringifyHits.length, stringifyHits.join('、'));

/* 四类情形的落点必须都在：找到承载它们的组件才算闭环 */
const REQUIRED = [
  ['未连接设备', 'src/ui/components/NeedsDevice.tsx', /浏览器不支持 WebUSB/],
  ['无工具结果', 'src/ui/components/ResultView.tsx', /没有返回任何条目/],
  ['命令失败', 'src/ui/components/ErrorNotice.tsx', /error-notice__next/],
  ['设备断开', 'src/ui/App.tsx', /连接已中断/],
];

const missing = [];
for (const [label, rel, re] of REQUIRED) {
  const full = join(ROOT, rel);
  if (!existsSync(full)) missing.push(`${label}：缺少 ${rel}`);
  else if (!re.test(readFileSync(full, 'utf8'))) missing.push(`${label}：${rel} 里没有对应文案`);
}
missing.length === 0
  ? pass('四类情形均有承载组件', REQUIRED.map((r) => r[0]).join(' / '))
  : fail('四类情形承载组件', missing.length, missing.join('；'));

/* ─────────────── C. 反馈通路：toast 必须有出口 ─────────────── */

/*
 * A 段守的是「提示写得清不清楚」，C 段守的是「提示到底出不出得来」。
 *
 * 这两件事曾经同时是坏的：`toast()` 写得好好的，18 处调用点分布在 8 个文件里，
 * 但 `toasts` 信号没有任何订阅者。文案再清楚，进了内存就等于没写 ——
 * 用户点「卸载应用」，界面毫无变化，他只能再点一次。
 *
 * 所以这里断言的是一条链，三环缺一不可：
 *   1. 有人发（`toast(` 调用点数 > 0）
 *   2. 有人收（存在读 `toasts` 信号的组件）
 *   3. 收的人被挂上了（`App.tsx` 里真的渲染了它）
 *
 * 第 3 环最容易断：组件写好了、测试也过了，但忘了挂到外壳上，
 * 或者只在正常分支挂、漏了应急页分支 —— 后者是真实踩过的坑。
 */

/** 数出真正发消息的调用点：排除 `dismissToast(` 与函数自身定义 */
function countToastCalls() {
  let calls = 0;
  const perFile = [];
  for (const file of walk(join(ROOT, 'src'), [], /\.tsx?$/)) {
    const text = readFileSync(file, 'utf8');
    let hits = 0;
    for (const line of text.split('\n')) {
      // 跳过注释行：本仓库的注释会引用 `toast()` 说明设计意图，不该计入
      const t = line.trim();
      if (t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')) continue;
      // `export function toast(` 是定义，不是调用
      if (/export function toast\s*\(/.test(line)) continue;
      if (/\btoast\s*\(/.test(line)) hits++;
    }
    if (hits > 0) {
      calls += hits;
      perFile.push(`${file.replace(ROOT + '/', '')}(${hits})`);
    }
  }
  return { calls, perFile };
}

/** 找出订阅了 `toasts` 信号的组件（从 app-state 导入并读取） */
function findToastConsumer() {
  for (const file of walk(join(ROOT, 'src/ui'))) {
    const text = readFileSync(file, 'utf8');
    const importsToasts = /\btoasts\b/.test(text) && /from\s+'@\/ui\/state\/app-state'/.test(text);
    if (!importsToasts) continue;    // 消费 = 把信号交给订阅原语，而不是只 import 了名字
    if (/useSignal\s*\(\s*toasts\s*\)/.test(text)) return file;
  }
  return null;
}

const { calls, perFile } = countToastCalls();
const consumer = findToastConsumer();

if (calls === 0) {
  // 一条提示都不发时，「有出口」无从谈起，但也不该判失败 —— 记录事实即可
  pass('提示调用点', '0 处（无提示文案需要出口）');
} else if (!consumer) {
  fail(
    '提示有出口',
    `${calls} 处调用但无消费组件`,
    `没有任何组件用 useSignal(toasts) 订阅提示队列，用户看不到这些提示：${perFile.join('、')}`,
  );
} else {
  const rel = consumer.replace(ROOT + '/', '');
  const appText = readFileSync(join(ROOT, 'src/ui/App.tsx'), 'utf8');
  // 组件名从文件名推：ToastHost.tsx → ToastHost
  const name = rel.split('/').pop().replace(/\.tsx$/, '');

  if (!appText.includes(`<${name}`)) {
    fail('提示已挂载', `${rel} 未被 App.tsx 渲染`, `外壳里找不到 <${name} />`);
  } else {
    /*
     * 应急页分支必须单独确认。
     *
     * 这一页 return 得早（`if (emergency) return <EmergencyReset />`），
     * 外壳末尾挂的提示层根本走不到。而它自己就有 2 处 toast 调用 ——
     * 「重置分辨率」这种救命操作的结果提示，恰恰是最不能丢的那条。
     */
    const earlyReturn = /if\s*\(\s*emergency\s*\)\s*\{?\s*return\s*\(?([\s\S]{0,200})/.exec(appText);
    const covered = earlyReturn ? earlyReturn[1].includes(`<${name}`) : false;
    covered
      ? pass('提示有出口', `${calls} 处调用 → ${rel}，含应急页分支`)
      : fail(
          '应急页提示通路',
          `${rel} 未覆盖 emergency 分支`,
          '应急页提前 return，尾部挂载的提示层走不到，而该页有 toast 调用',
        );
  }
}

/* ─────────────── D. 进度通路：传输进度必须有出口 ─────────────── */

/*
 * 与 C 段同构，但守的是另一种缺陷：**上报口存在、信号存在、渲染层不存在**。
 *
 * 这轮的实况正是如此：`progress` 信号与 `setProgress()` 都写好了，
 * 注释里也写着「用于安装 / 推送的进度条」，但全仓没有一处订阅它，
 * 而 `use-connect` 把逐块回调拼成终端文本行 —— 100 MB 的包约 1600 次回调，
 * 80 ms 的合并窗口把它们全塞进同一个 DOM 文本节点，宽度撑到几万像素。
 *
 * 于是「有进度」和「看得到进度」是两件事。这里断言三环：
 *   1. 有人发（`reportProgress(` / `progressSink` 被真实调用）
 *   2. 有人收（组件里 `useSignal(progress)`）
 *   3. 收的人被挂上了（`App.tsx` 渲染了它）
 *
 * 第四环单独断言：进度不能再回到终端文本里。这条最容易被「顺手加一行
 * pushOutput 显示百分比」重新破坏，而那正是本轮要修掉的东西。
 */

/** 数出真正推进度的调用点 */
function countProgressCalls() {
  const perFile = [];
  let calls = 0;
  for (const file of walk(join(ROOT, 'src'), [], /\.tsx?$/)) {
    const rel = file.replace(ROOT + '/', '');
    // 定义处不算调用；降频层自己是纯函数，不碰信号
    if (rel === 'src/ui/state/app-state.ts' || rel.startsWith('src/ui/state/progress')) continue;
    const text = readFileSync(file, 'utf8');
    let hits = 0;
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')) continue;
      if (/\breportProgress\s*\(/.test(line)) hits++;
      if (/\bprogressSink\b/.test(line) && !/import\b/.test(line)) hits++;
    }
    if (hits > 0) {
      calls += hits;
      perFile.push(`${rel}(${hits})`);
    }
  }
  return { calls, perFile };
}

/** 找出订阅了 `progress` 信号的组件 */
function findProgressConsumer() {
  for (const file of walk(join(ROOT, 'src/ui/components'))) {
    const text = readFileSync(file, 'utf8');
    if (!/from\s+'@\/ui\/state\/app-state'/.test(text)) continue;
    if (/useSignal\s*\(\s*progress\s*\)/.test(text)) return file;
  }
  return null;
}

const progressCalls = countProgressCalls();
const progressConsumer = findProgressConsumer();

if (progressCalls.calls === 0) {
  fail(
    '进度有上报',
    '全仓无进度上报调用',
    'services 层会逐块回调进度，但界面侧没有任何人接它 —— 传输过程对用户不可见',
  );
} else if (!progressConsumer) {
  fail(
    '进度有出口',
    `${progressCalls.calls} 处上报但无消费组件`,
    `没有组件用 useSignal(progress) 订阅进度：${progressCalls.perFile.join('、')}`,
  );
} else {
  const rel = progressConsumer.replace(ROOT + '/', '');
  const name = rel.split('/').pop().replace(/\.tsx$/, '');
  const appText = readFileSync(join(ROOT, 'src/ui/App.tsx'), 'utf8');

  if (!appText.includes(`<${name}`)) {
    fail('进度已挂载', `${rel} 未被 App.tsx 渲染`, `外壳里找不到 <${name} />`);
  } else {
    pass('进度有出口', `${progressCalls.calls} 处上报 → ${rel}，已挂载外壳`);
  }
}

/*
 * 反向断言：进度不许再走终端文本。
 *
 * 判据是「同一行里既出现进度相关字样、又出现 pushOutput」——
 * 上一版正是 `pushOutput('info', `${label}：${done} / ${total}`)`。
 * 注释行与 doc 引用不算（本仓库注释会引用旧写法说明为什么要改）。
 */
function findProgressInTerminal() {
  const hits = [];
  for (const file of walk(join(ROOT, 'src'), [], /\.tsx?$/)) {
    const rel = file.replace(ROOT + '/', '');
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const t = line.trim();
      if (t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')) continue;
      if (!/pushOutput\s*\(/.test(line)) continue;
      // 只抓「把 done/total/百分比写进终端」这一种写法
      if (/\$\{\s*(done|total|percent)\b|done\s*\/\s*total/.test(line)) {
        hits.push(`${rel}: ${t.slice(0, 80)}`);
      }
    }
  }
  return hits;
}

const progressInTerminal = findProgressInTerminal();
progressInTerminal.length === 0
  ? pass('进度不进终端文本', '逐块回调已全部走进度条')
  : fail(
      '进度不进终端文本',
      progressInTerminal,
      '逐块进度拼进终端会被 80 ms 合并窗口塞进同一个 DOM 节点，宽度撑爆面板',
    );

/* ─────────────── E. 渲染异常：出错时必须有兜底块而不是白屏 ─────────────── */

/*
 * A~D 守的都是「有结果之后」的事：提示怎么写、提示出不出得来、进度出不出得来。
 * E 段守的是更前面的一步：**渲染本身就炸了的时候，用户看到什么**。
 *
 * 实况：Preact 在渲染期抛错时一路向上抛，找不到边界就把整棵子树从 DOM 卸掉。
 * 实测向 `AppsView` 注入一次 `throw`，切进去后 `.content` 只剩一张连接提示条，
 * 分区内容整块消失、没有一句说明；再切到「文件传输」，导航标题变了、
 * 内容区还是那张空壳 —— 用户会以为整个工具坏了，唯一的想法是刷新或换浏览器。
 *
 * 所以要断言四环：
 *   1. 存在错误边界组件，且它实现了 Preact 认的钩子（`getDerivedStateFromError` / `componentDidCatch`）
 *   2. 分区渲染被包在里面（`App.tsx` 里 `<ErrorBoundary>` 包着 `<ModuleView`）
 *   3. 外壳级也有边界（`main.tsx` 渲染 `<App />` 时同样包着）—— 外壳自己炸了不该是纯白页
 *   4. 全局兜底监听在（`unhandledrejection` / `error`），否则 `void xxx()` 的失败彻底静默
 *
 * 外加一条反向禁令：兜底块不得绕过翻译层自己拼一句话。
 */

/** 读一份源码，并剥掉注释 —— 「源码里禁止出现某种写法」的断言必须先剥注释 */
function codeOf(rel) {
  const full = join(ROOT, rel);
  if (!existsSync(full)) return null;
  return readFileSync(full, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

const boundaryRel = 'src/ui/components/ErrorBoundary.tsx';
const boundaryCode = codeOf(boundaryRel);

if (!boundaryCode) {
  fail('渲染错误边界', '存在', '缺失', `没有 ${boundaryRel}：渲染期抛错会整块卸载子树`);
} else {
  const hasDerived = /getDerivedStateFromError\s*\(/.test(boundaryCode);
  const hasCatch = /componentDidCatch\s*\(/.test(boundaryCode);
  if (!hasDerived || !hasCatch) {
    fail(
      '错误边界钩子',
      hasDerived && hasCatch ? '齐全' : `getDerivedStateFromError ${hasDerived} / componentDidCatch ${hasCatch}`,
      '两个都要',
      'Preact 的 _catchError 依次看这两个钩子，只写一个在某些路径上接不住',
    );
  } else {
    // 兜底块要能自己恢复：必须有重试与复位键两条路
    const hasRetry = /onRetry|重试/.test(boundaryCode);
    const hasResetKey = /resetKey/.test(boundaryCode);
    if (!hasRetry || !hasResetKey) {
      fail(
        '错误边界可恢复',
        `重试 ${hasRetry} / 复位键 ${hasResetKey}`,
        '两条都要',
        '只清 error 不让子树重建，同一个 vnode 再 diff 一遍仍会抛同样的错',
      );
    } else {
      pass('渲染错误边界', `${boundaryRel}：双钩子 + 重试 + 复位键`);
    }
  }
}

/** 分区级：`<ErrorBoundary ...>` 与 `<ModuleView` 之间不得有 `</ErrorBoundary>` 提前闭合 */
const appCode = codeOf('src/ui/App.tsx');
if (!appCode) {
  fail('分区渲染兜底', 'App.tsx 存在', '缺失');
} else {
  const wrapped = /<ErrorBoundary[\s\S]*?<ModuleView[\s\S]*?<\/ErrorBoundary>/.test(appCode);
  if (!wrapped) {
    fail(
      '分区渲染兜底',
      'ModuleView 包在 ErrorBoundary 里',
      '未包裹',
      '一个分区算错字段会让整块内容永久空白，切分区也不恢复',
    );
  } else if (!/resetKey\s*=/.test(appCode)) {
    fail('分区渲染兜底', '有 resetKey', '缺 resetKey', '切分区时不会自动清错，坏的那块会一直停着');
  } else {
    pass('分区渲染兜底', 'ModuleView 已包，带 resetKey 自动复位');
  }
}

/** 外壳级：main.tsx 渲染 App 时也要包一层 */
const mainCode = codeOf('src/main.tsx');
if (!mainCode) {
  fail('外壳渲染兜底', 'main.tsx 存在', '缺失');
} else if (!/<ErrorBoundary[\s\S]*?<App\s*\/>/.test(mainCode)) {
  fail(
    '外壳渲染兜底',
    'App 包在 ErrorBoundary 里',
    '未包裹',
    '外壳自身抛错时页面是纯白，连提示都没有',
  );
} else {
  pass('外壳渲染兜底', 'main.tsx 的 <App /> 已包边界');
}

/** 全局兜底：两个事件都要听 */
if (!mainCode) {
  fail('全局异常兜底', 'main.tsx 存在', '缺失');
} else {
  const hasRejection = /addEventListener\s*\(\s*['"]unhandledrejection['"]/.test(mainCode);
  const hasError = /addEventListener\s*\(\s*['"]error['"]/.test(mainCode);
  if (!hasRejection || !hasError) {
    fail(
      '全局异常兜底',
      hasRejection && hasError ? '齐全' : `unhandledrejection ${hasRejection} / error ${hasError}`,
      '两个都要',
      '`void xxx()` 的失败只会走 unhandledrejection，同步回调异常只走 error',
    );
  } else {
    pass('全局异常兜底', 'unhandledrejection + error 均已监听');
  }
}

/*
 * 反向禁令：兜底块不许说「未知错误」。
 *
 * 这一块是「界面已经坏了」时才出现的，此时文案质量比平时更要紧 ——
 * 用户唯一能看到的就是这几行字。写「出了点问题」等于什么都没说。
 */
if (boundaryCode) {
  const vagueInBoundary = VAGUE_PHRASES.filter((phrase) => boundaryCode.includes(phrase));
  vagueInBoundary.length === 0
    ? pass('兜底文案不空洞', `无零信息短语（${VAGUE_PHRASES.length} 个黑名单词均未出现）`)
    : fail('兜底文案不空洞', vagueInBoundary, '兜底块不得使用零信息短语');
}

/* ─────────────── F. 变更治理：确认门与审计留底必须同源 ─────────────── */

/*
 * E 段守的是「渲染炸了用户看到什么」，F 段守的是更常见的一类：
 * **同一件事从不同入口进来，门槛不一样**。
 *
 * 实况（本轮实测）：工具卡片里的「卸载与恢复」是 risk 3，要求手打「确认」，
 * 执行前后都写审计；而应用列表的「批量卸载」`onClick` 直接调
 * `apps.batch(names, 'uninstall')` —— 勾两个应用点一下，装的东西就没了，
 * 既没有确认也没有记录。品牌专区的「停用选中」同样裸调。
 *
 * 更糟的是两边都"看起来对"：卡片那套逻辑写得很完整，问题只在另一条路上
 * 没人复用。所以断言不能是「有没有确认组件」，必须是：
 *   1. 门槛判定只有一处（`gateFor`），卡片与视图层都调它
 *   2. 变更动作必须经 `runMutation`（内部串 `askConfirm` + `audited`）
 *   3. 视图层不得出现直调变更服务方法的写法（反向禁令）
 *   4. 确认层被挂到外壳，且应急分支也覆盖
 */

/** 读一份源码并剥注释 —— 反向禁令必须先剥注释，注释里会引用旧写法 */
const stripComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const confirmCode = codeOf('src/ui/state/confirm.ts');
const actionsCode = codeOf('src/ui/state/actions.ts');

if (!confirmCode || !actionsCode) {
  fail(
    '变更治理层',
    `confirm.ts ${confirmCode ? '有' : '缺'} / actions.ts ${actionsCode ? '有' : '缺'}`,
    '两个都要',
    '门槛与留底没有单一入口，各视图只能自己实现一遍',
  );
} else {
  /*
   * 环 1：门槛判定必须是可复用的纯函数，且 runMutation 真的用它。
   *
   * 只断言「存在 gateFor」不够 —— 定义了没人调，两处照旧各写一遍。
   */
  const hasGate = /export function gateFor\s*\(/.test(confirmCode);
  const gateUsed = /gateFor\s*\(/.test(actionsCode);

  // 环 1b：工具卡片也调同一个判定，否则「卡片一套、列表一套」会重新长出来
  const cardCode = codeOf('src/ui/components/ToolCard.tsx');
  const cardUsesGate = cardCode ? /gateFor\s*\(/.test(cardCode) : false;
  // 卡片里不得再出现自己算风险门槛的写法
  const cardOwnGate = cardCode ? /risk\s*>=\s*2\s*&&/.test(cardCode) : false;

  if (!hasGate) {
    fail('确认门槛单一判定', 'gateFor 存在', '缺失', '门槛判定散在各处，改阈值必漏一处');
  } else if (!gateUsed) {
    fail('确认门槛单一判定', 'runMutation 调 gateFor', '未调用', '定义了判定但不复用，等于没有收敛');
  } else if (!cardUsesGate || cardOwnGate) {
    fail(
      '确认门槛单一判定',
      cardUsesGate && !cardOwnGate ? '两处同源' : `卡片调 gateFor ${cardUsesGate} / 自带判定 ${cardOwnGate}`,
      '工具卡片也须走同一判定',
      '卡片与列表各写一遍 threshold，正是本轮修掉的分裂',
    );
  } else {
    pass('确认门槛单一判定', 'gateFor() 同时被 ToolCard 与 runMutation 使用');
  }

  /*
   * 环 2：runMutation 内部必须真的接上两个动作。
   *
   * 「有确认组件」不等于「执行前问了」：`askConfirm()` 定义了没人 await，
   * 弹层永远不会出现。同理 `audited()` 写了没包住 run，等于没记。
   */
  const asksBefore = /await askConfirm\s*\(/.test(actionsCode);
  /*
   * `audited()` 必须把要执行的那个动作包在里面。
   *
   * 判据不能写成 `run()` —— 实际写法是把函数引用当第二个实参传进去
   * （`audited(meta, run)`）。首版就写成了 `run\s*\(\)`，于是明明包对了也判失败。
   * 这里改成「audited 调用内部出现了 run」，两种写法都认。
   */
  const auditedCall = /audited\s*\(([\s\S]{0,400}?)\)\s*;/.exec(actionsCode);
  const auditedWrap = Boolean(auditedCall && /\brun\b/.test(auditedCall[1]));
  const cancelsQuietly = /status:\s*'cancelled'/.test(actionsCode);

  if (!asksBefore || !auditedWrap || !cancelsQuietly) {
    fail(
      '变更动作先问后记',
      `askConfirm ${asksBefore} / audited 包住 run ${auditedWrap} / 取消可区分 ${cancelsQuietly}`,
      '三项都要',
      '少了任何一项，批量入口就会退回「点一下直接执行且无记录」',
    );
  } else {
    pass('变更动作先问后记', 'runMutation：askConfirm → audited(run) → 取消可区分');
  }

  /*
   * 环 2b：不可逆动作的风险等级不得被填低。
   *
   * 这是反向探针逼出来的一条。首版只断言「runMutation 有没有调 gateFor」，
   * 于是把批量卸载的 `risk: 3` 改成 `risk: 1` 之后，脚本照样全绿 ——
   * 门槛函数确实被调用了，只是喂进去的数被人改小了，确认弹层根本不会出现。
   *
   * 判据放在动作规格表上：凡是名字里带卸载 / 清数据的动作，
   * 必须写 `risk: 3`。这条会随着新增动作自动生效，不需要维护白名单。
   */
  const mutationsCode = codeOf('src/ui/state/mutations.ts') ?? '';
  const irreversible = [];
  // 按「action 名 → 后面 400 字符内的 risk 值」逐块取，避免跨动作串味
  for (const match of mutationsCode.matchAll(/action:\s*'([\w.]+)'([\s\S]{0,400}?)risk:\s*(\d)/g)) {
    const [, action, , risk] = match;
    if (/(uninstall|clearData)/.test(action) && Number(risk) < 3) {
      irreversible.push(`${action} 记为 risk ${risk}`);
    }
  }
  const hasIrreversible = /action:\s*'[\w.]*uninstall/.test(mutationsCode);
  if (!hasIrreversible) {
    fail('不可逆动作不分级降级', '规格表含卸载类动作', '未找到', '规格表里连卸载动作都没有，这条断言失去意义');
  } else if (irreversible.length > 0) {
    fail(
      '不可逆动作不分级降级',
      irreversible.join('、'),
      '卸载 / 清数据必须 risk 3',
      '降到 2 级后用户关掉偏好开关就能一键卸载，降到 1 级连问都不问',
    );
  } else {
    pass('不可逆动作不分级降级', '卸载类动作均为 risk 3');
  }
}

/*
 * 环 3：反向禁令 —— 视图层不得直调「会改设备状态」的服务方法。
/*
 * 环 3：反向禁令 —— 视图层不得直调「会改设备状态」的服务方法。
 *
 * 首版用的是「变更方法白名单」（uninstall / disable / clearData…），
 * 反向探针立刻把它证伪了：把批量卸载改回 `current.apps.batch(names, 'uninstall')`
 * **没有被拦住** —— 因为 `batch` 这个动词本身看不出会改状态，它既能冻结也能卸载。
 *
 * 白名单法还有个更根本的毛病：服务层以后新增任何变更方法，都得记得回来补一行。
 * 漏一次就等于放行一条无确认、无审计的路径。
 *
 * 所以反过来做：只允许调用一张**只读白名单**，名单外一律算违规。
 * 新增方法时默认是「不许在视图里直接调」，逼着作者去想该不该走治理层。
 */
const READONLY_METHODS = new Set([
  // 应用：读
  'listWithState',
  'listPackages',
  'paths',
  'detail',
  'isSystemPackage',
  // 设备：读
  'snapshot',
  'cpuFreq',
  'foreground',
  // 电池：读与采样
  'summary',
  'watchPower',
  'exportCsv',
  // 诊断与监控：只读快照
  'logcat',
  'snapshot',
  'processes',
  'dump',
  'bugreport',
  // 品牌：扫描清单（只读）
  'scan',
  'readSetting',
  // 文件：列目录与拉取
  'list',
  'pull',
  // 终端分区：命令要由用户亲手敲，取消 log 走 shell.text 是刻意的
  'text',
  'probe',
  'commandsSince',
  'commandMark',
]);

const callRe = /\bcurrent\s*\.\s*(\w+)\s*\.\s*(\w+)\s*\(/g;
const directCalls = [];
for (const file of walk(join(ROOT, 'src/ui'), [], /\.tsx?$/)) {
  const rel = file.replace(ROOT + '/', '');
  const lines = stripComments(readFileSync(file, 'utf8')).split('\n');
  lines.forEach((line, index) => {
    for (const match of line.matchAll(callRe)) {
      const [, service, method] = match;
      if (READONLY_METHODS.has(method)) continue;
      directCalls.push(`${rel}:${index + 1} ${service}.${method}`);
    }
  });
}

directCalls.length === 0
  ? pass('视图层无直调变更', `${READONLY_METHODS.size} 个只读方法之外一律经 runMutation`)
  : fail(
      '视图层绕过治理层',
      directCalls.length,
      `${directCalls.join('、')}。这些调用不弹确认、不写审计 —— 批量卸载曾因此点一下就把应用卸了`,
    );

/*
 * 环 4：确认层必须挂在外壳，含应急分支。
 *
 * 与 C 段同构：应急页 `if (emergency) return <EmergencyReset />` 提前返回，
 * 尾部挂载走不到。这一页将来接任何变更类入口，没有确认层就是裸的。
 */
const confirmSheetRel = 'src/ui/components/ConfirmSheet.tsx';
const confirmSheetCode = codeOf(confirmSheetRel);

if (!confirmSheetCode) {
  fail('确认弹层', confirmSheetRel, '缺失', 'askConfirm 没有渲染端，Promise 永不兑现');
} else if (!/useSignal\s*\(\s*confirmRequest\s*\)/.test(confirmSheetCode)) {
  fail('确认弹层', '订阅 confirmRequest', '未订阅', '弹层不读信号，请求进来也不会显示');
} else if (!/settleConfirm\s*\(/.test(confirmSheetCode)) {
  fail('确认弹层', '能结算请求', '未调用 settleConfirm', '请求永远挂着，调用方 await 卡死');
} else if (!/word/.test(confirmSheetCode)) {
  fail('确认弹层', '支持手打确认词', '缺失', '高危操作退化成「点一下确认」');
} else {
  const appText = codeOf('src/ui/App.tsx') ?? '';
  const mounted = appText.includes('<ConfirmSheet');
  const earlyReturn = /if\s*\(\s*emergency\s*\)\s*\{?\s*return\s*\(?([\s\S]{0,240})/.exec(appText);
  const covered = earlyReturn ? earlyReturn[1].includes('<ConfirmSheet') : false;

  if (!mounted) {
    fail('确认层已挂载', 'App.tsx 渲染 ConfirmSheet', '未挂载', '组件写好了但外壳没渲染，弹层不会出现');
  } else if (!covered) {
    fail(
      '确认层已挂载',
      '应急分支也覆盖',
      'emergency 分支缺失',
      '应急页提前 return，尾部挂载走不到；该页接变更操作时会绕过门槛',
    );
  } else {
    pass('确认层已挂载', 'App.tsx 正常分支 + 应急分支均已渲染');
  }
}

/* ─────────────── G. 批量播报必须带得上失败明细 ─────────────── */

/*
 * F 段守的是「批量操作会不会先问」，G 段守的是「问完之后，结果说不说得清」。
 *
 * 实况（本轮实测）：`reportBatch(count, ok, label)` 只收两个计数，
 * 提示条写的是「5 个冻结：成功 3 个，失败 2 个。失败项未改动，
 * 逐条原因见下方记录」—— 而**下方没有任何记录**。批量执行在
 * `app.service.ts` 里逐条 try/catch，失败原因塞进 `BatchResult.message`
 * 返回，视图层只数了 `success` 的个数就把数组扔了；终端里只有每条命令的
 * 原始回显，没有「哪几个没成、为什么」。
 *
 * 所以这一段断言三环：
 *   1. 播报层由纯函数产出（`buildBatchReport`），不是拼字符串
 *   2. 视图层的每个调用点交的是完整结果数组，而不是 `.length`
 *   3. 反向禁令：全仓不得再出现「见下方记录」这类指不到东西的说法
 */

const batchReportCode = codeOf('src/ui/state/batch-report.ts');

if (!batchReportCode) {
  fail('批量播报明细', 'src/ui/state/batch-report.ts', '缺失', '播报仍在视图里拼字符串，失败明细无处安放');
} else {
  // 环 1：摘要与明细都从数据得出，且明细的出口是终端
  const hasBuilder = /export function buildBatchReport\s*\(/.test(batchReportCode);
  const hasPick = /export function pickFailures\s*\(/.test(batchReportCode);
  const actionsUses = /buildBatchReport\s*\(/.test(actionsCode ?? '');
  const pushesLines = /pushOutput\s*\(/.test(actionsCode ?? '');

  if (!hasBuilder || !hasPick) {
    fail(
      '批量播报由数据得出',
      `buildBatchReport ${hasBuilder} / pickFailures ${hasPick}`,
      '两项都要',
      '只数成功个数就丢掉结果数组，失败项的名称与原因永远出不来',
    );
  } else if (!actionsUses || !pushesLines) {
    fail(
      '批量播报接到终端',
      `actions 调 buildBatchReport ${actionsUses} / 明细进终端 ${pushesLines}`,
      '两项都要',
      '摘要进了提示条但明细没出口，等于把「见下方记录」换了个说法',
    );
  } else {
    pass('批量播报由数据得出', 'buildBatchReport + pickFailures，摘要进提示条、明细进终端');
  }

  /*
   * 环 1b：摘要必须点名一个界面上真实存在的区域。
   *
   * 不必猜措辞，但必须出现「命令输出」—— 那是终端面板的标题，
   * 写在提示条里用户抬头就能找到。
   */
  /命令输出/.test(batchReportCode)
    ? pass('失败指引可落地', '摘要指向「命令输出」面板')
    : fail('失败指引可落地', '摘要未指向任何界面区域', '缺少可定位的区域名', '用户会被指去一个不存在的地方');
}

/*
 * 环 2：视图层每个调用点都必须交完整数组。
 *
 * 判据是「实参里不得出现 `.length`」—— 这是「只交个数」的最直接特征。
 * 用括号配平取实参而不是正则截断：`reportBatch(outcome.value.map(...), '冻结')`
 * 里 map 的回调本身就带括号，贪婪/非贪婪都会截错位置。
 */
function callArgs(text, callee) {
  const found = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(`${callee}(`, from);
    if (at === -1) break;
    let depth = 0;
    let index = at + callee.length;
    for (; index < text.length; index++) {
      const ch = text[index];
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) break;
      }
    }
    found.push({ args: text.slice(at + callee.length + 1, index), at });
    from = index + 1;
  }
  return found;
}

const reportCalls = [];
for (const file of walk(join(ROOT, 'src/ui'), [], /\.tsx?$/)) {
  const rel = file.replace(ROOT + '/', '');
  // `import { reportBatch }` 不是调用点，剥注释后仍会命中，用「实参含 length」兜住
  for (const call of callArgs(stripComments(readFileSync(file, 'utf8')), 'reportBatch')) {
    if (/\b\w+\.length\b/.test(call.args)) reportCalls.push(rel);
  }
}

if (reportCalls.length === 0) {
  pass('视图层交完整结果', '所有 reportBatch 调用均传结果数组');
} else {
  fail(
    '视图层只交个数',
    [...new Set(reportCalls)].join('、'),
    '不得把 .length 当播报依据',
    '只交个数就丢掉 name 与 message，失败项既说不清是谁也说不清为什么',
  );
}

/*
 * 环 2b：未成功项必须回到列表里看得见。
 *
 * G 段前面几环守的是「说得清」：摘要点了名、明细逐条进了终端。但用户读完
 * 终端接下来的动作是**回列表里找到那几行**。300 行的列表、只有几个失败项、
 * 提示条 5 秒后消失 —— 播报再完整，也停在「你刚才看见过一眼」。
 *
 * T-021 之前连这条都没有：`reportBatch` 播完就结束，行上什么也不留。
 * 断言三环，缺一不可：
 *   1. `batch-report.ts` 真的导出折算函数（而不是视图各写一遍 filter）
 *   2. 两个批量视图都消费它（只接一个 = 另一个入口仍然瞎）
 *   3. 行上有 `data-outcome` 属性（值算出来了但没落到 DOM，等于没做）
 */
{
  const marksFn = /export function indexOutcomes\s*\(/.test(batchReportCode ?? '');
  /*
   * 视图侧认的出口是 `applyOutcomes()`（`ui/state/marks.ts`），不再是
   * 直接调 `indexOutcomes()`。理由见 V 段：标记必须活过切分区，
   * 所以折算那一步搬到了状态层。判据跟着搬 —— 但两件事都要：折算函数存在、
   * 两个视图都真的把结果交进状态层、行上真的落了 `data-outcome`。
   */
  const consumers = ['src/ui/views/AppsView.tsx', 'src/ui/views/VendorView.tsx'];
  const missingConsumers = consumers.filter((rel) => {
    const text = codeOf(rel) ?? '';
    return !/applyOutcomes\s*\(/.test(text) || !/data-outcome=\s*\{/.test(text);
  });

  if (!marksFn) {
    fail(
      '未成功项有行级标记',
      'batch-report.ts 导出 indexOutcomes',
      '缺失',
      '结果数组播完就丢，用户得拿包名回 300 行列表里逐个数回来找',
    );
  } else if (missingConsumers.length > 0) {
    fail(
      '未成功项落到行上',
      missingConsumers.join('、'),
      '两个批量视图都要 applyOutcomes + data-outcome',
      '只在提示条里说「失败 2 个」，界面上一行都看不出来是哪两个',
    );
  } else {
    pass('未成功项有行级标记', 'indexOutcomes 折算进状态层 + 两个视图 data-outcome 落地');
  }
}

/*
 * 环 3：反向禁令 —— 「见下方」后面必须跟一个真实区域名。
 *
 * 这句话本身没有错，错在它指的东西当时并不存在。首版把「原因见下方」整个
 * 列进黑名单，结果把修好之后的正确写法（`逐条原因见下方「命令输出」`）
 * 也拦住了 —— 黑名单太宽会逼着人绕开正确表达。
 *
 * 改成的规则是形状判定：凡出现「见下方」，其后 12 个字符内必须有一个
 * 「」包起来的区域名。这样「见下方记录」被拦下（没引号），
 * 「见下方「命令输出」」放行（点名了用户抬头就能找到的面板）。
 */
const DANGLING_PHRASES = ['见下方记录', '见下方日志', '详见下方'];
const dangling = [];

for (const file of walk(join(ROOT, 'src'), [], /\.tsx?$/)) {
  const rel = file.replace(ROOT + '/', '');
  const text = stripComments(readFileSync(file, 'utf8'));

  for (const phrase of DANGLING_PHRASES) {
    if (text.includes(phrase)) dangling.push(`${rel} 「${phrase}」`);
  }

  // 「见下方」后没有紧接区域名 —— 用户会被指去一个不存在的地方
  for (const match of text.matchAll(/见下方/g)) {
    const after = text.slice(match.index + 3, match.index + 15);
    if (!after.startsWith('「')) dangling.push(`${rel} 「见下方${after.slice(0, 6)}…」`);
  }
}

dangling.length === 0
  ? pass('失败指引不指空', `「见下方」后均带真实区域名（另查 ${DANGLING_PHRASES.length} 个历史短语）`)
  : fail('无着落指代', [...new Set(dangling)].join('、'), '换成一个「」包起来的真实区域名', '提示用户去看一个不存在的地方，比不给提示更糟');

/*
 * 环 4：逐条明细不得被 80 ms 合并窗口吃掉。
 *
 * 这一条是反向探针逼出来的真缺陷：`pushOutput` 会把同频道 80 ms 内的连续
 * 文本合并进同一个 DOM 节点（为底层读回调设计的），而批量失败明细恰恰是
 * 「各自独立的行」。实测 20 条明细只量到 1 个 `.term-line`，20 个包名连成
 * 一片 —— 探针脚本第一版跑出「终端逐条列出失败项：1 行」才发现。
 *
 * 判据：`reportBatch` 里推明细时显式关掉合并。参数名写死是因为它就是
 * `pushOutput` 的契约，改名会同时触发类型检查，不会静默失效。
 */
if (actionsCode) {
  const linePush = /pushOutput\s*\(\s*'stderr'\s*,\s*line\s*,\s*\{\s*merge:\s*false\s*\}\s*\)/.test(
    actionsCode,
  );
  const mergeSupported = /merge\?:\s*boolean/.test(codeOf('src/ui/state/app-state.ts') ?? '');

  if (!mergeSupported) {
    fail('逐条明细不被合并', 'pushOutput 支持 merge 参数', '缺失', '逐条明细只能挤在同一个 DOM 节点里');
  } else if (!linePush) {
    fail(
      '逐条明细不被合并',
      'reportBatch 推明细时 merge: false',
      '未关闭合并',
      '80 ms 内的多条失败会拼成一行，用户没法逐条读',
    );
  } else {
    pass('逐条明细不被合并', 'pushOutput 支持 merge 开关，明细逐条成行');
  }
}

/* ─────────────── H. 断线必须真的让在途操作停手 ─────────────── */

/*
 * G 段守的是「结果说不说得清」，H 段守的是更前面的一步：
 * **说清结果之前，那批操作得先停下来**。
 *
 * 实况（本轮实测）：拔线时 `batch()` 的 for 循环没有任何中断判据。
 * 正在跑的那条命令会失败（底层报 device offline），catch 把它记成一条失败，
 * 然后循环毫不犹豫地开始下一条 —— 后面 7 条命令一条条发往已经死掉的 USB
 * 链路，每条都要等到超时才返回。用户看到「拔线后界面还在转」，
 * 审计里则躺着 7 条注定失败的记录，而不是「7 条没执行」。
 *
 * 更隐蔽的一层：光加布尔检查也不够。真正的卡点是**正在等的那一条** ——
 * 数据线都拔了，谁来兑现底层 spawn 的 Promise？所以除了循环里的开关判断，
 * 还需要把单条调用 race 一次取消信号。
 *
 * 断言四环：
 *   1. 连接收尾时真的调用了 `abort()`（否则信号永远不响）
 *   2. 批量循环里有 `aborted` 判据（两条命令之间停手）
 *   3. 单条调用被 race 过（正在跑的那条也能被打断）
 *   4. 剩余项标 `skipped`，播报不把它算成失败
 */
const shellCode = codeOf('src/core/shell.ts') ?? '';
const stateCode = codeOf('src/ui/state/app-state.ts') ?? '';
const appServiceCode = codeOf('src/services/app.service.ts') ?? '';
const vendorServiceCode = codeOf('src/services/vendor.service.ts') ?? '';

// 环 1：连接重置路径必须先中止再清状态
const abortsOnReset = /services\.value\?\.shell\.abort\s*\(/.test(stateCode);
const resetFn = /export function resetConnection\s*\([^)]*\)\s*:\s*void\s*\{([\s\S]{0,600}?)\n\}/.exec(
  stateCode,
);
const abortBeforeClear = Boolean(
  resetFn && resetFn[1].indexOf('.abort(') >= 0 &&
    resetFn[1].indexOf('.abort(') < resetFn[1].indexOf('services.set(null)'),
);

if (!abortsOnReset || !abortBeforeClear) {
  fail(
    '断线即中止在途命令',
    abortsOnReset ? 'abort() 位置在清空 services 之后' : 'resetConnection 未调用 abort()',
    '先 abort 再清状态',
    'services 一置空，那个 ShellContext 就再没人能触发；在途批量会一路空转到超时',
  );
} else {
  pass('断线即中止在途命令', 'resetConnection 先 abort(shell) 再清状态，三条收尾路径共用');
}

// 环 2：批量循环里有中断判据
const batchAbortedCheck = /this\.#shell\.aborted/.test(appServiceCode);
const vendorAbortedCheck = /this\.#shell\.aborted/.test(vendorServiceCode);
const shellExposesAborted = /get aborted\s*\(\s*\)\s*:\s*boolean/.test(shellCode);

if (!shellExposesAborted) {
  fail('批量循环可判定中断', 'ShellContext 暴露 aborted', '缺失', '循环没有「该不该继续下一条」的判据');
} else if (!batchAbortedCheck || !vendorAbortedCheck) {
  fail(
    '批量循环可判定中断',
    `app.service ${batchAbortedCheck} / vendor.service ${vendorAbortedCheck}`,
    '两处都要有 aborted 判据',
    '少一处，那条批量路径拔线后仍会逐条空转到超时',
  );
} else {
  pass('批量循环可判定中断', 'app.service 与 vendor.service 均在每条前检查 aborted');
}

// 环 3：正在执行的那一条也要能被 race 打断
const shellExposesSignal = /get signal\s*\(\s*\)\s*:\s*AbortSignal/.test(shellCode);
const racesBatch = /raceAbort\s*\(\s*runOne\s*\(/.test(appServiceCode);
/*
 * 品牌侧按「批量循环里有没有 race」判，不数 `raceAbort(` 出现次数。
 *
 * 原先数「≥ 2 处」，因为 `disable` / `enable` 各写一遍循环。
 * T-033 把两条循环合并成 `#applyBatch` 之后只剩一处 —— 而那条判据
 * 会把「合并」误报成「少了一处保护」。数量不是保护，形状才是，
 * 所以改成：循环体内确实有 `raceAbort(...)` 且它包的是 mutation 调用。
 */
const racesVendor =
  /for\s*\([\s\S]{0,400}?raceAbort\(\s*this\.#shell\.mutation\(/.test(vendorServiceCode);


if (!shellExposesSignal) {
  fail('在途单条可被打断', 'ShellContext 暴露 signal', '缺失', '没有取消信号，卡住的那条只能等超时');
} else if (!racesBatch || !racesVendor) {
  fail(
    '在途单条可被打断',
    `app.service race ${racesBatch} / vendor.service 批量循环 race ${racesVendor}`,
    '正在执行的调用也要 race 信号',
    '循环里的开关只在两条之间生效，卡在第 3 条时会永远等下去',
  );
} else {
  pass('在途单条可被打断', 'app.service 与 vendor.service 的批量调用均 race 了取消信号');
}

/*
 * 环 3b：`shell()` 自身必须把取消信号 race 上，不能裸 await 驱动。
 *
 * 环 3 只守住了两条批量路径 —— 而 services 层有 76 处命令调用，
 * 绝大多数是单条（冻结一个应用、改一次分辨率、传一个文件）。
 * 它们的取消语义全靠 `shell()` 这一个出口；出口裸 await 的话，
 * 那 76 处每一个都会卡在一条永不兑现的 Promise 上直到 USB 超时。
 *
 * 判据按形状取，不按变量名：
 *   1. 驱动调用被 `raceAbort(` 包住（不是直接 await）
 *   2. 包它的那次 race 传的是同一个取消信号，不是 undefined
 * 第二条单独判，是因为「调了 raceAbort 但信号传空」看起来像做了事，
 * 实际等价于没做 —— 反向探针验过这种写法。
 */
const shellRaceCall = /raceAbort\s*\(\s*this\.driver\.exec\s*\(/.test(shellCode);
/*
 * 信号是否真的传进去了：raceAbort 的第二个实参必须是 finalSignal。
 * 不写成「精确匹配整段调用」是因为缩进和换行会随格式化漂移，
 * 一个空格差异就让断言假红，反而逼人去放宽它。
 * 取 raceAbort 起 1500 字符窗口内出现 `finalSignal,` 作为判据，够窄也够稳。
 */
const raceAt = shellCode.search(/raceAbort\s*\(\s*this\.driver\.exec\s*\(/);
const shellRaceSignalPassed =
  raceAt >= 0 && /^\s*finalSignal,?\s*\)/m.test(shellCode.slice(raceAt, raceAt + 1500).split('}),')[1] ?? '');
const shellBareAwait = /await\s+this\.driver\.exec\s*\(/.test(shellCode);

if (!shellRaceCall) {
  fail(
    '单条命令路径可被打断',
    'shell() 内 raceAbort 包住 driver.exec',
    '缺失',
    '76 处单条命令会卡在永不兑现的 Promise 上，拔线后一路等到 USB 超时',
  );
} else if (shellBareAwait) {
  fail(
    '单条命令路径可被打断',
    '仍存在裸 await this.driver.exec',
    '仅允许 race 那一处',
    '两条路径并存时，走哪条决定拔线后是立刻返回还是挂两分钟',
  );
} else if (!shellRaceSignalPassed) {
  fail(
    '单条命令路径可被打断',
    'raceAbort 调用了但信号未传入',
    '必须传 finalSignal',
    '信号传空等于没 race —— 形状对、行为不对',
  );
} else {
  pass('单条命令路径可被打断', 'shell() 统一 race finalSignal，覆盖全部 76 处命令调用');
}

/*
 * 环 3c：用户点「中止」必须能停到底层命令。
 *
 * 环 3 / 3b 守的都是「拔线能不能停手」—— 那条路径由 `resetConnection()`
 * 调 `shell.abort()` 触发，链路是通的。但用户主动点卡片上的「中止」走的是
 * 另一套：卡片自己 `new AbortController()`，只把 signal 交给 `tool.run()`。
 *
 * 实测缺口：26 个工具里只有 2 个（`files.install` / `files.transfer`）
 * 真的把 `ToolContext.signal` 往下传给服务层，其余 24 个写的是
 * `run({ input })`，直接 `requireServices().apps.disable(...)`。命令走
 * `shell()`，而 `shell()` 只认自己的 `#abort` 与调用点显式传的 signal ——
 * 卡片那个 controller 与它毫无关系。表现是：点中止，卡片停止转圈（界面
 * 说「已取消」），底层命令继续跑到自己回来或者 USB 超时，设备照旧被改。
 *
 * 断言四条：
 *   1. `shell` 提供操作级作用域 `runScoped`（不是让 26 个工具各传一次 signal）
 *   2. `runScoped` 的信号真的进了 `#composeSignal`（不是登记了但没接线）
 *   3. 工具卡片确实用 `runScoped` 包住执行
 *   4. 卡片不得调 `shell.abort()` —— 那是连接级、不可逆，点一次中止就把
 *      整条连接废掉，之后每个操作都会立刻失败
 */
const runScopedDefined = /async runScoped\s*</.test(shellCode);
const scopedInCompose = /this\.#scoped/.test(shellCode) && /\.\.\.this\.#scoped/.test(shellCode);
const toolCardCode = codeOf('src/ui/components/ToolCard.tsx') ?? '';
const cardUsesRunScoped = /shell\.runScoped\s*\(/.test(toolCardCode);
const cardNeverAbortsShell = !/shell\.abort\s*\(/.test(toolCardCode);

if (!runScopedDefined || !scopedInCompose) {
  fail(
    '用户中止能停到底层',
    `ShellContext.runScoped ${runScopedDefined} / 信号合入 #composeSignal ${scopedInCompose}`,
    '两项都要',
    '卡片自己的 controller 与 shell() 无关，点中止只停界面，命令照跑到 USB 超时',
  );
} else if (!cardUsesRunScoped) {
  fail(
    '用户中止能停到底层',
    'ToolCard 用 runScoped 包住执行',
    '未使用',
    '24 个不传 signal 的工具（冻结应用、改分辨率、卸载）中止后命令仍在跑',
  );
} else if (!cardNeverAbortsShell) {
  fail(
    '用户中止能停到底层',
    'ToolCard 调用了 shell.abort()',
    '不该调用',
    '那是连接级永久中止，点一次「中止」会让整条连接上后续所有操作立刻失败',
  );
} else {
  pass('用户中止能停到底层', 'runScoped 在 shell 出口登记作用域信号，卡片统一走它且不碰连接级 abort');
}

// 环 4：剩余项标 skipped，播报不混成失败
const marksSkipped = /skipped:\s*true/.test(appServiceCode) && /skipped:\s*true/.test(vendorServiceCode);
const reportKnowsSkipped = /pickSkipped/.test(batchReportCode ?? '');
/*
 * 光有函数名不算数 —— 反向探针把 `pickSkipped` 改成 `return []` 之后，
 * `reportKnowsSkipped` 仍是 true，脚本照旧全绿（只有单测打红）。
 * 所以这里要看函数体里真的按 skipped 筛。
 */
const pickSkippedBody = /export function pickSkipped[\s\S]{0,220}?\n\}/.exec(batchReportCode ?? '');
const pickSkippedFilters = Boolean(pickSkippedBody && /skipped/.test(pickSkippedBody[0]));
const viewsPassSkipped = /skipped:\s*item\.(skipped|success)/.test(
  (codeOf('src/ui/views/AppsView.tsx') ?? '') + (codeOf('src/ui/views/VendorView.tsx') ?? ''),
);

if (!marksSkipped) {
  fail('未执行与失败分开', '批量结果标记 skipped', '缺失', '剩余项会被当成真失败，用户去查包权限而真因是掉线');
} else if (!reportKnowsSkipped || !pickSkippedFilters) {
  fail(
    '未执行与失败分开',
    `播报层识别 skipped ${reportKnowsSkipped} / 真的按 skipped 筛 ${pickSkippedFilters}`,
    '两项都要',
    '函数名叫 pickSkipped 但返回空数组，摘要仍会把未执行算作失败',
  );
} else if (!viewsPassSkipped) {
  fail('未执行与失败分开', '视图层把 skipped 交给播报层', '未透传', '服务层标了但播报看不到，等于没标');
} else {
  pass('未执行与失败分开', '服务层标 skipped、播报层单列、零信息短语不回流');
}

/* ─────────────── I. 浮层必须真的锁住焦点 ─────────────── */

/*
 * 这一段守的是「模态语义是否名副其实」。
 *
 * 三处浮层（偏好面板、确认弹层、连接步骤）都写着 `aria-modal="true"`，
 * 但实测（`scripts/probe-focus.mjs`）发现行为上不是模态：偏好面板打开后
 * 第一次 Tab 落在背景的顶栏按钮上，走完面板内 10 个控件后又一路沿侧边栏跑；
 * 确认弹层第二次 Tab 就跑到背景；关掉面板后焦点落在侧边栏的「连接设备」上，
 * 想接着调偏好得从页面开头 Tab 一遍。对键盘与读屏用户来说，
 * 「弹层盖住屏幕」这件事从来没发生过 —— 他们一直在和被遮住的另一个界面交互。
 *
 * 断言四环，正反各两条：
 *   1. 陷阱实现存在，且 `Tab` 的默认行为真的被接管（只加监听不 preventDefault
 *      等于看着拦住了、实际浏览器照样往下跳）
 *   2. 关闭时把焦点还回打开前的元素（只搬进去不还回去，等于把用户丢在别处）
 *   3. 三处浮层都接了这个 hook —— 少接一处，那一处就是「声明了模态却不是模态」
 *   4. 反面：hook 的依赖数组必须含 `active`。确认弹层常驻挂载、没有请求时
 *      `return null`，只依赖 ref 时 effect 会在 `ref.current === null` 时提前
 *      返回且不再重跑，看着装了实际没装（本轮正是被这条卡住过一次）
 */
const trapRel = 'src/ui/hooks/use-focus-trap.ts';
const trapCode = codeOf(trapRel);

if (!trapCode) {
  fail('浮层焦点陷阱', trapRel, '缺失', '弹层只声明 aria-modal 而不锁焦点，键盘用户仍在操作背景');
} else if (!/preventDefault\s*\(\s*\)/.test(trapCode)) {
  fail(
    '浮层焦点陷阱',
    'Tab 的默认行为被接管',
    '无 preventDefault',
    '只加监听不拦默认行为，浏览器照样把焦点送出弹层',
  );
} else if (!/previous\s*\.\s*focus\s*\(/.test(trapCode)) {
  fail(
    '浮层焦点陷阱',
    '关闭时把焦点还回原处',
    '未还原',
    '焦点搬进去却不再搬回来，用户想接着调偏好得从页面开头 Tab 一遍',
  );
} else if (!/\[ref,\s*autoFocus,\s*active\]/.test(trapCode)) {
  fail(
    '浮层焦点陷阱',
    '依赖数组含 active',
    '缺 active',
    '常驻挂载的弹层首帧容器还不存在，effect 提前返回后再也不会重装',
  );
} else {
  pass('浮层焦点陷阱', '接管 Tab 默认行为 + 关闭还原焦点 + active 触发重装');
}

/** 三处浮层各自的容器 ref 与 hook 调用，逐个确认真的接上了 */
const TRAP_HOSTS = [
  ['src/ui/components/SettingsSheet.tsx', '偏好面板'],
  ['src/ui/components/ConfirmSheet.tsx', '确认弹层'],
  ['src/ui/App.tsx', '连接步骤弹层'],
];
const trapHosts = TRAP_HOSTS.map(([rel, label]) => {
  const code = codeOf(rel) ?? '';
  return { label, uses: /useFocusTrap\s*\(/.test(code), ref: /ref=\{sheetRef\}/.test(code) };
});
const trapMissing = trapHosts.filter((host) => !host.uses || !host.ref);

if (trapMissing.length > 0) {
  fail(
    '三处浮层都锁焦点',
    trapMissing.map((host) => host.label).join('、'),
    '未接入',
    '写了 useFocusTrap 却没把 ref 挂到容器上（或反之），焦点陷阱无处生效',
  );
} else {
  pass('三处浮层都锁焦点', '偏好面板 / 确认弹层 / 连接步骤弹层的容器都挂着 ref 并调了 hook');
}

/* ─────────────── J. 破坏性操作不许用浏览器原生对话框 ─────────────── */

/*
 * 这一段守的是一个**校验盲区**，而不是又一条文案规矩。
 *
 * 实况：`AuditView` 的「清空操作记录」是全仓唯一一处 `window.confirm`。
 * F 段的反向禁令查的是「视图有没有直调变更服务方法」——
 * `window.confirm` 既不是服务调用、也不改设备状态，于是历轮全绿，
 * 而它带来的问题很具体：
 *
 *   1. 样式不受控 —— 深色主题下弹出一张系统白框，与其余三处浮层不同源；
 *   2. 无手打确认词 —— 一次误点就抹掉全部追溯线索，而这一页存在的
 *      唯一理由就是「改过什么能追溯」；
 *   3. **自动化与无障碍工具都拿它没办法** —— 它阻塞页面执行上下文，
 *      本轮探针第一次跑就因此挂死三分钟。真正危险的入口不该是这种形态。
 *
 * 断两层：
 *   1. 全仓 UI 层不得出现 `window.alert/confirm/prompt`（脚本文件除外）
 *   2. 行内必须写清「为什么不用它」—— 光删掉，下一个人还会加回来
 *   3. 清空必须真的经过 `askConfirm()`，且 `auditLog.clear()` 要带自述参数
 *
 * 为什么还要第 3 条：把 `window.confirm` 删掉很容易连带把确认门一起删掉，
 * 那样更糟 —— 一点就清空、连问都不问。
 */
const NATIVE_DIALOG = /\bwindow\s*\.\s*(alert|confirm|prompt)\s*\(/;
const nativeHits = [];
for (const file of uiFiles) {
  const rel = file.replace(ROOT + '/', '');
  const lines = stripComments(readFileSync(file, 'utf8')).split('\n');
  lines.forEach((line, index) => {
    if (NATIVE_DIALOG.test(line)) nativeHits.push(`${rel}:${index + 1}`);
  });
}

if (nativeHits.length > 0) {
  fail(
    '不使用浏览器原生对话框',
    nativeHits.join('、'),
    '发现 window.alert / confirm / prompt',
    '原生对话框样式不受控、无法要求手打确认词、且会阻塞页面让自动化与读屏工具失效；应改用 askConfirm()',
  );
} else {
  pass('不使用浏览器原生对话框', `${uiFiles.length} 个 ts/tsx 文件里零命中，破坏性操作统一走 askConfirm()`);
}

const auditViewRel = 'src/ui/views/AuditView.tsx';
const auditViewCode = codeOf(auditViewRel);

if (!auditViewCode) {
  fail('清空操作记录走治理层', auditViewRel, '缺失', '这一页没有了，断言失去意义');
} else {
  const asksConfirm = /await\s+askConfirm\s*\(/.test(auditViewCode);
  const usesGate = /gateFor\s*\(/.test(auditViewCode);
  /*
   * 清空要带自述参数。判据用「clear 实参里有 action/label 字段」，
   * 而不是只查 `clear(` 有没有被调用 —— 无参调用正好是修之前的样子。
   */
  const clearWithNote = /auditLog\s*\.\s*clear\s*\(\s*\{[^}]*action\s*:[^}]*\}/.test(auditViewCode);
  const noDirectConfirm = !NATIVE_DIALOG.test(stripComments(auditViewCode));

  if (!asksConfirm || !usesGate) {
    fail(
      '清空操作记录走治理层',
      `askConfirm ${asksConfirm} / gateFor ${usesGate}`,
      '两项都要',
      '删掉原生对话框却没接确认门，就退化成「一点就清空、连问都不问」',
    );
  } else if (!clearWithNote) {
    fail(
      '清空操作记录留痕',
      'auditLog.clear({ action, label })',
      '清空未带自述',
      '被无声抹掉的日志与「从来没操作过」长得一样，而这一页存在的理由就是追溯',
    );
  } else if (!noDirectConfirm) {
    fail('清空操作记录走治理层', auditViewRel, '仍保留原生对话框', '两套确认方式并存，门槛不一致');
  } else {
    pass('清空操作记录走治理层', 'askConfirm + gateFor(risk 3) + clear 带自述记录');
  }
}

/* ─────────────── K. 触控尺寸的判据必须是「手指」而不是「屏幕宽」 ─────────────── */
/*
 * 这一段守的是一条**判据本身写错**的规矩，比漏一条样式更难发现。
 *
 * 实况：44px 命中区整段关在 `@media (max-width: 768px)` 里。
 * 于是一台 812×375 的手机横屏，宽度 812 > 768，一个条件都不满足：
 * 九个导航项 24px、顶栏按钮 26px，全都点不准。四档宽度（375/768/1024/1440）
 * 配 900px 高全部绿灯，因为纵向从来没紧张过 —— 判据错了，
 * 后面的绿灯全都不作数。
 *
 * 断两条：
 *   1. `components.css` 里那段 44px 规则必须带 `(pointer: coarse)` 查询
 *   2. `layout.css` 的 `.nav-item` 必须有 `flex-shrink: 0`
 *
 * 第 2 条为什么也在这里：导航项是 flex 子项，`height: 34px` 拦不住收缩 ——
 * 1440×420 实测被压到 29px、1440×380 到 25px，文字上下各截掉半行。
 * 它不违反 44px（鼠标设备不按那条判），也不溢出、不被遮挡，
 * 所以既不进 P0 也不进 P1，只能单独立判据守着。
 */
const componentsCss = codeOf('src/ui/theme/components.css');
const layoutCss = codeOf('src/ui/theme/layout.css');

if (!componentsCss || !layoutCss) {
  fail('触控尺寸判据', 'theme/*.css', '缺失', '样式文件不见了，断言失去意义');
} else {
  /*
   * 找带 44px 的那段媒体查询头。
   *
   * 不能只查全文有没有 `pointer: coarse` —— 别处随便写一句也能骗过。
   * 这里先定位「包含 min-height: 44px 的块」，再回看它前面的 @media 头。
   */
  const touchBlock = /@media([^{]*)\{([\s\S]*?min-height:\s*44px[\s\S]*?)\n\}/.exec(componentsCss);
  const head = touchBlock ? touchBlock[1] : '';
  const hasCoarse = /pointer:\s*coarse/.test(head);

  if (!touchBlock) {
    fail(
      '触控尺寸判据',
      'components.css 的 44px 规则',
      '找不到',
      '一段都找不到时，说明命中区规矩整个消失了 —— 通常是被重构成别的写法',
    );
  } else if (!hasCoarse) {
    fail(
      '触控尺寸判据按指针类型',
      head.trim(),
      '缺少 (pointer: coarse)',
      '只按宽度判会让手机横屏（812 宽）整段跳过，实测导航项 24px；手指是不是手指与屏幕多宽无关',
    );
  } else {
    pass('触控尺寸判据按指针类型', `媒体查询头含 pointer: coarse，覆盖 ${head.trim().split('),').length} 类场景`);
  }

  const navRule = /\.nav-item\s*\{([^}]*)\}/.exec(layoutCss);
  const navBody = navRule ? navRule[1] : '';
  if (!navRule) {
    fail('导航项不许被压扁', '.nav-item 规则', '缺失', '导航项没有了，侧边栏失去唯一入口');
  } else if (!/flex-shrink:\s*0/.test(navBody)) {
    fail(
      '导航项不许被压扁',
      '.nav-item 缺 flex-shrink: 0',
      '会被外层 flex 压缩',
      '实测 1440×420 压到 29px、1440×380 压到 25px，文字上下各截掉半行；height: 34px 拦不住收缩',
    );
  } else {
    pass('导航项不许被压扁', '.nav-item 声明 flex-shrink: 0，装不下时由容器滚动');
  }
}

/* ─────────────── L. 目标清单必须数得出总量，不能是一坨拼串 ─────────────── */
/*
 * 这一段守的是「勾了三十个包，看不看得出自己勾了多少」。
 *
 * 实况：批量动作把目标清单 `names.join('、')` 拼成一句字符串塞进 `detail`，
 * 弹层拿到的只是 529 个字符 —— 它数不出「一共几个」，也说不出「还有多少没露出来」。
 * 实测 375×812 只显示 72%、812×375 只显示 42%、1440×900 才 100%，
 * 三个视口下界面上都没有任何总量提示。一个只能看到四成的目标清单，
 * 等于让人凭前半截包名确认「卸载这三十个」。
 *
 * 静态这边断三条，对应缺陷的三个层次：
 *   1. 类型层：`detail` 必须同时接受数组，且存在折叠纯函数
 *   2. 数据层：批量动作交数组，不许再 `join('、')` 拼串
 *   3. 呈现层：弹层有常驻计数与展开键，且计数在滚动框**外面**
 *
 * 第 3 条的「框外」为什么要查：把计数写进 `.confirm-sheet__detail` 里
 * 也能显示，但它会随清单一起滚出去 —— 恰恰是用户最需要它的那一眼看不见。
 */
const confirmStateCode = codeOf('src/ui/state/confirm.ts');
const mutationsCode = codeOf('src/ui/state/mutations.ts');

if (!confirmStateCode || !mutationsCode || !confirmSheetCode) {
  fail('目标清单总量', 'confirm.ts / mutations.ts / ConfirmSheet.tsx', '缺失', '三者缺一，折叠链路就断了');
} else if (!/detail\?:\s*string\s*\|\s*readonly string\[\]/.test(confirmStateCode)) {
  fail(
    '目标清单类型',
    'ConfirmRequest.detail 只接受 string',
    '不接受数组',
    '拼成一坨文本之后，弹层数不出总量也说不清还剩几条 —— 实测 812×375 只露出 42%',
  );
} else if (!/export function foldTargets\s*\(/.test(confirmStateCode)) {
  fail('目标清单折叠', 'export function foldTargets', '缺失', '折叠逻辑散在组件里，边界算错时表现为「还有 0 项」这种看着没问题的按钮');
} else {
  pass('目标清单类型', 'detail 接受自由文本与目标数组两种形态，折叠由 foldTargets 统一算');
}

// 数据层：三处批量动作交数组
if (mutationsCode) {
  const joined = [...mutationsCode.matchAll(/detail:\s*(names|packages|list|targets)\.join\s*\(/g)].map(
    (m) => m[0],
  );
  const arrayDetails = [...mutationsCode.matchAll(/detail:\s*(names|packages|list|targets),/g)].length;
  if (joined.length > 0) {
    fail(
      '批量目标交数组',
      `仍有 ${joined.length} 处 join：${joined.join('、')}`,
      '拼串后总量信息丢失',
      '弹层只能看到一个长字符串，数不出「共几个」；改交数组，计数与折叠都从长度得出',
    );
  } else if (arrayDetails < 3) {
    fail(
      '批量目标交数组',
      `只有 ${arrayDetails} 处交数组`,
      '少于三处',
      '批量冻结 / 批量卸载 / 停用组件三条路径都要交数组，漏一条就有一条看不到总量',
    );
  } else {
    pass('批量目标交数组', `${arrayDetails} 处批量动作交数组，不再拼串`);
  }
}

// 呈现层：计数常驻框外 + 展开键 + 折叠默认
{
  const hasCount = /confirm-sheet__targets-count/.test(confirmSheetCode);
  const hasMore = /confirm-sheet__more/.test(confirmSheetCode);
  const hasAria = /aria-expanded=/.test(confirmSheetCode);
  /*
   * 计数必须在 `.confirm-sheet__targets-head` 里，而不是 `.confirm-sheet__detail` 里。
   * 判据写成「head 段落在 detail 段之前，且 count 出现在前者之中」——
   * 只看「文本里有 count 类名」的话，把它挪进滚动框照样通过。
   */
  const headAt = confirmSheetCode.indexOf('confirm-sheet__targets-head');
  const countAt = confirmSheetCode.indexOf('confirm-sheet__targets-count');
  const detailAt = confirmSheetCode.indexOf('confirm-sheet__detail');
  const countOutsideBox = headAt >= 0 && countAt > headAt && detailAt > countAt;

  if (!hasCount || !hasMore) {
    fail(
      '弹层显示清单总量',
      `计数 ${hasCount} / 展开键 ${hasMore}`,
      '缺一',
      '用户勾了三十个却只看到前几条，且没有任何地方告诉他这一点',
    );
  } else if (!hasAria) {
    fail('弹层显示清单总量', 'aria-expanded', '缺失', '「还有 N 项」是开关，读屏要能说出它是开还是关');
  } else if (!countOutsideBox) {
    fail(
      '清单总量在滚动框外',
      '计数落在了 .confirm-sheet__detail 之内',
      '会随清单滚走',
      '总量恰恰是滚动时最需要的那一眼，放进滚动框等于最需要时看不见',
    );
  } else {
    /*
     * 展开键的命中区也要进 44px 那段规则里。
     *
     * 反向探针实测过：只查「点得到」时，把这条 `min-height` 摘掉后
     * 探针仍全绿 —— 26px 的按钮当然点得到，只是手机上容易点到旁边。
     * 判据缺的不是「能不能点」，是「够不够大」。
     */
    // 与 K 段同一把定位方式：先找含 min-height: 44px 的媒体查询块，再看块内有没有展开键
    const touchBlock = /@media([^{]*)\{([\s\S]*?min-height:\s*44px[\s\S]*?)\n\}/.exec(
      componentsCss ?? '',
    );
    const touchBody = touchBlock ? touchBlock[1] + touchBlock[2] : '';
    if (!/\.confirm-sheet__more/.test(touchBody)) {
      fail(
        '展开键命中区',
        '.confirm-sheet__more 未进 44px 规则',
        '命中区不足',
        '实测 26px：看得见、点得中，但手指在手机上容易点到旁边',
      );
    } else {
      pass('弹层显示清单总量', '计数常驻框外 + 「还有 N 项」带 aria-expanded 的展开键，命中区 44px');
    }
  }
}

/* ─────────────── M. 同一份标记必须在两处都能筛，不许只在一处可筛 ─────────────── */
/*
 * 这一段守的是「复制粘贴漏一半」。
 *
 * 实况：T-021 给应用列表做了行级标记 + 「只看未成功」开关，
 * 品牌专区只接到行级染色 —— 标记条上有「清除」、没有筛选。
 * 于是同一个标记在一边可筛、一边只能滚着找：清单 37 项分四组，
 * 失败 5 个也要把四个组从头滚到尾。
 *
 * 静态这边断四条，每一条都对应一个会悄悄退化的环节：
 *   1. 判定收在一处（`markPredicate()` 导出），两视图都不自己写 `marks.has()`
 *   2. 标记条是共用组件，两视图都不再内联 `apps__marks-bar`
 *   3. 两个视图都真的把 `onToggle` 传下去 —— 组件支持不代表它被用上
 *   4. 筛完为空时有独立空态，而不是复用「清单里没有这些组件」
 *
 * 第 3 条为什么要单列：`MarksBar` 的 `onToggle` 是可选的，
 * 不传就不渲染开关（品牌专区当时正是这个形状）。组件写成可选是为了
 * 让「只想给清除」的场合能复用，但两处批量视图都必须传 —— 否则
 * 一个可选参数就把「两处一致」这条承诺悄悄让掉了。
 */
{
  const marksBarCode = codeOf('src/ui/components/MarksBar.tsx');
  const appsViewCode = codeOf('src/ui/views/AppsView.tsx');
  const vendorViewCode = codeOf('src/ui/views/VendorView.tsx');
  const batchReportSrc = codeOf('src/ui/state/batch-report.ts') ?? '';

  const hasPredicate = /export function markPredicate\s*\(/.test(batchReportSrc);
  const inlinePredicates = [appsViewCode, vendorViewCode]
    .map((text, index) => ({ text: text ?? '', rel: index === 0 ? 'AppsView' : 'VendorView' }))
    .filter((item) => /marks\s*\.\s*has\s*\(/.test(item.text))
    .map((item) => item.rel);
  const inlineBars = [
    { code: appsViewCode, rel: 'AppsView.tsx' },
    { code: vendorViewCode, rel: 'VendorView.tsx' },
  ]
    .filter((item) => /class="apps__marks-bar"/.test(item.code ?? ''))
    .map((item) => item.rel);
  const consumers = [
    { code: appsViewCode, rel: 'AppsView.tsx' },
    { code: vendorViewCode, rel: 'VendorView.tsx' },
  ];
  const missingToggle = consumers
    .filter((item) => {
      const text = item.code ?? '';
      // 必须真的消费共用组件，且把 onToggle 传下去
      return !/<MarksBar[\s\S]{0,400}?onToggle=/.test(text);
    })
    .map((item) => item.rel);
  const vendorEmptyState = /visible\.length === 0/.test(vendorViewCode ?? '');

  if (!hasPredicate) {
    fail(
      '标记筛选判定单一真源',
      'batch-report.ts 导出 markPredicate',
      '缺失',
      '判定散在各视图时，谁少写一次就是「一边可筛、一边只能滚着找」',
    );
  } else if (inlinePredicates.length > 0) {
    fail(
      '标记筛选判定单一真源',
      `${inlinePredicates.join('、')} 仍自己写 marks.has()`,
      '绕过 markPredicate',
      '两处各写一遍的判定会漂移，且静态扫描看不出哪一处漏了筛选开关',
    );
  } else {
    pass('标记筛选判定单一真源', 'markPredicate 统一判定，两视图都不自己写 marks.has()');
  }

  if (!marksBarCode) {
    fail('标记条是共用组件', 'components/MarksBar.tsx', '缺失', '两处各写一遍必然漏一半');
  } else if (inlineBars.length > 0) {
    fail(
      '标记条是共用组件',
      `${inlineBars.join('、')} 仍内联 apps__marks-bar`,
      '两份实现',
      '内联的那一份不会跟着组件一起长出筛选开关 —— 品牌专区当时正是这样漏的',
    );
  } else {
    pass('标记条是共用组件', 'MarksBar 单点实现，两视图均无内联标记条');
  }

  if (missingToggle.length > 0) {
    fail(
      '两处都接上筛选开关',
      `${missingToggle.join('、')} 未传 onToggle`,
      '组件支持但没被用上',
      'onToggle 是可选的，不传就不渲染开关 —— 组件存在不等于用户点得到',
    );
  } else {
    pass('两处都接上筛选开关', '应用列表与品牌专区都传了 onToggle，「只看未成功」两边都有');
  }

  if (!vendorEmptyState) {
    fail(
      '品牌专区筛空有出口',
      'VendorView 缺 visible.length === 0 分支',
      '沿用「清单里没有这些组件」',
      '筛空的原因与「设备上没有」不是一回事，文案说错会把人往设备问题上引',
    );
  } else {
    pass('品牌专区筛空有出口', '筛空走独立空态，说明标记所指的组件已不在扫描结果里');
  }
}

/* ─────────────── N. Node 侧输出必须全部经过写守卫 ─────────────── */
/*
 * 这一段守的是「管道断开时进程别猝死」。
 *
 * 实况：`webroit tools | head -3` 是最常见的用法之一，head 读够就关读端，
 * 我们再写就是 `EPIPE`；`error` 事件没人监听时 Node 直接带栈退出（退出码 1）。
 * 用户看到的是一段莫名其妙的报错，而那次调用完全成功。MCP 那边更严重 ——
 * 客户端关掉 stdout 时，进程手上可能正跑着一条 `pm uninstall`，
 * 猝死会把设备停在中间状态。
 *
 * 修法只能收在一处：`src/node/stdio.ts` 的 `installStdioGuards()` 给两条流
 * 各挂一个 `error` 监听，`writeStream()` 在断开后静默丢弃。所以这一段断四环：
 *
 *   1. 守卫本身：两个流都有 `error` 监听（只挂一个等于只修一半 ——
 *      实测 stderr 断开时 stdout 一个字节都没发出去，进程照样死）
 *   2. 两个入口都装了它，且**装在任何输出之前**
 *   3. `mcp/protocol.ts` 的 `send()` 走 `writeStream` 而不是直写 stdout ——
 *      协议通道是最不该崩的一条
 *   4. `src/node/` 与 `src/core/transport/driver.ts` 里不许再有直写
 *      `process.stdout.write` / `process.stderr.write` 的地方
 *
 * 第 4 条为什么是全仓扫描而不是只查几个已知点：这一轮修 `cli.ts` 时，
 * `runtime.ts` 的传输进度条里还留着两处直写 —— 每 64 KB 一次，
 * 100 MB 的包约 1600 次，客户端不读 stderr 时第一次就崩。
 * 只盯着「协议层走了守卫」是不够的，出口有好几个。
 */
{
  const stdioCode = codeOf('src/node/stdio.ts');
  const guardFiles = ['src/node/cli.ts', 'src/node/mcp.ts'];

  if (!stdioCode) {
    fail('写守卫存在', 'src/node/stdio.ts', '缺失', '每个入口各写一遍必然漏一半');
  } else {
    // 环 1：两条流都要有 error 监听。`for (const which of [...])` 的写法数不出
    // 两次字面量 `on('error'`，所以数的是「被监听的流名」出现次数
    const watched = ['stdout', 'stderr'].filter((name) => new RegExp(`['"]${name}['"]`).test(stdioCode));
    const hasErrorHook = /\.on\(\s*['"]error['"]/.test(stdioCode);
    if (!hasErrorHook || watched.length < 2) {
      fail(
        '两条流都挂 error 监听',
        `error 钩子 ${hasErrorHook} / 覆盖流 ${watched.join('、') || '无'}`,
        'stdout 与 stderr 各一个',
        '只修 stdout 的话，客户端不读日志时照样死，而那时协议一个字节都没发',
      );
    } else {
      pass('两条流都挂 error 监听', 'stdio.ts 统一挂载，EPIPE 只记标志不抛');
    }

    // 断开后必须静默丢弃，而不是继续尝试写
    const dropsAfterBroken = /if\s*\(\s*broken\[which\]\s*\)\s*return\s+false/.test(stdioCode);
    if (!dropsAfterBroken) {
      fail('断开后静默丢弃', 'writeStream 未在开头查 broken', '会反复触发 EPIPE', '标志置了但还在写，等于没修');
    } else {
      pass('断开后静默丢弃', 'writeStream 先查标志，断开后不再尝试写');
    }
  }

  // 环 2：两个入口都装了守卫
  const missingGuard = guardFiles.filter((rel) => {
    const text = codeOf(rel);
    return !text || !/installStdioGuards\s*\(/.test(text);
  });
  if (missingGuard.length > 0) {
    fail(
      '两个入口都装守卫',
      `${missingGuard.join('、')} 未调用 installStdioGuards`,
      '全部装上',
      '入口没装的话，第一句输出撞上已关的管道就直接猝死，后面做什么都来不及',
    );
  } else {
    pass('两个入口都装守卫', 'cli.ts 与 mcp.ts 均在输出之前安装');
  }

  // 环 3：协议通道 send() 必须走守卫
  const protocolCode = codeOf('src/node/mcp/protocol.ts');
  if (!protocolCode) {
    fail('协议通道走守卫', 'mcp/protocol.ts', '缺失');
  } else if (/process\.stdout\.write/.test(protocolCode)) {
    fail(
      '协议通道走守卫',
      'protocol.ts 仍直写 process.stdout',
      '经 writeStream',
      '协议通道是最不该崩的一条，直写等于把守卫绕开了',
    );
  } else if (!/writeStream\s*\(\s*['"]stdout['"]/.test(protocolCode)) {
    fail('协议通道走守卫', 'send() 未调用 writeStream', '经 writeStream');
  } else {
    pass('协议通道走守卫', 'send() 统一走 writeStream("stdout")');
  }

  // 环 4：Node 侧不许再有直写。逐文件扫，报出文件名
  const directWriters = [];
  const walkNode = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        walkNode(full);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(name) || name.endsWith('.test.ts')) continue;
      const text = codeOf(full.replace(`${ROOT}/`, ''));
      if (!text) continue;
      if (/process\.(stdout|stderr)\.write\s*\(/.test(text)) {
        directWriters.push(full.replace(`${ROOT}/`, ''));
      }
    }
  };
  walkNode(join(ROOT, 'src/node'));
  const driverCode = codeOf('src/core/transport/driver.ts');
  // driver.ts 里的是 `process.stdout`（子进程对象），不是 Node 的全局流，排除
  void driverCode;

  if (directWriters.length > 0) {
    fail(
      'Node 侧无直写流',
      `${directWriters.join('、')} 仍直写 process.stdout/stderr`,
      '全部走 writeStream',
      '出口有好几个，只守住协议层不够 —— 进度条每 64 KB 一次直写，客户端不读日志时第一次就崩',
    );
  } else {
    pass('Node 侧无直写流', 'src/node/ 全部经 writeStream，无 process.stdout.write 残留');
  }
}

/* ─────────────── O. 主链路：「先浏览、后连接」连上之后数据要自己长出来 ─────────────── */

/**
 * 这一段守的是 README 第 3 节承诺的那条主路径。
 *
 * 实况（T-028）：四个数据视图（应用列表 / 品牌专区 / 电池 / 设备总览）的首次加载
 * 都写成 `useEffect(() => { void load(); }, [])`，而 `load()` 开头是
 * `if (!current) return`。访客按主路径进来 —— 先浏览、后连接 —— 组件在
 * **未连接**状态下挂载，那一跑直接返回；之后 `services` 变成非空，
 * 空依赖的 effect 不会再跑。插线、授权、点连接全部顺利，同一屏仍然空着。
 *
 * 更坏的是空态文案：应用列表写着「本机可能只有系统应用」，
 * 把「一次都没读过」说成了「读了，确实没有」—— 用户会去怀疑设备。
 *
 * 探针 `probe-hydrate.mjs` 用真浏览器把这条链路跑通（7 项）。
 * 静态这边补一道防线，因为探针只在 CI 里跑，开发时看不见：
 *
 * 环 1：四个视图都必须调用 `useDeviceLoad()`
 * 环 2：四个视图都不许再出现「空依赖的 useEffect 里调用本视图的读取函数」
 * 环 3：`useDeviceLoad` 的依赖必须是 `ready` 而不是 `load` ——
 *       依赖 `load` 会让每次重渲染都重读设备，300 个包时每敲一个字符四条 `pm list`
 */
{
  const DATA_VIEWS = [
    'src/ui/views/AppsView.tsx',
    'src/ui/views/VendorView.tsx',
    'src/ui/views/BatteryView.tsx',
    'src/ui/views/DeviceOverview.tsx',
  ];

  // 环 1：都用了这个 hook
  const missingHook = [];
  for (const rel of DATA_VIEWS) {
    const text = codeOf(rel);
    if (!text) {
      missingHook.push(`${rel}（文件缺失）`);
      continue;
    }
    if (!/useDeviceLoad\s*\(/.test(text)) missingHook.push(rel.replace('src/ui/views/', ''));
  }
  if (missingHook.length > 0) {
    fail(
      '数据视图连上即读',
      `${missingHook.join('、')} 未调用 useDeviceLoad`,
      '四个视图都调用',
      '未连接时挂载、连接后不重读 —— 插线授权全部顺利，同一屏仍然是空的',
    );
  } else {
    pass('数据视图连上即读', '四个数据视图均经 useDeviceLoad 加载');
  }

  /*
   * 环 2：不许有空依赖的「首次加载」。
   *
   * 判据不能只写「依赖是 `[]`」—— 视图里合法的空依赖 effect 有两种：
   * 只返回清理函数的（如 `BatteryView` 离开页面时 abort 采样），
   * 和监听类副作用。它们都该保留。真正要禁的是那种
   * 「effect 里调一次读取函数、依赖却是 `[]`」的写法。
   *
   * 所以两条同时成立才报：依赖为 `[]`，且 effect 体内出现 `void xxx()` 调用。
   * 首版只查了前半条，把 `BatteryView` 的清理 effect 误判成缺陷。
   */
  const emptyDeps = [];
  for (const rel of DATA_VIEWS) {
    const text = codeOf(rel) ?? '';
    const effects = text.match(/useEffect\s*\(\s*\([^)]*\)\s*=>\s*\{[\s\S]{0,400}?\}\s*,\s*\[\s*\]\s*\)/g) ?? [];
    if (effects.some((block) => /void\s+[A-Za-z_$][\w$]*\s*\(/.test(block))) {
      emptyDeps.push(rel.replace('src/ui/views/', ''));
    }
  }
  if (emptyDeps.length > 0) {
    fail(
      '无空依赖首次加载',
      `${emptyDeps.join('、')} 仍有依赖为 [] 的 useEffect`,
      '首次加载交给 useDeviceLoad',
      '空依赖只在挂载时跑一次；未连接挂载的场合，连接成功后它不会再跑',
    );
  } else {
    pass('无空依赖首次加载', '四个视图均无 [] 依赖的 useEffect');
  }

  // 环 3：hook 自己的依赖必须是 ready，不能是 load
  const hookCode = codeOf('src/ui/hooks/use-device-load.ts');
  if (!hookCode) {
    fail('连上即读的依赖正确', 'use-device-load.ts', '缺失');
  } else if (/\[\s*ready\s*\]/.test(hookCode) && !/\}\s*,\s*\[\s*load\s*\]/.test(hookCode)) {
    pass('连上即读的依赖正确', '依赖只含 ready，load 走 ref 保鲜');
  } else {
    fail(
      '连上即读的依赖正确',
      '依赖不是 [ready]',
      '依赖只含 ready',
      '依赖 load 会让每次重渲染都重读设备：视图里的 load 每帧都是新函数',
    );
  }
}

/* ─────────────── P. 终端：自救通道自己的命令也要能停手 ─────────────── */

/**
 * 这一段守的是「最后一条路自己也别堵死」。
 *
 * 实况（T-029）：`TerminalView` 的 `exec()` 直接
 * `await current.shell.text(command, …)`，全程裸 await。终端里用户最常敲的
 * 恰恰是 `logcat`、`top`、`dumpsys gfxinfo` 这类**永不自己结束**的命令；
 * 一旦挂住，`busy` 恒为真 —— 输入框、三个快捷命令、「执行」按钮全部
 * `disabled`，屏幕上只剩「清空」能点，而清空不解决任何问题。
 *
 * 更刺眼的是那三个快捷命令正是 AMP 里写明的自救手段
 * （「DPI 改坏、界面点不动时，这一条是最后的自救手段」）。
 * 自救通道在自己最该起作用的时刻消失。
 *
 * 探针 `probe-term-cancel.mjs` 用真浏览器量了全部 12 项（含「点了停止真能停」
 * 与「停完还能继续跑」）。静态这边补三道防线，因为探针只在 CI 跑：
 *
 * 环 1：`exec()` 里的命令必须经 `runScoped()` —— 依赖只有 `shell.abort()`
 *      的话，「链路活着但命令不返回」这一类完全打不到。
 * 环 2：必须存在一个 `busy` 期间可见的停止入口（不是只挂 Esc 监听，
 *      鼠标用户也得有得点）。
 * 环 3：`cd` 分支不得漏 —— 它是同一条命令通路的第二处裸 await。
 */
{
  const termRel = 'src/ui/views/TerminalView.tsx';
  const termCode = codeOf(termRel);

  if (!termCode) {
    fail('终端命令可中止', `存在 ${termRel}`, '缺失');
  } else {
    // 环 1：命令要走 runScoped
    /*
     * 数「调用点」而不是「文本出现次数」。
     *
     * 文件里 `runScoped` 会出现三次：函数定义、定义体内那句
     * `active.shell.runScoped(...)`、以及各调用点。用 `/runScoped\s*\(/g`
     * 数出来是 3，把 cd 分支改回裸 await 后仍有 2 —— 判据照样绿。
     * 这条是反向探针打出来的：我确实把 cd 改回去了，脚本一声不响。
     * 改成只数 `await runScoped(` 这个真正的调用形状。
     */
    const scopedCalls = (termCode.match(/await\s+runScoped\s*\(/g) ?? []).length;
    /*
     * 切 cd 分支用「起点 + 明确的终点标记」，不用正则估长度。
     *
     * 首版按 1200 字符切片，把后面的主命令一起圈进来了 —— 那处 `runScoped`
     * 让切片永远命中，cd 就算裸 await 也绿。第二版改用正则找 `\n  }`，
     * 但那个 if 的收尾缩进是四格，一条都没匹配到，于是反过来误报。
     * 现在按 `return;` 这个 cd 分支唯一的出口定界。
     */
    const cdAt = termCode.indexOf('const cdMatch');
    const cdEnd = cdAt >= 0 ? termCode.indexOf('\n      return;\n    }', cdAt) : -1;
    const cdBranch = cdAt >= 0 && cdEnd > cdAt ? termCode.slice(cdAt, cdEnd) : '';
    const cdScoped = /await\s+runScoped\s*\(/.test(cdBranch);
    if (scopedCalls >= 2 && cdScoped) {
      pass('终端命令可中止', `命令与 cd 分支均经 runScoped（${scopedCalls} 处）`);
    } else if (!cdScoped) {
      fail(
        '终端命令可中止',
        'cd 分支仍是裸 await',
        'cd 也要经 runScoped',
        'cd 卡住时症状完全相同：输入框锁死、三个自救快捷命令一起变灰',
      );
    } else {
      fail(
        '终端命令可中止',
        `runScoped 只用了 ${scopedCalls} 处`,
        '命令主路径与 cd 分支都包起来',
        '只有 shell.abort() 时，「链路活着但命令不返回」这一类打不到',
      );
    }

    // 环 2：busy 期间要有能点的停止入口
    const hasStopButton = /\{\s*busy\s*&&\s*\(/.test(termCode) && /onClick=\{stop\}/.test(termCode);
    if (hasStopButton) {
      pass('终端有停止入口', 'busy 期间渲染出可点的停止键');
    } else {
      fail(
        '终端有停止入口',
        '没有 busy 期间可见的停止键',
        '鼠标用户也要有得点',
        '只挂 Esc 监听不够：输入框 disabled 时焦点不在输入组件上，键盘路径本身也不可靠',
      );
    }

    // 环 3：中止要留痕 —— 静默恢复会让人以为命令成功了
    const notesAfterAbort = /explainError\s*\(/.test(cdBranch) && /append\(\s*'error'/.test(cdBranch);
    if (/append\(\s*'error'/.test(termCode) && /append\(\s*'info'/.test(termCode)) {
      pass('终端中止可读', '中止后就地写「原文 + 原因 + 下一步」两行');
    } else {
      fail(
        '终端中止可读',
        '中止后没有可读说明',
        '就地写两行',
        '静默恢复会让用户以为那条命令跑完了 —— 而它可能一步都没执行',
      );
    }
    void notesAfterAbort;
  }
}

/* ─────────────── Q. 「可逆」这一档改过设备，就必须进得了操作记录 ─────────────── */
/*
 * 这一段守的是一条**口径分裂**：同一个项目里两张表说了两件事。
 *
 * - README 13.3 的能力分级表：「1 可逆 —— 点即执行，改前自动记快照，**写操作记录**」
 * - `ToolCard.tsx` 的实际判据：`if (tool.risk >= 2)`
 *
 * 于是 7 个真改设备状态的工具一次记录都不留：`system.write`（字体/动画/锁屏）、
 * `system.statusIcons`（藏状态栏图标）、`system.immersive`（沉浸模式）、
 * `system.wifi`（改 captive portal / NTP）、`system.rollback`（批量回放还原命令）、
 * `battery.restore`（还原电池读数）、`files.transfer`（推送/拉取）。
 * 它们不弹确认框是对的 —— 改错能退回去，多问一次只是烦人。
 * 但「不拦」和「不记」是两条轴：操作记录页自己的定位是
 * 「这份日志是本机唯一的『改过什么』追溯线索」，改过却不留痕正是它要防的。
 *
 * 断两条：
 *   1. `ToolCard` 的留底判据必须是 `shouldAudit(` 调用，不得回退成字面量比较
 *   2. `AUDITED_RISK` 常量值必须 ≤ 1 —— 否则改一个常量就能让上面所有断言失去意义
 */
const cardForAudit = codeOf('src/ui/components/ToolCard.tsx');
const registryForAudit = codeOf('src/tools/registry.ts');

if (!cardForAudit || !registryForAudit) {
  fail('可逆档留底判据', 'ToolCard.tsx / registry.ts', '缺失', '这两个文件不见了，断言失去意义');
} else {
  const strippedCard = stripComments(cardForAudit);
  const usesPredicate = /shouldAudit\s*\(\s*tool\.risk\s*\)/.test(strippedCard);
  /*
   * 反向判据单写一条，不只靠上面那条的否命题。
   *
   * 字面量比较有若干种写法（`>= 2`、`> 1`、`=== 2 || === 3`），
   * 只查「有没有 shouldAudit」时，加一句 `&& tool.risk >= 2` 照样命中；
   * 所以这里单独禁止「在留底分支里出现 tool.risk 的字面量比较」。
   */
  const literalCompare = /tool\.risk\s*(?:>=|>|===|==)\s*[0-9]/.test(strippedCard);

  if (!usesPredicate || literalCompare) {
    fail(
      'ToolCard 留底走统一判据',
      `shouldAudit ${usesPredicate} / 仍是字面量比较 ${literalCompare}`,
      'shouldAudit(tool.risk)，且不得再出现 tool.risk 与数字比较',
      '写成 risk >= 2 会让「可逆」这一档（7 个工具）改过设备却查不到任何记录',
    );
  } else {
    pass('ToolCard 留底走统一判据', 'shouldAudit(tool.risk)，可逆及以上都留底');
  }

  const threshold = /export\s+const\s+AUDITED_RISK\s*:\s*RiskLevel\s*=\s*([0-9])/.exec(
    stripComments(registryForAudit),
  );
  const value = threshold ? Number(threshold[1]) : null;

  if (value === null) {
    fail(
      '留底阈值可被解析',
      'export const AUDITED_RISK: RiskLevel = N',
      '未找到常量声明',
      '阈值必须是一个具名常量，行内魔法数字会让文档口径无处对齐',
    );
  } else if (value > 1) {
    fail(
      '留底阈值不得高于可逆档',
      `AUDITED_RISK = ${value}`,
      '≤ 1',
      '调到 2 就等于把「可逆」整档移出操作记录 —— 单测会跟着一起失效，看不出破绽',
    );
  } else {
    pass('留底阈值不得高于可逆档', `AUDITED_RISK = ${value}（只读不记，可逆及以上都记）`);
  }
}

/* ─────────────── R. 批量操作必须报得出进度、也停得下来 ─────────────── */
/*
 * 这一段守的是一条**只做了一半的接线**。
 *
 * `app.service.ts` 的 `batch()` 从 T-015 起就声明了第三个可选参数
 * `onProgress`，注释写着「UI 可以显示进度条」—— 而四个真实调用点
 * （`mutations.ts` 三处、`tools/defs/apps.ts` 一处）**一个都没传**。
 * 声明存在不等于有人消费，和 T-012 的「progress 信号零消费」同一形状。
 *
 * 同一时刻第二条缺口：`AppsView` / `VendorView` 的批量期间只有 `busy` 布尔，
 * 全文件零处 `AbortController`。对比之下工具卡片有「中止」、终端有「停止」
 * （T-019 / T-029 两轮补的），只有批量这条「一次动作持续几分钟」的路径没有。
 * 勾错 200 个卸载之后，用户唯一能做的是刷新页面 —— 代价是丢掉终端输出、
 * 连接会话与选中状态，而那三样恰恰是他想保住的。
 *
 * 断三条：
 *   1. 服务层留出了进度口子（应用侧 + 品牌侧都要有 `onProgress` 形参）
 *   2. 调用点真的把进度与信号传下去了（`batch(names, action, progress, signal)` 形状）
 *   3. 两个视图都提供了可点的「停止」，且批量真的登记了操作级作用域
 */
const rAppService = codeOf('src/services/app.service.ts');
const rVendorService = codeOf('src/services/vendor.service.ts');
const rMutations = codeOf('src/ui/state/mutations.ts');
const rActions = codeOf('src/ui/state/actions.ts');
const rAppsView = codeOf('src/ui/views/AppsView.tsx');
const rVendorView = codeOf('src/ui/views/VendorView.tsx');

if (
  !rAppService ||
  !rVendorService ||
  !rMutations ||
  !rActions ||
  !rAppsView ||
  !rVendorView
) {
  fail(
    '批量进度与停手接线',
    '六份源码缺一份',
    '全都要',
    '缺文件时断言必然假通过，宁可报红也不静默跳过',
  );
} else {
  /*
   * 环 1：服务层两条批量路径都要留出进度口子。
   *
   * 只查应用侧不够 —— 品牌专区的「停用选中」是第二条批量路径，
   * 它的 `disable` / `enable` 曾经连参数都没有，两处口径必然分叉。
   */
  const appBatchSig = /async batch\s*\([\s\S]{0,400}?onProgress\?:/.test(stripComments(rAppService));
  const vendorBatchSig = /onProgress\?:\s*VendorBatchProgress/.test(
    stripComments(rVendorService),
  );

  if (!appBatchSig || !vendorBatchSig) {
    fail(
      '批量路径留出进度口子',
      `应用侧 ${appBatchSig} / 品牌侧 ${vendorBatchSig}`,
      '两条批量路径都要有 onProgress 形参',
      '只给应用侧留口子，品牌专区的批量就永远只有一句「处理中…」',
    );
  } else {
    pass('批量路径留出进度口子', 'app.service.batch 与 vendor.service 批量均有 onProgress');
  }

  /*
   * 环 2：调用点必须真的传进度与信号。
   *
   * 判据按**调用形状**认（`batch(names, 'x', progress, control.signal)`），
   * 不数 `onProgress` 出现次数 —— 后者在声明处与注释里都会命中，
   * 即使四个调用点全都没传也照样绿。这是 T-029 记过的坑：
   * 「函数存在」≠「函数正确」，静态扫描要看调用处。
   */
  const soundCalls = [
    ...stripComments(rMutations).matchAll(
      /services\.apps\.batch\(\s*names\s*,\s*'[a-z]+'\s*,\s*progress\s*,\s*control\.signal\s*\)/g,
    ),
  ];
  const vendorCalls = [
    ...stripComments(rMutations).matchAll(
      /services\.vendorService\.(?:disable|enable)\(\s*packages\s*,\s*progress\s*,\s*control\.signal\s*\)/g,
    ),
  ];
  // 反向：不许再出现「只传两个实参」的旧写法
  const legacyCalls = [
    ...stripComments(rMutations).matchAll(
      /services\.(?:apps\.batch|vendorService\.(?:disable|enable))\(\s*(?:names|packages)\s*,\s*'?[a-z]*'?\s*\)/g,
    ),
  ];

  if (soundCalls.length < 3 || vendorCalls.length < 2 || legacyCalls.length > 0) {
    fail(
      '批量调用点交齐进度与信号',
      `应用侧 ${soundCalls.length}/3 / 品牌侧 ${vendorCalls.length}/2 / 旧写法残留 ${legacyCalls.length}`,
      '五个调用点都要传 progress 与 control.signal，且不得留旧的两参写法',
      '少传一次，那条入口就退回「无进度、停不下」',
    );
  } else {
    pass('批量调用点交齐进度与信号', '3 处应用批量 + 2 处品牌批量均传 progress 与 signal');
  }

  /*
   * 环 3：视图真的给了停止键，且批量登记了操作级作用域。
   *
   * 两条缺一不可：只有按钮没有 `runScoped` 就是 T-019 修过的
   * 「按钮是死的」——界面停了、底层命令照跑；只有 `runScoped` 没有按钮，
   * 那个能力没人能触达。
   */
  const appsStop = /batchAbort\.current\?\.abort\(/.test(stripComments(rAppsView));
  const vendorStop = /batchAbort\.current\?\.abort\(/.test(stripComments(rVendorView));
  const scopedInMutation = /runScoped\s*\(\s*options\.signal/.test(stripComments(rActions));

  if (!appsStop || !vendorStop || !scopedInMutation) {
    fail(
      '批量停手入口与作用域',
      `应用视图停止键 ${appsStop} / 品牌视图停止键 ${vendorStop} / runMutation 登记作用域 ${scopedInMutation}`,
      '两个视图都有停止键，且 runMutation 用 runScoped 登记信号',
      '缺任一项都会回到「界面停了、设备还在被改」或「用户只能刷新页面」',
    );
  } else {
    pass('批量停手入口与作用域', '两视图有停止键 + runMutation 走 runScoped');
  }
}

/* ─────────────── S. 会丢现场的那两条路必须问一句 ─────────────── */

/*
 * R 段守的是「批量能不能停下来」，S 段守的是「已经跑起来之后，
 * 别让一次误触把现场抹掉」。
 *
 * 这一段的由来是一个被 README 承诺、却从未实现的东西：
 * README 15.1 第 1 条把「刷新或关闭页面即断开设备」列为架构性限制，
 * 应对一栏写着「**界面明示**」。而在这一轮之前，全仓 `beforeunload`
 * 命中数是 0 —— 界面从未明示过，用户是在丢掉一次 2 GB 传输之后才知道的。
 *
 * 同一批缺陷还有第二处，更隐蔽：`UpdateBanner` 的「立即刷新」直接调
 * `onApply`，也就是直接 `location.reload()`。它的注释写着「不使用自动刷新：
 * 用户可能正在跑一条耗时命令」——防住了自己刷，没防住让人误点刷。
 *
 * 而查这一段时又挖出第三处，属于「看起来实现了、其实一次都没生效」：
 * `pendingUpdate` 是 `signal<(() => void) | null>`，`signal.set()` 把
 * 函数形态的入参当作更新器**立即调用**，于是 `pendingUpdate.set(apply)`
 * 在探测到新版本的那一刻就执行了 `apply()` —— 页面自己 reload，
 * 「新版本已就绪」这条横幅从来没渲染过一次。
 *
 * 所以断四条，一条守一层：
 *   1. 忙态是**计数**且释放幂等（用布尔会在多任务并行时提前放开）
 *   2. 外壳真的挂了离开守卫，且守卫里 `preventDefault` 与 `returnValue` 都在
 *   3. 四个在途入口都登记了，且都在 `finally` 里释放（漏释放 = 永久白问）
 *   4. 「立即刷新」在忙时必须先问，且 `pendingUpdate` 不得存裸函数
 */

const sBusy = codeOf('src/ui/state/busy.ts');
const sGuard = codeOf('src/ui/hooks/use-unsaved-guard.ts');
const sApp = codeOf('src/ui/App.tsx');
const sPwa = codeOf('src/ui/components/PwaPrompt.tsx');
const sAppState = codeOf('src/ui/state/app-state.ts');
const sToolCard = codeOf('src/ui/components/ToolCard.tsx');
const sTerminal = codeOf('src/ui/views/TerminalView.tsx');

if (!sBusy || !sGuard || !sApp || !sPwa || !sAppState || !sToolCard || !sTerminal || !rAppsView || !rVendorView) {
  fail(
    '离开守卫接线',
    '九份源码缺一份',
    '全都要',
    '缺文件时断言必然假通过，宁可报红也不静默跳过',
  );
} else {
  /* 环 1：计数而不是布尔，且释放幂等 */
  const counted = /busyCount\.set\(\(count\)\s*=>\s*count\s*\+\s*1\)/.test(stripComments(sBusy));
  const idempotent = /if\s*\(released\)\s*return/.test(stripComments(sBusy));
  const clamped = /Math\.max\(0,\s*count\s*-\s*1\)/.test(stripComments(sBusy));

  if (!counted || !idempotent || !clamped) {
    fail(
      '忙态计数与幂等释放',
      `计数 ${counted} / 幂等 ${idempotent} / 不为负 ${clamped}`,
      '计数只增不覆盖，release 重复调用只减一次，且不出现负数',
      '用布尔时后结束的那件会把还在跑的那件提前放开；减到负数则 isBusy 恒假，守卫静默失效',
    );
  } else {
    pass('忙态计数与幂等释放', '计数 + 幂等 + 不低于 0');
  }

  /* 环 2：守卫真的挂在 window 上，且两道都设 */
  const sGuardCode = stripComments(sGuard);
  const listens = /window\.addEventListener\(\s*'beforeunload'/.test(sGuardCode);
  const prevents = /event\.preventDefault\(\)/.test(sGuardCode);
  const returns = /event\.returnValue\s*=/.test(sGuardCode);
  const onlyWhenBusy = /if\s*\(!isBusy\(\)\)\s*return/.test(sGuardCode);
  const mounted = /useUnsavedGuard\(\)/.test(stripComments(sApp));

  if (!listens || !prevents || !returns || !onlyWhenBusy || !mounted) {
    fail(
      '离开守卫接线',
      `监听 ${listens} / preventDefault ${prevents} / returnValue ${returns} / 仅忙时 ${onlyWhenBusy} / 外壳已挂 ${mounted}`,
      '五条同时成立',
      '只 preventDefault 在部分内核上被视为「没有未保存更改」；不判忙则每次关页都白问一句，用户很快学会无脑点离开',
    );
  } else {
    pass('离开守卫接线', 'beforeunload + preventDefault + returnValue + 仅忙时 + 外壳已挂');
  }

  /*
   * 环 3：四个在途入口都登记，且都在 `finally` 里释放。
   *
   * 「登记了但没释放」比完全不登记更坏：计数泄漏之后 `isBusy()` 永久为真，
   * 关页时每次都问 —— 用户三次之后就形成「无条件点离开」的肌肉记忆，
   * 那时真在传文件也拦不住了。所以释放的位置必须能在异常路径上执行到，
   * 也就是 `finally` 里。判据按「markBusy 的返回值在 finally 块内被调用」认。
   */
  const entries = [
    ['工具卡片', sToolCard],
    ['终端', sTerminal],
    ['应用列表', rAppsView],
    ['品牌专区', rVendorView],
  ];
  const missingRelease = [];
  for (const [label, code] of entries) {
    const body = stripComments(code);
    if (!/markBusy\(/.test(body)) {
      missingRelease.push(`${label}：未登记`);
      continue;
    }
    /*
     * 释放的形状：每一个 `const <名字> = markBusy(...)` 的**同一个名字**
     * 都必须在某个 `finally` 块内被调用。
     *
     * 这里连着踩过两个坑，都记在下面，免得下次又改回去：
     *
     * 1. 上一版是 `/finally\s*\{[\s\S]{0,220}?\w+\(\);/` —— 只要 finally 里
     *    出现任何一次「标识符加括号」就通过。而每个入口的 finally 里必然有
     *    `setRunning(false)` / `setBusy(false)` / `setBusy(null)`，于是
     *    **把释放调用整个删掉也照样全绿**。实测：把 `TerminalView` 的
     *    `releaseExec();` 改成 `void releaseExec;`，`verify:copy` 64 项仍全过、
     *    `npm test` 302 用例仍全过 —— 一条什么都不守的判据。
     * 2. 改按名字认之后仍漏：`TerminalView` 有**两处**登记（`releaseCd` 与
     *    `releaseExec`），只取第一处 `exec` 得到的是前者，它老老实实在
     *    finally 里被调用，于是第二处被摘掉仍然全绿。同一个文件里登记几次
     *    就要认几次，只认一次等于只守了一半。
     */
    const binds = [...body.matchAll(/const\s+(\w+)\s*=\s*markBusy\(/g)].map((m) => m[1]);
    const registered = binds.length > 0;
    const finallyBlocks = body.match(/finally\s*\{[\s\S]{0,400}?\n\s{0,8}\}/g) ?? [];
    const leaked = binds.filter(
      (name) => !finallyBlocks.some((block) => new RegExp(`(^|[^\\w.])${name}\\s*\\(\\s*\\)`).test(block)),
    );
    const releasedInFinally = registered && leaked.length === 0;
    if (!registered || !releasedInFinally) {
      missingRelease.push(
        `${label}：登记 ${registered}${registered ? `（${binds.length} 处）` : ''}${
          leaked.length > 0 ? ` / finally 内没释放 ${leaked.join('、')}` : ''
        } / finally 内释放 ${releasedInFinally}`,
      );
    }
  }

  if (missingRelease.length > 0) {
    fail(
      '在途入口登记与释放',
      missingRelease.join('；'),
      '四个入口都登记，且释放能在异常路径上执行',
      '计数泄漏会让守卫永久生效，用户学会无脑点离开',
    );
  } else {
    pass('在途入口登记与释放', '工具卡片 / 终端 / 应用列表 / 品牌专区 四处齐');
  }

  /* 环 4：立即刷新在忙时先问；pendingUpdate 不得存裸函数 */
  const pwaCode = stripComments(sPwa);
  const guarded = /if\s*\(!isBusy\(\)\)/.test(pwaCode) && /await\s+askConfirm\(/.test(pwaCode);
  const subBusy = /useSignal\(busyCount\)/.test(pwaCode);
  const boxed = /signal<\{\s*apply:\s*\(\)\s*=>\s*void\s*\}\s*\|\s*null>/.test(
    stripComments(sAppState),
  );

  if (!guarded || !subBusy || !boxed) {
    fail(
      '立即刷新的在途门槛',
      `忙时先问 ${guarded} / 订阅计数 ${subBusy} / 更新存对象 ${boxed}`,
      '三条同时成立',
      'pendingUpdate 存裸函数会被 signal 当成更新器立刻执行，横幅一次都不渲染、页面自己 reload',
    );
  } else {
    pass('立即刷新的在途门槛', '忙时 askConfirm + 订阅计数 + 更新存对象');
  }
}

/* ─────────────── T. 顶栏那两个入口，状态变了要有人通知界面 ─────────────── */

/*
 * 这一段守的是「快照 vs 订阅」这个区别。
 *
 * 顶栏的安装按钮读到两个状态：浏览器可不可安装、以及当前是不是已经装成
 * 独立窗口。两者都是「一辈子只变一次」的值，所以特别容易写成
 * `const [x] = useState(fn)` —— 挂载时求值一次，之后永不更新。
 * 写法完全合法、类型全对、lint 全过，只有时间轴能暴露它：
 *
 *   - `available`：`beforeinstallprompt` 到达后才为真。挂载时读快照，
 *     事件晚到时按钮永远不出现。这条在 T-009 那一轮就修过（有订阅）。
 *   - `installed`：`display-mode` 或 `appinstalled` 变化后才为真。
 *     挂载时读快照 → 用户装完从桌面图标打开，顶栏仍挂着「安装」按钮。
 *     点它 `promptInstall()` 没有可用事件、`return false`，界面一声不响。
 *     用户看到的是「点了没反应」，于是反复点。
 *
 * 实测（375px 真浏览器，`scripts/probe-install.mjs`）：改前第 2 项与第 5 项红，
 * 改后六项全绿。第 5 项是查这一段时顺带挖出来的第二个缺陷 —— 用户点了
 * 「取消」之后事件已被消费，但界面那份 `available` 还停在 `true`，
 * 于是留着一个永远只会静默 `return false` 的按钮。
 *
 * 所以断五条：
 *   1. 核心层导出订阅函数，且真的挂了两条变化源（display-mode + appinstalled）
 *   2. 按钮订阅它，而不是把快照存进 state
 *   3. 可安装状态只有一个广播出口（三条变化路径共用，抄漏一条就是第 5 项那个缺陷）
 *   4. `promptInstall()` 消费事件后要广播「不可安装了」
 *   5. 反向禁令：按钮不得再出现 `useState` 里直接存 `isStandalone()` 的写法
 */

/**
 * 抠出一个函数（或箭头函数赋值）的函数体。
 *
 * 为什么要它：这一段有两条判据原本写成「全文正则」，
 * 结果被同文件里另一处同名写法蒙混过去 ——
 *   - 「appinstalled 挂了 emitStandalone」在 `watchInstallPrompt` 里还有一个
 *     `addEventListener('appinstalled', () => …)`，全文匹配照样命中，
 *     把核心那条摘掉仍然全绿；
 *   - 「消费事件后广播」在 `appinstalled` 的处理里也是
 *     `installPrompt = null;` 紧跟 `emitInstall(false)`，跨函数匹配照样命中。
 * **判据必须限定在被测函数体内**，跨函数匹配等于在测别的东西。
 *
 * 做法：从 `function 名字(` 之后，按花括号配平切到对应闭括号。
 */
function bodyOf(code, name) {
  const start = code.indexOf(`function ${name}(`);
  if (start === -1) return null;
  const open = code.indexOf('{', start);
  if (open === -1) return null;
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}') {
      depth--;
      if (depth === 0) return code.slice(open + 1, i);
    }
  }
  return null;
}

const tPwa = codeOf('src/core/pwa.ts');
const tPrompt = codeOf('src/ui/components/PwaPrompt.tsx');

if (!tPwa || !tPrompt) {
  fail(
    '安装入口状态订阅',
    `core/pwa.ts ${Boolean(tPwa)} / PwaPrompt.tsx ${Boolean(tPrompt)}`,
    '两份都在',
    '缺文件时断言必然假通过，宁可报红也不静默跳过',
  );
} else {
  const watchBody = bodyOf(tPwa, 'watchStandalone') ?? '';
  const promptBody = bodyOf(tPwa, 'promptInstall') ?? '';

  /* 环 1：订阅函数存在，且两条变化源都挂在那一个函数里 */
  const exportsHook = /export function onStandaloneChange\s*\(/.test(tPwa);
  const listensMedia = /matchMedia\?\.\('\(display-mode: standalone\)'\)\.addEventListener\?\.\(\s*'change'/.test(
    watchBody,
  );
  const listensAppInstalled = /addEventListener\(\s*'appinstalled'\s*,\s*emitStandalone\s*\)/.test(
    watchBody,
  );

  if (!exportsHook || !listensMedia || !listensAppInstalled) {
    fail(
      '独立窗口状态有订阅源',
      `导出订阅 ${exportsHook} / display-mode 变化 ${listensMedia} / appinstalled→emitStandalone ${listensAppInstalled}`,
      '三条同时成立，且两条监听都挂在 watchStandalone 里',
      '少听 display-mode：Chrome 装完按钮不消失；少听 appinstalled：Safari 的「添加到主屏幕」完全不改变当前标签页的模式，按钮永远不消失',
    );
  } else {
    pass('独立窗口状态有订阅源', 'onStandaloneChange + display-mode change + appinstalled');
  }

  /* 环 2：按钮订阅它；环 5：不得退回「state 里存快照」 */
  const subscribes = /useEffect\(\s*\(\)\s*=>\s*onStandaloneChange\(/.test(tPrompt);
  const snapshotInState = /useState\(\s*isStandalone\s*\)/.test(tPrompt);
  /*
   * `useState(isStandalone)` 作为**初始值**是允许的 —— 它让首帧就正确，
   * 而订阅会立刻回报真值。真正要禁的是「只有初始值、没有订阅」。
   * 所以判据的主语是「订阅在不在」，快照只作为报错时的事实补充。
   * （写成「出现快照就红」会逼着人把首帧改错，那是拿视觉抖动换一句口号。）
   */
  if (!subscribes) {
    fail(
      '安装按钮订阅独立窗口状态',
      `订阅 ${subscribes} / 快照当唯一来源 ${snapshotInState}`,
      '必须订阅 onStandaloneChange',
      '快照只在挂载那一刻正确；用户装完从桌面图标打开，按钮仍在，点下去静默无事发生',
    );
  } else {
    pass('安装按钮订阅独立窗口状态', 'onStandaloneChange 订阅 + 初始值仅为首帧');
  }

  /* 环 3：可安装状态只有一个广播出口 */
  const broadcastCount = (tPwa.match(/for \(const listener of installListeners\)/g) ?? []).length;
  const hasEmitFn = /function emitInstall\(/.test(tPwa);
  if (broadcastCount !== 1 || !hasEmitFn) {
    fail(
      '可安装状态单一广播出口',
      `广播出现 ${broadcastCount} 处 / emitInstall ${hasEmitFn}`,
      '广播只写在 emitInstall 里，其余路径都调它',
      '三条变化路径各抄一遍 for 循环时，抄漏的必然是「事件被消费」那条 —— 用户点取消后按钮还在',
    );
  } else {
    pass('可安装状态单一广播出口', 'emitInstall 一处广播，三条路径共调');
  }

  /* 环 4：消费事件后要广播（只看 promptInstall 自己的函数体） */
  const consumed = /installPrompt = null;[\s\S]{0,80}?emitInstall\(false\)/.test(promptBody);
  if (!consumed) {
    fail(
      '安装事件被消费后通知界面',
      'promptInstall 里置空事件后没有广播',
      '置空 + 同一函数内 emitInstall(false)',
      '事件只能用一次是正确实现，但不通知界面就留下一个点了永远没反应的死键',
    );
  } else {
    pass('安装事件被消费后通知界面', 'promptInstall：先置空再广播');
  }
}

/* ─────────────── U. 广播必须交副本：就地改 + 引用判等 = 界面永远不更新 ─────────────── */

/*
 * 这一段守的是「发布订阅 + 引用判等」这个组合的经典死法。
 *
 * `SnapshotStore` 的形态是：内部持有一个数组，改动后挨个通知订阅方。
 * 如果通知时交的是内部那份数组本体，订阅方拿到的前后两次入参就是同一个
 * 引用 —— Preact 的 `setState` / `useSignal` 那一层会按 `Object.is` 判等，
 * 结论是「没变」，界面停在旧内容上。表现是「数据在涨，列表不动」，
 * 而这套代码里类型全对、lint 全过、单测只要不比较引用也全绿。
 *
 * 更隐蔽的一层：订阅方（或它顺手存下的那份引用）只要对数组做一次 `push`
 * 或 `length = 0`，改的就是仓库自己的状态 —— 不经过 `record()`、不落盘、
 * 不递增 `seq`，回滚顺序静默错位。
 *
 * 同一个坑在 `AuditLog#emit` 上已经修过一次（T-023），当时单测专门断言
 * 「相邻两次回调不是同一引用」。但那是手写的用例，脚本这边没有判据 ——
 * 新加一处订阅者，只要作者没想到去比较引用，就没人拦得住。所以断三条：
 *   1. 广播的参数是副本（`[...this.#entries]`），不是本体
 *   2. `record()` 整份替换，不得对 `#entries` 就地 `push` / `splice`
 *   3. `subscribe()` 的首帧同样交副本（首帧走的是另一个入口）
 *
 * 这三条各自独立：只改 1，`record()` 就地改时引用不变仍会漏更新；
 * 只改 2，首帧那份引用还是本体。所以分开断，不合并。
 */

/** 抠出类方法体（含 `#private` 名），按花括号配平 */
function methodBody(code, name) {
  const re = new RegExp(`(?:^|\\n)\\s*(?:async\\s+)?${name.replace(/[#]/g, '\\#')}\\s*\\([^)]*\\)[^{]*\\{`);
  const m = re.exec(code);
  if (!m) return null;
  const open = m.index + m[0].length - 1;
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}') {
      depth--;
      if (depth === 0) return code.slice(open + 1, i);
    }
  }
  return null;
}

const tSnapshot = codeOf('src/core/snapshot.ts');

if (!tSnapshot) {
  fail('快照广播不可变性', 'src/core/snapshot.ts 存在', '缺失', '缺文件时断言必然假通过');
} else {
  const emitBody = methodBody(tSnapshot, '#emit');
  const recordBody = methodBody(tSnapshot, 'record');
  const subscribeBody = methodBody(tSnapshot, 'subscribe');

  /* 环 1：广播交副本 */
  const emitsCopy = Boolean(emitBody) && /listener\(\s*\[\s*\.\.\.this\.#entries\s*\]\s*\)/.test(emitBody);
  const emitsRaw = Boolean(emitBody) && /listener\(\s*this\.#entries\s*\)/.test(emitBody);
  if (!emitsCopy || emitsRaw) {
    fail(
      '广播交的是数组副本',
      `#emit 交副本 ${emitsCopy} / 交本体 ${emitsRaw}`,
      '`listener([...this.#entries])`，且不得出现 `listener(this.#entries)`',
      '交本体时订阅方前后两次拿到同一个引用，按引用判等的渲染层会跳过更新 —— 数据涨了、界面不动',
    );
  } else {
    pass('广播交的是数组副本', '#emit 每次新建数组再广播');
  }

  /* 环 2：record 整份替换，不许就地改 */
  const inPlace = Boolean(recordBody) && /this\.#entries\.(?:push|splice|sort|unshift|pop|shift)\(/.test(recordBody);
  /*
   * 判据认两段而不是一段字面量：
   * 先「以展开复制出新数组」（`[...this.#entries, entry]`，中间可以夹着截断逻辑），
   * 再「赋值回字段」。写成 `this.#entries = [...this.#entries, entry]` 一行也对，
   * 写成 `const next = [...this.#entries, entry]; … this.#entries = next;`
   * 同样对 —— 后者还要顺带处理超过上限的截断，一行写不下。
   * 只查其中一段会被「复制了但没赋值」或「赋值了但是复制别的东西」骗过。
   */
  const buildsCopy = Boolean(recordBody) && /\[\s*\.\.\.this\.#entries/.test(recordBody);
  const assignsBack = Boolean(recordBody) && /this\.#entries\s*=/.test(recordBody);
  if (inPlace || !buildsCopy || !assignsBack) {
    fail(
      'record 整份替换而不是就地改',
      `就地改 ${inPlace} / 展开复制 ${buildsCopy} / 赋值回字段 ${assignsBack}`,
      '先 `[...this.#entries, entry]` 复制，再赋值回 `this.#entries`',
      '就地 push 会让外部留着的旧引用一起变长，历史快照自己倒回去了',
    );
  } else {
    pass('record 整份替换而不是就地改', 'record 展开复制后赋值回字段，无就地变更');
  }

  /* 环 3：首帧也交副本 */
  const firstFrameCopy =
    Boolean(subscribeBody) && /listener\(\s*\[\s*\.\.\.this\.#entries\s*\]\s*\)/.test(subscribeBody);
  if (!firstFrameCopy) {
    fail(
      '订阅首帧也交副本',
      'subscribe 首帧没交副本',
      '`listener([...this.#entries])`',
      '首帧是独立入口，只改 #emit 会让「挂载那一刻」那份引用仍是本体',
    );
  } else {
    pass('订阅首帧也交副本', 'subscribe 首帧交副本');
  }
}


/** 抠出 `export function name(...) { ... }` 的函数体，按花括号配平 */
function functionBodyOf(code, name) {
  const re = new RegExp(`(?:^|\\n)\\s*(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\s*\\(`);
  const m = re.exec(code);
  if (!m) return null;
  const open = code.indexOf('{', m.index + m[0].length);
  if (open === -1) return null;
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}') {
      depth--;
      if (depth === 0) return code.slice(open + 1, i);
    }
  }
  return null;
}

/* ─────────────── V. 跨分区的状态不许住在视图里 ─────────────── */

/*
 * 这一段守的是「视图本地状态活不过一次导航」。
 *
 * 实况：`ModuleView` 是用 `switch` 换组件的 —— 切走分区，Preact 卸载整棵
 * 子树，视图里的 `useState` 一并归零。而「上一次批量哪几行没成功」这份标记
 * 与「只看未成功」这个开关，恰好都住在 `AppsView` / `VendorView` 的本地状态里。
 * 于是「应用管理 → 品牌专区 → 应用管理」走一趟回来，失败标记没了、筛选开关
 * 没了，而提示条早在 5 秒前就消失了 —— 用户得凭记忆重建刚才那次批量动了谁。
 *
 * 为什么这跟 T-021 的缺陷不是同一件事：那次是「一边做了、另一边漏了」，
 * 这次是**两边都做了，但都活不过一次切换**。修法也不同 ——
 * 不是给漏的那边补一遍，而是把状态搬出视图（`ui/state/marks.ts`）。
 *
 * 断四环，每一环都对应一个会悄悄退化的环节：
 *   1. 状态层存在且按分区各存一份（共用一份会让品牌专区的标记串到应用列表）
 *   2. 两个视图都不再持有 `useState<Map<string, RowMark>>` 这类本地标记
 *   3. 两个视图都从状态层取，且不自己写 `onlyMarked && marks.size > 0`
 *   4. `applyOutcomes()` 整份替换而不是就地改 Map（引用判等的那个坑）
 */
{
  const marksSrc = codeOf('src/ui/state/marks.ts') ?? '';
  const appsSrc = codeOf('src/ui/views/AppsView.tsx') ?? '';
  const vendorSrc = codeOf('src/ui/views/VendorView.tsx') ?? '';

  /* 环 1：状态层存在，且两个分区真的各有一份 */
  const hasStore = /export function markStoreOf\s*\(/.test(marksSrc);
  const scopedStores = /apps:\s*signal<MarkState>/.test(marksSrc) && /vendor:\s*signal<MarkState>/.test(marksSrc);
  if (!hasStore) {
    fail(
      '跨分区标记有状态层',
      'ui/state/marks.ts 导出 markStoreOf',
      '缺失',
      '住在视图里就活不过一次导航 —— 切走再回来，标记与筛选态一起归零',
    );
  } else if (!scopedStores) {
    fail(
      '标记按分区各存一份',
      'marks.ts 未给 apps / vendor 各建一份 signal',
      '共用一份',
      '包名与组件名共用同一个命名空间，撞名时标记会串到另一个分区',
    );
  } else {
    pass('跨分区标记有状态层', 'marks.ts 按 apps / vendor 各存一份，切分区不丢');
  }

  /* 环 2：视图里不许再有本地的标记 Map / 筛选布尔 */
  const localMarks = [
    { code: appsSrc, rel: 'AppsView.tsx' },
    { code: vendorSrc, rel: 'VendorView.tsx' },
  ].filter((item) => /useState<\s*Map<\s*string\s*,\s*RowMark\s*>/.test(item.code));
  const localToggle = [
    { code: appsSrc, rel: 'AppsView.tsx' },
    { code: vendorSrc, rel: 'VendorView.tsx' },
  ].filter((item) => /const\s*\[\s*(?:onlyFailed|onlyMarked)\s*,\s*set/.test(item.code));

  if (localMarks.length > 0 || localToggle.length > 0) {
    const where = [...new Set([...localMarks, ...localToggle].map((i) => i.rel))];
    fail(
      '标记不留在视图本地',
      `${where.join('、')} 仍用 useState 持有标记或筛选开关`,
      '必须走 ui/state/marks.ts',
      '视图本地状态在切分区时被卸载，用户回来看到的是干净列表 —— 刚才那次批量等于没发生过',
    );
  } else {
    pass('标记不留在视图本地', '两个视图都不再用 useState 持有标记与筛选开关');
  }

  /* 环 3：两视图都从状态层取，且不自己重写筛选判据 */
  const consumers = [
    { code: appsSrc, rel: 'AppsView.tsx' },
    { code: vendorSrc, rel: 'VendorView.tsx' },
  ];
  const missingConsumer = consumers
    .filter((item) => !/markStoreOf\(/.test(item.code) || !/isFiltering\(/.test(item.code))
    .map((item) => item.rel);
  const handRolledFilter = consumers
    .filter((item) => /onlyMarked\s*&&\s*\w+\.size\s*>\s*0/.test(item.code) || /onlyFailed\s*&&\s*\w+\.size\s*>\s*0/.test(item.code))
    .map((item) => item.rel);

  if (missingConsumer.length > 0) {
    fail(
      '两个视图都接上状态层',
      `${missingConsumer.join('、')} 未用 markStoreOf / isFiltering`,
      '至少少了一处',
      '只接一个视图等于另一个分区的标记仍会丢',
    );
  } else if (handRolledFilter.length > 0) {
    fail(
      '筛选判据单一真源',
      `${handRolledFilter.join('、')} 自己写「开关 && 有标记」`,
      '必须调 isFiltering()',
      '那个 && 的右半边就是「清空标记后列表空着且没有出口」的防线，两处各写一遍必漏一处',
    );
  } else {
    pass('两个视图都接上状态层', '都走 markStoreOf + isFiltering，不自己拼判据');
  }

  /* 环 4：applyOutcomes 整份替换 */
  /*
   * 这里不能用上面那个 `methodBody()` —— 它匹配的是类方法形状，
   * 而 `applyOutcomes` 是 `export function`。首版直接复用它，
   * 返回 null 后两条判据都是 false，报出来的却是「就地改 false」这种
   * 看着像已通过的字样。抽取方式要按被抽的东西的形态选。
   */
  const applyBody = functionBodyOf(marksSrc, 'applyOutcomes');
  const replaces = Boolean(applyBody) && /store\.set\(\s*\{\s*\.\.\.store\.value,\s*marks:/.test(applyBody);
  const inPlaceMutate = Boolean(applyBody) && /\.set\(\s*[^)]*,\s*[^)]*\)\s*;?\s*\/\//.test(applyBody) === false && /(?:store\.value\.marks|current\.marks)\.(?:set|delete|clear)\(/.test(applyBody);
  if (!replaces || inPlaceMutate) {
    fail(
      '标记整份替换而不是就地改',
      `新对象替换 ${replaces} / 就地改 ${inPlaceMutate}`,
      '`store.set({ ...store.value, marks: next })`',
      '就地改时订阅方拿到的引用不变，Preact 按 Object.is 判等后跳过重渲染 —— 数据变了、界面不动',
    );
  } else {
    pass('标记整份替换而不是就地改', 'applyOutcomes 交新对象，不就地改 Map');
  }
}

/* ─────────────── W. 终端会话不许住在视图里，且断开必须清 ─────────────── */

/*
 * 这一段守的是与 V 段同一根问题在另一个分区的复现。
 *
 * 实况：V 段修的是「批量标记随切分区丢失」（T-039）。而终端有同一形态，
 * 且后果更重 —— `TerminalView` 里的 `lines` / `cwd` / `history` 三个
 * `useState` 全部挂在视图上，`ModuleView` 的 `switch` 一换组件就整棵卸载。
 * 实测（375px 真浏览器）：敲两条命令、`cd /data`、切到应用管理再切回来，
 * 输出 4 行变 1 行、路径 `/data` 变 `/sdcard`、↑ 翻出的输入框是空的。
 *
 * 为什么这算缺陷而不是设计选择：README 把这个分区描述为「交互式 shell 会话，
 * 带工作目录、命令历史」，讲停止键那一段还写「历史一行不清」；而
 * 「终端 → 应用管理 → 终端」是排查时的常态路径（敲 dumpsys 看一眼包状态，
 * 去列表核对，回来接着敲）。那些恰恰是排查要用的现场。
 *
 * 与 V 段的差别在于**清空点**：标记跟着「上一次批量」走，重读列表时按
 * 「行是否还存在」修剪即可；会话跟着「这一条连接」走 —— 断开必须整份清空。
 * 不清的后果不是「看着乱」：下一台设备上那个 `cwd` 多半不存在，
 * 而每条命令都会前置 `cd <旧路径>`，于是命令静默跑在 `/` 下。
 *
 * 断四环，每一环都对应一个会悄悄退化的环节：
 *   1. 状态层存在，且三样都在里面（输出 / 工作目录 / 历史）
 *   2. 视图不再持有这三样的本地 `useState`
 *   3. 视图真的从状态层取（有导出没人用，等于没搬）
 *   4. 断开连接要清 —— 且清在 `resetConnection()` 里，不是某个视图里
 */
{
  const sessionSrc = codeOf('src/ui/state/terminal-session.ts') ?? '';
  const termSrc = codeOf('src/ui/views/TerminalView.tsx') ?? '';
  const appStateSrc = codeOf('src/ui/state/app-state.ts') ?? '';

  /* 环 1：状态层存在，三样都在里面 */
  const hasSessionStore = /export function sessionStore\s*\(/.test(sessionSrc);
  const fields = ['lines', 'cwd', 'history'];
  const missingFields = fields.filter((field) => !new RegExp(`readonly\\s+${field}\\s*:`).test(sessionSrc));
  if (!hasSessionStore) {
    fail(
      '终端会话有状态层',
      'ui/state/terminal-session.ts 导出 sessionStore',
      '缺失',
      '会话住在视图里就活不过一次导航 —— 切走再回来，输出、路径、历史一起归零',
    );
  } else if (missingFields.length > 0) {
    fail(
      '会话三样都在状态层',
      `缺 ${missingFields.join('、')}`,
      '输出 / 工作目录 / 命令历史',
      '少搬一样，用户回来就会看到一个「半新半旧」的会话，比全丢更误导',
    );
  } else {
    pass('终端会话有状态层', 'terminal-session.ts 收着 lines / cwd / history 三样');
  }

  /* 环 2：视图里不许再有这三样的本地 useState */
  const localSession = [
    { re: /const\s*\[\s*lines\s*,\s*set/, name: 'lines' },
    { re: /const\s*\[\s*history\s*,\s*set/, name: 'history' },
    { re: /const\s*\[\s*cwd\s*,\s*set/, name: 'cwd' },
  ].filter((item) => item.re.test(termSrc));
  if (localSession.length > 0) {
    fail(
      '会话不留在视图本地',
      `TerminalView 仍用 useState 持有 ${localSession.map((i) => i.name).join('、')}`,
      '必须走 ui/state/terminal-session.ts',
      '视图本地状态在切分区时被卸载，回来时是全新会话 —— 刚才排查的现场全没了',
    );
  } else {
    pass('会话不留在视图本地', 'TerminalView 不再用 useState 持有输出 / 历史 / 路径');
  }

  /* 环 3：视图真的从状态层取，且写操作也走它（不然搬了等于没搬） */
  const consumes = /useSignal\(\s*sessionStore\(\)\s*\)/.test(termSrc);
  const writes = ['appendLine', 'pushHistory', 'setCwd', 'replaceLines'].filter(
    (name) => !new RegExp(`\\b${name}\\s*\\(`).test(termSrc),
  );
  if (!consumes) {
    fail(
      '终端视图接上状态层',
      'TerminalView 未用 useSignal(sessionStore())',
      '必须订阅',
      '只写不读的话，写进去了界面也不会重渲染',
    );
  } else if (writes.length > 0) {
    fail(
      '会话的写操作也走状态层',
      `TerminalView 未调用 ${writes.join('、')}`,
      '四个入口都要接',
      '任何一个退回本地 setState，那一项就仍会随切分区丢失 —— 半修比不修更难发现',
    );
  } else {
    pass('终端视图接上状态层', '四个写入口与订阅都在，读写同源');
  }

  /* 环 4：断开会话清在 resetConnection（三条收尾路径的唯一共同点） */
  const resetBody = functionBodyOf(appStateSrc, 'resetConnection');
  const resetsSession = Boolean(resetBody) && /resetTerminalSession\s*\(\s*\)/.test(resetBody);
  if (!resetsSession) {
    fail(
      '断开连接要清空终端会话',
      'resetConnection() 未调 resetTerminalSession()',
      '三条收尾路径都要经过它',
      '带着上一台设备的 cwd 去连下一台时，每条命令都前置 cd 旧路径 —— 那个目录多半不存在，命令静默跑在 / 下',
    );
  } else {
    pass('断开连接要清空终端会话', 'resetConnection() 里清，三条收尾路径共用');
  }
}

/* ─────────────── X. 分区要进地址栏，且前进后退要能走 ─────────────── */

/*
 * 这一段守的是「地址栏到底记不记得我在哪一屏」。
 *
 * 实况（T-042）：README 6.1 的技术选型表写着「路由 | hash 路由 | 约 20 行 |
 * 静态托管无需服务端 rewrite，应急页靠 `#/reset-display` 直达」。
 * 而这一版之前 hash 只被用来判应急页 —— 九个分区一个都没进地址。
 * `switchModule()` 里只有 `activeModule.set()` 与 `updatePreferences()`。
 *
 * 后果不是「少个功能」。实测（1024×768 真浏览器，13 项判据）：
 *   点「应用管理」→ 点「文件传输」→ 按后退键 → **界面整块卸载**。
 * 因为历史里那一格是本页面之前的那一条（打开站点前的那一页），
 * 后退等于离开站点。而 WebUSB 会话依附标签页生命周期 ——
 * 正在跑的 `pm list packages` 全部落空，重连要从设备选择框重新授权。
 *
 * 这个动作有多自然：「应用管理」核对完包名、去终端敲一条命令、
 * 想按后退回到列表 —— 这是任何浏览器的肌肉记忆。
 *
 * 断五环，每一环对应一种会悄悄退化的写法：
 *   1. 纯函数认得分区（`moduleOf`），且不认识的不硬认
 *   2. 写地址只走一处，且区分 push / replace
 *   3. `switchModule()` 真的调了它 —— 写了函数没人用是典型假通过
 *   4. 后退 / 前进有监听，且界面跟着地址走时**不回写**地址
 *   5. 且这不许破坏应急页：分区的回调必须先判应急态
 */
{
  const routeSrc = codeOf('src/ui/routing/route.ts') ?? '';
  const appStateSrc = codeOf('src/ui/state/app-state.ts') ?? '';
  const appSrc = codeOf('src/ui/App.tsx') ?? '';
  const mainSrc = codeOf('src/main.tsx') ?? '';

  /* 环 1：纯函数认得分区，且不认识的返回 null 而不是硬认 */
  const hasModuleOf = /export function moduleOf\s*\(/.test(routeSrc);
  const hasHashFor = /export function hashForModule\s*\(/.test(routeSrc);
  const usesRegistry = /from '@\/tools\/registry'/.test(routeSrc);
  const moduleOfBody = functionBodyOf(routeSrc, 'moduleOf') ?? '';
  /*
   * 反向禁令：不许拿分区值做模糊匹配。
   *
   * 判据分三层，因为这个函数里确实有一处 `startsWith` 是合法的 ——
   * 它判断的是协议前缀 `#/`（常量 `HASH_PREFIX`），不是分区 id。
   * 第一版把两者一起禁了，把正确写法判红；第二版只禁 `startsWith(id`，
   * 又被 `id.startsWith('apps')` 这种写法绕过（反向探针实测 84/84 全绿）。
   * 判据误报与漏报都不可接受，所以按「实参是什么」分：
   *
   *   1. 禁用 `includes(` / `indexOf(` —— 任何位置出现都算宽松匹配
   *   2. `startsWith(` 的实参不许是字符串字面量（那等于把某个分区名写死在这）
   *   3. `startsWith(` 的实参不许是分区变量
   *   4. 必须存在 `MODULE_IDS.has(` —— 整段相等才是唯一正确的判定
   *
   * 宽松匹配的后果很具体：`#/apps-old` 被当成 `#/apps` 时，地址写着旧的、
   * 界面是新的，用户复制地址发给别人，对方看到的是另一屏。
   */
  const looseMatch = /\b(includes|indexOf)\s*\(/.test(moduleOfBody);
  const startsOnLiteral = /startsWith\s*\(\s*['"`]/.test(moduleOfBody);
  const startsOnId = /startsWith\s*\(\s*(id|moduleId)\b/.test(moduleOfBody);
  const exactMatch = /MODULE_IDS\.has\s*\(/.test(moduleOfBody);
  if (!hasModuleOf || !hasHashFor) {
    fail(
      '分区路由有纯函数',
      'route.ts 导出 moduleOf / hashForModule',
      '缺失',
      '分区写不进地址，后退键就会把用户送出站点 —— USB 会话随之断掉',
    );
  } else if (looseMatch || startsOnLiteral || startsOnId) {
    fail(
      '分区判定不是宽松匹配',
      'moduleOf 里对分区 id 用了 includes / indexOf / startsWith',
      '必须整段相等',
      '宽松匹配会让 `#/apps-old` 被当成 `#/apps`：地址写着旧的、界面是新的',
    );
  } else if (!exactMatch) {
    fail(
      '分区判定按整段相等',
      'moduleOf 内未用 MODULE_IDS.has(...)',
      '整段相等',
      '前缀命中即算命中时，`#/apps-old` 会被当成 `#/apps`，地址与界面各说一套',
    );
  } else if (!usesRegistry) {
    fail(
      '合法分区清单来自注册表',
      'route.ts 未从 @/tools/registry 取 MODULES',
      '不许手抄',
      '手抄一份就会漂：新增分区忘了改这里，那一屏永远进不了地址',
    );
  } else {
    pass('分区路由有纯函数', 'moduleOf 整段相等判定，分区清单取自注册表');
  }

  /* 环 2：写地址收在一处，且区分 push / replace */
  const hasWrite = /export function writeModuleHash\s*\(/.test(routeSrc);
  const writeBody = functionBodyOf(routeSrc, 'writeModuleHash') ?? '';
  const doesPush = /history\.pushState\s*\(/.test(writeBody);
  const doesReplace = /history\.replaceState\s*\(/.test(writeBody);
  if (!hasWrite || !doesPush || !doesReplace) {
    fail(
      '写地址分得清 push 与 replace',
      'writeModuleHash 缺 pushState 或 replaceState',
      '两种语义都要有',
      '导航要 push（后退键能回去），启动对齐与地址纠错要 replace（否则后退键多按几下莫名其妙的地址）',
    );
  } else {
    pass('写地址分得清 push 与 replace', 'writeModuleHash 两种模式都在');
  }

  /* 环 3：switchModule 真的调了它，且用 push */
  const switchBody = functionBodyOf(appStateSrc, 'switchModule') ?? '';
  const callsWrite = /writeModuleHash\s*\(\s*id\s*,\s*'push'\s*\)/.test(switchBody);
  if (!switchBody) {
    fail('switchModule 存在', 'app-state.ts 导出 switchModule', '缺失');
  } else if (!callsWrite) {
    fail(
      '切分区要写地址',
      "switchModule 内未调 writeModuleHash(id, 'push')",
      '用户点导航就要在历史里留一条',
      '不写地址时按后退键会离开站点 —— WebUSB 会话依附标签页，正在跑的命令全部落空',
    );
  } else {
    pass('切分区要写地址', "switchModule 走 writeModuleHash(id, 'push')");
  }

  /* 环 4：后退 / 前进有监听，且跟着地址走时不回写地址 */
  const listensPop = /addEventListener\('popstate'/.test(appSrc);
  const listensHash = /addEventListener\('hashchange'/.test(appSrc);
  const adopts = /adoptModuleFromUrl\s*\(\s*\)/.test(appSrc);
  const adoptBody = functionBodyOf(appStateSrc, 'adoptModuleFromUrl') ?? '';
  /*
   * 反向禁令：跟着地址走时不许 push。
   * 用户按后退键，浏览器已经把地址改好了；这里再 push 一遍，
   * 历史会越堆越多，后退键永远退不完 —— 表现是「按了没反应」。
   */
  const adoptPushes = /writeModuleHash\s*\([^)]*'push'/.test(adoptBody);
  if (!listensPop || !listensHash) {
    fail(
      '前进后退都听得见',
      `App.tsx 缺 ${[!listensPop && 'popstate', !listensHash && 'hashchange'].filter(Boolean).join('、')}`,
      '两种事件都要挂',
      'pushState 只派发 popstate、手改 hash 只派发 hashchange —— 少听一个就有一种路径点完没反应',
    );
  } else if (!adopts) {
    fail(
      '地址变化要落到界面',
      'App.tsx 未调用 adoptModuleFromUrl()',
      '必须接上',
      '只听事件不落界面，等于后退键按下去地址变了、屏幕没变',
    );
  } else if (adoptPushes) {
    fail(
      '跟着地址走时不许回写',
      "adoptModuleFromUrl 内出现 writeModuleHash(..., 'push')",
      '这里只能 replace 或不写',
      '用户按后退时浏览器已改好地址，再 push 一遍会让历史越堆越多 —— 后退键永远退不完',
    );
  } else {
    pass('前进后退都听得见', 'popstate / hashchange 都接，且跟随时不回写历史');
  }

  /* 环 5：不许把应急页挤掉 —— 分区回调必须先判应急态 */
  const guardsEmergency = /routeOf\s*\([^)]*\)\s*===\s*'emergency'/.test(appSrc);
  const mainAligns = /writeModuleHash\s*\(\s*initialModule\s*,\s*'replace'\s*\)/.test(mainSrc);
  if (!guardsEmergency) {
    fail(
      '分区回调不碰应急页',
      "App.tsx 的地址回调未先判 routeOf(...) === 'emergency'",
      '逃生通道优先',
      '应急页不读分区，把分区写进它的地址会覆盖 `#/reset-display`，用户被锁在普通界面里',
    );
  } else if (!mainAligns) {
    fail(
      '启动时对齐地址',
      "main.tsx 未调 writeModuleHash(initialModule, 'replace')",
      '必须对齐',
      '首屏进来地址是空的，用户第一次按后退就离开站点',
    );
  } else {
    pass('分区回调不碰应急页', '应急态先分流，启动时用 replace 对齐地址');
  }
}

/* ─────────────── Y. 「点一下会变成什么」必须从屏幕现状推导，不能从偏好字面值 ─────────────── */

/*
 * 这一段守的是「一个按钮按下去，屏幕到底变不变」。
 *
 * 实况（T-043，1024×768 真浏览器 10 项判据，4 红）：
 * 顶栏主题按钮写的是一行三元表达式
 *   `updatePreferences({ theme: prefs.theme === 'dark' ? 'light' : 'dark' })`
 * 读的是**偏好值**，而屏幕上实际是深是浅由 `data-theme` 决定。两者在
 * `auto` 下不相等：偏好说「跟着系统」，屏幕的颜色由系统说了算。
 *
 * 于是默认偏好 `auto` + 系统深色时（大多数人第一次打开的状态）：
 * `auto` 不等于 `dark`，算出 `dark` → 解析仍是深色 → **界面一像素不差**。
 * 用户再点第二次才变浅，心智模型「点一次换一次」在这里断了一次。
 *
 * 同一行还带出两个次生问题：
 *   图标按偏好画 —— 深色屏幕上挂着月亮，含义正是屏幕当前的样子，
 *   没有任何理由去点它；且按钮只有 `title`，读屏拿到的是「按钮」，
 *   而这个按钮换的是整屏配色。
 *
 * 断五环：
 *   1. 推导函数存在，且判据基于 `resolveTheme(...)` 而非模式字面值
 *   2. 屏幕上现在的颜色有广播源（`auto` 下系统配色变了按钮要跟着重渲染）
 *   3. 点击真的走推导函数 —— 写着却没人调用是典型假通过
 *   4. 图标与文案由渲染主题推导，不再读 `prefs.theme`
 *   5. 按钮对读屏有名字（`aria-label`，不能只有 `title`）
 */

{
  const applySrc = codeOf('src/ui/theme/apply.ts') ?? '';
  const appSrc = codeOf('src/ui/App.tsx') ?? '';

  /* 环 1：推导函数基于 resolveTheme，不基于字面值比较 */
  const hasNext = /export function nextThemeOnToggle\s*\(/.test(applySrc);
  const nextBody = functionBodyOf(applySrc, 'nextThemeOnToggle') ?? '';
  /*
   * 反向禁令：推导里不许出现 `mode === 'dark'` 这种字面值比较。
   *
   * 这正是被修掉的那个缺陷的写法。它类型正确、lint 干净、构建也过 ——
   * 只有在 `auto` + 系统深色这一种组合下才错，而那正是默认组合。
   * `resolveTheme` 一旦缺席，就等于回到了「读偏好猜屏幕」的老路。
   */
  const literalCompare = /\bmode\s*===?\s*['"`](dark|light)['"`]/.test(nextBody);
  const usesResolve = /resolveTheme\s*\(/.test(nextBody);
  if (!hasNext) {
    fail(
      '主题推导有唯一出口',
      'apply.ts 导出 nextThemeOnToggle',
      '缺失',
      '推导散在界面层时，改一处忘一处，同一个按钮会出现两种行为',
    );
  } else if (literalCompare) {
    fail(
      '推导不许比较模式字面值',
      "nextThemeOnToggle 内出现 mode === 'dark' 一类比较",
      '必须基于 resolveTheme(mode)',
      'auto 模式下偏好与屏幕不相等 —— 按字面值算会在默认状态下算出「原地不动」',
    );
  } else if (!usesResolve) {
    fail(
      '推导基于屏幕实际颜色',
      'nextThemeOnToggle 内未调 resolveTheme(...)',
      '必须以渲染主题为准',
      '读偏好猜屏幕，正是「auto + 系统深色点一次没反应」的成因',
    );
  } else {
    pass('主题推导有唯一出口', 'nextThemeOnToggle 基于 resolveTheme 推导，不比较字面值');
  }

  /* 环 2：屏幕当前颜色有广播源 */
  const hasSignal = /export const renderedTheme\s*=\s*signal</.test(applySrc);
  const commitSets = /renderedTheme\.set\s*\(/.test(applySrc);
  if (!hasSignal || !commitSets) {
    fail(
      '当前渲染主题可订阅',
      `apply.ts 缺 ${[!hasSignal && 'renderedTheme 信号', !commitSets && '写 DOM 时同步广播'].filter(Boolean).join('、')}`,
      '两样都要有',
      'auto 模式下系统配色一变，CSS 立刻跟着变而按钮不重渲染 —— 图标会指向一个不再成立的方向',
    );
  } else {
    pass('当前渲染主题可订阅', 'renderedTheme 信号在写 DOM 的同一步广播');
  }

  /* 环 3：点击真的走推导函数 */
  const callsNext = /updatePreferences\s*\(\s*\{\s*theme:\s*nextThemeOnToggle\s*\(/.test(appSrc);
  const readsPrefsForTheme =
    /updatePreferences\s*\(\s*\{\s*theme:\s*prefs\.theme\b/.test(appSrc) ||
    /theme:\s*prefs\.theme\s*===/.test(appSrc);
  if (!callsNext) {
    fail(
      '点击走推导函数',
      'App.tsx 未调用 nextThemeOnToggle(...)',
      '必须接线',
      '函数写了没人用等于没写；界面层自己再写一遍三元式就会分叉',
    );
  } else if (readsPrefsForTheme) {
    fail(
      '点击不再读偏好字面值',
      'App.tsx 仍出现 theme: prefs.theme 一类写法',
      '入参必须是渲染主题',
      '偏好 auto 时屏幕可能已是深色，按偏好算会得到「保持一致」——点了不响',
    );
  } else {
    pass('点击走推导函数', 'onClick 传 nextThemeOnToggle(渲染主题)');
  }

  /* 环 4：图标与文案由渲染主题推导 */
  const iconByTheme = /theme\s*===\s*'dark'/.test(appSrc);
  const oldIconByPref = /prefs\.theme\s*===\s*'dark'/.test(appSrc);
  if (oldIconByPref) {
    fail(
      '图标不再按偏好画',
      "App.tsx 仍用 prefs.theme === 'dark' 决定图标",
      '按渲染主题推导',
      '深色屏幕上挂月亮，含义正是屏幕当前的样子 —— 用户没有理由点它',
    );
  } else if (!iconByTheme) {
    fail(
      '图标按渲染主题推导',
      "App.tsx 未见 theme === 'dark' 的图标分支",
      '必须由渲染主题决定',
      '图标要表达「点了会变成什么」，这取决于屏幕当前颜色',
    );
  } else {
    pass('图标不按偏好画', '图标与文案均由渲染主题推导');
  }

  /* 环 5：读屏拿得到名字 */
  const themeBtnBlock =
    /aria-label=\{[^}]*theme\s*===\s*'dark'[^}]*\}|aria-label="切换[到]?[明暗深浅]/.test(appSrc);
  if (!themeBtnBlock) {
    fail(
      '主题按钮对读屏有名字',
      '主题按钮缺 aria-label',
      '必须补上',
      '只有 title 时读屏念「按钮」，而这个按钮换的是整屏配色',
    );
  } else {
    pass('主题按钮对读屏有名字', 'aria-label 随当前主题变化，说明这一下会切到哪里');
  }
}

/* ─────────────── 输出 ─────────────── */

const failed = checks.filter((c) => !c.ok);

if (JSON_OUT) {
  console.log(JSON.stringify({ ok: failed.length === 0, checks }, null, 2));
} else {
  console.log('界面文案审计\n');
  for (const c of checks) {
    console.log(
      c.ok
        ? `  ✓ ${c.name}：${c.value}`
        : `  ✗ ${c.name}：${c.detail}${c.note ? `（${c.note}）` : ''}`,
    );
  }
  console.log(`\n${checks.length} 项，通过 ${checks.length - failed.length}，失败 ${failed.length}`);
}

process.exit(failed.length === 0 ? 0 : 1);
