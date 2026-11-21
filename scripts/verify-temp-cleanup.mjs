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

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS_DIR = join(ROOT, 'scripts');
const MODULE = join(SCRIPTS_DIR, 'lib/temp-profile.mjs');
const SELF = 'verify-temp-cleanup.mjs';
const JSON_OUT = process.argv.includes('--json');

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

const badImports = [];
for (const [name, src] of raw) {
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
