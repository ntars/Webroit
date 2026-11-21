/**
 * CI 覆盖率校验：每一份校验脚本都必须真的在流水线里跑。
 *
 * 为什么要有这一份：
 *
 * 到 T-029 为止，仓库里有十三份校验脚本，而 `.github/workflows/deploy.yml`
 * 只跑了其中七份。剩下六份 —— `verify:theme`（80 对色）、`verify:confirm`（53 项）、
 * `verify:batch`（29）、`verify:cancel`（20）、`verify:focus`（16）、`verify:audit`（16）
 * —— 合共 214 项判据，从未在 CI 里执行过一次。
 *
 * 这不是「曾经进过后来被删」，`git log -S"verify:confirm" -- .github/workflows/deploy.yml`
 * 结果是零次。它们从建起来那天就没进去过。而这些脚本正是历轮修 P0 时建的
 * 防回归线：终端命令卡死、批量失败标记、浮层焦点锁、操作记录清空 ——
 * 每一条都对应一次真实的用户损失。防回归线只靠人记得在本地跑，
 * 那它在别人提交时就是一条断掉的线。
 *
 * 当时 README 给 `verify:theme` 的理由是「需要 Chrome 环境，不便放进 CI」。
 * 这条理由经不起对照：`verify:layout` / `verify:hydrate` / `verify:term` 同样起
 * 无头 Chrome，都在 `ubuntu-latest` 上跑得好，因为它们的候选表里列了
 * `/usr/bin/google-chrome`。真正的原因是那一处把路径写死成了 macOS 的
 * `/Applications/...`，放进去也启动不了 —— 于是「不适合进 CI」这个结论
 * 掩盖了一个可以修的缺陷。
 *
 * 所以这一份守的是**接线**，不是行为：
 *
 * A. 正向：`package.json` 里每一个 `verify:*` 脚本，`deploy.yml` 里都要有一步真的跑它。
 * B. 反向：`deploy.yml` 里跑的每一个 `verify:*` 名字，`package.json` 里都要有 ——
 *    写错一个字母的步骤在 CI 里表现为「命令不存在」，但那一步在新加时就该被拦住。
 * C. 孤儿检查：`scripts/` 下每一份 `verify-*.mjs` / `probe-*.mjs` 都要有 npm script。
 *    有脚本文件却没接线，等于写了一份没人跑的校验 —— 比不写更糟，
 *    因为它看起来像是有保障。
 *
 * 为什么不能只查「deploy.yml 里出现了 verify 这个词」：
 * 文本里出现一次 `verify:theme` 可能是注释、可能是 README 引用被粘进来。
 * 必须按 `run: npm run verify:<name>` 这一步的形状去认，并且一个脚本名
 * 只认一次 —— 同一份脚本被跑两遍，不能把另一份的缺失抵掉。
 *
 * 用法：node scripts/verify-ci-coverage.mjs [--json]
 * 退出码：0 全过；1 有不达标项
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOW = join(ROOT, '.github/workflows/deploy.yml');
const PACKAGE = join(ROOT, 'package.json');
const SCRIPTS_DIR = join(ROOT, 'scripts');
const JSON_OUT = process.argv.includes('--json');

const checks = [];
const pass = (name, value) => checks.push({ ok: true, name, value });
const fail = (name, detail, note) => checks.push({ ok: false, name, detail, note });

/* ─────────────── 读两侧的事实 ─────────────── */

const pkg = JSON.parse(readFileSync(PACKAGE, 'utf8'));
/** package.json 里声明的全部 verify:* 名字（保持声明顺序，报错时好对照） */
const declared = Object.keys(pkg.scripts ?? {}).filter((key) => key.startsWith('verify:'));

const workflow = readFileSync(WORKFLOW, 'utf8');

/**
 * 从 workflow 里抠出「真的会跑的那一步」。
 *
 * 只认 `run: npm run verify:<name>` / `run: npm run verify:<name> -- <args>` 这一种形状。
 * 用行匹配而不是全文 includes：注释里的名字、`#` 后面的说明都不该算数。
 * 已知限制：多行 `run: |` 块里的写法不在本判据覆盖范围内 ——
 * 现有的每一步都是单行 `run:`，真要改成块状时这条会报红，届时补正则即可。
 */
const RAN_PATTERN = /^\s*(?:-\s*)?run:\s*npm run (verify:[a-z-]+)/gm;
const ran = new Set();
for (const match of workflow.matchAll(RAN_PATTERN)) ran.add(match[1]);

/* ─────────────── A. 正向：声明了就必须跑 ─────────────── */

if (declared.length === 0) {
  fail('verify 脚本清单', 'package.json 里一个 verify:* 都没有', '至少一份');
} else {
  const missing = declared.filter((name) => !ran.has(name));
  if (missing.length === 0) {
    pass('声明的校验脚本都在 CI 中', `${declared.length} 份全部有对应步骤`);
  } else {
    fail(
      '有校验脚本没进 CI',
      `缺 ${missing.length} 份：${missing.join('、')}`,
      '在 deploy.yml 里补上对应步骤；守卫不执行等于没有守卫',
    );
  }
}

/* ─────────────── B. 反向：跑了就必须存在 ─────────────── */

const declaredSet = new Set(declared);
const unknown = [...ran].filter((name) => !declaredSet.has(name));
if (unknown.length === 0) {
  pass('CI 里跑的名字都存在', `${ran.size} 个名字，全部在 package.json 中`);
} else {
  fail(
    'CI 里有不存在的脚本名',
    unknown.join('、'),
    'package.json scripts 里没有这一项，那一步会以「命令不存在」失败',
  );
}

/* ─────────────── C. 孤儿：脚本文件必须有 npm script ─────────────── */

/**
 * `scripts/` 顶层每份校验脚本 → 它该对应的 npm script 名。
 *
 * 命名约定是唯一的：`verify-foo.mjs` → `verify:foo`，`probe-bar.mjs` → `verify:bar`。
 * 这个映射本身也值得断言 —— 它一旦漂移，`verify:xxx` 就会指向一个不存在的文件，
 * 而 npm 直到真的调用那一刻才会报错。
 */
const files = readdirSync(SCRIPTS_DIR)
  .filter((name) => /^(verify|probe)-.+\.mjs$/.test(name))
  // 本脚本自己也在其中，它同样需要 npm script，按同一规则检查，不设特例
  .sort();

const scriptNames = new Set(
  Object.values(pkg.scripts ?? {}).map((cmd) => {
    const match = /node scripts\/([\w-]+\.mjs)/.exec(cmd);
    return match ? match[1] : null;
  }).filter(Boolean),
);

const orphans = files.filter((name) => !scriptNames.has(name));
if (orphans.length === 0) {
  pass('每份校验脚本都有 npm script', `${files.length} 份脚本全部可被调用`);
} else {
  fail(
    '有校验脚本没接线',
    orphans.join('、'),
    '写好了却没人跑，比不写更糟 —— 它看起来像是有保障',
  );
}

/* ─────────────── 输出 ─────────────── */

const failed = checks.filter((check) => !check.ok);

if (JSON_OUT) {
  console.log(JSON.stringify({ ok: failed.length === 0, checks }, null, 2));
} else {
  console.log('CI 覆盖率校验\n');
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
