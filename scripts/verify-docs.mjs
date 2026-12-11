/**
 * README 事实校验。
 *
 * 文档里的数字会随代码漂移：加了几个文件、改了几行、产物变大变小，
 * README 不会自动跟着变，读者拿到的就是错的。这个脚本在 CI 里跑，
 * 把「可以从仓库现状重新算出来」的数字全部核对一遍，不一致就让构建失败。
 *
 * 只校验能确定性重算的事实。主观描述、性能体感、外部链接状态不在范围内。
 *
 * 用法：node scripts/verify-docs.mjs [--json]
 * 退出码：0 全部一致；1 有不一致
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { join, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';

import { MATRIX, computeMatrix, parseTokens } from './lib/contrast.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const README = join(ROOT, 'README.md');
const README_EN = join(ROOT, 'README_EN.md');
const JSON_OUT = process.argv.includes('--json');

/* ─────────────── 采集事实 ─────────────── */

/** 源文件与总行数。口径：src 下所有 .ts / .tsx / .css，排除 dev-preview 调试入口 */
function sourceStats() {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx|css)$/.test(name)) files.push(full);
    }
  };
  walk(join(ROOT, 'src'));

  const counted = files.filter((f) => !f.endsWith('dev-preview.tsx'));
  // 行数按 wc -l 口径：只数换行符，文件末尾没换行的最后一行不计。
  // 与开发者在终端里 `wc -l` 看到的结果保持一致，避免同一事实两个数。
  const lines = counted.reduce(
    (sum, f) => sum + (readFileSync(f, 'utf8').match(/\n/g) ?? []).length,
    0,
  );
  return { files: counted.length, lines };
}

/** 构建产物：文件数、总字节、各条目 gzip 字节 */
function distStats() {
  const dir = join(ROOT, 'dist');
  if (!existsSync(dir)) return null;

  const all = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else all.push(full);
    }
  };
  walk(dir);

  const total = all.reduce((s, f) => s + statSync(f).size, 0);

  const byPattern = (re) => all.find((f) => re.test(f));
  /*
   * 图标合计：README 的 12.1 表格里有一行「图标合计」，历轮从未被校验过 ——
   * 换一次图标导出尺寸，这一格就静静变成错数，而其余四行仍然全绿。
   * 口径写死在扩展名上（png / svg，除去 favicon 与 maskable 之外全算图标），
   * 与文档里「192 / 512 / maskable / apple-touch」的说明一致。
   */
  const icons = all.filter((f) => /icons\/.*\.(png|svg)$/.test(f));
  const entry = byPattern(/assets\/index-.*\.js$/);
  const css = byPattern(/assets\/index-.*\.css$/);
  const adb = byPattern(/assets\/adb-.*\.js$/);
  const html = byPattern(/index\.html$/);

  const gz = (f) => (f ? gzipSync(readFileSync(f)).length : 0);
  const raw = (f) => (f ? statSync(f).size : 0);

  return {
    count: all.length,
    totalBytes: total,
    entryRaw: raw(entry),
    entryGz: gz(entry),
    cssRaw: raw(css),
    cssGz: gz(css),
    adbRaw: raw(adb),
    adbGz: gz(adb),
    htmlRaw: raw(html),
    htmlGz: gz(html),
    firstScreenRaw: raw(entry) + raw(css) + raw(html),
    firstScreenGz: gz(entry) + gz(css) + gz(html),
    iconBytes: icons.reduce((sum, f) => sum + statSync(f).size, 0),
  };
}

/**
 * 工具数量。
 *
 * 直接读源码数 `id: '` 会漏掉品牌工具的模板字符串（`vendor.${v}.scan`），
 * 所以用 esbuild 打成 bundle 后取运行时数组长度，得到的是真实注册数。
 */
async function toolStats() {
  const out = join(ROOT, '.verify-tools.tmp.bundle.mjs');
  try {
    execFileSync(
      join(ROOT, 'node_modules/.bin/esbuild'),
      ['src/tools/builtin.ts', '--bundle', '--format=esm', '--platform=node', `--outfile=${out}`, '--log-level=error'],
      { cwd: ROOT, stdio: 'pipe' },
    );
    const mod = await import(`file://${out}?t=${Date.now()}`);
    const all = mod.BUILTIN_TOOLS ?? [];
    const vendorTools = all.filter((t) => t.module === 'vendor');
    const brands = [...new Set(vendorTools.map((t) => t.vendor))];
    const generic = all.length - vendorTools.length;
    return { total: all.length, generic, perBrand: generic + 2, brands: brands.length };
  } finally {
    if (existsSync(out)) unlinkSync(out);
  }
}

/**
 * 单元测试用例数。
 *
 * 直接数源码里的 `it(` 不可靠（循环、`it.each`、跳过都会算错），
 * 所以真跑一遍 vitest 取 JSON 报告里的总数 —— 这个数字才是 CI 里实际通过的用例数。
 * 代价是多跑一次测试（约 0.2 秒），换来文档里的数字永远等于真实结果。
 */
function testStats() {
  const out = join(tmpdir(), `webroit-vitest-${process.pid}.json`);
  try {
    execFileSync(
      // 复用当前 Node 解释器，而不是 .bin 里的 #!/usr/bin/env node。
      // 本机存在多个 Node 版本时，后者可能挑到一个与原生依赖签名不兼容的版本；
      // CI 的 Node 20 与本地工具链都应保持「谁启动校验、谁运行测试」。
      process.execPath,
      [join(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', '--reporter=json', `--outputFile=${out}`],
      { cwd: ROOT, stdio: 'pipe' },
    );
    const report = JSON.parse(readFileSync(out, 'utf8'));
    return {
      files: report.testResults?.length ?? 0,
      total: report.numTotalTests ?? 0,
      passed: report.numPassedTests ?? 0,
    };
  } catch (error) {
    // 测试跑挂时既可能没有报告也可能有部分报告：都当作「无法重算」处理
    return { error: error instanceof Error ? error.message.split('\n')[0] : String(error) };
  } finally {
    rmSync(out, { force: true });
  }
}

/** any 使用分布。先剥掉注释再数，避免文档里提到 `as any` 被误算 */
function anyStats() {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(name)) files.push(full);
    }
  };
  walk(join(ROOT, 'src'));

  const re = /(?::\s*any\b)|(?:<any>)|(?:\bas\s+any\b)|(?:\bany\[\])/g;
  const stripComments = (code) =>
    code
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:\\])\/\/.*$/gm, '$1');

  const perFile = new Map();
  for (const f of files) {
    const n = (stripComments(readFileSync(f, 'utf8')).match(re) ?? []).length;
    if (n) perFile.set(f.replace(ROOT + '/', ''), n);
  }
  const total = [...perFile.values()].reduce((a, b) => a + b, 0);
  return { total, perFile, cleanFiles: files.length - perFile.size, files: files.length };
}

