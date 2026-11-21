/**
 * 批量标记的存放层：跨分区存活、按分区隔离、不就地改。
 *
 * 这一层的三件事都只能靠单测锁住：
 *
 * 1. **整份替换**。`signal` 用 `Object.is` 判等，就地 `maps.set()` 之后
 *    `store.set({ ...store.value, marks: next })` 里的 `next` 与旧引用相同，
 *    订阅方拿到同一个对象、Preact 跳过重渲染 —— T-023 / T-037 都踩过这一坑，
 *    而外观上「点了没反应」看起来像事件没绑上。
 * 2. **按分区隔离**。应用列表的包名与品牌专区的组件名共用同一个命名空间，
 *    撞名是常态而不是意外。
 * 3. **prune 的判据是「行是否还存在」**。按「重读过就清空」写会把批量卸载
 *    刚设好的失败标记在下一秒抹掉（T-021 的教训）。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  applyOutcomes,
  clearMarks,
  isFiltering,
  markStateOf,
  markStoreOf,
  pruneMarks,
  resetMarkStore,
  toggleOnlyMarked,
} from '@/ui/state/marks';

beforeEach(() => {
  // 模块级单例，用例之间会串（T-035 记过同一形态）
  vi.resetModules();
  resetMarkStore('apps');
  resetMarkStore('vendor');
});

describe('applyOutcomes', () => {
  it('把失败项折成标记', () => {
    applyOutcomes('apps', [
      { target: 'com.a', ok: false, message: 'Failure [DENIED]' },
      { target: 'com.b', ok: true, message: 'Success' },
    ]);

    const { marks } = markStateOf('apps');
    expect(marks.size).toBe(1);
    expect(marks.get('com.a')?.status).toBe('failed');
    expect(marks.get('com.a')?.message).toBe('Failure [DENIED]');
  });

  it('成功项撤掉同名的旧标记', () => {
    applyOutcomes('apps', [{ target: 'com.a', ok: false, message: 'Failure [DENIED]' }]);
    applyOutcomes('apps', [{ target: 'com.a', ok: true, message: 'Success' }]);

    expect(markStateOf('apps').marks.size).toBe(0);
  });

  it('未执行与结果未知各自成态，不并成失败', () => {
    applyOutcomes('apps', [
      { target: 'com.skip', ok: false, skipped: true, message: '' },
      { target: 'com.unknown', ok: false, unknown: true, message: '' },
    ]);

    const { marks } = markStateOf('apps');
    expect(marks.get('com.skip')?.status).toBe('skipped');
    expect(marks.get('com.unknown')?.status).toBe('unknown');
  });

  it('每次广播都是新对象，不就地改旧 Map', () => {
    applyOutcomes('apps', [{ target: 'com.a', ok: false, message: 'x' }]);
    const first = markStateOf('apps').marks;

    applyOutcomes('apps', [{ target: 'com.b', ok: false, message: 'y' }]);
    const second = markStateOf('apps').marks;

    /*
     * 这是本文件最关键的一条。就地改的话 `first === second`，
     * 订阅方的 `Object.is` 判等直接跳过重渲染，界面永远停在第一帧。
     */
    expect(second).not.toBe(first);
    expect(first.size).toBe(1);
    expect(second.size).toBe(2);
  });

  it('订阅方拿到的也是新对象', () => {
    const seen: Array<ReadonlyMap<string, unknown>> = [];
    const off = markStoreOf('apps').subscribe((state) => seen.push(state.marks));

    applyOutcomes('apps', [{ target: 'com.a', ok: false, message: 'x' }]);
    applyOutcomes('apps', [{ target: 'com.b', ok: false, message: 'y' }]);

    expect(seen).toHaveLength(2);
    expect(seen[0]).not.toBe(seen[1]);
    off();
  });
});

describe('分区隔离', () => {
  it('品牌专区的标记不会出现在应用列表里', () => {
    applyOutcomes('vendor', [{ target: 'com.miui.analytics', ok: false, message: 'x' }]);

    expect(markStateOf('apps').marks.size).toBe(0);
    expect(markStateOf('vendor').marks.size).toBe(1);
  });

  it('两个分区各自的筛选开关互不影响', () => {
    applyOutcomes('apps', [{ target: 'com.a', ok: false, message: 'x' }]);
    applyOutcomes('vendor', [{ target: 'com.v', ok: false, message: 'x' }]);

    toggleOnlyMarked('apps');

    expect(markStateOf('apps').onlyMarked).toBe(true);
    expect(markStateOf('vendor').onlyMarked).toBe(false);
  });
});

describe('pruneMarks', () => {
  it('只清掉行已不存在的标记', () => {
    applyOutcomes('apps', [
      { target: 'com.gone', ok: false, message: 'x' },
      { target: 'com.kept', ok: false, message: 'y' },
    ]);

    pruneMarks('apps', new Set(['com.kept']));

    const { marks } = markStateOf('apps');
    expect([...marks.keys()]).toEqual(['com.kept']);
  });

  it('一条都没掉时不广播', () => {
    applyOutcomes('apps', [{ target: 'com.kept', ok: false, message: 'y' }]);
    const before = markStateOf('apps');

    const listener = vi.fn();
    const off = markStoreOf('apps').subscribe(listener);
    pruneMarks('apps', new Set(['com.kept', 'com.other']));
    off();

    // 无谓的广播会让 300 行的列表整表重渲染
    expect(listener).not.toHaveBeenCalled();
    expect(markStateOf('apps')).toBe(before);
  });

  it('没有标记时直接返回，不制造空 Map', () => {
    const before = markStateOf('apps').marks;
    pruneMarks('apps', new Set(['com.any']));
    expect(markStateOf('apps').marks).toBe(before);
  });
});

describe('isFiltering', () => {
  it('没有标记时不算在筛 —— 否则清空标记就是死胡同', () => {
    const state = { marks: new Map(), onlyMarked: true };
    expect(isFiltering(state)).toBe(false);
  });

  it('有标记且开着开关才算', () => {
    applyOutcomes('apps', [{ target: 'com.a', ok: false, message: 'x' }]);
    toggleOnlyMarked('apps');
    expect(isFiltering(markStateOf('apps'))).toBe(true);
  });

  it('关掉开关就不算', () => {
    applyOutcomes('apps', [{ target: 'com.a', ok: false, message: 'x' }]);
    expect(isFiltering(markStateOf('apps'))).toBe(false);
  });
});

describe('clearMarks', () => {
  it('同时清标记与筛选态', () => {
    applyOutcomes('apps', [{ target: 'com.a', ok: false, message: 'x' }]);
    toggleOnlyMarked('apps');
    clearMarks('apps');

    const state = markStateOf('apps');
    expect(state.marks.size).toBe(0);
    // 只清标记不清开关：标记条消失、开关随之不渲染，列表按空标记筛 = 死胡同
    expect(state.onlyMarked).toBe(false);
  });

  it('只清自己那个分区', () => {
    applyOutcomes('apps', [{ target: 'com.a', ok: false, message: 'x' }]);
    applyOutcomes('vendor', [{ target: 'com.v', ok: false, message: 'x' }]);

    clearMarks('apps');

    expect(markStateOf('vendor').marks.size).toBe(1);
  });
});
