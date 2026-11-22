/**
 * 地址栏语义的唯一真源：分区路由 + 应急页路由。
 *
 * 为什么单独抽一层：
 * 应急页的唯一职责是「改坏了 DPI 之后还能点到一个还原按钮」。
 * 它有两种入口 —— hash `#/reset-display` 与查询串 `?reset-display`，
 * 而退出时**两处标记都要清掉**。
 *
 * 上一版只清了 hash：从 `?reset-display` 进来的人点「返回主界面」，
 * 地址变成 `/?reset-display#/`，判定条件里的查询串那一支依然成立，
 * 于是页面纹丝不动 —— 进得去、出不来，逃生通道自己锁死。
 *
 * 所以判定与退出都收敛到这里，两个纯函数负责算、`leaveEmergency` 负责写，
 * App 只读 `route` 信号。URL 的语义只有这一份真源。
 *
 * 分区也要进地址（T-042）。README 6.1 写着「hash 路由」，而这一版之前
 * hash 只被用来判应急页 —— 九个分区一个都没进地址。后果不是「少个功能」：
 * 用户在「应用管理」核对完包名、去终端敲了一条命令，想按后退回到列表，
 * 浏览器会把他送出站点，WebUSB 会话当场断掉。所以分区的读写也收进这里，
 * `switchModule()` 与浏览器前进后退走同一组函数。
 */

import { signal } from '@/ui/state/signal';
import { MODULES, type ModuleId } from '@/tools/registry';

/** 页面归属 */
export type Route = 'app' | 'emergency';

/** 查询串里表示「进入应急页」的标记 */
export const EMERGENCY_FLAG = 'reset-display';

/** hash 路由形态。`#/reset-display` 与 `?reset-display` 是同一件事的两种写法 */
export const EMERGENCY_HASH = '#/reset-display';

/** 分区 hash 的前缀。`#/apps` 这样读起来像一个路径，比 `#apps` 更像地址 */
export const HASH_PREFIX = '#/';

/**
 * 判定当前地址属于哪个页面。
 *
 * 两种入口都认：有些用户改 hash，有些用户改查询串，还有人从别人给的链接进来。
 * 放行成本极低，拒绝的成本是「逃生页打不开」。
 */
export function routeOf(hash: string, search: string): Route {
  if (hash === EMERGENCY_HASH) return 'emergency';
  return new URLSearchParams(search).has(EMERGENCY_FLAG) ? 'emergency' : 'app';
}

/**
 * 去掉查询串里的应急标记，其余参数原样保留。
 *
 * 保留其余参数是有意的：`?module=files&reset-display` 这种地址退出后
 * 仍应回到「文件」分区，而不是被一脚踹回默认页。
 */
export function withoutEmergencyFlag(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(EMERGENCY_FLAG);
  const rest = params.toString();
  return rest ? `?${rest}` : '';
}

/**
 * 退出应急页后的目标地址。
 *
 * 两处标记必须同时清：只清一处就是本轮修的那个缺陷 ——
 * 地址看起来变了，判定条件却仍然成立。
 *
 * `fallbackHash` 是退出后要落到的分区地址。不给就退回空 hash：
 * 那样界面停在某个分区、地址却是光秃秃一个 `/`，下一次刷新会被判成
 * 「没指定分区」，于是用户刚看到的那一屏又变了。
 */
export function appUrl(
  pathname: string,
  search: string,
  hash: string,
  fallbackHash = '',
): string {
  const nextSearch = withoutEmergencyFlag(search);
  const nextHash = hash === EMERGENCY_HASH ? fallbackHash : hash || fallbackHash;
  return `${pathname}${nextSearch}${nextHash}`;
}

/* ─────────────────────── 分区路由 ─────────────────────── */

/** 全部合法分区 id。从注册表现取，不在这里手抄一份 —— 抄了就会漂 */
const MODULE_IDS = new Set<string>(MODULES.map((module) => module.id));

/** 认不出地址里的分区时落到哪一屏。设备总览是信息量最大、最不需要前置条件的一屏 */
export const DEFAULT_MODULE: ModuleId = 'device';

/**
 * 从 hash 里读出分区。
 *
 * 只认 `#/<id>` 这一种形态，其余一律返回 null：
 *   - `#/apps`      → 'apps'
 *   - `#/nope`      → null（不认识的地址不许把界面弄成白的）
 *   - `#/reset-display` → null（应急页不是分区，由 `routeOf()` 单独判）
 *   - `#apps` / ``  → null
 *
 * 宽松匹配（比如 `includes`）会让 `#/apps-old` 被当成 `#/apps`，
 * 新增分区时可能被旧地址吞掉。
 */
export function moduleOf(hash: string): ModuleId | null {
  if (!hash.startsWith(HASH_PREFIX)) return null;
  const id = hash.slice(HASH_PREFIX.length);
  return MODULE_IDS.has(id) ? (id as ModuleId) : null;
}

/** 分区 → 地址 hash */
export function hashForModule(id: ModuleId): string {
  return `${HASH_PREFIX}${id}`;
}

/**
 * 把分区写进地址。
 *
 * `push` 与 `replace` 的区别就是「要不要在历史里留一条」：
 *   - 用户点导航 → push，这样后退键能回去（这正是本轮修的东西）
 *   - 启动时对齐地址、认不出的地址回落到默认分区 → replace，
 *     否则后退键会先退回一堆用户从没见过的地址
 */
export function writeModuleHash(id: ModuleId, mode: 'push' | 'replace' = 'push'): void {
  if (typeof location === 'undefined') return;
  const next = `${location.pathname}${location.search}${hashForModule(id)}`;
  const current = `${location.pathname}${location.search}${location.hash}`;
  if (next === current) return;
  if (mode === 'push') history.pushState(null, '', next);
  else history.replaceState(null, '', next);
}

/** 读一次当前地址的归属，供模块初始化与事件回调共用 */
function currentRoute(): Route {
  if (typeof location === 'undefined') return 'app';
  return routeOf(location.hash, location.search);
}

/** 当前页面。App 订阅它，地址一变就重渲染 */
export const route = signal<Route>(currentRoute());

/** 重新读地址并广播。hashchange / popstate 都走这里 */
export function syncRoute(): void {
  route.set(currentRoute());
}

/**
 * 离开应急页。
 *
 * 用 replaceState 而不是 pushState：退出应急页是「撤回一个临时视图」，
 * 不该在历史里留一条记录 —— 否则用户按浏览器返回键会被送回逃生页。
 *
 * `fallbackHash` 由调用方给出（通常是当前分区的地址），理由见 `appUrl()`。
 */
export function leaveEmergency(fallbackHash = ''): void {
  if (typeof location === 'undefined') return;
  history.replaceState(
    null,
    '',
    appUrl(location.pathname, location.search, location.hash, fallbackHash),
  );
  syncRoute();
}