/* ─────────────── 校验 ─────────────── */

const checks = [];
/** real = 从仓库重新算出的值，doc = README 里写的值 */
const fail = (name, real, doc, note) => checks.push({ ok: false, name, real, doc, note });
const pass = (name, value) => checks.push({ ok: true, name, value });

const readme = readFileSync(README, 'utf8');
const readmeEn = existsSync(README_EN) ? readFileSync(README_EN, 'utf8') : '';

const near = (a, b, tol = 0.06) => Math.abs(a - b) / Math.max(b, 1) <= tol;
const kb = (bytes) => (bytes / 1024).toFixed(1);

// 1. 源文件数与行数
{
  const { files, lines } = sourceStats();
  const m = readme.match(/代码规模 \| (\d+) 个源文件、([\d,]+) 行/);
  if (!m) fail('README 代码规模条目', '存在', '未找到');
  else {
    m[1] === String(files)
      ? pass('源文件数', files)
      : fail('源文件数', files, m[1], 'README 表格「代码规模」');
    const claimed = Number(m[2].replace(/,/g, ''));
    /*
     * 行数改成精确相等，不再留 6% 容差。
     *
     * 容差是为了「改几行不想每次都动文档」，代价是它把缺陷掩盖了：
     * T-028 之后实测 148 行差距也在容差内（21,694 对 21,838），
     * 而那段差距正是一整轮新增的代码 —— 文档说着旧规模，读者拿到的
     * 是一份对不上的仓库。行数是个能精确重算的数，就没有理由放水；
     * 真嫌麻烦时正确做法是让脚本自动改写文档，不是放宽判据。
     */
    claimed === lines
      ? pass('代码总行数', `${lines}（README 一致）`)
      : fail('代码总行数', lines, claimed, '按 scripts/verify-docs.mjs 的 sourceStats() 重算');
  }
}

// 2. 产物规模
{
  const d = distStats();
  if (!d) fail('dist 存在', '已构建', '缺失', 'CI 里须在 build 之后运行');
  else {
    const m = readme.match(/产物规模 \| (\d+) KB \/ (\d+) 个文件/);
    if (!m) fail('README 产物规模条目', '存在', '未找到');
    else {
      near(Number(m[1]), d.totalBytes / 1024, 0.05)
        ? pass('产物总 KB', kb(d.totalBytes))
        : fail('产物总 KB', kb(d.totalBytes), m[1]);
      m[2] === String(d.count)
        ? pass('产物文件数', d.count)
        : fail('产物文件数', d.count, m[2]);
    }

    // 12.1 表格里的 gzip 数字
    const rows = [
      [/`index-\*\.js` \| ([\d.]+) KB \| ([\d.]+) KB/, d.entryRaw, d.entryGz, 'index-*.js'],
      [/`index-\*\.css` \| ([\d.]+) KB \| ([\d.]+) KB/, d.cssRaw, d.cssGz, 'index-*.css'],
      [/`adb-\*\.js` \| ([\d.]+) KB \| ([\d.]+) KB/, d.adbRaw, d.adbGz, 'adb-*.js'],
      [/`index\.html` \| ([\d.]+) KB \| ([\d.]+) KB/, d.htmlRaw, d.htmlGz, 'index.html'],
    ];
    for (const [re, rawB, gzB, label] of rows) {
      const mm = readme.match(re);
      if (!mm) { fail(`${label} 性能行`, '存在', '未找到'); continue; }
      const okRaw = near(Number(mm[1]), rawB / 1024, 0.05);
      const okGz = near(Number(mm[2]), gzB / 1024, 0.05);
      okRaw && okGz
        ? pass(`${label} 体积`, `${kb(rawB)} / ${kb(gzB)} KB`)
        : fail(`${label} 体积`, `${kb(rawB)} / ${kb(gzB)} KB`, `${mm[1]} / ${mm[2]} KB`);
    }

    /*
     * 图标合计与首屏合计。
     *
     * 这两行从前没有判据：图标那一格是四个 PNG 相加，首屏那一格是
     * JS + CSS + HTML 原体相加，都要能重算。首屏的 gzip 那一半只核 5% 容差 ——
     * 三个文件各自 gzip 后再相加，与整体压缩的差别在 1 KB 量级。
     */
    const iconRow = readme.match(/图标合计 \| ([\d.]+) KB/);
    iconRow
      ? near(Number(iconRow[1]), d.iconBytes / 1024, 0.03)
        ? pass('图标合计体积', kb(d.iconBytes))
        : fail('图标合计体积', kb(d.iconBytes), iconRow[1])
      : fail('README 图标合计条目', '存在', '未找到');

    const firstRow = readme.match(/\*\*首屏合计\*\* \| \*\*约 ([\d.]+) KB\*\* \| \*\*约 ([\d.]+) KB\*\*/);
    if (!firstRow) {
      fail('README 首屏合计条目', '存在', '未找到');
    } else {
      const okRaw = near(Number(firstRow[1]), d.firstScreenRaw / 1024, 0.03);
      const okGz = near(Number(firstRow[2]), d.firstScreenGz / 1024, 0.05);
      okRaw && okGz
        ? pass('首屏合计体积', `${kb(d.firstScreenRaw)} / ${kb(d.firstScreenGz)} KB`)
        : fail(
            '首屏合计体积',
            `${kb(d.firstScreenRaw)} / ${kb(d.firstScreenGz)} KB`,
            `${firstRow[1]} / ${firstRow[2]} KB`,
          );
    }
  }
}

