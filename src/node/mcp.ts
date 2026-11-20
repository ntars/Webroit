/**
 * Webroit MCP Server —— 让任意 AI agent 直接操作安卓设备。
 *
 * 传输：stdio，按行分隔的 JSON-RPC 2.0。本文件只负责启动与退出；
 * 协议常量在 `mcp/protocol.ts`、schema 翻译在 `mcp/schema.ts`、
 * 会话缓存在 `mcp/session.ts`、方法分发与工具调用在 `mcp/handle.ts`。
 *
 * 与网页版的关系：
 * 工具实现完全同一份（BUILTIN_TOOLS），只是换了个调用入口。
 * 所以网页里能做的事，agent 通过 MCP 也能做，风险等级也一致。
 *
 * 一条硬约束必须写在最前面：
 * 本进程用本机 adb，不用 WebUSB。WebUSB 只能在浏览器里跑，
 * 任何外部进程（包括这个 MCP server）都无法走那条通道。
 * 因此使用前提是：已安装 platform-tools，且 adb devices 能看到设备。
 *
 * 安全设计：risk >= 2 的工具在 inputSchema 里带 allowDangerous 参数，
 * 默认 false。agent 必须显式传 true 才会执行 —— 这样每一次破坏性操作
 * 都留在了 agent 的调用记录里，而不是悄悄发生。
 */

import { createInterface } from 'node:readline';

import { bindFileSink } from '@/tools/builtin';
import { catalogStats, toCatalog } from '@/tools/catalog';
import { handleMessage } from '@/node/mcp/handle';
import { RPC_ERROR, sendError, type RpcRequest } from '@/node/mcp/protocol';
import { SessionHolder } from '@/node/mcp/session';
import { installStdioGuards, writeStream } from '@/node/stdio';

/* ─────────────────────── 启动 ─────────────────────── */

/**
 * 注册产物落盘。
 *
 * 文件类工具在命令行下只能给路径。MCP 场景没有浏览器下载的概念，
 * 所以产物默认落到 `WEBROIT_OUT_DIR`（缺省当前目录），并把路径写回 stderr ——
 * agent 拿到路径后可以自行读取或转发。
 */
function registerFileSink(): void {
  const outDir = process.env.WEBROIT_OUT_DIR?.trim() || process.cwd();
  void (async () => {
    const { mkdir, writeFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    await mkdir(outDir, { recursive: true }).catch(() => {});
    bindFileSink(async (blob, name) => {
      const target = join(outDir, name);
      await writeFile(target, Buffer.from(await blob.arrayBuffer()));
      writeStream('stderr', `[webroit] 产物已保存：${target}\n`);
    });
  })();
}

function main(): void {
  const holder = new SessionHolder();

  /*
   * 守卫必须最先装、且早于任何一次写入。
   *
   * 客户端可能在我们还没开口时就把读端关掉（管道测试、agent 提前退出），
   * 那时第一句启动横幅或第一条响应就会 EPIPE。未捕获的 `error` 事件会让
   * Node 直接抛栈退出（退出码 1）—— 而那一刻进程手上可能正跑着一条
   * `pm uninstall`，猝死等于把设备丢在中间态。
   *
   * 两条流的分量不一样：
   * - **stdout 断开 = 客户端走了**。协议通道没了，继续跑设备命令毫无意义，
   *   按正常收尾退出（先把在途调用放完，不让命令腰斩）。
   * - **stderr 断开只是日志没人看**。协议还通着，一次 stdout 都还没写，
   *   绝不能因为日志管道断了就把服务停掉。
   */
  let onStdoutBroken: (() => void) | null = null;
  installStdioGuards((which) => {
    if (which === 'stdout') onStdoutBroken?.();
  });

  registerFileSink();

  const rl = createInterface({ input: process.stdin, terminal: false });

  /*
   * 在途请求计数。
   *
   * 必须记这个数：客户端常常一口气把所有消息写进 stdin 就关掉管道
   * （脚本化调用、管道测试都是这样），此时 stdin 立刻触发 end。
   * 如果 end 就 exit，那些还在等 adb 返回的调用会被腰斩 ——
   * 现象是「有些调用有输出，有些凭空消失」，极难排查。
   * 所以退出要等到计数归零。
   */
  let inFlight = 0;
  let closing = false;
  let finished = false;

  /**
   * 优雅收尾。
   *
   * 退出码固定 0：管道断开是客户端的选择（`| head`、提前退出），不是本进程
   * 出错。用非零码会让调用方把一次正常结束当成失败。
   *
   * 幂等：stdout 断开与 stdin 结束会先后触发，只认第一次。
   */
  const finish = () => {
    closing = true;
    if (finished || inFlight > 0) return;
    finished = true;
    void holder.close().then(() => {
      rl.close();
      process.exit(0);
    });
  };

  const maybeExit = () => {
    if (closing && inFlight === 0) finish();
  };

  // stdout 断开：客户端已经走了，按正常结束收尾
  onStdoutBroken = finish;

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    let parsed: RpcRequest;
    try {
      parsed = JSON.parse(trimmed) as RpcRequest;
    } catch {
      sendError(null, RPC_ERROR.parseError, '无法解析的 JSON');
      return;
    }

    if (parsed.jsonrpc !== '2.0' || typeof parsed.method !== 'string') {
      sendError(parsed.id ?? null, RPC_ERROR.invalidRequest, '不是合法的 JSON-RPC 2.0 请求');
      return;
    }

    inFlight += 1;
    handleMessage(holder, parsed)
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        sendError(parsed.id ?? null, RPC_ERROR.internalError, message);
      })
      .finally(() => {
        inFlight -= 1;
        maybeExit();
      });
  });

  const shutdown = () => {
    finish();
    // 兜底：设备卡住导致调用永不返回时，5 秒后强制退出，不让管道挂死
    setTimeout(() => process.exit(0), 5_000).unref();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.stdin.on('end', shutdown);

  // 启动横幅走 stderr：stdout 是协议通道，写一个字都会让客户端解析失败
  const stats = catalogStats(toCatalog());
  writeStream(
    'stderr',
    `[webroit] MCP server 已就绪，${stats.total} 个工具（通用 ${stats.generic}，每台设备 ${stats.perDevice}）\n`,
  );
}

main();
