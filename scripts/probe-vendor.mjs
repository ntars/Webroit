/**
 * 品牌专区分区的无头 Chrome 实测：未连接时给说明而不是给十张假卡片。
 *
 * 这一份的判据与别的分区相反 —— 别的分区要「卡片长出来」，这里要
 * **没有卡片**。原因是 `VendorView` 明确写了：品牌专区的价值完全依赖真实品牌，
 * 未连接时给一堆重复标题的卡片，预览收益低于噪音。于是它只留一句
 * 「连接后会自动识别品牌」加一句覆盖范围说明。
 *
 * 所以这里断言的是那句说明真的在、真的点了五个品牌名 ——
 * 访客对「这个功能支不支持我的手机」的唯一线索就是它。
 * 十项品牌工具在注册表里的存在性由 `src/tools/builtin.test.ts` 与
 * `src/tools/catalog.test.ts` 在单测层守，探针这一层守的是「页面说了什么」。
 *
 * 用法：node scripts/probe-vendor.mjs
 */

import { probePartition } from './lib/partition-probe.mjs';

const BRANDS = ['小米', 'OPPO', 'vivo', '华为', '三星'];

await probePartition({
  label: '品牌专区',
  module: 'vendor',
  port: 5221,
  // 未连接时不渲染品牌卡片（VendorView 的设计），故不列 keyIds、关掉卡片断言
  keyIds: [],
  expectCards: false,

  extra: async ({ evaluate, check, expand }) => {
    const cards = await evaluate(`document.querySelectorAll('article.tool').length`);
    check('未连接时不渲染品牌卡片', cards === 0, cards === 0 ? '0 张，符合 VendorView 的设计' : `渲染了 ${cards} 张`);

    const text = await evaluate(`(() => {
      const empty = document.querySelector('.empty');
      return empty ? (empty.textContent ?? '').replace(/\\s+/g, ' ').trim() : '';
    })()`);
    check('给出「连接后按品牌显示」的说明', text.includes('连接后会自动识别品牌'), text.slice(0, 60) || '没有 .empty 说明');
    check('说明里点出连接是前提', text.includes('连接'), text.includes('连接') ? '提到连接' : '没有提连接');

    const missing = BRANDS.filter((name) => !text.includes(name));
    check(
      '覆盖的五个品牌都写明了',
      missing.length === 0,
      missing.length === 0 ? BRANDS.join('、') : `漏写 ${missing.join('、')}`,
    );

    /* 未连接时不该出现「停用组件」的操作入口：那是连上之后才有的清单 */
    const disableButtons = await evaluate(
      `[...document.querySelectorAll('button')].filter((b) => (b.textContent ?? '').includes('停用')).length`,
    );
    check('未连接时没有停用入口', disableButtons === 0, disableButtons === 0 ? '0 个' : `${disableButtons} 个`);

    // 保留 expand 引用，避免解构未使用；这份分区没有可展开的卡片
    void expand;
  },
});