// 3. 工具数量
/*
 * 判据从「文档里必须有这串字」改成「文档里的数字必须等于实测」。
 *
 * 原来的三处断言把文案本身写死了（/当前 53 项功能/、/原生 Android 设备显示 51 项/、
 * /61 个 `Tool` 对象/）。工具数从 47 涨到 61 之后，文档跟着改了措辞，
 * 断言却还在找旧字符串 —— 于是三条同时报「文档写 null」，
 * 而 null 不是文档里的任何数：它只是「没匹配到」的占位。
 * 这种判据把「文案变了」误报成「数字错了」，违反的正是本脚本第一行的承诺：
 * 只校验能确定性重算的事实。数字该核，措辞不该锁。
 *
 * 现在从文档里抽出数字再比：抽不到才算缺条目，抽到但与实测不符才算错数，
 * 两种情况必须能分辨 —— 否则读者无法判断该改文案还是改代码。
 */
{
  const t = await toolStats();
  const num = (re) => {
    const m = readme.match(re);
    return m ? Number(m[1]) : null;
  };
  const numEn = (re) => {
    const m = readmeEn.match(re);
    return m ? Number(m[1]) : null;
  };

  const totalCn = num(/当前 (\d+) 项功能/);
  const totalEn = numEn(/Working prototype: (\d+) tools implemented/);
  if (totalCn === null && totalEn === null) fail('README 工具总数声明', t.total, '两条都未找到');
  else {
    totalCn === t.total
      ? pass('工具总数（中文）', t.total)
      : fail('工具总数（中文）', t.total, totalCn, '「当前 N 项功能」');
    totalEn === t.total
      ? pass('工具总数（英文）', t.total)
      : fail('工具总数（英文）', t.total, totalEn, '「Working prototype: N tools」');
  }

  const brandCn = num(/品牌设备上?可见 (\d+) 项/);
  const brandEn = numEn(/(\d+) on a listed vendor device/);
  brandCn === t.perBrand
    ? pass('品牌设备工具数（中文）', t.perBrand)
    : fail('品牌设备工具数（中文）', t.perBrand, brandCn, '「品牌设备…可见 N 项」');
  brandEn === t.perBrand
    ? pass('品牌设备工具数（英文）', t.perBrand)
    : fail('品牌设备工具数（英文）', t.perBrand, brandEn, '「N on a listed vendor device」');

  const stockCn = num(/其余设备可见 (\d+) 项/);
  const stockEn = numEn(/(\d+) tools on stock Android/);
  stockCn === t.generic
    ? pass('通用设备工具数（中文）', t.generic)
    : fail('通用设备工具数（中文）', t.generic, stockCn, '「其余设备可见 N 项」');
  stockEn === t.generic
    ? pass('通用设备工具数（英文）', t.generic)
    : fail('通用设备工具数（英文）', t.generic, stockEn, '「N tools on stock Android」');

  /* Tool 对象总数：中文写「N 个 `Tool` 对象」，英文写「exports N `Tool` objects」 */
  const objCn = num(/(\d+) 个 `Tool` 对象/);
  const objEn = numEn(/exports (\d+) `Tool` objects/);
  objCn === t.total
    ? pass('Tool 对象总数（中文）', t.total)
    : fail('Tool 对象总数（中文）', t.total, objCn, '「N 个 `Tool` 对象」');
  objEn === t.total
    ? pass('Tool 对象总数（英文）', t.total)
    : fail('Tool 对象总数（英文）', t.total, objEn, '「exports N `Tool` objects」');

  if (t.brands !== 5) fail('品牌数', t.brands, 5, '文档按 5 个品牌描述');
  else pass('品牌数', 5);
}

// 4. any 分布：全仓零 any 是硬指标
{
  const a = anyStats();
  const declared = readme.match(/全仓 (\d+) 个 `?\.ts`? \/ `?\.tsx`? 文件、(\d+) 处 `any`/);

  // 每个文件都必须零 any；一旦有文件出现 any，直接点名
  if (a.total === 0) {
    pass('全仓零 any', `${a.files} 个文件`);
  } else {
    const detail = [...a.perFile.entries()].map(([f, n]) => `${f}: ${n}`).join('、');
    fail('全仓零 any', detail, 0, '出现 any 请先修掉；确实无法修再加回例外并在文档说明');
  }

  // README 声明的「N 个文件、M 处 any」两个数都要与实际一致
  if (!declared) {
    fail('README 零 any 声明', '存在', null, '未找到「全仓 N 个 .ts / .tsx 文件、M 处 any」');
  } else {
    Number(declared[1]) === a.files
      ? pass('源文件数（any 口径）', a.files)
      : fail('源文件数（any 口径）', a.files, Number(declared[1]), 'README 写的是旧值');
    Number(declared[2]) === a.total
      ? pass('any 处数（文档一致）', a.total)
      : fail('any 处数（文档一致）', a.total, Number(declared[2]));
  }

  // 英文档同样要能核对
  if (readmeEn) {
    const en = readmeEn.match(/(\d+) `?\.ts`? \/ `?\.tsx`? files, (\d+) places? of `any`/);
    if (!en) fail('README_EN 零 any 声明', '存在', null, '未找到「N .ts / .tsx files, M places of any」');
    else if (Number(en[1]) === a.files && Number(en[2]) === a.total) pass('README_EN 零 any', `${a.files} / ${a.total}`);
    else fail('README_EN 零 any', `${a.files} / ${a.total}`, `${en[1]} / ${en[2]}`);
  }
}

// 5. 单元测试用例数
{
  const t = testStats();
  if (t.error) {
    fail('单元测试', '可运行', `运行失败：${t.error}`);
  } else {
    /*
     * 同一组数字在文档里往往写不止一处：命令行注释里一处、正文解释里一处。
     * 这里原来是 `match()`，只核对第一处，于是第二处写旧值照样全绿 ——
     * 实测 README_EN 正文一处长期停在「24 files, 383 cases」，而门禁一直是过的。
     * 改用 `matchAll` 逐处核对：每一处都必须等于实测值，报错时点出行号。
     * 通过项里带「N 处」，是为了让覆盖面本身可审计 —— 只核一处和核三处，
     * 从结果上看必须能区分开。
     */
    const scan = (text, re) =>
      [...text.matchAll(re)].map((m) => ({
        line: text.slice(0, m.index).split('\n').length,
        files: Number(m[1]),
        total: Number(m[2]),
      }));

    const zhHits = scan(readme, /共 (\d+) 个文件、(\d+) 个用例/g);
    if (zhHits.length === 0) {
      fail('README 单元测试用例数声明', t.total, null, '未找到「共 N 个文件、M 个用例」');
    } else {
      const badFiles = zhHits.filter((h) => h.files !== t.files);
      const badTotals = zhHits.filter((h) => h.total !== t.total);
      badFiles.length === 0
        ? pass('测试文件数', `${t.files}（${zhHits.length} 处一致）`)
        : fail('测试文件数', t.files, badFiles.map((h) => `第 ${h.line} 行写 ${h.files}`).join('；'), '每一处「共 N 个文件」都要改');
      badTotals.length === 0
        ? pass('单元测试用例数', `${t.total}（${zhHits.length} 处一致）`)
        : fail('单元测试用例数', t.total, badTotals.map((h) => `第 ${h.line} 行写 ${h.total}`).join('；'), '每一处「M 个用例」都要改');
    }

    if (readmeEn) {
      const enHits = scan(readmeEn, /(\d+) files, (\d+) cases/g);
      if (enHits.length === 0) {
        fail('README_EN 单元测试声明', t.total, null, '未找到「N files, M cases」');
      } else {
        const bad = enHits.filter((h) => h.files !== t.files || h.total !== t.total);
        bad.length === 0
          ? pass('README_EN 单元测试用例数', `${t.files} 文件 / ${t.total} 用例（${enHits.length} 处一致）`)
          : fail(
              'README_EN 单元测试用例数',
              `${t.files} 文件 / ${t.total} 用例`,
              bad.map((h) => `第 ${h.line} 行写 ${h.files} files / ${h.total} cases`).join('；'),
              '每一处「N files, M cases」都要改，不许只改第一处',
            );
      }
    }

    if (t.passed !== t.total) fail('单元测试全部通过', `${t.passed}/${t.total}`, '全部通过');
    else pass('单元测试全部通过', `${t.passed}/${t.total}（${t.files} 个文件）`);
  }
}

