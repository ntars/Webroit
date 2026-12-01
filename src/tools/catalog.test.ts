/**
 * 目录统计口径测试。
 *
 * 为什么需要它：`catalogStats()` 是 61 / 51 / 53 这三个数字在 CLI 与
 * `verify:entrypoints` 侧的**唯一来源**，而这三条断言在 `builtin.test.ts`
 * 里另有一份（按 `module === 'vendor'` 直接算 `BUILTIN_TOOLS`）。
 *
 * 于是同一个量存在两条算路：
 * - `builtin.test.ts`：`BUILTIN_TOOLS.filter(t => t.module === 'vendor')`
 * - `catalogStats()`：把 Tool 压成 CatalogEntry 之后再统计
 *
 * 两条算路如果口径不同，就会一份绿一份红 —— 实测过一次：`catalogStats()`
 * 当年按 `entry.vendor` 判断品牌专区，而 `fastboot.ts` 的八项工具各写了一句
 * `vendor: 'xiaomi'`（复制模板残留），于是它算 43 / 45，测试算 51 / 53。
 * 测试全绿，CLI 报错，而报错那侧的产物还可能是过期的 —— 一个假缺陷盖住真缺陷。
 *
 * 所以这里断言的是「两条算路必须给出同一组数」，而不是把 51 / 53 再抄一遍。
 * 抄一遍只能防今天，对拍能防下一次口径分叉。
 */

import { describe, expect, it } from 'vitest';

import { BUILTIN_TOOLS } from './builtin';
import { catalogStats, toCatalog } from './catalog';
import { MODULES } from './registry';

describe('catalogStats 口径', () => {
  it('总数与 BUILTIN_TOOLS 一致', () => {
    expect(catalogStats().total).toBe(BUILTIN_TOOLS.length);
    expect(catalogStats().total).toBe(61);
  });

  it('通用数与「module 不等于 vendor 的工具数」一致（与 builtin.test.ts 对拍）', () => {
    const independentGeneric = BUILTIN_TOOLS.filter((tool) => tool.module !== 'vendor').length;
    expect(catalogStats().generic).toBe(independentGeneric);
    expect(catalogStats().generic).toBe(51);
  });

  it('每台设备可用数 = 通用数 + 本品牌两项', () => {
    expect(catalogStats().perDevice).toBe(catalogStats().generic + 2);
    expect(catalogStats().perDevice).toBe(53);
  });

  it('覆盖品牌数为 5，且每个品牌恰好两项', () => {
    const stats = catalogStats();
    expect(stats.vendors).toBe(5);
    expect(BUILTIN_TOOLS.filter((tool) => tool.module === 'vendor')).toHaveLength(stats.vendors * 2);
  });

  it('风险分布合计等于总数', () => {
    const stats = catalogStats();
    const sum = stats.risks[0] + stats.risks[1] + stats.risks[2] + stats.risks[3];
    expect(sum).toBe(stats.total);
  });

  it('显式传入空数组时给出全零，而不是沿用默认值', () => {
    const empty = catalogStats([]);
    expect(empty.total).toBe(0);
    expect(empty.generic).toBe(0);
    expect(empty.vendors).toBe(0);
  });
});

describe('toCatalog 的品牌字段投影', () => {
  it('目录条数与工具数一致（不丢工具、不多虚项）', () => {
    expect(toCatalog()).toHaveLength(BUILTIN_TOOLS.length);
  });

  it('只有 vendor 分区的条目带品牌字段', () => {
    const strays = toCatalog()
      .filter((entry) => entry.vendor !== undefined && entry.module !== 'vendor')
      .map((entry) => `${entry.module}.${entry.id}→${entry.vendor}`);
    // 空数组即通过；给出具体 id 是为了红的时候能直接定位是哪几个工具
    expect(strays).toEqual([]);
  });

  it('vendor 分区条目全部带品牌字段与品牌中文名', () => {
    const vendorEntries = toCatalog().filter((entry) => entry.module === 'vendor');
    expect(vendorEntries).toHaveLength(10);
    for (const entry of vendorEntries) {
      expect(entry.vendor).toBeTruthy();
      expect(entry.vendorName).toBeTruthy();
    }
  });

  it('fastboot 八项工具在目录里没有品牌字段（曾经八项都写了 vendor: xiaomi）', () => {
    const fastboot = toCatalog().filter((entry) => entry.module === 'fastboot');
    expect(fastboot).toHaveLength(8);
    for (const entry of fastboot) expect(entry.vendor).toBeUndefined();
  });

  it('目录里的分区都是 MODULES 声明过的', () => {
    const declared = new Set(MODULES.map((module) => module.id));
    for (const entry of toCatalog()) expect(declared.has(entry.module as never)).toBe(true);
  });
});
