/**
 * `AppService.batch()` 的进度与停手语义。
 *
 * 为什么这两件事要单测而不是只靠浏览器探针：
 *
 * 1. **进度回调的契约是「第几条 / 共几条」**，是一个可以完全在单测里钉死的
 *    数列。探针能证明「进度条长得对」，但看不清「第 0 条」这种差一错误 ——
 *    而那一处错误恰恰会让用户在最开始以为工具卡住了。
 * 2. **「停止」的结局分三类**，每类的语义都不同：已完成（命令到了设备、
 *    设备接受了）、失败（命令到了设备、设备拒绝了）、未执行（命令压根
 *    没发出去）。三者混成两类，提示条就会把人往错误的方向指 ——
 *    而被自己掐断的那一条最容易被误记成「失败」。
 *
 * 这两条都发生在循环里、都依赖时序，浏览器探针跑一次要起 Chrome + vite，
 * 单测毫秒级就能覆盖全部边界。
 */

import { describe, expect, it } from 'vitest';

import { AppService } from '@/services/app.service';
import { ShellContext } from '@/core/shell';
import type { DeviceDriver, ShellResult } from '@/core/transport/types';

const ok = (stdout = 'Success'): ShellResult => ({ stdout, stderr: '', exitCode: 0 });

/**
 * 只实现 exec 的假驱动。
 *
 * `exec` 收到的每条命令都记进 `commands`，测试据此断言
 * 「停止之后到底还有没有命令发出去」—— 这是「停手」最硬的判据，
 * 比看返回数组更能说明问题。
 */
function makeDriver(
  handler: (command: string, index: number) => Promise<ShellResult>,
): { driver: DeviceDriver; commands: string[] } {
  const commands: string[] = [];
  const driver = {
    serial: 'TEST0001',
    label: '测试设备',
    connected: true,
    exec: async (command: string) => {
      const index = commands.length;
      commands.push(command);
      return handler(command, index);
    },
    openTerminal: async () => {
      throw new Error('测试环境不提供终端');
    },
    write: async () => {},
    read: async () => new Blob([]),
    control: async () => '',
    reboot: async (_mode: string) => {},
    close: async () => {},
  } as unknown as DeviceDriver;
  return { driver, commands };
}

const NAMES = ['com.demo.a', 'com.demo.b', 'com.demo.c', 'com.demo.d', 'com.demo.e'];

describe('AppService.batch 进度上报', () => {
  it('按「正在处理第几条」从 1 起递增，不出现 0', async () => {
    const { driver } = makeDriver(async () => ok());
    const service = new AppService(new ShellContext({ driver }), 34);
    const seen: { done: number; total: number; current: string }[] = [];

    await service.batch(NAMES, 'disable', (done, total, current) => {
      seen.push({ done, total, current });
    });

    /*
     * 首条必须是 1 而不是 0。
     *
     * 报 0 的话界面显示「第 0 / 共 5 个」，用户在第一条命令真正跑完之前
     * 会以为出了什么问题 —— 0 不是一个「正在处理」的刻度。
     */
    expect(seen[0]).toEqual({ done: 1, total: NAMES.length, current: NAMES[0] });
    // 中途的序列严格递增，且与包名一一对应
    const mid = seen.slice(0, NAMES.length);
    expect(mid.map((item) => item.done)).toEqual([1, 2, 3, 4, 5]);
    expect(mid.map((item) => item.current)).toEqual(NAMES);
    // 收尾补一条 (total, total, '')，界面据此走终值分支
    expect(seen[seen.length - 1]).toEqual({ done: NAMES.length, total: NAMES.length, current: '' });
  });

  it('没传 onProgress 时不报错（可选参数不得成为必需项）', async () => {
    const { driver } = makeDriver(async () => ok());
    const service = new AppService(new ShellContext({ driver }), 34);
    const results = await service.batch(NAMES, 'disable');
    expect(results).toHaveLength(NAMES.length);
    expect(results.every((item) => item.success)).toBe(true);
  });
});