// 5b. 配色对比度：直接从 tokens.css 重算，核对 README 的色值表与对数
{
  const css = readFileSync(join(ROOT, 'src/ui/theme/tokens.css'), 'utf8');
  const tokens = parseTokens(css);
  if (!tokens.dark || !tokens.light) {
    fail('tokens.css 可解析', '深浅两套主题', '至少一套未解析出');
  } else {
    const all = [
      ...computeMatrix(tokens.dark, 'dark'),
      ...computeMatrix(tokens.light, 'light'),
    ];
    const bad = all.filter((m) => m.ratio === null || m.ratio < m.need);

    // 色对总数：README 中英文里每一处「N 对色 / N colour pairs」都必须等于实际枚举数
    // 只认「N 对色全部达标」与「N 对色，含…」这两种当前生效的表述；
    // 「早期只测 4 对色」是历史叙述，不该被当成现在的数量，故排除。
    const zhCounts = [
      ...readme.matchAll(/(\d+) 对色全部达标/g),
      ...readme.matchAll(/矩阵（(\d+) 对色，/g),
    ].map((m) => Number(m[1]));
    const enCounts = [...readmeEn.matchAll(/(\d+) colour pairs (?:pass|,)/g)].map((m) => Number(m[1]));
    const allCounts = [...zhCounts, ...enCounts];
    if (allCounts.length === 0) {
      fail('README 对比度对数条目', MATRIX.count, null, '未找到「N 对色」');
    } else if (allCounts.every((n) => n === MATRIX.count) && all.length === MATRIX.count) {
      pass('对比度色对数', `${MATRIX.count}（中文 ${zhCounts.length} 处 + 英文 ${enCounts.length} 处，均一致）`);
    } else {
      fail('对比度色对数', MATRIX.count, allCounts.join(' / '));
    }

    bad.length === 0
      ? pass('对比度全部达标', `${all.length} 对色均 ≥ 各自门槛`)
      : fail('对比度不达标', bad.length, 0, bad.map((b) => `${b.theme}/${b.fgName}:${b.ratio?.toFixed(2)}`).join(' '));

    // README 表格里的每个具体比值都必须与重算结果一致
    const rowRe = /\|\s*`(--[a-z-]+|#[0-9a-fA-F]{6})`(?: on `(--[a-z-]+)`)?\s*\|\s*([\d.]+):1\s*\|\s*([\d.]+):1\s*\|\s*([\d.]+):1\s*\|/g;
    let row;
    let checked = 0;
    const mismatched = [];
    while ((row = rowRe.exec(readme))) {
      const fg = row[1];
      const bg = row[2] ?? null;
      const darkDoc = Number(row[3]);
      const lightDoc = Number(row[4]);
      // 表里取的是「最紧的一对」：某前景在全部背景中的最小比值
      const pick = (theme) => {
        const rows = all.filter(
          (m) => m.theme === theme && m.fgName === fg && (bg ? m.bgName === bg : true),
        );
        if (!rows.length) return null;
        return Math.min(...rows.map((m) => m.ratio));
      };
      const d = pick('dark');
      const l = pick('light');
      if (d === null || l === null) continue;
      checked++;
      if (d.toFixed(2) !== darkDoc.toFixed(2) || l.toFixed(2) !== lightDoc.toFixed(2)) {
        mismatched.push(`${fg} 文档 ${darkDoc}/${lightDoc} 实测 ${d.toFixed(2)}/${l.toFixed(2)}`);
      }
    }
    if (checked < 8) {
      fail('README 对比度表格行数', '≥8', checked, '表格缺失或被改写');
    } else if (mismatched.length) {
      fail('README 对比度表格数值', '与实测一致', mismatched.length, mismatched.join('；'));
    } else {
      pass('README 对比度表格', `${checked} 行与实测一致`);
    }
  }
}

// 5c. Service Worker 预缓存清单：必须是 dist 的全部文件（sw.js 自身除外）
{
  const dist = join(ROOT, 'dist');
  const swPath = join(dist, 'sw.js');
  if (!existsSync(swPath)) {
    fail('dist/sw.js 存在', '已注入版本与预缓存', '缺失', 'CI 里须在 build 之后运行');
  } else {
    const sw = readFileSync(swPath, 'utf8');
    const m = sw.match(/const PRECACHE = \[([\s\S]*?)\];/);
    if (!m) fail('sw.js 预缓存清单', '可解析', '未找到 PRECACHE 数组');
    else {
      const listed = [...m[1].matchAll(/'\.\/([^']+)'/g)].map((x) => x[1]).sort();

      // dist 里的全部文件，排除 sw.js 自身（它是策略执行者，不被缓存）
      const all = [];
      const walkDist = (d) => {
        for (const name of readdirSync(d, { withFileTypes: true })) {
          const full = join(d, name.name);
          if (name.isDirectory()) walkDist(full);
          else all.push(full.slice(dist.length + 1).split(sep).join('/'));
        }
      };
      walkDist(dist);
      const expected = all.filter((f) => f !== 'sw.js').sort();

      const missing = expected.filter((f) => !listed.includes(f));
      const extra = listed.filter((f) => !expected.includes(f));

      if (missing.length === 0 && extra.length === 0) {
        pass('预缓存覆盖全部产物', `${listed.length} 个文件（dist ${all.length} 个，排除 sw.js）`);
      } else {
        fail(
          '预缓存清单与 dist 一致',
          `缺 ${missing.length} / 多 ${extra.length}`,
          '完全一致',
          [...missing.map((f) => `缺 ${f}`), ...extra.map((f) => `多 ${f}`)].join('、'),
        );
      }

      // README 里出现的预缓存文件数必须等于实际条数
      const zhCounts = [...readme.matchAll(/预缓存 (\d+) 个(?:界面)?文件/g)].map((x) => Number(x[1]));
      const enCounts = [...readmeEn.matchAll(/[Pp]recaches (\d+) (?:interface )?files|[Pp]recache \| (\d+) files/g)]
        .map((x) => Number(x[1] ?? x[2]));
      const declaredCounts = [...zhCounts, ...enCounts];
      if (declaredCounts.length === 0) {
        fail('README 预缓存条数条目', listed.length, null, '未找到「预缓存 N 个文件」');
      } else if (declaredCounts.every((n) => n === listed.length)) {
        pass('README 预缓存条数', `${listed.length}（中文 ${zhCounts.length} 处 + 英文 ${enCounts.length} 处，均一致）`);
      } else {
        fail('README 预缓存条数', listed.length, declaredCounts.join(' / '));
      }
    }
  }
}

