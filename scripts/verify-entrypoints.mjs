/**
 * 两个非浏览器入口（命令行 / MCP Server）的交付校验。
 *
 * 为什么单独立这一份：
 *
 * README 7.3b 承诺「网页之外还有两个入口」，`npm run build:cli` 会产出
 * `bin/webroit` 与 `bin/webroit-mcp`。但在此之前，这两个产物从未被任何
 * 校验脚本跑过一次 —— `verify-docs` 只数 `scripts/` 下有几份脚本，
 * 不管 `bin/` 里那两个东西还跑不跑得起来。一个从没被运行过的交付物，
 * 说它是「可用」只是猜测。
 *
 * 所以这里**真起进程**，不读源码猜行为。四段：
 *
 * A. 命令行基本盘：`--help` 退出码、`tools --json` 的数字与 README 对齐、
 *    未知工具 / 未放行的高危调用 / 未知子命令各自的退出码与 `kind` 字段。
 *    退出码是给 agent 分支用的契约，比 stderr 文案稳，必须逐档验。
 *
 * B. MCP 协议六条路径：initialize / tools/list / ping / 未知方法 /
 *    未知工具 / 坏 JSON。回的是 JSON-RPC 的错误码还是 HTTP 式的错误码，
 *    客户端行为完全不同 —— 发错一档，agent 会在该重试时放弃、该放弃时重试。
 *
 * C. **管道断开的生存能力**。这是本轮真正修掉的缺陷：
 *    客户端把读端关掉后，`process.stdout.write()` 抛 `EPIPE`；
 *    没有 `error` 监听时 Node 直接带着栈退出（退出码 1）。
 *    而那一刻进程手上可能正跑着一条 `pm uninstall` —— 猝死等于把设备
 *    丢在中间状态。两种断法各测一次：
 *      - stdout 断（`| head -c 100` 的真实形态）：客户端走了，优雅退出 0
 *      - stderr 断（客户端不读日志）：**一个字节的协议数据都还没发**，
 *        日志管道断开绝不能连累协议通道
 *
 * D. 协议通道纯净：stdout 的每一行都必须是合法 JSON。
 *    混进一句启动横幅，客户端就解析失败，表现为「服务器不响应」。
 *
 * 用法：node scripts/verify-entrypoints.mjs [--json]
 * 前置：无。`bin/` 缺失时本脚本自己跑一次 `npm run build:cli`（`bin/` 不入库，
 * 全新克隆必然缺产物，把这个当红项只会让人把红项当成噪音）
 * 退出码：0 全过；1 有不达标项
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'bin/webroit');
const MCP = join(ROOT, 'bin/webroit-mcp');
const JSON_OUT = process.argv.includes('--json');

const checks = [];
const pass = (name, value) => checks.push({ ok: true, name, value });
const fail = (name, detail, note) => checks.push({ ok: false, name, detail, note });

/** 单条命令的整体超时。命令行不该跑这么久；超了就当缺陷，不静默挂住 */
const TIMEOUT_MS = 20_000;

/** 子进程统一环境：清掉可能干扰输出的变量，并固定一个不存在的序列号 */
function childEnv() {
  return { ...process.env, WEBROIT_SERIAL: '', NO_COLOR: '1', FORCE_COLOR: '0' };
}

/**
 * 跑一条命令，收齐 stdout / stderr / 退出码。
 *
 * 三个选项各对应一种真实调用方式：
 * - `onStdout` 每次收到数据时回调，返回 false 就销毁读端 ——
 *   这是 `| head -c 100` 的形态：读够就关管道。用子进程流测 EPIPE 比
 *   拼 shell 管道可靠（不依赖 shell 的 PIPESTATUS，也不用管引号）。
 * - `closeStdout` 一开始就关读端 —— MCP 启动时 stdout 一个字节都不发，
 *   等「有数据再关」永远等不到，只能在写之前关。
 * - `stdinLines` 往子进程写几行再关，模拟客户端一口气把消息灌进去。
 *
 * 一律等到 `close` 事件才 resolve：`exit` 时 stdout 可能还没读完，
 * 而这里要判的恰恰是「最后写了什么」。
 */
