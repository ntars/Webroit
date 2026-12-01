/**
 * 工具体积拆包评估：`src/tools/defs/` 该不该按分区拆成懒加载 chunk。
 *
 * 为什么单独立这一份：
 *
 * T-038 的问题是一个**决策**问题，不是一个缺陷。26 个工具的定义散在 `defs/`
 * 七个文件里，全部进首屏。直觉上「26 个工具只有点到的那个才需要跑」，
 * 所以应该拆包。但这个直觉必须先量化再采纳 —— 拆包不是免费的：
 * 每个 chunk 有自己的导入开销，每个懒加载点要付加载态、失败态、
 * 以及「点了没反应还是正在加载」的判定逻辑。
 *
 * 更关键的是：**工具定义里有一大半根本摘不掉**。界面上的表单是
 * `params` 生成的、置灰与否是 `available()` 决定的、侧边栏分类是 `module`，
 * 这些在渲染列表的那一刻就要用到，拆到懒加载块里等于把首屏推迟到点击之后。
 * 真正能延后的只有 `run()` 执行体 —— 也就是拿到设备命令之后那一段。
 *
 * 所以这一份量的是三件事，全部可复算：
 *
 * A. `defs/` 每个文件对首屏 gzip 的**全部**贡献（把整份模块换成空数组），
 *    份数从 `builtin.ts` 的 import 解析得来，不是写死的。
 * B. 其中**可延后**的部分（只把每个 `run()` 执行体换成空函数，元数据原样保留）。
 * C. 剩下**摘不掉**的元数据 —— 由 A 减 B 推得，不是独立测量，已标注。
 *
 * 判定规则写死在脚本里，不是拍脑袋：
 *
 *   可延后部分占首屏 gzip ≥ 10% 才值得拆。
 *
 * 10% 这个门槛的理由：一次动态导入要付加载态、错误路径、chunk 自身的
 * 导入开销三样东西，而这三样都是「每个工具都要有」的固定成本。
 * 收益低于一成时，换来的复杂度抵不上省下的字节。这条规则一旦被
 * 实测冲破（比如有人给每个工具加了巨大的执行体），本脚本变红，
 * 提示重新评估 —— 而不是让那个结论静静过期。
 *
 * 另外守一条：首屏 gzip 必须在 RULES 定的 400 KB 预算之内。
 * 当前只用了约六分之一，余量充裕，这本身就是「不必为 2 KB 拆包」的依据。
 *
 * 用法：node scripts/verify-split-budget.mjs [--json]
 * 退出码：0 全过；1 有不达标项
 */

import * as esbuild from 'esbuild';
import ts from 'typescript';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const JSON_OUT = process.argv.includes('--json');

const checks = [];
const pass = (name, value) => checks.push({ ok: true, name, value });
const fail = (name, detail, note) => checks.push({ ok: false, name, detail, note });

/* ─────────────── 常量：与源码同源，不另抄一份 ─────────────── */

/**
 * 七个分区文件 → 它导出的数组名。
 *
 * 这份映射**从 `src/tools/builtin.ts` 现解析**，不在这里手抄一份。
 *
 * 手抄的后果实测过一次：把 `vendorToolsAll` 错写成 `vendorTools` 之后，
 * stub 出来的模块根本没有那个导出，esbuild 直接抛
 * `No matching export in "src/tools/defs/vendor.ts"` 并带栈退出 ——
 * 用户看到的是一段构建器堆栈，而不是「映射对不上」这句人话。
 * 更坏的情况是名字恰好也存在、但导出的不是工具数组：那时不报错，
 * `BUILTIN_TOOLS` 里展开一个非数组，量出来的差值是假的，
 * 而脚本会安静地把结论写成「不值得拆」。
 *
 * 所以映射只有源码这一个来源：正则抠 `import { xxxTools } from '@/tools/defs/yyy'`，
 * 抠不到就报红并指名缺哪个文件 —— 判据与源码同源，改一处不会只改一边。
 */
