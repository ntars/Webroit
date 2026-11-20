/**
 * 标准输出的写入守卫。
 *
 * 为什么要有这一层：`process.stdout` 是一个管道。客户端把读端关掉之后
 * （`| head -2`、`stdout.destroy()`、管道读端进程先退出），下一次 `write()`
 * 会以 `EPIPE` 触发 `error` 事件；Node 对没有监听者的 `error` 事件的默认
 * 处置是**抛出并终止进程**，退出码 1，栈打满 stderr。实测 MCP server 在
 * 客户端关掉 stdout 后就是这样死掉的 —— 而那时它手上可能正跑着一条
 * `pm uninstall`，进程猝死会让命令停在一个不确定的状态上。
 *
 * 所以规矩收在这里一处：
 * 1. 两个流都挂 `error` 监听，断开只记标志，不抛；
 * 2. 断开之后的所有写入静默丢弃，不再反复触发 `EPIPE`；
 * 3. 断开是**单向且不可恢复**的 —— 管道读端没了就是没了，不做重试。
 *
 * 调用方据此决定后续动作：MCP server 收到 stdout 断开就优雅收尾（客户端
 * 已经走了，继续跑设备命令没有意义）；CLI 则直接以 0 退出（`| head` 是
 * 正常用法，不该报错）。
 */

/** 可被守卫的两个流 */
export type StreamName = 'stdout' | 'stderr';

const broken: Record<StreamName, boolean> = { stdout: false, stderr: false };

/** 流是否已被判定断开 */
export function isBroken(which: StreamName): boolean {
  return broken[which];
}

/**
 * 标记某条流已断开。
 *
 * 导出给守卫内部与单元测试使用 —— 测试要在不真的销毁 `process.stdout`
 * 的前提下验证「断开后 send() 不抛」，只能直接改这个状态。
 */
export function markBroken(which: StreamName): void {
  broken[which] = true;
}

/** 复位标志。仅测试使用：模块级状态会在同一进程的多个用例间残留。 */
export function resetBroken(): void {
  broken.stdout = false;
  broken.stderr = false;
}

/**
 * 写一条文本，返回是否真的写出去了。
 *
 * 三处可能失败，都不该把异常抛给调用方：
 * - 已标记断开 → 直接丢弃
 * - 流已被销毁 / 已结束（`destroyed`、`writableEnded`）→ 丢弃
 * - 写入瞬间仍抛 `EPIPE`（标志还没来及置位）→ 吞掉并标记，下次走第一条
 */
export function writeStream(which: StreamName, text: string): boolean {
  if (broken[which]) return false;

  const stream = which === 'stdout' ? process.stdout : process.stderr;
  if (stream.destroyed || stream.writableEnded) {
    broken[which] = true;
    return false;
  }

  try {
    stream.write(text);
    return true;
  } catch {
    broken[which] = true;
    return false;
  }
}

/**
 * 给两条流挂上 `error` 监听。
 *
 * 必须在任何写入之前调用 —— 一旦有一条 `EPIPE` 在挂监听之前发生，
 * 进程已经没了，后面做什么都来不及。CLI 与 MCP 两个入口都在最开头调它。
 *
 * `onBroken` 在流首次断开时回调一次，供入口决定怎么收场；同一流不会重复回调。
 */
export function installStdioGuards(onBroken?: (which: StreamName) => void): void {
  for (const which of ['stdout', 'stderr'] as const) {
    const stream = which === 'stdout' ? process.stdout : process.stderr;
    stream.on('error', (error: NodeJS.ErrnoException) => {
      // EPIPE：读端关闭。ERR_STREAM_DESTROYED：流已被销毁还在写。
      // 其余错误（权限、磁盘满）同样不该让进程带着栈崩掉，一并按断开处理。
      if (broken[which]) return;
      broken[which] = true;
      onBroken?.(which);
      void error;
    });
  }
}