function run(file, args, { onStdout, closeStdout = false, closeStderr = false, stdinLines } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file, ...args], { env: childEnv() });
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* 进程可能已退出 */
      }
    }, TIMEOUT_MS);

    if (closeStdout) child.stdout.destroy();
    else {
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
        if (onStdout && onStdout(stdout) === false) child.stdout.destroy();
      });
      child.stdout.on('error', () => {
        /* 主动销毁后可能回一个错误，忽略 */
      });
    }

    if (closeStderr) child.stderr.destroy();
    else {
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      child.stderr.on('error', () => {
        /* 同上 */
      });
    }

    if (stdinLines) {
      // 等一小拍再写：给子进程装完守卫、进到读循环的时间
      setTimeout(() => {
        try {
          child.stdin.write(stdinLines.map((line) => JSON.stringify(line)).join('\n') + '\n');
          if (!closeStdout) child.stdin.end();
        } catch {
          /* 子进程可能已经退出 */
        }
      }, 300);
    }

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, timedOut });
    });
  });
}

/** 从一堆按行分隔的 JSON 里取出解析成功的那些，顺带记下坏行 */
function parseLines(text) {
  const objects = [];
  const broken = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      objects.push(JSON.parse(line));
    } catch {
      broken.push(line);
    }
  }
  return { objects, broken };
}

/**
 * README 里承诺的工具数，用来和命令行实际输出对照。
 *
 * 抽的是**数字**，不是句子。这三条正则曾经抓的是某次 README 的原文：
 * `perBrand` 抓 `/当前 (\d+) 项功能/`，`generic` 抓 `/原生 Android 设备显示 (\d+) 项/`。
 * 后来工具数从 47 涨到 61，`README.md:128` 被改写成更准确的表述
 * （「当前 61 项功能：通用工具 51 项……品牌设备上可见 53 项，其余设备可见 51 项」），
 * 两句话都不再存在 —— 于是 `perBrand` 抓到的是**工具总数 61**，`generic` 抓到 `null`，
 * 报错写成「品牌设备可用数 文档 61 / 实际 45」。
 *
 * 那条报错里三个数字有两个是错的（真值 53）。而「文档写 null」这种话会把人
 * 往「文档漏写了」方向引，可 README 一直写着 51 和 53。
 *
 * 门禁守的是数字，措辞会为了准确而改。这里每一条都同时给新旧两种写法兜底：
 * 新写法优先，旧写法留在 `??` 右边只当兼容 —— 这样 README 再改一次措辞时，
 * 只要数字还在同一句语义里，门禁不会又红一次。
 */
function readmeClaims() {
  const text = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const pick = (re) => {
    const hit = re.exec(text);
    return hit ? Number(hit[1]) : null;
  };
  return {
    // 「共 61 个 `Tool` 对象」是当前写法，括号里那句；旧写法是「当前 61 个 `Tool` 对象」
    total: pick(/共 (\d+) 个 `Tool` 对象/) ?? pick(/当前 (\d+) 个 `Tool` 对象/),
    // 品牌设备可用数 = 53。旧正则 `当前 (\d+) 项功能` 抓的是总数 61，不是这个量
    perBrand: pick(/品牌设备上可见 (\d+) 项/) ?? pick(/品牌设备可用 (\d+) 项/),
    // 通用设备可用数 = 51。旧正则抓的那句话在 README 里已不存在
    generic: pick(/其余设备可见 (\d+) 项/) ?? pick(/通用工具 (\d+) 项/),
  };
}

/* ─────────────── 前置：产物必须存在且不比源码旧（不然自己建一次） ─────────────── */

/**
 * 产物的最新程度：`bin/` 两个文件的 mtime 是否都不早于任何源码文件。
 *
 * 为什么不能只看「文件在不在」：`bin/` 是不入库的构建产物，改完 `src/` 不重跑
 * `build:cli` 的话，`a existe` 照样成立，脚本就会拿着**旧产物**去跑 `--help`、
 * 去数 `tools --stats`。此时读到的是上一版代码的答案，而红项会指向
 * 「README 与产物漂移」—— 一个和真因（产物过期）完全无关的地方。
 * 实测过一次：把 `bin/webroit` 的 mtime 改成半个月前，改前的脚本一路绿到底。
 *
 * 反过来，`npm run build:cli` 本身要几秒，所以只在真的过期时才跑，
 * 不是每次门禁都重建。
 */
function newestSourceMtime() {
  let newest = 0;
  const walk = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, name.name);
      if (name.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(name.name)) {
        const m = statSync(full).mtimeMs;
        if (m > newest) newest = m;
      }
    }
  };
  walk(join(ROOT, 'src'));
  for (const extra of ['package.json', 'tsconfig.json', 'tsconfig.node.json']) {
    const full = join(ROOT, extra);
    if (existsSync(full)) {
      const m = statSync(full).mtimeMs;
      if (m > newest) newest = m;
    }
  }
  return newest;
}

