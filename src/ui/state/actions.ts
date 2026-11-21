/**
 * 变更操作的治理层：确认门 + 审计留底，只有一条路。
 *
 * 这一层的存在理由是一次实测出来的分裂：
 *
 * 同一个「卸载应用」，在工具卡片里是 `risk: 3` —— 要手打「确认」二字，
 * 且执行前后都写审计；而在应用列表的「批量卸载」按钮上，`onClick` 直接
 * 调服务层，点一下就把勾选的 N 个应用卸了，既没有确认也没有记录。
 * 品牌专区的「停用选中」同样如此。
 *
 * 两边各自实现「要不要问、要不要记」，结果必然只有一边对。
 * 所以门槛与留底收进这一个函数：视图层只描述「这是什么操作」，
 * 不再自己判断风险。
 *
 * 与 `ToolCard` 共用 `gateFor()` —— 两处判定同源，改阈值只改一处。
 */

import type { ShellContext } from '@/core/shell';
import { audited } from '@/core/audit';
import {
  finishProgress,
  preferences,
  pushOutput,
  reportCountProgress,
  toast,
} from '@/ui/state/app-state';
import { buildBatchReport, type BatchOutcome } from '@/ui/state/batch-report';
import { askConfirm, CONFIRM_WORD, gateFor, type ConfirmRequest } from '@/ui/state/confirm';

/** 执行变更所需的上下文 */
export interface MutationContext {
  shell: ShellContext;
  /** 审计记录里的设备序列号，便于多设备对照 */
  serial?: string;
}

/** 一次变更操作的描述 */
export interface MutationMeta {
  /** 分区 id，与 `Tool.module` 同口径 */
  module: string;
  /** 动作 id，写进审计的 action 字段 */
  action: string;
  /** 中文描述，审计列表里显示这一句 */
  label: string;
  /** 风险等级，与 `Tool.risk` 同口径（0 只读 / 1 可逆 / 2 需确认 / 3 高危） */
  risk: 0 | 1 | 2 | 3;
  /** 确认弹层的文案；risk 达到门槛时必须给 */
  confirm: Omit<ConfirmRequest, 'word'>;
}

/** 执行变更时的可选控制 */
export interface MutationOptions {
  /**
   * 操作级取消信号。
   *
   * 与连接级 `shell.abort()` 严格分开：那个一响整条会话就废（拔线才该用），
   * 这里只是「这一次我不想让它跑完」。传进来之后 `runMutation` 会用
   * `shell.runScoped()` 登记，作用域内发出的命令自动认它 ——
   * 于是批量跑到一半点「停止」能真的停下来，而不是等每条命令自己返回。
   */
  signal?: AbortSignal;
}

/** 执行结果：取消与成功分开，调用方据此决定要不要报成功 */
export type MutationOutcome<T> = { status: 'ok'; value: T } | { status: 'cancelled' };

/**
 * 跑一次变更操作。
 *
 * 顺序固定为「问 -> 记水位 -> 执行 -> 补命令」，与 `ToolCard` 一致：
 * 水位必须在执行前取，否则会把上一条操作的命令算进本次记录。
 *
 * 失败时不吞异常：`audited` 已经把失败写进审计，异常继续抛给调用方，
 * 由视图层用 `explainError` 翻成「原因 + 下一步」。
 *
 * 三种结局而不是两种：
 * - `cancelled`   —— 用户在确认弹层里点了取消，什么都没做；
 * - 正常返回      —— 跑完了（可能是部分失败，结果数组里带明细）；
 * - 抛 `AbortError` —— 跑到一半被 `signal` 中止。**不转成 cancelled**：
 *   取消发生在执行前，中止发生在执行中，前者设备毫发无损、后者可能已经改了几个。
 *   合并会让「改了一半」看起来像「什么都没做」。
 */
export async function runMutation<T>(
  ctx: MutationContext,
  meta: MutationMeta,
  run: () => Promise<T>,
  options: MutationOptions = {},
): Promise<MutationOutcome<T>> {
  const gate = gateFor(meta.risk, preferences.value.confirmDangerous);

  if (gate.needsConfirm) {
    const ok = await askConfirm({
      ...meta.confirm,
      word: gate.needsWord ? CONFIRM_WORD : undefined,
    });
    // 取消不是失败，不弹红条 —— 与「连接时关掉设备选择框」同一处理
    if (!ok) return { status: 'cancelled' };
  }

  const mark = ctx.shell.commandMark();
  const runAudited = () =>
    audited(
      {
        module: meta.module,
        action: meta.action,
        label: meta.label,
        serial: ctx.serial,
        commands: () => ctx.shell.commandsSince(mark),
      },
      run,
    );

  /*
   * 有信号就走操作级作用域。
   *
   * 不走的话，`signal` 只能传到 `run()` 的入参里 —— 而 8 个变更动作
   * 全都写 `() => services.apps.batch(...)`，没有一个是收 signal 的。
   * `runScoped()` 在出口登记一次，作用域内的命令自动组合，于是
   * 「这个信号」对所有服务方法都成立。
   */
  const value = options.signal
    ? await ctx.shell.runScoped(options.signal, runAudited)
    : await runAudited();
  return { status: 'ok', value };
}


/**
 * 批量操作的结果播报。
 *
 * 放在这里而不是每个视图各写一句：批量结果的措辞要能同时说清
 * 「动了几个」与「成了几个」，失败时还得明确「其余已执行」——
 * 少这一句，用户会以为整批回滚了。
 *
 * 上一版只收两个计数（`count, ok`），于是失败明细无处可去：
 * 提示条写「逐条原因见下方记录」，而下方什么记录都没有 ——
 * `BatchResult.message` 被视图层数完个数就扔了。现在收完整数组，
 * 摘要与明细各自有出口：摘要进提示条，明细逐条进终端。
 */
export function reportBatch(results: readonly BatchOutcome[], actionLabel: string): void {
  const report = buildBatchReport(results, actionLabel);
  toast(report.tone, report.summary);
  // 失败明细走 stderr 频道；每条都是独立事件，关掉 80 ms 合并
  // —— 否则 20 条包名会挤进同一个 DOM 节点，视觉上连成一片读不出来
  for (const line of report.lines) pushOutput('stderr', line, { merge: false });
}

/**
 * 批量进度接上全站进度条。
 *
 * 为什么不直接把 `onProgress` 原样交给视图自己 setState：
 * 全站已经有一条进度通路（`progress` 信号 + `ProgressStrip`，T-012 建的），
 * 传输文件走的就是它。批量另起一套的话，同一时刻会出现两条进度条 ——
 * 用户得判断哪条才是当前这件事。
 *
 * 单位必须按「条数」报：批量说的是「第 3 / 共 20 个应用」，
 * 按字节格式化会渲染成「3 B」，那个数字比不显示更容易让人误解。
 */
export function batchProgressSink(
  actionLabel: string,
): (done: number, total: number, current: string) => void {
  return (done, total, current) => {
    // 收尾时服务层补一次 (total, total, '')，那一刻交终值而不是再报中途进度
    if (done >= total && !current) {
      finishProgress(`${actionLabel} ${total}/${total}`, total, total);
      return;
    }
    reportCountProgress(`${actionLabel} ${done}/${total}`, done, total);
  };
}