// 5d. 偏好设置面板：README 9.2 描述的那个入口必须真的存在且被挂载
/*
 * 这条校验的来历：README 9.2 曾写着「设置项在界面右上角的主题按钮旁」，
 * 而代码里根本没有这个入口 —— 六项偏好字段齐全、消费方也都就绪，
 * 唯独没有任何界面能改它们。文档描述了一个不存在的能力，比缺功能更糟。
 *
 * 所以这里断言的是一条完整的链（与 verify-copy 的提示通路同理）：
 *   字段存在（storage.ts）→ 面板能改（SettingsSheet 引用六个键）
 *   → 面板被挂载（App.tsx 渲染它）→ 文档描述与入口一致（说法不再矛盾）
 * 任一环断开就失败并点名。主题那一条额外要求「改偏好时真的写 data-theme」，
 * 否则会出现「按钮点了、偏好存了、界面不变」这种最难察觉的残缺。
 */
{
  const panelPath = join(ROOT, 'src/ui/components/SettingsSheet.tsx');
  const appPath = join(ROOT, 'src/ui/App.tsx');
  const statePath = join(ROOT, 'src/ui/state/app-state.ts');

  if (!existsSync(panelPath)) {
    fail('偏好面板组件', '存在', '缺失', 'src/ui/components/SettingsSheet.tsx');
  } else if (!existsSync(appPath)) {
    fail('应用外壳', '存在', '缺失', 'src/ui/App.tsx');
  } else {
    const panel = readFileSync(panelPath, 'utf8');
    const app = readFileSync(appPath, 'utf8');

    // 六项用户可改的偏好（lastModule 是导航副产物，不该由用户手改）
    const fields = [
      'theme',
      'terminalFontSize',
      'showCommandEcho',
      'confirmDangerous',
      'batteryWarning',
      'sidebarCollapsed',
    ];
    const missing = fields.filter((f) => !new RegExp(`\\b${f}\\b`).test(panel));
    if (missing.length === 0) pass('偏好面板覆盖字段', `${fields.length} 项`);
    else fail('偏好面板覆盖字段', `缺 ${missing.join('、')}`, fields.length, 'SettingsSheet 未引用这些键');

    const mounted = /import\s*{[^}]*SettingsSheet[^}]*}\s*from/.test(app) && /<SettingsSheet\b/.test(app);
    const hasEntry = /title="偏好设置"/.test(app);
    if (mounted && hasEntry) pass('偏好面板已挂载', 'App.tsx 含入口与渲染');
    else {
      fail(
        '偏好面板已挂载',
        `渲染 ${mounted} / 入口 ${hasEntry}`,
        '两者都要有',
        '缺任一项则用户找不到或打不开面板',
      );
    }

    // 主题必须真正落到 DOM：updatePreferences 里要调用 applyTheme
    const state = existsSync(statePath) ? readFileSync(statePath, 'utf8') : '';
    const themeApplied = /function updatePreferences[\s\S]{0,400}applyTheme\(/.test(state);
    if (themeApplied) pass('主题写入 DOM', 'updatePreferences 调 applyTheme');
    else {
      fail(
        '主题写入 DOM',
        '未调用 applyTheme',
        '须在 updatePreferences 内调用',
        '只存偏好不写 data-theme，按钮点了界面不会变',
      );
    }

    /*
     * 文档口径。要求点：
     * 1. 不得再出现「设置项在界面右上角的主题按钮旁」—— 入口是齿轮按钮，
     *    描述成「主题按钮旁」会让用户对着主题按钮找设置。
     * 2. 必须点名齿轮（或 gear）这个实际入口形态。
     */
    const stale = /设置项在界面右上角的主题按钮旁/.test(readme);
    const namesGear = /齿轮/.test(readme);
    const enGear = /gear/i.test(readmeEn);
    if (stale) {
      fail('README 9.2 入口描述', '已更新', '仍是旧说法', '设置项在界面右上角的主题按钮旁');
    } else if (!namesGear || !enGear) {
      fail('README 9.2 入口描述', '点名齿轮', `中文 ${namesGear} / 英文 ${enGear}`, '入口形态须与实现一致');
    } else {
      pass('README 9.2 入口描述', '中英文均点名齿轮按钮');
    }

    /*
     * 主题按钮的文档承诺必须与实现同形。
     *
     * 为什么这一条进 verify:docs 而不只在 verify-copy：README 5.11 现在写了
     * 一条可观察的承诺 ——「点一次必须翻转」「图标指向点完会变成的样子」。
     * 承诺写进文档就有被读者当契约的可能，而契约自己得有人守。
     * verify:copy 守的是实现形状（函数存在、接线正确），这里守的是
     * **文档里说的那三条与代码里的那三条是同一件事**：
     *   1. 文档写了「屏幕当前颜色的反面」这一约束，代码里就必须有 resolveTheme 推导
     *   2. 文档写了 14 项探针，package.json 与 CI 里就得真的有 verify:toggle
     * 文档写了却没人跑，是最坏的一种：读者以为有保障。
     */
    const docClaimsFlip = /点一次纹丝不动|屏幕当前颜色的反面/.test(readme);
    const docClaimsProbe = /`verify:toggle`（真浏览器 (\d+) 项）/.exec(readme);
    const applied = /export function nextThemeOnToggle\s*\(/.test(
      existsSync(join(ROOT, 'src/ui/theme/apply.ts'))
        ? readFileSync(join(ROOT, 'src/ui/theme/apply.ts'), 'utf8')
        : '',
    );
    const pkgScripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts ?? {};
    const hasToggleScript = typeof pkgScripts['verify:toggle'] === 'string';

    if (!docClaimsFlip) {
      fail('README 5.11 主题按钮承诺', '写明「点一次必须翻转」', '未写', '承诺不写进文档，读者无从判断这是有意为之');
    } else if (!applied) {
      fail('README 5.11 主题按钮承诺', 'apply.ts 有 nextThemeOnToggle', '缺失', '文档承诺了这一条，代码里却没有对应实现');
    } else if (!docClaimsProbe) {
      fail(
        'README 5.11 探针声明',
        '写明 verify:toggle 项数',
        '未写',
        '写了承诺不写谁在守，读者会以为没人守',
      );
    } else if (!hasToggleScript) {
      fail('README 5.11 探针声明', 'package.json 有 verify:toggle', '缺失', '文档点名了这个脚本，脚本却不存在');
    } else {
      pass('README 5.11 主题按钮承诺', `文档与实现同形，探针 ${docClaimsProbe[1]} 项已接线`);
    }
  }
}

