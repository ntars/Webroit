/**
 * 临时浏览器目录的生命周期校验：建了就得能收，收了不许把绿灯改成红灯。
 *
 * 为什么要有这一份：
 *
 * T-032 之前，九份脚本各自起无头 Chrome、各自给 `--user-data-dir` 指一个目录，
 * 而这个目录从来没人认真回收过。实测三种坏法同时存在：
 *
 * 1. **删了但会炸** —— `probe-focus.mjs` 直接 `rmSync(..., {force:true})`，没有 try。
 *    Chrome 子进程尚未释放句柄时 POSIX 的 `rmdir` 报 `ENOTEMPTY`，异常冒到顶层
 *    把**一个全绿的结果**改成退出码 1。实测连跑三次：1 次 exit 0、2 次 exit 1，
 *    而三次输出都是「16 项，通过 16，失败 0」。这条脚本在 CI 里，
 *    等于流水线有约三分之二的概率在成功时报红 —— 连着几轮的绿灯靠的是运气。
 * 2. **根本不删** —— `probe-hydrate` / `probe-term-cancel` 建了目录，全文件零处清理。
 * 3. **固定路径、永不删** —— `/tmp/probe-confirm-profile` 这类写死的路径、
 *    带 pid 或随机串的路径，跑一次留一个，跑完就成孤儿。
 *
 * 清点时的实际残留：本机 14 个目录、合计 281 MB。这不是「偶尔一点缓存」。
 *
 * 这一份守五件事，缺一件就会退回上面某种形态：
 *
 * A. **不许再出现写死的临时路径。** 带 pid 或随机串的固定路径跑完无人知晓，
 *    正是那 281 MB 的来源。
 * B. **建目录的脚本必须走统一的模块。** 各自 mkdtemp 就等于各自写一份清理，
 *    而九份里只有一份写对了。
 * C. **统一模块的清理必须包在 try 里、且不得自己改退出码。**
 *    清理失败只许 warn —— 退出码是判据的结论，不是磁盘状态。
 * D. **不许引用不存在的相对路径。** B 段只看有没有 import，路径写错时
 *    import 语句仍在、运行到那一刻才炸。这一条兜住它。
 * E. **进程被任何方式结束都要留一条收尾。** 判据打红后会走 exit(1)，
 *    那一刻必须还有机会扫一遍。
 *
 * 判据一律跑在「剥掉注释的源码」上。第一版没剥，结果把自己注释里举的反例
 * （`/tmp/probe-confirm-profile`、`rmSync` 裸调）当成了真代码，七项里红三项，
 * 全部是误报 —— 判据误报比没有判据更坏，它教人忽略红灯。
 *
 * 本脚本自身不建浏览器目录，因此不进 B 段扫描（B 段只认「谁会建目录」）；
 * A / D 段对自身照常生效，不留特例。
 *
 * 用法：node scripts/verify-temp-cleanup.mjs [--json]
 * 退出码：0 全过；1 有不达标项
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { listLeftovers } from './lib/temp-profile.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS_DIR = join(ROOT, 'scripts');
const MODULE = join(SCRIPTS_DIR, 'lib/temp-profile.mjs');
const SELF = 'verify-temp-cleanup.mjs';
const JSON_OUT = process.argv.includes('--json');
/**
 * `--strict`：磁盘上有残留就算失败。
 *
 * 只在 CI 的「跑完全部校验之后」那一步用 —— 那时磁盘状态就是本次运行的结论。
 * 平时跑不加，因为历史遗留不该被算到这一次改动头上。
 */
const STRICT = process.argv.includes('--strict');

const checks = [];
const pass = (name, value) => checks.push({ ok: true, name, value });
const fail = (name, detail, note) => checks.push({ ok: false, name, detail, note });

/**
 * 剥掉注释与字符串字面量，只留代码骨架。
 *
 * 为什么不只剥注释：判据里要数「有没有 `rmSync(`」这类调用形状，
 * 而报错文案、正则、模板串里出现同样的字样是常见事。
 * 逐字符扫一遍、把注释和引号内的内容替换成空格（保留换行与长度），
 * 后面的行号就能对上原文。
 */
