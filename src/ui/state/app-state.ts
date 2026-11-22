/**
 * 应用状态：连接、分区、终端输出、执行进度。
 *
 * 全部状态集中在这里，组件只读不写 —— 写操作通过导出的动作函数完成。
 * 这样任何一个状态变化都能在单一位置加审计或日志，不会散落在组件里。
 */

import type { DeviceSession } from '@/core/session/device-session';
import type { Services } from '@/services/index';
import { type Preferences, loadPreferences, resetPreferences, savePreferences } from '@/core/storage';
import type { ModuleId } from '@/tools/registry';
import type { OutputChannel } from '@/core/shell';
import { signal } from '@/ui/state/signal';
import { ProgressThrottle, type ProgressTick } from '@/ui/state/progress';
import { resetTerminalSession } from '@/ui/state/terminal-session';
import { EMERGENCY_HASH, moduleOf, writeModuleHash } from '@/ui/routing/route';
import { applyTheme } from '@/ui/theme/apply';

/** 连接阶段 */
export type ConnectionPhase =
  | 'idle'
  | 'requesting'
  | 'authenticating'
  | 'probing'
  | 'ready'
  | 'error';

/** 终端输出的一行 */
export interface TerminalLine {
  id: number;
  channel: OutputChannel;
  text: string;
  at: number;
}

/** 进度条状态 */
export interface ProgressState {
  label: string;
  done: number;
  total: number;
  /** 百分比 0–100；总量未知时为 -1，界面据此改为只显示已传字节数 */
  percent: number;
  /**
   * 数值单位：字节还是条数。
   *
   * 文件传输报的是字节，批量操作报的是「第几个应用」。两者共用同一条
   * 进度条（同一时刻只该有一条），但渲染规则不同 —— 把条数按字节
   * 格式化会显示成「3 B」，那种数字比不显示更容易让人误解。
   * 缺省按字节，与 T-012 建这条通路时的行为一致。
   */
  unit?: 'bytes' | 'count';
}

/** 一条提示消息 */
export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
}

let lineSeed = 0;
let toastSeed = 0;

/* ─────────────────────── 状态 ─────────────────────── */

export const phase = signal<ConnectionPhase>('idle');
export const phaseMessage = signal<string>('');
export const session = signal<DeviceSession | null>(null);
export const services = signal<Services | null>(null);
export const activeModule = signal<ModuleId>('device');
export const terminalLines = signal<TerminalLine[]>([]);
export const progress = signal<ProgressState | null>(null);
export const toasts = signal<Toast[]>([]);
export const preferences = signal<Preferences>(loadPreferences());
/** 侧边栏在窄屏下的展开状态 */
export const sidebarOpen = signal<boolean>(false);
/**
 * 待应用的 Service Worker 更新。
 *
 * 存的是一个「激活新版本」的函数而非布尔值：激活动作由 core/pwa 决定，
 * 界面只负责在用户点击时把它调起来，不需要知道 Service Worker 的任何细节。
 *
 * **必须包一层对象，不能直接存裸函数。**
 * `signal.set()` 把函数形态的入参当作「更新器」立即调用（`toasts` 与
 * `terminalLines` 的追加都依赖这个语义）。于是 `pendingUpdate.set(apply)`
 * 会在探测到新版本的那一刻就执行 `apply()` —— 也就是立刻
 * `postMessage('skip-waiting')` 并 `location.reload()`。
 * 后果是「新版本已就绪」这条横幅从来没渲染过一次，页面自己就刷了：
 * README 4.7 与 5.14 承诺的「不自动接管、由用户决定何时刷新」
 * 被这行代码整个推翻，而界面上看不出任何异常 —— 用户只会觉得
 * 「这站怎么自己刷了一下」。
 *
 * 实测：`pendingUpdate.set(() => { applied += 1 })` 之后 `applied === 1`，
 * `pendingUpdate.value` 是 `undefined`，`.update-banner` 在 DOM 里查不到。
 */
export const pendingUpdate = signal<{ apply: () => void } | null>(null);
/**
 * 上一次连接为什么结束。
 *
 * 只区分「用户主动断开」与「意外中断」：前者不需要提示，后者必须提示 ——
 * 否则用户会对着一个已经失效的界面继续点。
 */
