/**
 * 终端会话：输出记录、工作目录、命令历史。
 *
 * 为什么这三样不能住在视图里：
 *
 * `ModuleView` 是用 `switch` 换组件的 —— 切走分区即卸载整棵子树，
 * 视图里的 `useState` 一并归零。而「终端 → 应用管理 → 终端」是排查时的
 * 常态路径（敲 `dumpsys` 看一眼包状态，去应用列表核对，回来接着敲）。
 * 回来发现路径回到 `/sdcard`、输出空了、↑ 翻不出任何东西 ——
 * 那些恰恰是排查要用的现场，而 README 把这个分区描述为
 * 「交互式 shell 会话，带工作目录、命令历史」。
 *
 * 与批量标记（`ui/state/marks.ts`）的关系：同根不同枝。
 * 两者都不能住在视图里，但生命周期不同 ——
 * - 标记跟着「上一次批量」走，重读列表时按「行是否还存在」修剪；
 * - 会话跟着「这一条连接」走，断开连接必须整份清空：
 *   否则重连到另一台设备时，第一条命令会带着上一台的 `cwd` 发出去，
 *   而那个目录在新设备上可能根本不存在 —— 命令会静默跑在错误的路径下。
 *
 * 所以清空点收在 `resetConnection()` 一处（见 `app-state.ts`）：
 * 三条收尾路径（意外中断 / 主动断开 / 切换设备重建）都经过它，
 * 写在视图里必然漏掉某一条。
 *
 * 状态整份替换，不就地改：`signal.set()` 用 `Object.is` 判等后跳过广播，
 * 就地 `push` 会让订阅方拿到同一个引用，Preact 跳过重渲染 ——
 * 数据涨了、界面不动。这是 T-023 记过的坑，`marks.ts` 同形。
 */

import { signal, type Signal } from '@/ui/state/signal';

/** 会话记录里的一行 */
export interface SessionLine {
  id: number;
  kind: 'command' | 'output' | 'error' | 'info';
  text: string;
}

/** 一份终端会话 */
export interface TerminalSessionState {
  readonly lines: readonly SessionLine[];
  /** 虚拟工作目录。`cd` 只影响本会话，不会真的改设备上的 shell 状态 */
  readonly cwd: string;
  /** 敲过的命令，最新在后。↑ 从这里翻 */
  readonly history: readonly string[];
}

/**
 * 输出上限。
 *
 * 与底部「命令输出」面板的 2000 行不同：这里是交互式会话，用户在读，
 * 1000 行足够翻回上一次命令的结果；再往上加只是在吃内存 ——
 * 而 `logcat` 一条命令就能刷出几万行。
 */
const MAX_LINES = 1000;

/** 历史上限。与 shell 的习惯一致，只留最近 200 条 */
const MAX_HISTORY = 200;

/** 起始工作目录。设备上几乎总是存在，且不需要权限 */
const INITIAL_CWD = '/sdcard';

const EMPTY: TerminalSessionState = {
  lines: [],
  cwd: INITIAL_CWD,
  history: [],
};

let seed = 0;

/**
 * 一份新会话的起始记录。
 *
 * 那条开场白不是装饰：终端是全站唯一「输入框就在那里、但你可能不知道
 * 它能做什么」的界面。它也是判断「这是新会话还是接着上一次」的唯一可见标志 ——
 * 断开重连后如果输出还是上一次的，用户会以为命令能跨设备续上。
 */
function freshLines(): SessionLine[] {
  return [{ id: ++seed, kind: 'info', text: '已进入 ADB shell 会话，输入 help 查看说明' }];
}

const store: Signal<TerminalSessionState> = signal<TerminalSessionState>({
  ...EMPTY,
  lines: freshLines(),
});

/** 给视图订阅用 */
export function sessionStore(): Signal<TerminalSessionState> {
  return store;
}

/** 当前会话快照 */
export function sessionState(): TerminalSessionState {
  return store.value;
}

/** 追加一行记录 */
export function appendLine(kind: SessionLine['kind'], text: string): void {
  const current = store.value;
  const next = [...current.lines, { id: ++seed, kind, text }];
  // 整份替换：就地 push 后 set 同一个数组，引用不变 → 订阅方不重渲染
  const trimmed = next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
  store.set({ ...current, lines: trimmed });
}

/** 整份替换记录（`clear` 命令与「清空」按钮用） */
export function replaceLines(lines: readonly SessionLine[]): void {
  store.set({ ...store.value, lines: [...lines] });
}

/** 记一条命令进历史。同一条连续重复不重复记 —— shell 的常规行为 */
export function pushHistory(command: string): void {
  const trimmed = command.trim();
  if (!trimmed) return;
  const current = store.value;
  if (current.history[current.history.length - 1] === trimmed) return;
  const next = [...current.history, trimmed];
  const capped = next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
  store.set({ ...current, history: capped });
}

/** 切工作目录 */
export function setCwd(cwd: string): void {
  if (store.value.cwd === cwd) return;
  store.set({ ...store.value, cwd });
}

/**
 * 清空整份会话，回到初始态。
 *
 * 只在断开连接时调（`resetConnection()`）。刻意不提供「清空输出」以外的
 * 分项清空 —— 半个会话（有输出、没路径）比没有更误导人。
 */
export function resetTerminalSession(): void {
  /*
   * 一整份新对象：不能复用 EMPTY。
   *
   * `signal.set()` 用 `Object.is` 判等 —— 若某个视图曾就地把 EMPTY.lines
   * 改过（例如忘了展开复制），复用同一个引用就会让断开连接后的那次广播
   * 被静默跳过，界面停在上一个设备的会话上。
   */
  store.set({ lines: freshLines(), cwd: INITIAL_CWD, history: [] });
}
