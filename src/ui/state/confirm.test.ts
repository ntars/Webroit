/**
 * 确认门槛判定的单测。
 *
 * 这个文件的由来是一次实测出来的分裂：同一个「卸载应用」，
 * 功能卡片里要手打「确认」，应用列表的「批量卸载」点一下就执行。
 * 两处各写一遍 `risk >= 2 && (confirmDangerous || risk >= 3)`，
 * 后写的那一处忘了 —— 所以判定收进 `gateFor()`，这里锁住它的行为。
 *
 * 重点在三条边界：
 * 1. 关掉「高危二次确认」后，2 级放行、3 级仍然拦 —— 开关不能买到不可逆操作。
 * 2. 3 级永远要确认词，不管开关怎么设。
 * 3. 0 / 1 级一律不问，否则每次读数据都弹框，用户会习惯性点确认，
 *    门槛本身就被训练失效了。
 */

import { describe, expect, it } from 'vitest';

import { COLLAPSED_TARGETS, CONFIRM_WORD, foldTargets, gateFor } from '@/ui/state/confirm';

describe('确认门槛', () => {
  it('只读操作从不询问', () => {
    expect(gateFor(0, true)).toEqual({ needsConfirm: false, needsWord: false });
    expect(gateFor(0, false)).toEqual({ needsConfirm: false, needsWord: false });
  });

  it('可逆操作不弹确认，但仍写审计', () => {
    expect(gateFor(1, true).needsConfirm).toBe(false);
    expect(gateFor(1, false).needsConfirm).toBe(false);
  });

  it('需确认级在开关打开时询问，且不要确认词', () => {
    const gate = gateFor(2, true);
    expect(gate.needsConfirm).toBe(true);
    expect(gate.needsWord).toBe(false);
  });

  it('需确认级在开关关闭时放行 —— 这是开关的正当用途', () => {
    expect(gateFor(2, false).needsConfirm).toBe(false);
  });

  it('高危级不受开关影响：关掉偏好仍然要问', () => {
    expect(gateFor(3, false).needsConfirm).toBe(true);
  });

  it('高危级永远要求手打确认词', () => {
    expect(gateFor(3, true).needsWord).toBe(true);
    expect(gateFor(3, false).needsWord).toBe(true);
  });

  it('确认词是两个字的中文，能被打出来但不顺手', () => {
    expect(CONFIRM_WORD).toBe('确认');
    expect(CONFIRM_WORD.length).toBeGreaterThanOrEqual(2);
  });
});

/**
 * 目标清单折叠的边界。
 *
 * 这个函数存在的理由是一次实测：30 个包名拼成一句 `join('、')` 传给弹层后，
 * 812×375 只露出 42%，而界面上没有任何地方能看出「还有一半没看到」。
 * 拆成数组只是第一步 —— 折叠算错时表现为「还有 0 项」这种看着没问题的按钮，
 * 比完全不显示更难发现，所以边界要在这里逐条钉住。
 */
describe('目标清单折叠', () => {
  it('空清单不显示任何条，也没有隐藏量', () => {
    expect(foldTargets([])).toEqual({ shown: [], hidden: 0 });
  });

  it('正好等于上限时全显示，不出现「还有 0 项」', () => {
    const six = ['a', 'b', 'c', 'd', 'e', 'f'];
    expect(foldTargets(six)).toEqual({ shown: six, hidden: 0 });
  });

  it('比上限多一条时只藏一条', () => {
    const seven = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const folded = foldTargets(seven);
    expect(folded.shown).toHaveLength(COLLAPSED_TARGETS);
    expect(folded.hidden).toBe(1);
  });

  it('三十个包名：显示 6 条、藏 24 条，两者相加等于总量', () => {
    const many = Array.from({ length: 30 }, (_, i) => `com.example.app${i}`);
    const folded = foldTargets(many);
    expect(folded.shown).toHaveLength(6);
    expect(folded.hidden).toBe(24);
    expect(folded.shown.length + folded.hidden).toBe(many.length);
    // 显示的必须是原顺序的前几条，不能被打乱 —— 用户核对的是自己勾的那批
    expect(folded.shown[0]).toBe('com.example.app0');
    expect(folded.shown[5]).toBe('com.example.app5');
  });

  it('上限可覆盖，且负数或小数被规整成非负整数', () => {
    const three = ['a', 'b', 'c'];
    expect(foldTargets(three, 1)).toEqual({ shown: ['a'], hidden: 2 });
    expect(foldTargets(three, -5)).toEqual({ shown: [], hidden: 3 });
    expect(foldTargets(three, 2.9)).toEqual({ shown: ['a', 'b'], hidden: 1 });
  });

  it('折叠不改动入参 —— 视图层拿的是同一个数组', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    foldTargets(many);
    expect(many).toHaveLength(7);
  });
});
