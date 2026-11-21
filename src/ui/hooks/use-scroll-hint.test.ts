/**
 * 「下面还有」提示的判定测试。
 *
 * 这条逻辑的三种坏法都是静默的 —— 该提示时不提示（用户不知道要滚）、
 * 不该提示时提示（用户滚到底还在找）、首帧闪一下（看起来像界面抖动）。
 * 三种都只在特定窗口高度下出现，靠手拖窗口逐个复现既慢又容易漏，
 * 所以把边界抽成纯函数后在这里一行一个锁住。
 */

import { describe, expect, it } from 'vitest';

import { hasMoreBelow } from './use-scroll-hint';

/** 造一组测量值，省得每处都写三个键 */
const metrics = (scrollTop: number, scrollHeight: number, clientHeight: number) => ({
  scrollTop,
  scrollHeight,
  clientHeight,
});

describe('hasMoreBelow', () => {
  it('内容装得下时不提示', () => {
    // 九个导航项 34px + 间距，容器 380px 高 —— 一屏放得下
    expect(hasMoreBelow(metrics(0, 340, 380))).toBe(false);
  });

  it('刚好装满时不提示', () => {
    expect(hasMoreBelow(metrics(0, 380, 380))).toBe(false);
  });

  it('装不下且停在顶部时提示', () => {
    // 1440×420 的实测形态：内容 420px、可视 300px
    expect(hasMoreBelow(metrics(0, 420, 300))).toBe(true);
  });

  it('滚到中间仍然提示', () => {
    expect(hasMoreBelow(metrics(60, 420, 300))).toBe(true);
  });

  it('滚到底就撤掉提示', () => {
    // 420 - 300 = 120 是最大 scrollTop
    expect(hasMoreBelow(metrics(120, 420, 300))).toBe(false);
  });

  it('高 DPI 屏的小数 scrollTop 也能判到底', () => {
    // 实测出现过的 119.5 / 33.5 这类值：严格相等会把「已到底」判成「还有」
    expect(hasMoreBelow(metrics(119.5, 420, 300))).toBe(false);
  });

  it('到底差 1px 仍在容差内，不提示', () => {
    expect(hasMoreBelow(metrics(119, 420, 300))).toBe(false);
  });

  it('差 3px 已经超出容差，继续提示', () => {
    // 容差是 2px，不是「随便差一点都算到底」
    expect(hasMoreBelow(metrics(117, 420, 300))).toBe(true);
  });

  it('未布局（clientHeight 为 0）时不提示', () => {
    // 首帧、或容器在 display:none 的分支里；此时任何比较都没意义
    expect(hasMoreBelow(metrics(0, 420, 0))).toBe(false);
    expect(hasMoreBelow(metrics(0, 0, 0))).toBe(false);
  });

  it('容器被压到 1px 也算装不下，该提示', () => {
    // 极端矮窗口：提示总比让用户对着一个看不见的列表发呆好
    expect(hasMoreBelow(metrics(0, 420, 1))).toBe(true);
  });

  it('内容为空时不提示', () => {
    expect(hasMoreBelow(metrics(0, 0, 300))).toBe(false);
  });

  it('负的 scrollTop（iOS 回弹）不会误判成「还有」', () => {
    // 顶部回弹时 scrollTop 是负数，此时下面当然还有内容 —— 仍要提示
    expect(hasMoreBelow(metrics(-12, 420, 300))).toBe(true);
    // 但内容装得下时，回弹也不该提示
    expect(hasMoreBelow(metrics(-12, 340, 380))).toBe(false);
  });
});