/** 产物缺失或过期时返回原因，新鲜则返回 null */
function rebuildReason() {
  const missing = [!existsSync(CLI) ? 'bin/webroit' : '', !existsSync(MCP) ? 'bin/webroit-mcp' : '']
    .filter(Boolean)
    .join(' 与 ');
  if (missing) return { kind: 'missing', text: `${missing} 缺失` };
  const artifacts = Math.min(statSync(CLI).mtimeMs, statSync(MCP).mtimeMs);
  const newest = newestSourceMtime();
  if (newest > artifacts) {
    return {
      kind: 'stale',
      text: `产物早于源码（源码 ${new Date(newest).toISOString()}，产物 ${new Date(artifacts).toISOString()}）`,
    };
  }
  return null;
}

/**
 * 产物缺失时先自己 `npm run build:cli`，而不是直接判红。
 *
 * `bin/` 是构建产物、不入库（见 .gitignore「命令行产物」一段），所以任何一个
 * 全新克隆的仓库跑 `npm run verify:entrypoints` 都必然红 —— 而红的原因是
 * 「没跑过构建」，不是「入口坏了」。门禁把「没做」和「做错了」混成同一个红，
 * 代价是所有人都学会先骂一句脚本再手动补一步，久了两者都不再被当真。
 *
 * 反过来也不能省略这一步：只跑构建、不真起进程，就等于「产物存在即通过」，
 * 那正是这份脚本当初要终结的说法。
 */
