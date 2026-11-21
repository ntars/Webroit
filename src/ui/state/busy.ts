/**
 * 在途操作的单一真源。
 *
 * 为什么需要它：
 * 「此刻有没有操作正在跑」这件事，原本散在四个组件各自的本地 `useState` 里 ——
 * `ToolCard` 的 `running`、`TerminalView` 的 `busy`、`AppsView` 与 `VendorView`
 * 的 `busy`。四个布尔彼此不可见，谁也答不出「全站现在忙不忙」。
 *
 * 而真正需要这个答案的，恰恰是页面之外的那两个动作：
 * - 关标签 / 刷新 / 导航走 —— 浏览器会在 `beforeunload` 里问我们一句
 * - 点「立即刷新」换新版本 —— 这一下直接 `location.reload()`
 *
 * WebUSB 的会话依附标签页生命周期：页面一刷，USB 会话断、终端输出清空、
 * 进度条归零、已传字节作废。传一个 2 GB 的包到 90% 时误触地址栏回车，
 * 代价是重来一遍。所以「忙不忙」必须有一个全站可读的答案。
 *
 * 三条设计约束：
 *
 * 1. **计数而不是布尔**。工具卡片在跑的同时，设备总览的自动刷新可能也在跑。
 *    布尔会被后一个先结束的那个提前置假 —— 表现为「明明还在传文件，
 *    关页却一声不问」。计数只增不覆盖，谁结束谁减一。
 * 2. **`markBusy()` 返回释放函数，调用方用 `try/finally` 配对**。
 *    不用「自己 `begin()` / `end()`」：漏一次 `end()` 就永久卡在忙态，
 *    之后每次关页都白问一句 —— 用户很快学会无视这个提示，守卫就废了。
 *    返回闭包让「配对」变成语法上顺手的事，而不是需要记得的事。
 * 3. **释放幂等**。同一次 `markBusy()` 返回的 `release()` 调两次也只减一次。
 *    重复调用在 `finally` 嵌套、`AbortError` 重入这些路径上真实存在。
 */

import { signal } from '@/ui/state/signal';

/**
 * 在途任务计数。
 *
 * 用信号而不是普通变量：侧边栏的「断开连接」要据它决定文案，
 * 界面得跟着变。信号为空闲态时不产生任何订阅开销之外的负担。
 */
export const busyCount = signal(0);

/**
 * 最近一次开始的任务名，用于提示语。
 *
 * 「正在执行 2 件事」不如「正在传输 boot.img」有用 —— 用户看到自己认识的名字，
 * 才知道这一下刷新会损失什么。多任务并行时取最新那个：最新那个通常是他
 * 刚点的、脑子里还记得的那个。
 */
export const busyLabel = signal('');

/**
 * 登记一件在途操作。
 *
 * @param label 人类可读的动作名，出现在关页提示与刷新确认里
 * @returns 释放函数。**必须**在 `finally` 里调用
 */
export function markBusy(label: string): () => void {
  busyCount.set((count) => count + 1);
  busyLabel.set(label);

  let released = false;
  return () => {
    // 幂等：同一次登记重复释放只算一次，否则计数会被减成负数，
    // 之后 `isBusy()` 恒假 —— 守卫在最该起作用时静默失效
    if (released) return;
    released = true;

    busyCount.set((count) => {
      const next = Math.max(0, count - 1);
      // 最后一个任务结束时清掉名字，避免空闲态残留一句「正在传输…」
      if (next === 0) busyLabel.set('');
      return next;
    });
  };
}

/** 当前是否有操作在跑 */
export function isBusy(): boolean {
  return busyCount.value > 0;
}

/** 组装一句能说清「刷新会丢什么」的话 */
export function busyHint(): string {
  const count = busyCount.value;
  const label = busyLabel.value;
  if (count === 0) return '';
  if (count === 1) return label ? `正在执行「${label}」` : '正在执行一项操作';
  return label ? `正在执行 ${count} 项操作（最近一项：「${label}」）` : `正在执行 ${count} 项操作`;
}