const PARTITIONS = (() => {
  const builtin = readFileSync(join(ROOT, 'src/tools/builtin.ts'), 'utf8');
  /*
   * 两种 import 形态都要认：别名路径 `@/tools/defs/x` 与相对路径 `./defs/x`，
   * 且一条 import 可能带多个名字（`import { deviceTools, deviceInfoTools } from './defs/device'`）。
   *
   * 首版只认「别名 + 单个名字」这一种形态，于是 `defs/device.ts` 从清单里整个消失：
   * A/B/C 三段量的都是「除设备总览之外」的体积，结论却按全量写进文档 ——
   * 数字看着自洽，漏掉的那一项正好是风险最高的三项（重启 / 序列号 / 设备信息）。
   * 单名假设还让「一条 import 带两个名字」的写法被静默吞掉一半。
   */
  const re = /import\s*\{\s*([^}]+?)\s*\}\s*from\s*'(?:@\/tools\/defs|\.\/defs)\/([\w-]+)'/g;
  const byFile = new Map();
  for (const match of builtin.matchAll(re)) {
    const names = match[1]
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean);
    byFile.set(match[2], [...(byFile.get(match[2]) ?? []), ...names]);
  }
  return [...byFile].map(([file, exports]) => ({ file, exports }));
})();

/** 首屏 gzip 预算（KB），与 RULES 第五节「性能」维度一致 */
const BUDGET_KB = 400;

/** 值得拆包的门槛：可延后部分占首屏 gzip 的比例 */
const SPLIT_THRESHOLD_PCT = 10;

/** 文档数字的容差（百分点）：代码一改，占比就会小幅漂移，不该为此报红 */
const DOC_TOLERANCE_PP = 0.5;

/* ─────────────── 映射完整性：先断源，再量数 ─────────────── */

/**
 * 分区清单必须真的从 `builtin.ts` 里解析出来。
 *
 * 这一段跑在任何测量之前：映射为空时后面每一步都在量空气，
 * 而「量空气」的表现恰好是「差值是 0」或「差值是全部」，
 * 两种都会写出一个看着合理的错误结论。所以先断这一步。
 */
if (PARTITIONS.length === 0) {
  console.log('工具体积拆包评估\n');
  console.log('  ✗ 分区映射：从 src/tools/builtin.ts 解析不到任何 import');
  console.log('    （判据读的是 `import { xxxTools } from \'@/tools/defs/yyy\'` 这种形态）');
  console.log('\n1 项，通过 0，失败 1');
  process.exit(1);
}

/** 分区文件都真的存在，避免 stub 一个不存在的路径而静默量不到 */
const missingFiles = PARTITIONS.filter((p) => !existsSync(join(ROOT, 'src/tools/defs', `${p.file}.ts`)));
if (missingFiles.length > 0) {
  console.log('工具体积拆包评估\n');
  console.log(`  ✗ 分区文件缺失：${missingFiles.map((p) => p.file).join('、')}`);
  console.log('\n1 项，通过 0，失败 1');
  process.exit(1);
}

/* ─────────────── 测量工具 ─────────────── */

const DEFS_FILTER = /[\\/]src[\\/]tools[\\/]defs[\\/][\w-]+\.ts$/;

/**
 * 用 TypeScript 语法树定位每个 `run()` 的方法体，只替换那一段文本。
 *
 * 为什么不用正则：`defs/` 里到处是模板字符串（`${detail.name} v${...}`），
 * 也有字符串里出现的 `{`。按花括号配对硬数会被字符串里的括号带偏，
 * 结果是「改错了一大段还以为量的是 run」。
 * 语法树给出的区间是精确的，且能顺带数出替换了几处 —— 应当等于工具总数。
 */