let rebuilt = false;
const rebuild = rebuildReason();
if (rebuild) {
  const build = spawnSync('npm', ['run', 'build:cli'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  const built = build.status === 0 && existsSync(CLI) && existsSync(MCP) && !rebuildReason();
  if (built) {
    rebuilt = true;
    pass(
      '入口产物存在',
      rebuild.kind === 'missing'
        ? '产物缺失，已自动执行 npm run build:cli 重建'
        : `${rebuild.text}，已自动执行 npm run build:cli 重建`,
    );
  } else {
    fail(
      '入口产物存在',
      `重建失败（npm run build:cli 退出码 ${build.status}）${(build.stderr ?? '').trim().split('\n').slice(-3).join(' / ')}`,
      '先手动跑 npm run build:cli 看完整报错',
      '没建出来就无从验证 —— 这不是「跳过」，是「没做」',
    );
  }
}

if (!existsSync(CLI) || !existsSync(MCP)) {
  fail(
    '入口产物存在',
    `${existsSync(CLI) ? '' : 'bin/webroit 缺失'}${existsSync(MCP) ? '' : ' bin/webroit-mcp 缺失'}`.trim(),
    '先跑 npm run build:cli',
    '没有产物就无从验证 —— 这不是「跳过」，是「没做」',
  );
} else {
  // 自建成功时上一条已经记过账，这里不再重复一遍同名判据
  if (!rebuilt) pass('入口产物存在', 'bin/webroit 与 bin/webroit-mcp 均已生成');
}

/* ─────────────── A. 命令行基本盘 ─────────────── */

const help = await run(CLI, ['--help']);
if (help.code === 0) pass('--help 退出码', '0');
else fail('--help 退出码', `实际 ${help.code}${help.timedOut ? '（超时被杀）' : ''}`, '帮助不是错误');

const helpBody = help.stdout + help.stderr;
const helpCommands = ['devices', 'tools', 'run', 'shell'];
const missingCommands = helpCommands.filter((name) => !new RegExp(`webroit ${name}\\b`).test(helpBody));
if (missingCommands.length > 0) {
  fail('--help 列出全部子命令', `缺 ${missingCommands.join('、')}`, '用法不全', '用户看不到就不存在');
} else {
  pass('--help 列出全部子命令', helpCommands.join(' / '));
}

// 无参数等同 help：命令行工具最常见的误触，必须给出口而不是报错
const bare = await run(CLI, []);
if (bare.code === 0 && /用法/.test(bare.stdout)) pass('无参数时输出用法', '退出码 0');
else fail('无参数时输出用法', `退出码 ${bare.code}`, '', '空跑一次不该是错误');

const toolsJson = await run(CLI, ['tools', '--json']);
let stats = null;
try {
  stats = JSON.parse(toolsJson.stdout);
} catch {
  /* 下面统一判失败 */
}

if (!stats) {
  fail('tools --json 输出合法 JSON', '解析失败', toolsJson.stdout.slice(0, 120), '机器可读是给 agent 的前提');
} else {
  pass('tools --json 输出合法 JSON', `${stats.tools?.length ?? 0} 条`);

  const claims = readmeClaims();
  const actual = stats.stats ?? {};
  const pairs = [
    ['工具总数', claims.total, actual.total, '「共 N 个 `Tool` 对象」'],
    ['品牌设备可用数', claims.perBrand, actual.perDevice, '「品牌设备上可见 N 项」'],
    ['通用设备可用数', claims.generic, actual.generic, '「其余设备可见 N 项」'],
  ];
  /*
   * 「未找到」与「数字不符」是两件事，要分开说。
   *
   * 曾经两者共用一个 `README 与产物漂移` 的因由，而 `claim ?? '未找到'` 把
   * 正则没匹配到的情况印成「文档写 null」—— README 里从来没有 null 这个值。
   * 那句话把人往「文档漏写了」方向引，实际是判据自己找不到句子。
   * 现在未找到就直说「README 未声明 <该句>」，让人知道该去补哪句或改哪条正则。
   */
  const missingClaim = pairs.filter(([, claim]) => claim === null);
  const mismatched = pairs.filter(([, claim, real]) => claim !== null && claim !== real);
  if (missingClaim.length > 0) {
    fail(
      '命令行数字与 README 一致',
      missingClaim.map(([label, , real, sentence]) => `${label}：README 未声明 ${sentence}（实际 ${real}）`).join('；'),
      `README.md 缺声明，或 readmeClaims() 的正则与当前措辞不符`,
      '数字要在 README 里写出来，门禁才守得住；措辞变了就改正则，不要改数字',
    );
  } else if (mismatched.length > 0) {
    fail(
      '命令行数字与 README 一致',
      mismatched.map(([label, claim, real]) => `${label} 文档 ${claim} / 实际 ${real}`).join('；'),
      'README 与产物漂移',
      '两个入口共用同一份 BUILTIN_TOOLS，数字对不上说明有一处绕过注册表',
    );
  } else {
    pass('命令行数字与 README 一致', `总 ${actual.total} / 品牌 ${actual.perDevice} / 通用 ${actual.generic}`);
  }

  // id 唯一：包里出现过一次重复定义就会让 MCP 的 name → Tool 映射静默覆盖
  const ids = (stats.tools ?? []).map((tool) => tool.id);
  const duplicated = ids.filter((id, index) => ids.indexOf(id) !== index);
  if (duplicated.length > 0) fail('工具 id 唯一', `重复 ${duplicated.join('、')}`, '', 'MCP 的映射表会静默覆盖');
  else pass('工具 id 唯一', `${ids.length} 条无重复`);
}

// 未知工具：必须走「用法错误」这一档，agent 据此提示人改参数
const unknownTool = await run(CLI, ['run', 'no.such.tool', '--json']);
let unknownPayload = null;
try {
  unknownPayload = JSON.parse(unknownTool.stdout);
} catch {
  /* 下面判失败 */
}
if (unknownTool.code === 2) pass('未知工具退出码', '2');
else fail('未知工具退出码', `实际 ${unknownTool.code}`, '2', '用法错误与执行失败必须分开，agent 靠它分支');

if (unknownPayload?.kind === 'usage') pass('未知工具 kind 字段', 'usage');
else fail('未知工具 kind 字段', `实际 ${unknownPayload?.kind ?? '无'}`, 'usage', '字段缺失时 agent 只能去猜文案');

// 未放行的高危调用：门控必须在参数解析之前，且同样归「用法错误」
const gated = await run(CLI, ['run', 'device.reboot', '--mode=system', '--json']);
let gatedPayload = null;
try {
  gatedPayload = JSON.parse(gated.stdout);
} catch {
  /* 下面判失败 */
}
if (gated.code === 2 && gatedPayload?.kind === 'usage') pass('高危调用默认被拦', '退出码 2 / kind usage');
else fail('高危调用默认被拦', `退出码 ${gated.code} / kind ${gatedPayload?.kind ?? '无'}`, '2 / usage', '不加 --allow-dangerous 就不该走到设备');

const bogus = await run(CLI, ['bogus']);
if (bogus.code === 2) pass('未知子命令退出码', '2');
else fail('未知子命令退出码', `实际 ${bogus.code}`, '2');

/* ─────────────── A2. stdout 被客户端提前关闭（真实 EPIPE） ─────────────── */
/*
 * 形态就是 `webroit tools | head -c 100`：head 读够就关读端。
 * 判据是「退出码 0 且 stderr 里没有堆栈」—— 用户看到 `Error: write EPIPE`
 * 加一整段调用栈，会以为那次调用失败了，其实它完全成功。
 */
const piped = await run(CLI, ['tools'], {
  onStdout: (text) => text.length < 100,
});
const pipedHasStack = /EPIPE|Emitted 'error' event|at process\.|Node\.js v/.test(piped.stderr);
if (piped.code === 0 && !pipedHasStack) {
  pass('stdout 提前关闭不崩', '退出码 0，stderr 无堆栈');
} else {
  fail(
    'stdout 提前关闭不崩',
    `退出码 ${piped.code}${pipedHasStack ? '，stderr 有 EPIPE 堆栈' : ''}`,
    '0 且无堆栈',
    'EPIPE 是客户端的选择，不是本进程出错；带着栈退出会让调用方误判失败',
  );
}

/* ─────────────── B. MCP 协议六条路径 ─────────────── */

/**
 * 跑一段完整的 MCP 会话：把消息逐行写进 stdin、关掉 stdin，等进程自己退出。
 *
 * 为什么不「收到 N 条响应就提前收工」：这个服务器在 stdin 结束时才走优雅
 * 收尾，过早关掉会让它按 SIGTERM 路径退出，拿到的退出码就不再是被测行为。
 * 所以一律等 `close`，靠 TIMEOUT_MS 兜住挂死 —— 挂住判失败，不静默等待。
 *
 * `closeStdout` 用于「客户端连响应都不读」的形态：读端一开始就关掉，
 * 此时脚本收不到任何字节，只能看退出码与 stderr。
 */
function mcpSession(messages, { closeStdout = false, closeStderr = false, extraInput = '' } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [MCP], { env: childEnv() });
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* 已退出 */
      }
    }, TIMEOUT_MS);

    if (closeStdout) {
      child.stdout.destroy();
      child.stdout.on('error', () => {});
    } else {
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
      });
      child.stdout.on('error', () => {});
    }

    if (closeStderr) {
      child.stderr.destroy();
      child.stderr.on('error', () => {});
    } else {
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      child.stderr.on('error', () => {});
    }

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, timedOut });
    });

    // 等一小拍再写：给子进程装完守卫、进到读循环的时间
    setTimeout(() => {
      try {
        child.stdin.write(`${messages.map((message) => JSON.stringify(message)).join('\n')}\n${extraInput}`);
        child.stdin.end();
      } catch {
        /* 子进程可能已经退出 */
      }
    }, 300);
  });
}