describe('AppService.batch 停手语义', () => {
  it('用户按停止：剩余项标「未执行」，第 4 条之后一条命令都没发', async () => {
    const controller = new AbortController();
    const { driver, commands } = makeDriver(async () => {
      /*
       * 跑到第 3 条时用户按下停止。
       *
       * 时序刻意放在命令**返回时**而不是「发出前」：真实场景里用户是在
       * 界面上看到进度动了才决定停的，那一刻正在跑的那一条已经发出去了。
       * 这样测到的才是「当前这条被掐断 + 后面一条都不发」。
       */
      if (commands.length === 3) controller.abort(new Error('用户已取消'));
      return ok();
    });
    const service = new AppService(new ShellContext({ driver }), 34);

    const results = await service.batch(NAMES, 'disable', undefined, controller.signal);

    // 前两条正常完成
    expect(results[0]).toMatchObject({ name: 'com.demo.a', success: true });
    expect(results[1]).toMatchObject({ name: 'com.demo.b', success: true });
    /*
     * 第 3 条（com.demo.c）的命令**已经发出去了**，只是没等到回应。
     *
     * 它必须单独标 `unknown`，不能并进 `skipped`：播报按 `skipped` 的条数
     * 说「剩余 N 个没有执行」，多算这一条就把真实没发出去的数目说少一个，
     * 用户会据此少核实一个包 —— 而不幂等的操作（清数据）重试是有代价的。
     */
    const unknown = results.filter((item) => item.unknown);
    expect(unknown).toHaveLength(1);
    expect(unknown[0].name).toBe('com.demo.c');
    expect(unknown[0].skipped).toBeUndefined();
    expect(unknown[0].message).toMatch(/结果未知/);
    // 真正的「未执行」只有后面那两条：它们的命令一条都没发出去
    const stopped = results.filter((item) => item.skipped);
    expect(stopped.map((item) => item.name)).toEqual(['com.demo.d', 'com.demo.e']);
    // 停止之后不再有新命令：第 4、5 条压根没碰设备
    expect(commands.some((command) => command.includes('com.demo.d'))).toBe(false);
    expect(commands.some((command) => command.includes('com.demo.e'))).toBe(false);
    // 「未执行」的文案要说清是用户的要求，不能写成「连接已中断」
    expect(stopped.every((item) => /已按你的要求停止/.test(item.message))).toBe(true);
  });

  it('连接断开与用户停止的文案必须不同', async () => {
    const shell = new ShellContext({ driver: makeDriver(async () => ok()).driver });
    const service = new AppService(shell, 34);

    // 连接级中止：文案说「连接已中断」
    shell.abort(new Error('设备连接已结束'));
    const disconnected = await service.batch(NAMES.slice(0, 2), 'disable');
    expect(disconnected.every((item) => item.skipped)).toBe(true);
    expect(disconnected[0].message).toMatch(/连接已中断/);

    // 操作级中止：文案说「已按你的要求停止」
    const shell2 = new ShellContext({ driver: makeDriver(async () => ok()).driver });
    const service2 = new AppService(shell2, 34);
    const controller = new AbortController();
    controller.abort(new Error('用户已取消'));
    const cancelled = await service2.batch(NAMES.slice(0, 2), 'disable', undefined, controller.signal);
    expect(cancelled.every((item) => item.skipped)).toBe(true);
    expect(cancelled[0].message).toMatch(/已按你的要求停止/);
  });

  it('中途停下时进度不推到满 —— 否则进度条 100% 与「剩余 3 个没执行」互相打脸', async () => {
    const controller = new AbortController();
    const { driver } = makeDriver(async () => {
      if (controller.signal.aborted === false) controller.abort(new Error('用户已取消'));
      return ok();
    });
    const service = new AppService(new ShellContext({ driver }), 34);
    const seen: number[] = [];

    await service.batch(NAMES, 'disable', (done) => {
      seen.push(done);
    }, controller.signal);

    // 收尾那条 (total, total, '') 不该出现
    expect(seen.every((done) => done < NAMES.length)).toBe(true);
  });

  it('单条失败不影响后续，且不被误标为未执行', async () => {
    const { driver } = makeDriver(async (command) => {
      if (command.includes('com.demo.b')) {
        return { stdout: '', stderr: 'Failure [DELETE_FAILED_INTERNAL_ERROR]', exitCode: 1 };
      }
      return ok();
    });
    const service = new AppService(new ShellContext({ driver }), 34);

    const results = await service.batch(NAMES, 'disable');

    const failed = results.filter((item) => !item.success);
    expect(failed).toHaveLength(1);
    expect(failed[0].name).toBe('com.demo.b');
    // 设备拒绝了命令：既没成功，也不是「未执行」
    expect(failed[0].skipped).toBeUndefined();
    // 后面的照常跑完
    expect(results.filter((item) => item.success)).toHaveLength(NAMES.length - 1);
  });
});
