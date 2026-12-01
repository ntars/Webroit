/**
 * `probeCapabilities()` 的单元测试。
 *
 * 这一层此前**一个测试都没有**：能力探测要真的连一台设备，于是「判据是不是对的」
 * 只能靠实机试。结果就是 `fastboot` 八项工具借 `canUseWmSize`（分辨率探针）当判据，
 * 借了好几个版本没人发现 —— 真机上 `wm size` 被拒时整组刷机按钮一起消失。
 *
 * 所以这里守两件事：
 * 1. 刷机分区的判据只看 bootloader 属性，**与 `wm size` 是否可用无关**（回归测试，
 *    防那条旧判据再长回来）；
 * 2. 属性优先读带命名空间的 `ro.boot.bootloader`，退化到 `ro.bootloader`，
 *    空白值一律按「不可用」处理 —— 空串不该被当成「有」。
 */

import { describe, expect, it } from 'vitest';
import type { DeviceDriver, ShellResult } from '@/core/transport/types';
import { probeCapabilities } from './device-session';

/** 造一个只实现 `exec` 的驱动；其余方法不会被 `probeCapabilities()` 碰到 */
function fakeDriver(props: Record<string, string>, failing: string[] = []): DeviceDriver {
  const propsText = Object.entries(props)
    .map(([key, value]) => `[${key}]: [${value}]`)
    .join('\n');

  const driver = {
    serial: 'TEST0001',
    label: 'Test Device',
    connected: true,
    async exec(command: string): Promise<ShellResult> {
      if (command.trim() === 'getprop') {
        return { stdout: propsText, stderr: '', exitCode: 0 };
      }
      const failed = failing.some((prefix) => command.startsWith(prefix));
      return { stdout: '', stderr: failed ? 'error: closed' : '', exitCode: failed ? 1 : 0 };
    },
  } satisfies Partial<DeviceDriver>;

  return driver as unknown as DeviceDriver;
}

const BASE = {
  'ro.build.version.sdk': '34',
  'ro.build.version.release': '14',
  'ro.product.brand': 'generic',
  'ro.product.model': 'Test Device',
};

describe('probeCapabilities：fastboot 判据', () => {
  it('有 ro.boot.bootloader 即视为可能进 fastboot', async () => {
    const caps = await probeCapabilities(fakeDriver({ ...BASE, 'ro.boot.bootloader': 'aries' }));
    expect(caps.canUseFastboot).toBe(true);
  });

  it('缺 ro.boot.bootloader 时退回 ro.bootloader', async () => {
    const caps = await probeCapabilities(fakeDriver({ ...BASE, 'ro.bootloader': 'unknown' }));
    expect(caps.canUseFastboot).toBe(true);
  });

  it('两个属性都没有则不可用', async () => {
    const caps = await probeCapabilities(fakeDriver({ ...BASE }));
    expect(caps.canUseFastboot).toBe(false);
  });

  it('属性是空白值不算有', async () => {
    const caps = await probeCapabilities(fakeDriver({ ...BASE, 'ro.boot.bootloader': '   ' }));
    expect(caps.canUseFastboot).toBe(false);
  });

  /*
   * 回归测试：这条断言守的正是被删掉的那条旧判据。
   * 若将来有人把 `canUseFastboot` 改回 `canUseWmSize`，这里立刻红。
   */
  it('wm size 失败但 bootloader 属性在时，刷机分区仍可用', async () => {
    const caps = await probeCapabilities(
      fakeDriver({ ...BASE, 'ro.boot.bootloader': 'aries' }, ['wm size']),
    );
    expect(caps.canUseWmSize).toBe(false);
    expect(caps.canUseFastboot).toBe(true);
  });

  it('wm size 可用但没有 bootloader 属性时，刷机分区不可用', async () => {
    const caps = await probeCapabilities(fakeDriver({ ...BASE }));
    expect(caps.canUseWmSize).toBe(true);
    expect(caps.canUseFastboot).toBe(false);
  });
});

describe('probeCapabilities：整体装配', () => {
  it('探针失败不影响其他能力位', async () => {
    const caps = await probeCapabilities(fakeDriver({ ...BASE }, ['pm list packages']));
    expect(caps.canUsePm).toBe(false);
    expect(caps.canUseDumpsys).toBe(true);
    expect(caps.canUseSettings).toBe(true);
  });

  it('getprop 里的机型与品牌进能力快照', async () => {
    const caps = await probeCapabilities(fakeDriver(BASE));
    expect(caps.sdk).toBe(34);
    expect(caps.release).toBe('14');
    expect(caps.brand).toBe('generic');
    expect(caps.model).toBe('Test Device');
  });

  it('能读 secure 设置且 API ≥ 23 时给出「理论可写」', async () => {
    const caps = await probeCapabilities(fakeDriver({ ...BASE, 'ro.build.version.sdk': '22' }));
    expect(caps.canUseSettings).toBe(true);
    expect(caps.canWriteSecureSettings).toBe(false);
  });
});