function stripNonCode(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let mode = 'code'; // code | line | block | single | double | template
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (mode === 'code') {
      if (ch === '/' && next === '/') { mode = 'line'; out += '  '; i += 2; continue; }
      if (ch === '/' && next === '*') { mode = 'block'; out += '  '; i += 2; continue; }
      if (ch === "'") { mode = 'single'; out += ' '; i += 1; continue; }
      if (ch === '"') { mode = 'double'; out += ' '; i += 1; continue; }
      if (ch === '`') { mode = 'template'; out += ' '; i += 1; continue; }
      out += ch; i += 1; continue;
    }
    if (mode === 'line') {
      if (ch === '\n') { mode = 'code'; out += '\n'; i += 1; continue; }
      out += ' '; i += 1; continue;
    }
    if (mode === 'block') {
      if (ch === '*' && next === '/') { mode = 'code'; out += '  '; i += 2; continue; }
      out += ch === '\n' ? '\n' : ' '; i += 1; continue;
    }
    // 字符串 / 模板串：保留其中的 `${...}` 求值内容会复杂化，这里整体抹掉 ——
    // 判据关心的调用形状都在代码骨架里，不需要串内文本。
    const quote = mode === 'single' ? "'" : mode === 'double' ? '"' : '`';
    if (ch === '\\') { out += '  '; i += 2; continue; }
    if (ch === quote) { mode = 'code'; out += ' '; i += 1; continue; }
    out += ch === '\n' ? '\n' : ' '; i += 1; continue;
  }
  return out;
}

/**
 * 只剥注释、保留字符串。
 *
 * A 段要抓的正是**字符串里的** `/tmp/...`，所以不能用剥掉字符串的骨架。
 * 但注释里举反例是文档常态（本文件自己也举了），注释必须剥掉。
 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, (m, head) => head + ' '.repeat(m.length - head.length));
}

/** 顶层脚本，`lib/` 里的实现由 C 段单独审 */
const files = readdirSync(SCRIPTS_DIR).filter((name) => /\.mjs$/.test(name));
const raw = new Map(files.map((name) => [name, readFileSync(join(SCRIPTS_DIR, name), 'utf8')]));
const code = new Map([...raw].map(([name, src]) => [name, stripNonCode(src)]));
const noComment = new Map([...raw].map(([name, src]) => [name, stripComments(src)]));

/* ─────────────── A. 不许写死临时路径 ─────────────── */

/**
 * 认三种硬编码：
 *   - 字符串里的 `/tmp/...`（macOS 上 `os.tmpdir()` 是 `/var/folders/...`，
 *     写死 `/tmp` 等于把目录放到不受 `listLeftovers()` 管辖的地方）
 *   - `join('/tmp', ...)` / `resolve('/tmp', ...)`
 *   - 临时目录名写死在仓库内（`'./tmp/profile'` 这类），跑完同样无人清
 *
 * 跑在「剥注释但保留字符串」的版本上，所以引号内容能被看到。
 */
const hardcoded = [];
for (const [name, src] of noComment) {
  src.split('\n').forEach((line, index) => {
    if (/['"`]\s*\/tmp\//.test(line) || /\b(?:join|resolve)\s*\(\s*['"]\/tmp['"]/.test(line)) {
      hardcoded.push(`${name}:${index + 1}`);
    }
  });
}

if (hardcoded.length === 0) {
  pass('无写死的临时路径', `${files.length} 份脚本全部走 os.tmpdir()`);
} else {
  fail(
    '仍有写死的临时路径',
    hardcoded.join('、'),
    '改成 createProfile()；写死的目录跑完就成孤儿，没人知道要清',
  );
}

/* ─────────────── B. 建目录就得走统一模块 ─────────────── */

