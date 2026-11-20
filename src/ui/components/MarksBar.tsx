/**
 * 未成功标记条。
 *
 * 存在的理由见 `state/batch-report.ts` 的 `indexOutcomes()`：批量播报把
 * 「哪几个没成功」写进了提示条与终端，但用户接下来要做的是回到列表里
 * 找到那几行。提示条 5 秒后消失，只留一串包名。
 *
 * 为什么抽成组件而不是各视图写一遍：
 * 应用列表（300+ 行）与品牌专区（37 项分四组）都要这一条，两处各写一遍
 * 的结果已经出现过 —— T-021 给应用列表做了「只看未成功」开关，
 * 品牌专区只落到「清除标记」，于是同一个标记在一边可筛、一边只能滚着找。
 * 形状抄两份，漏的那份一定是那个不那么常被打开的分区。
 *
 * 三个控件各自的分工：
 *   - 开关：只在 `onToggle` 传入时出现。没有标记时不该给一个点了没反应的按钮。
 *   - 计数：开关文案里的 N 是这一条存在的核心信息 —— 用户要知道还剩几个要看。
 *   - 清除：把标记丢掉，让列表回到「只有设备现状」的状态。
 */

import { type FunctionComponent } from 'preact';

interface Props {
  /** 未成功的项数 */
  marked: number;
  /** 当前是否处于「只看未成功」 */
  onlyMarked: boolean;
  /** 切回全部时的行数总计，用于开关的另一种文案 */
  total: number;
  /** 切换筛选；不传则不渲染开关（例如只想给「清除」的场合） */
  onToggle?: () => void;
  onClear: () => void;
}

export const MarksBar: FunctionComponent<Props> = ({
  marked,
  onlyMarked,
  total,
  onToggle,
  onClear,
}) => {
  // 没有未成功项时整条不渲染 —— 空条会让用户以为自己漏看了什么
  if (marked === 0) return null;

  return (
    <div class="apps__marks-bar">
      {onToggle && (
        <button
          type="button"
          class="btn btn--ghost btn--sm"
          data-active={onlyMarked}
          aria-pressed={onlyMarked}
          onClick={onToggle}
        >
          {onlyMarked ? `显示全部（${total}）` : `只看未成功（${marked}）`}
        </button>
      )}
      <span class="apps__marks-tip">
        上次操作有 {marked} 个没成功，行内已标出原因
      </span>
      <button type="button" class="btn btn--ghost btn--sm" onClick={onClear}>
        清除标记
      </button>
    </div>
  );
};
