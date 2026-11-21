/**
 * 批量结果标记的存放处：跨分区存活。
 *
 * 为什么不能留在视图里：
 * 「哪几行没成功」这份标记由 `indexOutcomes()` 折算出来，原本存在
 * `AppsView` 与 `VendorView` 各自的 `useState` 里。而 `ModuleView` 是用
 * `switch` 换组件的 —— 切走分区，Preact 卸载整棵子树，那份 `useState`
 * 随之归零。于是「应用管理 → 品牌专区 → 应用管理」这条最自然的路走一趟，
 * 回来的列表是干净的：失败标记没了、筛选开关没了、提示条早在 5 秒前就消失了。
 *
 * 这条缺陷的形状与 T-021 那次「标记只在一边可筛」不同 —— 那次是漏了一处，
 * 这次是**两处都做了，但都活不过一次导航**。判据也因此不同：
 * 不能只查「有没有标记条」，要查「切走再回来还在不在」。
 *
 * 三个设计约束：
 *
 * 1. **按分区各存一份**。应用列表的键是包名、品牌专区的键是组件名，两者
 *    是同一套 package id 命名空间，撞名几乎必然。共用一份的话，在品牌专区
 *    停用 5 个组件后切到应用列表，标记条会显示「上次操作有 5 个没成功」，
 *    而列表里一行都匹配不上 —— 用户会去搜那 5 个根本不在这儿的名字。
 * 2. **状态整份替换，不就地改**。`signal` 用 `Object.is` 判等，就地
 *    `marks.set()` 会让订阅方拿到同一个引用、跳过重渲染 —— T-037 在
 *    `SnapshotStore` 上踩过，T-023 在 `AuditLog` 上踩过。
 * 3. **`filtering` 的判定收在这里**。它带着「有标记」这一条：清掉标记之后
 *    标记条不渲染、开关消失，若判据只看 `onlyMarked`，列表会空着且没有
 *    任何控件能切回来。两个视图各写一遍这个 `&&`，漏一处就是死胡同。
 */

import { type Signal, signal } from '@/ui/state/signal';
import { type BatchOutcome, type RowMark, indexOutcomes } from '@/ui/state/batch-report';

/** 哪些分区有「未成功标记」 */
export type MarkScope = 'apps' | 'vendor';

/** 一个分区的标记状态 */
export interface MarkState {
  /** 行级标记：目标标识 → 状态 + 设备原文 */
  readonly marks: ReadonlyMap<string, RowMark>;
  /** 用户是否开着「只看未成功」 */
  readonly onlyMarked: boolean;
}

const EMPTY: MarkState = { marks: new Map(), onlyMarked: false };

/**
 * 两个分区各一份。
 *
 * 用对象字面量而不是 `Map`：`MarkScope` 是封闭的两个字面量，
 * 写成 Record 之后少写一个键会在编译期被发现。
 */
const stores: Record<MarkScope, Signal<MarkState>> = {
  apps: signal<MarkState>(EMPTY),
  vendor: signal<MarkState>(EMPTY),
};

/** 取某个分区的标记信号（视图用 `useSignal(markStoreOf(scope))` 订阅） */
export function markStoreOf(scope: MarkScope): Signal<MarkState> {
  return stores[scope];
}

/** 读当前值（不订阅）。给事件处理与测试用 */
export function markStateOf(scope: MarkScope): MarkState {
  return stores[scope].value;
}

/**
 * 把一批结果并进标记。
 *
 * 成功项会把同名的旧标记撤掉 —— 用户可能对同一行连做两次操作，
 * 第一次失败、第二次成功，那次失败的标记不该继续挂着。
 */
export function applyOutcomes(scope: MarkScope, outcomes: readonly BatchOutcome[]): void {
  const store = stores[scope];
  const next = indexOutcomes(outcomes, store.value.marks);
  // 整份替换：就地改的话订阅方引用不变，Preact 会跳过重渲染
  store.set({ ...store.value, marks: next });
}

/**
 * 丢掉行已不存在的标记。
 *
 * 两个视图在重新读取之后都要做这件事，而且原来写的是同一段代码
 * （`new Map([...prev].filter(...))` + 「没变就返回原引用」）。
 * 收进来之后，「哪几条该留」只有一份判定。
 *
 * 判据是「行是否还存在」，不是「是否重读了」：批量卸载的成功路径以
 * `await load()` 收尾，按「重读即清空」处理会把刚设好的失败标记
 * 在下一秒抹掉（T-021 踩过）。
 *
 * @param alive 重新读取之后仍然存在的目标标识
 */
export function pruneMarks(scope: MarkScope, alive: ReadonlySet<string>): void {
  const store = stores[scope];
  const current = store.value;
  if (current.marks.size === 0) return;

  const next = new Map([...current.marks].filter(([target]) => alive.has(target)));
  // 一条都没掉时不动信号：无谓的广播会让列表整表重渲染
  if (next.size === current.marks.size) return;
  store.set({ ...current, marks: next });
}

/** 清空标记，并顺手把筛选关掉 —— 留着筛选但没有标记就是一条死胡同 */
export function clearMarks(scope: MarkScope): void {
  stores[scope].set({ marks: new Map(), onlyMarked: false });
}

/** 翻转「只看未成功」 */
export function toggleOnlyMarked(scope: MarkScope): void {
  const current = stores[scope].value;
  stores[scope].set({ ...current, onlyMarked: !current.onlyMarked });
}

/**
 * 此刻是否真的在按标记筛。
 *
 * 必须带上 `marks.size > 0`：清掉标记之后标记条整条不渲染、开关随之消失，
 * 若判据只看 `onlyMarked`，列表会空着且屏幕上没有任何控件能切回来。
 */
export function isFiltering(state: MarkState): boolean {
  return state.onlyMarked && state.marks.size > 0;
}

/**
 * 只给测试用：把某个分区恢复成初始态。
 *
 * 模块级单例在多个用例之间会串（T-035 记过 `pwa.ts` 的订阅集合），
 * 每个 `it` 之前调一次比依赖执行顺序可靠。
 */
export function resetMarkStore(scope: MarkScope): void {
  stores[scope].set({ marks: new Map(), onlyMarked: false });
}