const PROTOCOL_CALLS = [
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
  { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  { jsonrpc: '2.0', id: 3, method: 'ping' },
  { jsonrpc: '2.0', id: 4, method: 'no/such/method' },
  { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'webroit_no_such_tool', arguments: {} } },
];

const session = await mcpSession(PROTOCOL_CALLS, { extraInput: '{这不是 JSON\n' });
const { objects, broken } = parseLines(session.stdout);
const byId = new Map();
for (const object of objects) {
  if (object?.id !== undefined && object?.id !== null) byId.set(object.id, object);
}

// D 段：协议通道纯净。stdout 里出现任何非 JSON 行，客户端就整段解析失败
if (broken.length === 0) pass('stdout 只有协议消息', `${objects.length} 行全部是合法 JSON`);
else fail('stdout 只有协议消息', `${broken.length} 行不是 JSON`, broken[0].slice(0, 60), '混进一句横幅，客户端就「服务器不响应」');

const init = byId.get(1);
if (init?.result?.serverInfo?.name === 'webroit' && init.result.protocolVersion === '2025-06-18') {
  pass('initialize 协商版本', `${init.result.protocolVersion} / ${init.result.serverInfo.name}`);
} else {
  fail('initialize 协商版本', JSON.stringify(init?.result ?? init?.error ?? null).slice(0, 120), '回客户端要的版本', '版本对不上，客户端会按另一套协议发消息');
}