// 5e. 应急重置页的退出通路：进得去必须也出得来
/*
 * 这条校验的来历：应急页有两种入口（`#/reset-display` 与 `?reset-display`），
 * 而「返回主界面」原来是个 `<a href="#/">` —— 只改 hash。
 * 从查询串进来的人点完，地址变成 `/?reset-display#/`，判定条件里的
 * 查询串那一支依然成立，页面纹丝不动。**进得去、出不来，逃生通道自己锁死。**
 * 而无头 Chrome 实测也证实了：`.emergency` 仍在、`.app` 不出现。
 *
 * 所以断言的是「退出动作覆盖了两种入口」这件事本身：
 *   1. 存在路由层，且它的退出函数会清掉查询串标记（纯函数，可静态读）
 *   2. 应急页的退出按钮调的是这个函数，而不是自己拼 `href="#/"`
 *   3. App 的页面判定用同一份路由，不再各存一份 hash 常量
 */
{
  const routePath = join(ROOT, 'src/ui/routing/route.ts');
  const emergencyPath = join(ROOT, 'src/ui/views/EmergencyReset.tsx');
  const appPath = join(ROOT, 'src/ui/App.tsx');

  if (!existsSync(routePath)) {
    fail('应急页退出通路', '路由层存在', '缺失', 'src/ui/routing/route.ts');
  } else if (!existsSync(emergencyPath) || !existsSync(appPath)) {
    fail('应急页退出通路', '组件存在', '缺失', 'EmergencyReset.tsx / App.tsx');
  } else {
    const routeText = readFileSync(routePath, 'utf8');
    const emergencyText = readFileSync(emergencyPath, 'utf8');
    const appText = readFileSync(appPath, 'utf8');

    // 1. 判定函数必须两种入口都认，否则「出得来」无从谈起（根本进不去）
    const hasFlag = /EMERGENCY_FLAG\s*=\s*'reset-display'/.test(routeText);
    const hasHash = /EMERGENCY_HASH\s*=\s*'#\/reset-display'/.test(routeText);
    const readsSearch = /URLSearchParams\s*\(\s*search\s*\)/.test(routeText);
    const clearsFlag = /params\.delete\(\s*EMERGENCY_FLAG\s*\)/.test(routeText);

    // 2. 退出动作两处都清：查 search 清空 + 查 hash 清空，缺一即为原缺陷
    const clearsBoth = /nextHash\s*=\s*hash\s*===\s*EMERGENCY_HASH/.test(routeText) && clearsFlag;

    if (hasFlag && hasHash && readsSearch && clearsFlag) {
      pass('应急页双入口', 'hash 与查询串都认，退出时清查询串标记');
    } else {
      fail(
        '应急页双入口',
        `flag ${hasFlag} / hash ${hasHash} / 读查询串 ${readsSearch} / 清标记 ${clearsFlag}`,
        '四项都要有',
        '只认一种入口或退出只清一处，都会让用户进得去出不来',
      );
    }

    clearsBoth
      ? pass('应急页退出清两处标记', 'hash 与查询串同时清')
      : fail('应急页退出清两处标记', '只清一处', '两处都要清', '这正是本轮修的缺陷');

    // 3. 应急页不得再自己拼 `href="#/"`：那正是失效的旧实现
    /*
     * 必须先剥掉块注释再扫。
     *
     * 本仓库的注释习惯是「引用旧写法，说明为什么改成现在这样」，
     * 而 JSX 的块注释 `{/* ... *\/}` 内层行并不以 `*` 开头 ——
     * 按行首字符跳过注释的老办法会漏掉它们，把说明文字当成真代码，
     * 于是这条断言永远为红。剥注释比逐行猜可靠。
     */
    const codeOnly = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const handRolled = /href="#\/"/.test(codeOnly(emergencyText));
    /*
     * 判据允许带实参：T-042 之后退出要交出「落到哪一屏」的 hash
     * （`leaveEmergency(hashForModule(...))`），不带参数时退出地址是光秃秃的 `/`，
     * 下一次刷新会被判成「没指定分区」，用户刚看到的那一屏又变了。
     * 第一版只认 `onClick={leaveEmergency}`（无括号），把正确写法判红 ——
     * 判据误报比没有判据更坏，它教人忽略红灯。
     */
    const usesLeave =
      /leaveEmergency/.test(emergencyText) && /onClick=\{\s*(?:\(\s*\)\s*=>\s*)?leaveEmergency\s*\(/.test(emergencyText);
    if (handRolled) {
      fail('应急页退出按钮', '用 leaveEmergency()', '仍有 href="#/"', '只改 hash 对查询串入口无效');
    } else if (!usesLeave) {
      fail('应急页退出按钮', '用 leaveEmergency()', '未调用', '退出必须走路由层，否则容易再漏一处');
    } else {
      pass('应急页退出按钮', '走 leaveEmergency()');
    }

    // 3b. 退出要带上分区回落地址（T-042）：否则退出后地址是 `/`，刷新又变一屏
    const restoresModule = /leaveEmergency\s*\(\s*hashForModule\s*\(/.test(emergencyText);
    if (!restoresModule) {
      fail(
        '应急页退出带回分区',
        'leaveEmergency(hashForModule(...))',
        '未带回落分区',
        '退出后地址是光秃秃的 `/`，刷新时被判成「没指定分区」，用户刚看到的那一屏又变了',
      );
    } else {
      pass('应急页退出带回分区', '退出时把当前分区的 hash 交回地址');
    }

    // 4. App 不得再自己维护一份应急判定：两份判定必然再次分叉
    const localJudge = /function\s+isEmergencyRoute|const\s+EMERGENCY_HASH/.test(appText);
    const usesRoute = /import\s*{[^}]*\broute\b[^}]*}\s*from\s*'@\/ui\/routing\/route'/.test(appText);
    if (localJudge) {
      fail('应急页判定单一真源', 'App 用 route 信号', 'App 里仍有本地判定', '两份判定会再次分叉');
    } else if (!usesRoute) {
      fail('应急页判定单一真源', 'App 用 route 信号', 'App 未引用路由层', 'src/ui/App.tsx');
    } else {
      pass('应急页判定单一真源', 'App 订阅 route 信号');
    }

    /*
     * 5. 应急页必须复用共享连接链路，不许自己再拼一遍。
     *
     * 它原来自己调 createSession + createServices，与主界面各一份。
     * 抄出来的那份漏了 `whenDisconnected` 监听 —— 拔掉数据线后，
     * 这一页的「当前连接状态」还写着「已连接」，点还原报的错也没人翻译。
     * 连接链路五个步骤少任何一步都不报错，只是状态悄悄错位。
     */
    const connectPath = join(ROOT, 'src/ui/state/connect.ts');
    if (!existsSync(connectPath)) {
      fail('应急页连接链路', '共享链路存在', '缺失', 'src/ui/state/connect.ts');
    } else {
      const connectText = readFileSync(connectPath, 'utf8');
      const watchesDrop = /whenDisconnected/.test(connectText) && /loseConnection\(/.test(connectText);
      const emergencyUses = /from\s*'@\/ui\/state\/connect'/.test(emergencyText) && /connectDevice\s*\(/.test(emergencyText);
      const emergencyRollsOwn = /createSession\s*\(|createServices\s*\(/.test(emergencyText);

      if (!watchesDrop) {
        fail('连接链路断线监听', '共享链路含 whenDisconnected', '缺失', '拔线后界面会继续显示已连接');
      } else if (emergencyRollsOwn) {
        fail('应急页连接链路', '复用 connectDevice()', '仍自己拼链路', '自拼的那份必然漏步骤');
      } else if (!emergencyUses) {
        fail('应急页连接链路', '复用 connectDevice()', '未引用', 'src/ui/views/EmergencyReset.tsx');
      } else {
        pass('应急页连接链路', '与主界面共用 connectDevice()，含断线监听');
      }
    }
  }
}

// 6. 中英文档章节数一致
if (readmeEn) {
  const count = (text, re) => (text.match(re) ?? []).length;
  const h2zh = count(readme, /^## /gm);
  const h2en = count(readmeEn, /^## /gm);
  const h3zh = count(readme, /^### /gm);
  const h3en = count(readmeEn, /^### /gm);
  h2zh === h2en ? pass('中英文二级标题数', h2zh) : fail('中英文二级标题数', `${h2zh} vs ${h2en}`, '');
  h3zh === h3en ? pass('中英文三级标题数', h3zh) : fail('中英文三级标题数', `${h3zh} vs ${h3en}`, '');
} else fail('README_EN.md', '存在', '缺失');

/*
 * 7. 校验脚本份数：中英文两处都写死了「十一份脚本」这类序数词。
 *
 * 这类数字最容易漂 —— 新增一个 verify / probe 脚本时没人会想到去改那句话，
 * 结果读者看到一个数与 `ls scripts/` 对不上，进而怀疑后面所有数字。
 * 反过来，脚本被删 / 被并进别的文件时那句话也会说谎。
 * 所以直接数 `scripts/` 下的 verify-* 与 probe-*，再和两处文案里写的序数对齐。
 *
 * 只认 `scripts/` 顶层的 `verify-*.mjs` / `probe-*.mjs`：`lib/` 里的共享模块
 * 是被它们 import 的，不是独立可跑的校验。
 *
 * 序数改成解析而不是查表：首版是一张到「十」为止的数组，脚本加到第十一份时
 * `indexOf('十一')` 返回 -1，于是报出「未找到该表述」—— 文档明明写着，
 * 是判据自己不认识。这类「判据能力追不上被测量的东西」的失败最误导人：
 * 它把人往「文档没写」的方向引，而真正要做的是把判据扩上去。
 */

/** 中文数字 → 阿拉伯数字。只处理 1–99，够用了 */
function cnToNumber(text) {
  const DIGIT = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (!text) return null;
  if (!/^[零一二三四五六七八九十]+$/.test(text)) return null;

  // 「十」「十一」「二十」「二十一」这几种形态；纯个位数直接查表
  if (!text.includes('十')) {
    return text.length === 1 ? (DIGIT[text] ?? null) : null;
  }
  const [head, tail] = text.split('十');
  const tens = head === '' ? 1 : (DIGIT[head] ?? null);
  const ones = tail === '' ? 0 : (DIGIT[tail] ?? null);
  if (tens === null || ones === null) return null;
  return tens * 10 + ones;
}

const scriptCount = readdirSync(join(ROOT, 'scripts')).filter((n) => /^(verify|probe)-.+\.mjs$/.test(n)).length;

const zhHit = /(^|\n)([零一二三四五六七八九十]+)份脚本/.exec(readme);
const zhClaim = zhHit ? zhHit[2] : null;
const zhClaimNum = zhClaim ? cnToNumber(zhClaim) : null;

/*
 * 英文序数这里不再用穷举表。
 *
 * 上一版是一张到 `sixteen` 为止的对象，脚本加到第十七份时它报
 * 「判据解析不出数字」—— 文档明明写着 `seventeen scripts`，是判据自己不认。
 * 这与中文那边 `cnToNumber` 修掉的是同一个毛病：**判据的能力追不上被测量的东西**，
 * 而报错文案会把人往「文档没写」的方向引。
 *
 * 改成按词根组合解析：个位 + 可选 `-` + 十位（`twenty-one`），
 * 以及 `ten` / `eleven` / `twelve` / `thirteen`…`nineteen` 这些不规则形态。
 * 20–99 的规则形全部覆盖，够这个数字用到很久以后。
 */
const EN_ONES = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
};
const EN_TEENS = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const EN_TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** 英文序数/基数词 → 数字。不认识的返回 null。 */
function enToNumber(text) {
  if (!text) return null;
  const word = text.toLowerCase();
  if (EN_TEENS[word]) return EN_TEENS[word];
  if (EN_TENS[word]) return EN_TENS[word];
  if (EN_ONES[word]) return EN_ONES[word];
  const parts = word.split('-');
  if (parts.length === 2 && EN_TENS[parts[0]] && EN_ONES[parts[1]]) {
    return EN_TENS[parts[0]] + EN_ONES[parts[1]];
  }
  return null;
}

const enHit = readmeEn ? /(^|\n)([a-z-]+) scripts\b/i.exec(readmeEn) : null;
const enWord = enHit ? enHit[2].toLowerCase() : null;
const enClaimNum = enWord ? enToNumber(enWord) : null;

/*
 * 三种失败要分开报，因为下一步动作完全不同：
 * - 没找到那句话 → 去补文档
 * - 找到了但判据不认识那个词 → 扩判据（本轮踩的就是这条）
 * - 认识但对不上数 → 改文档里的数
 */
if (zhClaim === null) {
  fail('校验脚本份数（中文）', '文档写明「N 份脚本」', '未找到该表述', 'README.md 7.3a 开头');
} else if (zhClaimNum === null) {
  fail(
    '校验脚本份数（中文）',
    `文档写「${zhClaim}份」，判据解析不出数字`,
    '可解析的中文序数',
    `脚本已增到 ${scriptCount} 份，把 cnToNumber 的取值范围扩上去，别改文档去迁就判据`,
  );
} else if (zhClaimNum !== scriptCount) {
  fail('校验脚本份数（中文）', `scripts/ 下 ${scriptCount} 份`, `${zhClaim}份`, '改 7.3a 开头那句');
} else {
  pass('校验脚本份数（中文）', `${zhClaim}份，与 scripts/ 一致`);
}

if (enWord === null) {
  fail('校验脚本份数（英文）', '文档写明「N scripts」', '未找到该表述', 'README_EN.md 7.3a 开头');
} else if (enClaimNum === null) {
  fail(
    '校验脚本份数（英文）',
    `文档写「${enWord} scripts」，判据解析不出数字`,
    '可解析的英文序数',
    `脚本已增到 ${scriptCount} 份，把 EN_ORDINAL 补上去`,
  );
} else if (enClaimNum !== scriptCount) {
  fail('校验脚本份数（英文）', `scripts/ 下 ${scriptCount} 份`, `${enWord} scripts`, '改 7.3a 开头那句');
} else {
  pass('校验脚本份数（英文）', `${enWord}，与 scripts/ 一致`);
}

/* ─────────────── 8. verify:copy 的分段数 ─────────────── */

/*
 * 为什么单列一项：这个数字刚刚漂过，而且漂了很久没人发现。
 *
 * 目录树里写着「提示语、反馈通路与源码禁令（十五段）」，实际已经到二十一段 ——
 * 每一轮往 `verify-copy.mjs` 加一段新判据的人（包括我）都没回头去改那句话。
 * 与 7.3a 的「N 份脚本」同形：**序数词是所有数字里最容易漂的一类**，
 * 因为没有任何断言依赖它，改的时候也不会有报错。
 *
 * 判定口径：数脚本里形如 `/* ─── X. 标题 ─── *\/` 的段落头，
 * 字母必须从 A 连续排到最后一个。连续性也要断 —— 复制粘贴时漏改字母
 * （两个 G）不会影响执行，但说明这一段是抄的、里面的判据很可能忘改。
 */
const copySrc = readFileSync(join(ROOT, 'scripts/verify-copy.mjs'), 'utf8');
const partHeads = [...copySrc.matchAll(/^\/\* ─+ ([A-Z])\. /gm)].map((m) => m[1]);
const partCount = partHeads.length;

/* 连续性：A、B、C… 每个字母的位置必须等于它在字母表里的序号 */
const expectedLetters = partHeads.map((_, i) => String.fromCharCode(65 + i));
const malformed = partHeads.findIndex((letter, i) => letter !== expectedLetters[i]);
if (malformed !== -1) {
  fail(
    'verify:copy 段落字母连续',
    `第 ${malformed + 1} 段是 ${partHeads[malformed]}`,
    `应为 ${expectedLetters[malformed]}`,
    'A→Z 顺序缺一个或重复一个',
  );
} else {
  pass('verify:copy 段落字母连续', `A→${partHeads.at(-1)} 共 ${partCount} 段`);
}

/*
 * 与文档对齐。中文数目录树里那一行，英文数正文开头那句。
 * 两处都只认「跟着 verify-copy 的那句」，避免误抓别段落的序数词。
 */
const copyZhHit = /verify-copy\.mjs[^\n]*（([零一二三四五六七八九十]+)段）/.exec(readme);
const copyEnHit = /`verify:copy` guards one rule[^.]*\.\s*It has ([a-z-]+) parts\./.exec(readmeEn ?? '');
const copyZhNum = copyZhHit ? cnToNumber(copyZhHit[1]) : null;
const copyEnNum = copyEnHit ? enToNumber(copyEnHit[1]) : null;

if (copyZhNum !== partCount) {
  fail(
    'verify:copy 段数（中文）',
    `${partCount} 段`,
    copyZhHit ? `${copyZhHit[1]}段` : '未写该表述',
    '改 README.md 目录树那一行',
  );
} else {
  pass('verify:copy 段数（中文）', `${copyZhHit[1]}段，与脚本一致`);
}

if (copyEnNum !== partCount) {
  fail(
    'verify:copy 段数（英文）',
    `${partCount} 段`,
    copyEnHit ? copyEnHit[1] : '未写该表述',
    '改 README_EN.md 7.3a 开头那句',
  );
} else {
  pass('verify:copy 段数（英文）', `${copyEnHit[1]}，与脚本一致`);
}

/* ─────────────── 输出 ─────────────── */

const failed = checks.filter((c) => !c.ok);

if (JSON_OUT) {
  console.log(JSON.stringify({ ok: failed.length === 0, checks }, null, 2));
} else {
  console.log('README 事实校验\n');
  for (const c of checks) {
    console.log(
      c.ok
        ? `  ✓ ${c.name}：${c.value}`
        : `  ✗ ${c.name}：文档写 ${c.doc}，实际 ${c.real}${c.note ? `（${c.note}）` : ''}`,
    );
  }
  console.log(
    `\n${checks.length} 项，通过 ${checks.length - failed.length}，失败 ${failed.length}`,
  );
  if (failed.length) {
    console.log('\n文档与代码不一致。请更新 README.md 后重新提交。');
  }
}

process.exit(failed.length === 0 ? 0 : 1);
