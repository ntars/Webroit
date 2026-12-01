/**
 * 电池分区的无头 Chrome 实测：两张卡片（模拟 / 恢复）渲染出来并能展开。
 *
 * 电池分区不是通用卡片列表：`BatteryView` 先渲染采样区再挂卡片，
 * 卡片是它自己传进 `ToolCard` 的（不是 `GenericModule` 那条路径）。
 * 也就是说这个分区里「卡片有没有渲染」取决于视图组件的分支写法，
 * 而 `ModuleView` 的分发单测不到 —— 这也是这十一份探针存在的理由。
 *
 * 用法：node scripts/probe-battery.mjs
 */

import { probePartition } from './lib/partition-probe.mjs';

await probePartition({
  label: '电池',
  module: 'battery',
  port: 5216,
  keyIds: ['battery.simulate', 'battery.restore'],

  extra: async ({ evaluate, settle, check, expand }) => {
    const count = await evaluate(`document.querySelectorAll('article.tool').length`);
    check('两张卡一张不少', count === 2, `实际 ${count} 张`);

    /*
     * 未连接时采样区应给内联的连接提示，而不是整屏换成引导页 ——
     * 卡片仍要能展开、能填参（README 的承诺：访客先看清有什么）。
     */
    const empty = await evaluate(`Boolean(document.querySelector('.empty'))`);
    check('未连接不显示空状态', empty === false, empty ? '出现 .empty，卡片被换成了空状态' : '采样区与卡片都在');

    await expand('battery.simulate');
    const body = await evaluate(
      `Boolean(document.querySelector('article.tool[data-tool-id="battery.simulate"] .tool__body'))`,
    );
    check('展开后有参数区', body === true, body ? '.tool__body 出现' : '展开没有内容');
  },
});