export const disconnectReason = signal<'user' | 'lost' | null>(null);

/* ─────────────────────── 动作 ─────────────────────── */

/**
 * 追加终端输出。
 *
 * 默认会把 80 ms 内同频道的连续片段合并进同一行 —— 这是为底层读回调设计的：
 * 一个命令的返回可能分几十块到达，逐块成行会把终端刷成碎片。
 *
 * 但「合并」的前提是**这些片段是同一段文本的续写**。批量操作的逐条失败明细
 * 恰恰相反：它们是各自独立的行，合并后 20 个包名会挤进同一个 DOM 节点，
 * 视觉上连成一片、无法逐条读（T-016 实测：20 条明细只量到 1 个 `.term-line`）。
 * 所以这类调用要显式传 `{ merge: false }`。
 *
 * @param merge 是否允许与上一行合并；独立事件（逐条明细、审计播报）传 false
 */
export function pushOutput(
  channel: OutputChannel,
  text: string,
  { merge = true }: { merge?: boolean } = {},
): void {
  const trimmed = text.replace(/\r\n/g, '\n');
  if (!trimmed) return;

  terminalLines.set((prev) => {
    const last = prev[prev.length - 1];
    // 同频道的连续片段合并，避免每条 read 回调都生成一行
    if (merge && last && last.channel === channel && Date.now() - last.at < 80) {
      const merged = [...prev];
      merged[merged.length - 1] = { ...last, text: last.text + trimmed, at: Date.now() };
      return merged;
    }
    const next = [...prev, { id: ++lineSeed, channel, text: trimmed, at: Date.now() }];
    // 上限 2000 行，超出丢最早的，防止长时间运行把内存吃光
    return next.length > 2000 ? next.slice(next.length - 2000) : next;
  });
}

/** 清空终端 */
export function clearTerminal(): void {
  terminalLines.set([]);
}

/** 弹一条提示，3 秒后自动消失 */
export function toast(kind: Toast['kind'], text: string): void {
  const item: Toast = { id: ++toastSeed, kind, text };
  toasts.set((prev) => [...prev, item]);
  setTimeout(() => {
    toasts.set((prev) => prev.filter((entry) => entry.id !== item.id));
  }, kind === 'error' ? 6000 : 3000);
}

/** 关闭指定提示 */
export function dismissToast(id: number): void {
  toasts.set((prev) => prev.filter((entry) => entry.id !== id));
}

/*
 * ── 传输进度的上报口 ──
 *
 * 底层是「每 64 KB 回调一次」，100 MB 的包约 1600 次。直接推信号会让
 * 整棵树每秒重渲染上千次，所以中间隔一层降频（见 `state/progress.ts`）。
 *
 * 降频器是模块级单例而非组件内的 useRef：进度是全局唯一的
 * —— 同一时刻只可能有一个文件在传（`sync` 会话本来就不并发）。
 * 放组件里会让「切分区后进度归零」变成一个新 bug。
 *
 * 不额外暴露 `setProgress`：唯一该被调用的入口就是下面两个，
 * 多一个能直接改信号的出口，就等于允许某处绕过降频把界面刷爆。
 */
const progressThrottle = new ProgressThrottle();

/**
 * 上报一次传输进度。
 *
 * 满值时自动转收尾 —— 这个判断放在这里而不是每个调用点：
 * 「已传 == 总量」只有底层知道，让 `use-connect`、应急页、CLI 各自判断
 * 必然会漏掉某一处，表现为进度条永远卡在 99%。
 *
 * @param label 文件名或操作名，显示在进度条左侧
 * @param done 已传字节数
 * @param total 总字节数；拿不到时传 0，界面显示「已传 N」
 */
export function reportProgress(label: string, done: number, total: number): void {
  if (total > 0 && done >= total) {
    finishProgress(label, done, total);
    return;
  }
  const tick: ProgressTick | null = progressThrottle.accept({ label, done, total });
  if (!tick) return;
  progress.set({
    label: tick.label,
    done: tick.done,
    total: tick.total,
    percent: tick.percent,
  });
}