/**
 * 「这份脚本自己建浏览器目录吗」：调 `createProfile()`，或自己 `mkdtemp`。
 *
 * 两个都认，因为坏法有两种：正经用了模块、以及绕过模块自己建。
 * 后者才是要抓的形态 —— 它同样逃过了 A 段（路径可能是仓库内目录，
 * 不带 `/tmp` 前缀），却在跑完留一堆没人清的目录。
 *
 * 注意判据必须落在**剥过字符串的骨架**上：`createProfile('probe-focus')`
 * 里的 tag 是字符串，剥掉后仍剩 `createProfile(`，认得出来。
 */
const BUILDS_PROFILE = /\bcreateProfile\s*\(|\bmkdtemp(?:Sync)?\s*\(/;

/**
 * import 判定必须回到**原始源码**上看 —— 模块路径写在字符串里，
 * 剥过之后 `'./lib/temp-profile.mjs'` 已经变成空白，骨架里查不到。
 */
const USES_MODULE = /from\s+['"][^'"]*temp-profile\.mjs['"]/;

const missingModule = [];
const builders = [];
for (const [name, src] of code) {
  if (name === SELF) continue; // 本脚本不建浏览器目录，是观察者而非被观察者
  if (!BUILDS_PROFILE.test(src)) continue;
  builders.push(name);
  if (!USES_MODULE.test(raw.get(name) ?? '')) missingModule.push(name);
}

if (builders.length === 0) {
  fail('有脚本在用临时浏览器目录', '一份都没识别到', '识别逻辑失效，B 段等于没生效');
} else if (missingModule.length === 0) {
  pass('建浏览器目录的脚本都走统一模块', `${builders.length} 份全部引用 lib/temp-profile.mjs`);
} else {
  fail(
    '有脚本自己建目录却不走统一模块',
    missingModule.join('、'),
    'createProfile() 负责唯一命名与回收；各自 mkdtemp 等于各自写一份清理，而九份里只有一份写对',
  );
}

/* ─────────────── C. 模块自身的清理必须兜底，且不得改退出码 ─────────────── */

if (!existsSync(MODULE)) {
  fail('统一模块存在', 'scripts/lib/temp-profile.mjs 不存在', 'B 段引用的模块必须先存在');
} else {
  const modCode = stripNonCode(readFileSync(MODULE, 'utf8'));

  // C1：真的会删
  if (!/\brmSync\s*\(/.test(modCode)) {
    fail('模块真的会删目录', '没有 rmSync 调用', '否则 B 段只是把「不删」集中到了一处');
  } else {
    pass('模块真的会删目录', 'rmSync 已就位');
  }

  /**
   * C2：每一处 rmSync 都必须包在 try 里。
   *
   * 反向探针验的就是这一条：去掉 try 之后 `ENOTEMPTY` 会冒到顶层，
   * 把全绿的结果改成退出码 1 —— 那正是本轮要修的病灶本身。
   *
   * 判定用真实的括号配平，不用字符距离估：从 `try` 的 `{` 向右配平，
   * 看目标位置是否落在块内。
   */
  const blocks = [];
  for (const match of modCode.matchAll(/\btry\s*\{/g)) {
    const open = match.index + match[0].length - 1;
    let depth = 0;
    let close = -1;
    for (let i = open; i < modCode.length; i++) {
      if (modCode[i] === '{') depth++;
      else if (modCode[i] === '}') {
        depth--;
        if (depth === 0) { close = i; break; }
      }
    }
    if (close > open) blocks.push([open, close]);
  }

  const rmHits = [...modCode.matchAll(/\brmSync\s*\(/g)].map((m) => m.index);
  const unguarded = rmHits.filter((at) => !blocks.some(([open, close]) => at > open && at < close));

  if (rmHits.length > 0 && unguarded.length === 0) {
    pass('每处删除都包在 try 里', `${rmHits.length} 处 rmSync 全部有兜底`);
  } else {
    fail(
      '有删除没包在 try 里',
      `${unguarded.length} 处裸调 rmSync`,
      'ENOTEMPTY 会冒到顶层，把全绿的结果改成退出码 1',
    );
  }

  // C3：清理路径不接管退出码
  if (/\bprocess\.exit\s*\(/.test(modCode)) {
    fail('清理不接管退出码', '模块内出现 process.exit()', '退出码只由判据决定；清理失败只许 warn');
  } else {
    pass('清理不接管退出码', '模块内无 process.exit()');
  }
}

/* ─────────────── D. 相对引用必须真的存在 ─────────────── */

/*
 * 扫的是 `noComment` 而不是 `raw`：本文件开头就写着「判据一律跑在剥掉注释的源码上」，
 * 唯独 D 段漏了 —— 于是 `verify-split-budget.mjs` 注释里举的那条相对 import 例子
 * 被当成真引用，报出「verify-split-budget.mjs → ./defs/device 不存在」。
 * 判据误报比缺判据更坏：它教人忽略红灯。注释不是代码，这里不该有例外。
 */
const badImports = [];
for (const [name, src] of noComment) {
  for (const match of src.matchAll(/from\s+['"](\.\.?\/[^'"]+)['"]/g)) {
    const target = join(SCRIPTS_DIR, match[1]);
    if (!existsSync(target)) badImports.push(`${name} → ${match[1]}`);
  }
}

if (badImports.length === 0) {
  pass('相对引用都存在', 'scripts/ 下所有 ./ 与 ../ 引用可解析');
} else {
  fail('有引用指向不存在的文件', badImports.join('、'), 'import 写错路径只会在运行时炸');
}

/* ─────────────── E. 进程退出有兜底 ─────────────── */

if (existsSync(MODULE) && /process\.on\s*\(\s*['"]exit['"]/.test(readFileSync(MODULE, 'utf8'))) {
  pass('进程退出有兜底', 'process.on("exit") 会扫一遍未回收目录');
} else {
  fail(
    '缺进程退出兜底',
    '没有 process.on("exit")',
    '判据打红后会走 exit(1)，那一刻必须还有机会收尾',
  );
}

/* ─────────────── F. 兜底必须同时管进程与信号 ─────────────── */

/*
 * 这一段是本轮补的。E 段只问「有没有注册 exit 监听」，而这句话在
 * 三种真实故障下都成立、却都救不了现场：
 *
 * 1. **只删不杀。** 目录被删掉的同一刻，Chrome 辅助进程还持有
 *    `--user-data-dir` 往里头写，于是 18 个条目按原结构长回来。
 *    实测两个 34–36 MB 的目录在原地留了 18 分钟，对应的无头 Chrome
 *    主进程还活着 —— 而 E 段全绿。
 * 2. **信号不进 exit。** `SIGINT`/`SIGTERM` 的默认行为是直接结束进程，
 *    **不触发 `exit` 事件**。Ctrl-C 打断一轮八档视口的校验，
 *    留下八个 `layout-*`；E 段同样全绿。
 * 3. **只记得手头没删的。** `releaseProfile()` 成功后会把这个路径从待回收
 *    集合里摘掉，可「删成功」不等于「没被重建」。于是复查通过之后
 *    迟到的写入无人看管 —— 那一片 108–348 KB 的目录正是这么来的。
 */
if (existsSync(MODULE)) {
  /*
   * 这一段必须落在「剥注释、留字符串」的版本上。
   *
   * 第一版用了剥字符串的骨架，结果 `process.on('exit', …)` 里的 `'exit'`
   * 变成一片空白，三条判据全红 —— 全是误报。教训同文件头：
   * 判据误报比没有判据更坏，它教人忽略红灯。
   */
  const modRaw = stripComments(readFileSync(MODULE, 'utf8'));

  /** 从某个函数/回调的起始位置配平大括号，取出整块（含嵌套） */
  const blockFrom = (at) => {
    const open = modRaw.indexOf('{', at);
    if (open < 0) return '';
    let depth = 0;
    for (let i = open; i < modRaw.length; i++) {
      if (modRaw[i] === '{') depth++;
      else if (modRaw[i] === '}') {
        depth--;
        if (depth === 0) return modRaw.slice(open + 1, i);
      }
    }
    return '';
  };

  // F1：兜底里必须杀进程，且杀的时机在删除之前
  const exitAt = modRaw.indexOf("process.on('exit'");
  const exitHandler = exitAt < 0 ? '' : blockFrom(exitAt);
  const reclaimCall = /\breclaimSync\s*\(/.test(exitHandler);
  const reclaimAt = modRaw.indexOf('function reclaimSync');
  const reclaimBody = reclaimAt < 0 ? '' : blockFrom(reclaimAt);
  const killAt = reclaimBody.indexOf('killProfileUsers(');
  const sweepAt = reclaimBody.indexOf('sweepOnce(');
  /*
   * 顺序断言：`killProfileUsers` 必须在 `sweepOnce` 之前。
   * 反了就等于「先删再杀」—— Chrome 辅助进程会在删掉之后
   * 按原结构把 18 个条目写回来，这正是现场那两个 34 MB 目录的成因。
   */
  const killsThenSweeps = killAt >= 0 && sweepAt >= 0 && killAt < sweepAt;

  if (reclaimCall && killsThenSweeps) {
    pass('退出兜底先杀进程再删', 'reclaimSync 里 killProfileUsers 排在 sweepOnce 之前');
  } else {
    fail(
      '退出兜底只删不杀',
      reclaimCall
        ? killAt < 0
          ? 'reclaimSync 里没有 killProfileUsers'
          : sweepAt < 0
            ? 'reclaimSync 里没有 sweepOnce'
            : 'killProfileUsers 排在 sweepOnce 之后（等于先删再杀）'
        : 'exit 处理函数没调 reclaimSync',
      'Chrome 辅助进程会在删掉之后按原结构把目录写回来——实测 15 份里 15 份如此',
    );
  }

  // F2：信号也要收尾，且收完要把信号抛回去（不然进程挂在原地不退）
  const sigHandled = /for\s*\(\s*const\s+signal\s+of\s*\[[^\]]*SIGINT[^\]]*\]\s*\)/.test(modRaw);
  const reRaised = /process\.kill\(\s*process\.pid\s*,\s*signal\s*\)/.test(modRaw);
  if (sigHandled && reRaised) {
    pass('信号中断也收尾', 'SIGINT/SIGTERM/SIGHUP 收完再抛回给自己');
  } else {
    fail(
      sigHandled ? '信号收尾后没有退出' : '信号中断未收尾',
      sigHandled ? '缺 process.kill(process.pid, signal)' : '没有 SIGINT/SIGTERM 处理',
      'SIGINT 默认结束进程且不触发 exit；收完不重抛，进程会挂住',
    );
  }

  // F3：台账必须只增不减，否则迟到的重建无人看管
  const everCreatedUsed =
    /everCreated\s*\.\s*add\s*\(/.test(modRaw) && /for\s*\(\s*const\s+dir\s+of\s+everCreated\s*\)/.test(modRaw);
  const everDeleted = /everCreated\s*\.\s*delete\s*\(/.test(modRaw);
  if (everCreatedUsed && !everDeleted) {
    pass('已删目录仍在看管之内', 'everCreated 只增不减，退出时逐个复查');
  } else {
    fail(
      '删成功就撒手不管了',
      everDeleted ? 'everCreated 会被 delete' : '没有 everCreated 全量台账',
      '删成功不等于没被重建；摘掉看管之后迟到的写入就没人管了',
    );
  }

  // F4：删不掉必须说出来，不能默默留下
  if (/console\.warn\s*\(/.test(exitHandler)) {
    pass('残留会报出来', '退出兜底里有 warn 路径');
  } else {
    fail(
      '残留默默不吭声',
      'exit 处理函数里没有 console.warn',
      '两个 34 MB 目录就是这样在「全绿」下躺了 18 分钟',
    );
  }
}

/* ─────────────── G. 磁盘是最终证据 ─────────────── */

/*
 * 前六段全部审源码写法，因此**残留 17 个目录时它们照样全绿** ——
 * 这就是本轮最反讽的一点：守临时目录的脚本，看着 17 个目录说没事。
 *
 * 所以加这一条，直接看磁盘。
 *
 * 为什么不一上来就报红：上一轮的残留可能是别的机器状态、别的分支、
 * 甚至人手动跑探针留下的，把历史包袱算到这次改动头上就是误报。
 * 判据只做两件事：数出来、说清楚；真红不红交给 `verify-temp-cleanup --strict`
 * 在 CI 的「跑完之后」那一步判 —— 那一刻磁盘状态就是本次运行的结论。
 */
const leftovers = listLeftovers();
const totalBytes = leftovers.reduce((sum, dir) => {
  try {
    const walk = (p) => {
      let n = 0;
      for (const entry of readdirSync(p, { withFileTypes: true })) {
        const full = join(p, entry.name);
        if (entry.isDirectory()) n += walk(full);
        else {
          try {
            n += statSync(full).size;
          } catch {
            // 文件刚被删掉，跳过
          }
        }
      }
      return n;
    };
    return sum + walk(dir);
  } catch {
    return sum;
  }
}, 0);
const mb = (totalBytes / 1024 / 1024).toFixed(1);

if (leftovers.length === 0) {
  pass('磁盘上没有残留目录', '系统临时目录下 webroit-* 计数为 0');
} else {
  // 默认只报告（不红），`--strict` 时才算失败
  const note = `${leftovers.length} 个目录、合计 ${mb} MB`;
  if (STRICT) {
    fail('磁盘上仍有残留目录', note, '跑完之后应该一个都不剩；逐个看是否漏了 teardown');
  } else {
    pass('磁盘残留已清点', `${note}（历史遗留；--strict 时才算失败）`);
  }
}

/* ─────────────── H. 迟到写入必须由下一个进程收掉 ─────────────── */

/*
 * 这一段是本轮补的，也是本模块第一次拿到「真正的解法」。
 *
 * 前七段已经保证了「先杀再删」「删完复查」「退出兜底」「信号兜底」，
 * 而现场仍有目录留下 —— 因为**迟到写入落在所有兜底的时间窗之外**。
 *
 * 实测时序（外部轮询 25ms 一帧，连跑三份探针）：
 *
 *   第 2 秒  目录被建出来（Chrome 启动）
 *   第 6.6 秒 目录被删掉（本模块的回收生效了）
 *   第 33 秒 目录被按原结构写回来 —— 20 个条目，`ps` 里查不到任何带这个路径的进程
 *
 * 第 33 秒那一刻探针早就退出了，事件循环没了，`process.on('exit')` 也早跑完了。
 * 所以「杀得干净」「等得够久」这两条路都走不通 —— 没有对象可杀、没有地方可等。
 *
 * 唯一走得通的：**下一个进程替上一个收尸。** 清扫挂在 `createProfile()` 之前，
 * 每一份探针启动时顺手扫掉上一轮的孤儿。最后一个跑完的那份留下的由下次运行收。
 *
 * 这一段的判据因此不看「等多久」，只看「有没有这条清扫」「清扫会不会误删自己人」。
 */
if (existsSync(MODULE)) {
  const modRaw = stripComments(readFileSync(MODULE, 'utf8'));
  const modCode = stripNonCode(readFileSync(MODULE, 'utf8'));

  const sweepAt = modCode.indexOf('function sweepStale');
  const sweepBody = sweepAt < 0 ? '' : (() => {
    const open = modCode.indexOf('{', sweepAt);
    if (open < 0) return '';
    let depth = 0;
    for (let i = open; i < modCode.length; i++) {
      if (modCode[i] === '{') depth++;
      else if (modCode[i] === '}') {
        depth--;
        if (depth === 0) return modCode.slice(open + 1, i);
      }
    }
    return '';
  })();

  // H1：清扫必须真的在扫、且挂在「建目录之前」
  const createAt = modCode.indexOf('export function createProfile');
  const createBody = createAt < 0 ? '' : (() => {
    const open = modCode.indexOf('{', createAt);
    if (open < 0) return '';
    let depth = 0;
    for (let i = open; i < modCode.length; i++) {
      if (modCode[i] === '{') depth++;
      else if (modCode[i] === '}') {
        depth--;
        if (depth === 0) return modCode.slice(open + 1, i);
      }
    }
    return '';
  })();
  const createSweeps = /\bsweepStale\s*\(\s*\)/.test(createBody);
  const createMkdtemps = /\bmkdtempSync\s*\(/.test(createBody);
  const sweepBeforeMkdtemp =
    createSweeps &&
    createMkdtemps &&
    createBody.indexOf('sweepStale') < createBody.indexOf('mkdtempSync');

  if (sweepBeforeMkdtemp) {
    pass('建目录前先扫上一轮孤儿', 'createProfile 里 sweepStale() 排在 mkdtempSync 之前');
  } else {
    fail(
      createSweeps ? '清扫排在建目录之后' : '建目录前没有清扫上一轮孤儿',
      createSweeps ? 'sweepStale() 在 mkdtempSync() 之后' : 'createProfile 里没有 sweepStale()',
      '迟到写入落在第 33 秒，那时进程早已退出；只能由下一个进程替它收尸',
    );
  }

  // H2：清扫必须保护本进程自己建的目录，否则八档视口会互删
  const guardsOwn = /everCreated\s*\.\s*has\s*\(\s*dir\s*\)/.test(sweepBody);
  const sweepsLeftovers = /listLeftovers\s*\(\s*\)/.test(sweepBody);
  if (guardsOwn && sweepsLeftovers) {
    pass('清扫不误删本进程目录', 'sweepStale 遍历 listLeftovers() 且跳过 everCreated 里的路径');
  } else {
    fail(
      guardsOwn ? '清扫没有覆盖残留清单' : '清扫会误删本进程的目录',
      guardsOwn
        ? 'sweepStale 里没有 listLeftovers()'
        : 'sweepStale 里没有 everCreated.has(dir) 保护',
      'verify-layout 一次开八档视口，互删会让后几档拿不到 profile',
    );
  }

  // H3：清扫也必须先杀再删（孤儿目录常仍有辅助进程挂在上面）
  const sweepKills = /killProfileUsers\s*\(/.test(sweepBody);
  if (sweepKills) {
    pass('清扫同样先杀进程', 'sweepStale 里调了 killProfileUsers');
  } else {
    fail(
      '清扫只删不杀',
      'sweepStale 里没有 killProfileUsers',
      '孤儿目录上的辅助进程会按原结构写回来，等于白删',
    );
  }

  // H4：清扫导出，`--strict` 与外部脚本才调得到
  if (/export\s+function\s+sweepStale/.test(modRaw)) {
    pass('清扫对外可用', 'sweepStale 已导出');
  } else {
    fail('清扫没导出', 'sweepStale 不是 export function', '--strict 与运维清理都调不到它');
  }
}

/* ─────────────── 输出 ─────────────── */

const failed = checks.filter((check) => !check.ok);

if (JSON_OUT) {
  console.log(JSON.stringify({ ok: failed.length === 0, checks }, null, 2));
} else {
  console.log('临时目录生命周期校验\n');
  for (const check of checks) {
    console.log(
      check.ok
        ? `  ✓ ${check.name}：${check.value}`
        : `  ✗ ${check.name}：${check.detail}${check.note ? `（${check.note}）` : ''}`,
    );
  }
  console.log(`\n${checks.length} 项，通过 ${checks.length - failed.length}，失败 ${failed.length}`);
}

process.exit(failed.length === 0 ? 0 : 1);