const list = byId.get(2)?.result?.tools;
const claims = readmeClaims();
if (!Array.isArray(list)) {
  fail('tools/list 返回工具数组', '缺失', '', '客户端靠它生成可用动作');
} else {
  // 34 个功能工具 + 1 个设备列举；设备列举排第一，是 agent 的第一步
  const expected = (claims.total ?? 34) + 1;
  if (list.length === expected && list[0]?.name === 'webroit_devices') {
    pass('tools/list 工具数', `${list.length} 条（${claims.total} 功能 + 设备列举），首条为设备列举`);
  } else {
    fail('tools/list 工具数', `实际 ${list.length} 条，首条 ${list[0]?.name ?? '无'}`, `${expected} 条`, '少一条 agent 就少一个能力，且它不会知道自己少了');
  }
}

if (byId.get(3)?.result !== undefined) pass('ping 有响应', '{}');
else fail('ping 有响应', '缺失', '', '客户端用它探活，无响应会被判掉线');

if (byId.get(4)?.error?.code === -32601) pass('未知方法错误码', '-32601');
else fail('未知方法错误码', `实际 ${byId.get(4)?.error?.code ?? '无'}`, '-32601', 'JSON-RPC 规定的方法不存在码');

if (byId.get(5)?.error?.code === -32602) pass('未知工具错误码', '-32602');
else fail('未知工具错误码', `实际 ${byId.get(5)?.error?.code ?? '无'}`, '-32602');

const parseError = objects.find((object) => object?.error?.code === -32700);
if (parseError && parseError.id === null) pass('坏 JSON 错误码', '-32700 且 id 为 null');
else fail('坏 JSON 错误码', parseError ? `id 为 ${JSON.stringify(parseError.id)}` : '缺失', '-32700 / null', '解析失败时不知道请求 id，回 null 是唯一正确选择');

if (session.code === 0) pass('会话整体退出码', '0');
else fail('会话整体退出码', `实际 ${session.code}${session.timedOut ? '（超时）' : ''}`, '0');

/* ─────────────── C. 两种断流都不许崩 ─────────────── */

/*
 * C1. stdout 断开：客户端走了。
 *
 * 读端一开始就关掉 —— MCP 在收到第一条消息之前一句话都不往 stdout 写，
 * 等「有数据再关」永远等不到。判据是退出码 0 且 stderr 无堆栈。
 */
const stdoutClosed = await mcpSession(PROTOCOL_CALLS, { closeStdout: true });
const stdoutStack = /EPIPE|Emitted 'error' event|at process\.|Node\.js v/.test(stdoutClosed.stderr);
if (stdoutClosed.code === 0 && !stdoutStack) {
  pass('stdout 断开后进程存活', '退出码 0，stderr 无堆栈');
} else {
  fail(
    'stdout 断开后进程崩溃',
    `退出码 ${stdoutClosed.code}${stdoutClosed.timedOut ? '（超时未退）' : ''}${stdoutStack ? '，stderr 有 EPIPE 堆栈' : ''}`,
    '退出码 0 且无堆栈',
    '那一刻手上可能正跑着 pm uninstall，猝死会把设备丢在中间状态',
  );
}

/*
 * C2. stderr 断开：客户端不读日志。
 *
 * 这条更隐蔽 —— 日志管道 EPIPE 时，协议通道**一个字节都还没发出去**。
 * 日志没人看不该是停服的理由。判据两部分：退出码 0，且 stdout 真的
 * 收到了 initialize 的响应（只看退出码会漏掉「静默不干活」这种半死法）。
 */
const stderrClosed = await mcpSession(
  [{ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }],
  { closeStderr: true },
);
const stderrClosedObjects = parseLines(stderrClosed.stdout).objects;
if (stderrClosed.code === 0 && stderrClosedObjects.length > 0) {
  pass('stderr 断开不连累协议', `退出码 0，仍回 ${stderrClosedObjects.length} 条响应`);
} else if (stderrClosedObjects.length === 0) {
  fail(
    'stderr 断开打死协议通道',
    `stdout 收到 ${stderrClosed.stdout.length} 字节`,
    '协议照常',
    '日志没人看不是停服的理由，何况一次 stdout 都还没写',
  );
} else {
  fail('stderr 断开不连累协议', `退出码 ${stderrClosed.code}`, '0');
}

/* ─────────────── 输出 ─────────────── */

const failed = checks.filter((check) => !check.ok);

if (JSON_OUT) {
  console.log(JSON.stringify({ ok: failed.length === 0, checks }, null, 2));
} else {
  console.log('入口交付校验（命令行 / MCP Server）\n');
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