function stubRunBodies(source, fileName) {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const ranges = [];
  const visit = (node) => {
    const isRun =
      (ts.isMethodDeclaration(node) || ts.isPropertyAssignment(node)) &&
      ((ts.isIdentifier(node.name) && node.name.text === 'run') ||
        (ts.isStringLiteral(node.name) && node.name.text === 'run'));
    if (isRun) {
      const target = ts.isMethodDeclaration(node) ? node : node.initializer;
      ranges.push([target.getStart(sf), target.getEnd()]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  // 从后往前替换，前面的区间才不会因长度变化而错位
  ranges.sort((a, b) => b[0] - a[0]);
  let out = source;
  for (const [start, end] of ranges) {
    out = `${out.slice(0, start)}run: async () => ({})${out.slice(end)}`;
  }
  return { code: out, count: ranges.length };
}

/** 把指定分区的模块整体换成空数组；传空数组即完全不干预 */
function stubPartitions(files) {
  const targets = new Set(files);
  return {
    name: 'stub-partitions',
    setup(build) {
      build.onLoad({ filter: DEFS_FILTER }, (args) => {
        const hit = PARTITIONS.find((p) => args.path.endsWith(`/${p.file}.ts`));
        if (!hit || !targets.has(hit.file)) return null;
        // 一个文件可能导出多个工具数组，全部置空，否则「摘掉这一份」仍留着另一半
        return {
          contents: hit.exports
            .map((name) => `export const ${name}: import('@/tools/registry').Tool[] = [];`)
            .join('\n'),
          loader: 'ts',
        };
      });
    },
  };
}

/** 把所有分区的 run() 执行体换成空函数，元数据原样保留 */
const stubRunPlugin = {
  name: 'stub-run-bodies',
  setup(build) {
    build.onLoad({ filter: DEFS_FILTER }, (args) => {
      const source = readFileSync(args.path, 'utf8');
      return { contents: stubRunBodies(source, args.path).code, loader: 'ts' };
    });
  },
};

/**
 * 打一次首屏包，返回原始字节与 gzip 字节。
 *
 * 口径说明：用 esbuild 在内存里打 `src/main.tsx`，与 `verify-docs` 数
 * 「产物 gzip」用同一个压缩器（`zlib.gzipSync` 默认级别），差别只在于
 * 这里是「未分 chunk 的整份」，因为要量的是「这些字节在不在首屏」，
 * 而不是「落到哪个文件」。ADB 传输层设成 external：它本来就是独立的
 * 一个 chunk，留在里面会把分母撑大、把占比压低。
 */
async function measure(plugins = []) {
  const result = await esbuild.build({
    entryPoints: [join(ROOT, 'src/main.tsx')],
    bundle: true,
    write: false,
    minify: true,
    format: 'esm',
    target: 'es2022',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    alias: { '@': join(ROOT, 'src') },
    external: ['@yume-chan/*'],
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.css': 'empty' },
    logLevel: 'error',
    plugins,
  });
  const code = result.outputFiles[0].contents;
  return { raw: code.length, gzip: gzipSync(code).length, code };
}

const kb = (bytes) => (bytes / 1024).toFixed(2);
const pct = (part, whole) => (part / whole) * 100;

/* ─────────────── A. 基线 ─────────────── */

const base = await measure();
pass('首屏包测量', `${kb(base.raw)} KB / gzip ${kb(base.gzip)} KB`);

/* ─────────────── B. defs/ 的全部贡献 ─────────────── */

const allStubbed = await measure([stubPartitions(PARTITIONS.map((p) => p.file))]);
const defsGzip = base.gzip - allStubbed.gzip;
const defsRaw = base.raw - allStubbed.raw;

/**
 * 正向检查：把全部模块都换成空数组后，产物里必须真的少了东西。
 * 少了才算「量到了」；一点没少说明 entry 没引到这些文件，
 * 后面所有占比都是在量空气。
 */
if (defsGzip <= 0) {
  fail(
    'defs/ 确实进了首屏',
    `摘掉 ${PARTITIONS.length} 个模块后 gzip 减少 ${defsGzip} B`,
    '应当为一个正数；若为 0，说明入口没引用这些文件，本次测量无效',
  );
} else {
  pass('defs/ 确实进了首屏', `摘掉 ${PARTITIONS.length} 个模块省 ${kb(defsGzip)} KB（原始 ${kb(defsRaw)} KB）`);
}

/* ─────────────── C. 逐份边际贡献 ─────────────── */

const perFile = [];
for (const part of PARTITIONS) {
  const one = await measure([stubPartitions([part.file])]);
  perFile.push({ ...part, gzip: base.gzip - one.gzip, raw: base.raw - one.raw });
}
perFile.sort((a, b) => b.gzip - a.gzip);

const marginalSum = perFile.reduce((sum, row) => sum + row.gzip, 0);

/* ─────────────── D. 可延后 vs 摘不掉 ─────────────── */

const runStubbed = await measure([stubRunPlugin]);
const deferrableGzip = base.gzip - runStubbed.gzip;

/**
 * 数一下实际替换了几处 run：应当等于工具总数。
 * 少一处就意味着有一个工具的执行体仍留在首屏，占比会被低估。
 */
let runCount = 0;
for (const part of PARTITIONS) {
  const source = readFileSync(join(ROOT, 'src/tools/defs', `${part.file}.ts`), 'utf8');
  runCount += stubRunBodies(source, part.file).count;
}

/* ─────────────── E. 判据 ─────────────── */

const defsPct = pct(defsGzip, base.gzip);
const deferrablePct = pct(deferrableGzip, base.gzip);
const metadataGzip = defsGzip - deferrableGzip;
const metadataPct = pct(metadataGzip, base.gzip);
const baseKb = base.gzip / 1024;

/** 工具总数下限：T-038 立项时是 26，少于 20 说明 AST 匹配明显漏了 */
const MIN_RUN_COUNT = 20;

if (runCount < MIN_RUN_COUNT) {
  fail(
    'run() 定位',
    `只找到 ${runCount} 处 run 执行体`,
    `少于 ${MIN_RUN_COUNT} 处，说明 AST 匹配漏了，占比不可信`,
  );
} else {
  pass('run() 定位', `${runCount} 处执行体全部替换（元数据保留）`);
}

/**
 * 判定规则：可延后部分不到首屏 gzip 的 10%，就明确不拆。
 *
 * 反过来（≥ 10%）报红，提示「拆包这件事重新摆上桌」——
 * 这个脚本的价值不在今天给出绿灯，而在于有人把执行体写胖之后
 * 结论会自动失效，而不是静静躺在文档里骗人。
 */
if (deferrablePct >= SPLIT_THRESHOLD_PCT) {
  fail(
    '拆包判定',
    `可延后部分已占首屏 gzip ${deferrablePct.toFixed(2)}%（门槛 ${SPLIT_THRESHOLD_PCT}%）`,
    '收益已经够大，应按分区做动态导入并补加载态；同时更新文档里的结论',
  );
} else {
  pass(
    '拆包判定：不做',
    `可延后部分仅 ${kb(deferrableGzip)} KB，占首屏 gzip ${deferrablePct.toFixed(2)}%，低于 ${SPLIT_THRESHOLD_PCT}% 门槛`,
  );
}

if (baseKb > BUDGET_KB) {
  fail('首屏 gzip 预算', `${baseKb.toFixed(1)} KB`, `超出 ${BUDGET_KB} KB 预算`);
} else {
  pass('首屏 gzip 预算', `${baseKb.toFixed(1)} KB / ${BUDGET_KB} KB（用了 ${pct(base.gzip, BUDGET_KB * 1024).toFixed(1)}%）`);
}

/* ─────────────── F. README 数字一致 ─────────────── */

/**
 * README 12.3 记了这两个数：defs 的总占比与可延后部分的占比。
 * 它们必须能被本脚本重算出来 —— 否则就是又一组「写完就没人管」的数字。
 *
 * 容差 0.5 个百分点：改代码必然小幅漂移，为此报红只会逼人天天改文档；
 * 但超过半个点就不是噪声了，是结论可能变了的信号。
 *
 * 匹配前先剥掉反引号：表格第一格写作 `` `defs/` 合计占首屏 gzip ``，
 * 标签里的 `defs/` 被行内代码包了一层。首版没剥，报的是「文档未写该表述」——
 * 而文档明明写着，是判据自己被一个反引号挡住了。这类误报最误导人：
 * 它把人往「去补文档」的方向引，而真正要改的是判据。
 */
const readme = readFileSync(join(ROOT, 'README.md'), 'utf8').replace(/`/g, '');

/** 从 README 里抠出一个「约 X%」形态的数字，抠不到返回 null */
function claimAfter(label) {
  const re = new RegExp(`${label}[^\\n]*?约?\\s*([\\d.]+)\\s*%`);
  const hit = re.exec(readme);
  return hit ? Number(hit[1]) : null;
}

const docDefs = claimAfter('defs/ 合计占首屏 gzip');
const docDeferrable = claimAfter('其中可延后');

for (const [label, doc, real] of [
  ['defs/ 合计占首屏 gzip', docDefs, defsPct],
  ['可延后部分占首屏 gzip', docDeferrable, deferrablePct],
]) {
  if (doc === null) {
    fail(`${label}（README）`, '文档写明该占比', '未找到该表述', 'README 12.4 表格');
  } else if (Math.abs(doc - real) > DOC_TOLERANCE_PP) {
    fail(
      `${label}（README）`,
      `文档写 ${doc}%，实测 ${real.toFixed(2)}%`,
      `差 ${Math.abs(doc - real).toFixed(2)} 个百分点，超过 ${DOC_TOLERANCE_PP} 的容差`,
      '改 README 12.4 那两行，让数字跟随代码',
    );
  } else {
    pass(`${label}（README）`, `文档 ${doc}%，实测 ${real.toFixed(2)}%`);
  }
}

/* ─────────────── 输出 ─────────────── */

const failed = checks.filter((c) => !c.ok);

if (JSON_OUT) {
  console.log(
    JSON.stringify(
      {
        ok: failed.length === 0,
        baseGzip: base.gzip,
        defsGzip,
        deferrableGzip,
        metadataGzip,
        runCount,
        perFile: perFile.map((r) => ({ file: r.file, gzip: r.gzip, pct: pct(r.gzip, base.gzip) })),
        checks,
      },
      null,
      2,
    ),
  );
} else {
  console.log('工具体积拆包评估\n');
  console.log(`  首屏包          原始 ${kb(base.raw)} KB · gzip ${kb(base.gzip)} KB`);
  console.log(`  defs/ ${PARTITIONS.length} 份  gzip ${kb(defsGzip)} KB · 占首屏 ${defsPct.toFixed(2)}%`);
  console.log(`  ├ 可延后 run()  gzip ${kb(deferrableGzip)} KB · 占首屏 ${deferrablePct.toFixed(2)}%`);
  console.log(`  └ 摘不掉元数据  gzip ${kb(metadataGzip)} KB · 占首屏 ${metadataPct.toFixed(2)}%（由上行相减推得）`);
  console.log(`  逐份边际合计    gzip ${kb(marginalSum)} KB（${PARTITIONS.length} 份单独摘除的差值相加；`);
  console.log(`                  与「整体摘除」的 ${kb(defsGzip)} KB 不同，因为 gzip 共享字典，属正常现象）\n`);
  console.log('  逐份边际贡献：');
  for (const row of perFile) {
    console.log(
      `    ${row.file.padEnd(8)} gzip ${String(row.gzip).padStart(5)} B  ${pct(row.gzip, base.gzip).toFixed(2)}%`,
    );
  }
  console.log('');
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
