/**
 * 侧边栏导航的「下面还有」提示。
 *
 * 为什么需要它 —— 侧边栏九个分区装在 `.sidebar__nav` 这个 `overflow-y: auto`
 * 的容器里。窗口一矮（1440×420 这种笔记本外接屏再被工具栏吃掉一截的常见高度）
 * 就装不下九个，需要滚动才能看到后面几个分区。而 macOS 默认隐藏滚动条：
 * 容器确实能滚，但界面上没有任何迹象告诉用户「下面还有」。
 * 结果就是最后两个分区（终端、操作记录）在一部分人的屏幕上等于不存在 ——
 * 不是点不中，是没人知道要去滚。
 *
 * 判定抽成纯函数，因为它是一条能被算错的边界逻辑（容差、未布局、回弹），
 * 这些情况在浏览器里逐个复现代价太高，而单测一行一个。
 */

import type { RefObject } from 'preact';
import { useEffect, useState } from 'preact/hooks';

/**
 * 距底容差（px）。
 *
 * 不能要求 `scrollTop + clientHeight === scrollHeight` 才认为「到底了」：
 * 高 DPI 屏上 `scrollTop` 是小数（实测 33.5 这种值），滚动条本身也可能
 * 因为 `scrollbar-gutter` 之类的设置差一两像素，严格相等会让提示
 * 在已经滚到底时还挂着不走 —— 那比没有提示更糟，它会骗人继续滚。
 */
const BOTTOM_EPSILON = 2;

/** 判定所需的三个量，与 DOM 上的同名属性一一对应 */
export interface ScrollHintMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

/**
 * 下面是否还有没露出来的内容。
 *
 * @returns true 表示该显示「下面还有」的提示
 */
export function hasMoreBelow({ scrollTop, scrollHeight, clientHeight }: ScrollHintMetrics): boolean {
  // 未布局（display:none、或在还没测量的首帧）时 clientHeight 为 0。
  // 此时任何比较都没有意义，一律不提示 —— 否则首帧会闪一下渐变。
  if (clientHeight <= 0) return false;
  // 内容装得下，本来就不用滚
  if (scrollHeight - clientHeight <= BOTTOM_EPSILON) return false;
  // 留 2px 容差：到底了就不再提示
  return scrollTop + clientHeight < scrollHeight - BOTTOM_EPSILON;
}

/**
 * 订阅容器的滚动状态，返回「下面还有内容」。
 *
 * 三个变化源都要听，少一个就有一种情况提示不更新：
 * 1. `scroll` —— 用户滚了
 * 2. `resize` —— 窗口被拖动（含浏览器工具栏收放），容器高度变了
 * 3. `contentVersion` —— 导航项本身增减（连上设备后品牌分区会多出来），
 *    容器高度没变但内容高度变了，前两个事件都不会触发
 *
 * @param ref            滚动容器
 * @param contentVersion 内容版本号，变化时重新判定（传导航项数量即可）
 */
export function useScrollHint(
  ref: RefObject<HTMLElement | null>,
  contentVersion: number | string,
): boolean {
  const [more, setMore] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const sync = () => {
      setMore(
        hasMoreBelow({
          scrollTop: element.scrollTop,
          scrollHeight: element.scrollHeight,
          clientHeight: element.clientHeight,
        }),
      );
    };

    sync();
    // passive：滚动监听不该拖慢滚动本身
    element.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);

    /*
     * 容器自身尺寸变化也要听。
     *
     * 窗口 resize 事件漏掉一种情况：拖侧边栏宽度、或浏览器把滚动条
     * 从 overlay 切成常驻时，容器尺寸变了但没有 resize 事件。
     * `ResizeObserver` 只看容器 border-box，够用且不必关心内容。
     */
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
    observer?.observe(element);

    return () => {
      element.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
      observer?.disconnect();
    };
  }, [ref, contentVersion]);

  return more;
}