/**
 * 上报一次「按条数」的进度（批量操作）。
 *
 * 与 `reportProgress` 分开的原因只有一个：单位。
 * 降频逻辑完全复用同一个 `ProgressThrottle` —— 批量跑到第 3 个时
 * 不该等 120 ms 才更新，而 `accept()` 已经处理了「标签变化立即放行」。
 */
export function reportCountProgress(label: string, done: number, total: number): void {
  if (total > 0 && done >= total) {
    finishProgress(label, done, total);
    return;
  }
  const tick: ProgressTick | null = progressThrottle.accept({ label, done, total });
  if (!tick) return;
  progress.set({
    label: tick.label,
    done: tick.done,
    total: tick.total,
    percent: tick.percent,
    unit: 'count',
  });
}

/**
 * 传输收尾：交终值并留在界面上给用户看一眼，随后自动消失。
 *
 * 为什么不是立刻清空：进度条「闪一下就没了」等于什么都没看到 ——
 * 用户会怀疑文件到底传完没有。留 800 ms 让终点被看见，再由这里清掉。
 */
export function finishProgress(label: string, done: number, total: number): void {
  const tick = progressThrottle.finish({ label, done, total });
  if (tick) {
    progress.set({
      label: tick.label,
      done: tick.done,
      total: tick.total,
      percent: tick.percent,
      // 收尾沿用在途时的单位：`finish()` 只认数值，不知道这一条是条数还是字节
      unit: progress.value?.unit,
    });
  }
  progressThrottle.reset();
  setTimeout(() => {
    // 期间若已开始下一个文件，就不要把新进度清掉
    if (progress.value?.label === label) progress.set(null);
  }, 800);
}

/** 直接清空进度条，不做收尾动画（切换设备、清空终端时用） */
export function clearProgress(): void {
  progressThrottle.reset();
  progress.set(null);
}

/**
 * 直接可用的进度回调，签名与 `shell` 的 `ProgressSink` 一致。
 *
 * 收尾判定放在这里而不是每个调用方：`done >= total` 这件事只有底层知道，
 * 让 `use-connect`、`EmergencyReset`、CLI 各自判断一遍必然会漏。
 */
export function progressSink(name: string, done: number, total: number): void {
  if (total > 0 && done >= total) finishProgress(name, done, total);
  else reportProgress(name, done, total);
}

/**
 * 更新偏好并落盘。
 *
 * 主题在这里落 DOM：偏好只是「记住用户选了深色」，真正让界面变的是
 * `data-theme` 属性。上一版两条路分开走，结果按钮点了没反应 ——
 * 现在统一从这一个出口出去，任何调用点都不可能只改一半。
 */
export function updatePreferences(patch: Partial<Preferences>): void {
  const next = savePreferences(patch);
  preferences.set(next);
  if (patch.theme) applyTheme(next.theme);
}

/**
 * 切换分区。
 *
 * 三件事必须一起做，少一件就有一种「点了不对」的形态：
 *   1. 改 `activeModule` —— 界面换屏
 *   2. 记住偏好 —— 下次开页回到这一屏（关页重开没有地址可依）
 *   3. 写地址 —— 后退键能回去、地址能贴给别人
 *
 * 第 3 件是 T-042 补的。之前只做前两件，于是「应用管理 → 终端」之后按后退，
 * 浏览器把用户送出了站点：WebUSB 会话随标签页一起没了，正在跑的命令全部落空。
 *
 * 走 `pushState` 而不是 `replaceState`：用户主动点的导航就该在历史里留一条。
 * 反过来，启动时对齐地址、认不出的地址回落，都走 `replace`（见 main.tsx）——
 * 那些不是用户的选择，留进历史只会让后退键多按几下莫名其妙的地址。
 */
export function switchModule(id: ModuleId): void {
  activeModule.set(id);
  updatePreferences({ lastModule: id });
  sidebarOpen.set(false);
  writeModuleHash(id, 'push');
}

