/**
 * 在途操作的计数与释放（纯逻辑，不碰 DOM）。
 *
 * 这一层值得单独测，因为它守的是一条**静默失效**的路径：
 * 计数泄漏一次，`isBusy()` 就永久为真，之后每次关页都白问一句 ——
 * 用户三次之后就学会无脑点「离开」，守卫从「拦住误操作」退化成「多一次点击」。
 * 这种退化不会报错、不会打日志，只能靠用例盯住。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import { busyCount, busyHint, busyLabel, isBusy, markBusy } from '@/ui/state/busy';

/** 每条用例前把全局状态清回空闲 —— 信号是模块级单例 */
beforeEach(() => {
  busyCount.set(0);
  busyLabel.set('');
});

describe('markBusy / isBusy', () => {
  it('初始为空闲', () => {
    expect(isBusy()).toBe(false);
    expect(busyCount.value).toBe(0);
  });

  it('登记后变忙，释放后回到空闲', () => {
    const release = markBusy('推送文件');
    expect(isBusy()).toBe(true);
    expect(busyCount.value).toBe(1);

    release();
    expect(isBusy()).toBe(false);
    expect(busyCount.value).toBe(0);
  });

  it('并行两件事时计数为 2，先结束一件仍是忙', () => {
    const first = markBusy('推送文件');
    const second = markBusy('批量卸载');

    first();
    // 这条是「用布尔就会错」的地方：后结束的那件还没完，关页必须继续问
    expect(isBusy()).toBe(true);
    expect(busyCount.value).toBe(1);

    second();
    expect(isBusy()).toBe(false);
  });

  it('释放幂等：同一个 release 调三次只减一次', () => {
    const release = markBusy('推送文件');
    release();
    release();
    release();

    // 减成负数会让 isBusy() 后面恒假，守卫静默失效
    expect(busyCount.value).toBe(0);
    expect(isBusy()).toBe(false);
  });

  it('释放不串门：先登记的那份释放不影响后来登记的那份', () => {
    const first = markBusy('任务甲');
    const second = markBusy('任务乙');
    second();
    expect(isBusy()).toBe(true);
    first();
    expect(isBusy()).toBe(false);
  });
});

describe('busyHint', () => {
  it('空闲时为空串 —— 不产生半句提示', () => {
    expect(busyHint()).toBe('');
  });

  it('单件任务点出名字', () => {
    const release = markBusy('推送文件');
    expect(busyHint()).toBe('正在执行「推送文件」');
    release();
  });

  it('多件任务报总数并点出最近一项', () => {
    const first = markBusy('推送文件');
    const second = markBusy('批量卸载');
    expect(busyHint()).toBe('正在执行 2 项操作（最近一项：「批量卸载」）');
    first();
    second();
  });

  it('最后一个任务结束就清掉名字，空闲态不残留', () => {
    const release = markBusy('推送文件');
    release();
    // 残留会让下一次关页提示里出现一个早已结束的动作名
    expect(busyLabel.value).toBe('');
  });
});