/**
 * 让界面跟着地址走 —— 浏览器前进 / 后退、用户手改 hash 都走这里。
 *
 * 与 `switchModule()` 的分工：那个是「用户点了导航，把结果写进地址」，
 * 这个是「地址变了，把结果落到界面」。两者都用 `activeModule.set()`，
 * 但这里**不回写地址** —— 回写会把用户按后退键产生的地址又 push 一遍，
 * 历史里越堆越多，后退键永远退不完。
 *
 * 认不出的地址（手打错的、别人贴来的旧链接）落到设备总览并把地址改正，
 * 不把坏地址留在栏里：留着的话，用户刷新一次就再白屏一次。
 */
export function adoptModuleFromUrl(): void {
  if (typeof location === 'undefined') return;
  const fromHash = moduleOf(location.hash);
  if (fromHash) {
    if (fromHash !== activeModule.value) {
      activeModule.set(fromHash);
      updatePreferences({ lastModule: fromHash });
      sidebarOpen.set(false);
    }
    return;
  }
  /* hash 里没有分区信息（空 hash、或应急页标记）时不动界面，只补齐地址 */
  if (location.hash === '' || location.hash === EMERGENCY_HASH) return;
  /* 认不出的地址：界面留在当前分区，地址改成它 —— 坏地址不该留在栏里 */
  writeModuleHash(activeModule.value, 'replace');
}

/**
 * 恢复默认偏好。
 *
 * 只重置偏好，不碰设备快照与审计记录 —— 那两类是「发生过的事实」，
 * 不该因为一次「把界面调回原样」而消失。真要清干净见 README 9.3。
 *
 * 主题也必须跟着回落，否则用户点了「恢复默认」看到界面还是深色，
 * 会以为按钮没生效。
 */
export function resetAllPreferences(): void {
  const next = resetPreferences();
  preferences.set(next);
  applyTheme(next.theme);
  toast('success', '偏好已恢复默认');
}

/**
 * 重置连接状态。
 *
 * **先中止在途命令，再清状态** —— 顺序不能反。理由是本轮实测出来的：
 * `services` 一旦置空，视图层就再也拿不到那个 `ShellContext`，
 * 它内部那个 AbortController 从此没人能触发。于是拔线瞬间正在跑的批量操作
 * 变成孤儿：当前那条命令等 USB 超时才返回，`batch()` 的 for 循环
 * 接着处理下一条，一条条发往已经死掉的链路。用户看到「拔线后还转了两分钟」。
 *
 * 三条收尾路径（意外中断 / 用户主动断开 / 切换设备重建）都经过这里，
 * 所以中止只需写在这一处，不必每个调用点各写一遍 —— 写在外面必然漏。
 */
export function resetConnection(): void {
  services.value?.shell.abort(new Error('设备连接已结束'));
  session.set(null);
  services.set(null);
  phase.set('idle');
  phaseMessage.set('');
  clearProgress();
  /*
   * 终端会话也必须在这里清空，而不是等在视图里。
   *
   * 会话现在是**跨导航存活**的（`ui/state/terminal-session.ts`），
   * 所以「什么时候该没了」必须由一个明确的点回答。放在视图里不行：
   * 断开连接时终端视图可能压根没挂载（用户正停在应用列表），
   * 那一刻没有任何组件在跑，谁去清？
   *
   * 而带着上一台设备的 `cwd` 去连下一台，后果不是「看着乱」：
   * 每次命令都会前置 `cd <旧路径>`，那个路径在新设备上多半不存在，
   * 于是命令静默跑在 `/` 下 —— 用户以为自己在 `/sdcard/Download` 删文件。
   *
   * 三条收尾路径（意外中断 / 主动断开 / 切换设备重建）都经过这里，
   * 所以只需写这一处。
   */
  resetTerminalSession();
}

/**
 * 连接意外中断时的收尾。
 *
 * 与 resetConnection 的区别只有一个：留一条原因，让界面能说清
 * 「为什么突然回到未连接」。少了这条，用户拔线后看到的是一切归零的界面，
 * 会误以为工具自己坏了。
 */
export function loseConnection(): void {
  resetConnection();
  disconnectReason.set('lost');
  toast('error', '与设备的连接已中断，请重新插拔数据线后连接');
}

/** 用户主动断开：清掉原因标记，界面不弹提示 */
export function closeConnection(): void {
  disconnectReason.set('user');
  resetConnection();
}
