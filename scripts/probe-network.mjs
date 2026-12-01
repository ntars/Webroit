/**
 * 网络分区的无头 Chrome 实测：六张卡片（DNS / 端口转发 / 属性 / 快照 / TCPIP / 时区）。
 *
 * 网络分区的卡片都要填至少一个参数，未连接时也要能展开看到「要填什么」——
 * 这是 README 对访客的承诺。参数表渲染不出来时页面一片空白，而单测覆盖不到表单。
 *
 * 用法：node scripts/probe-network.mjs
 */

import { probePartition } from './lib/partition-probe.mjs';

await probePartition({
  label: '网络',
  module: 'network',
  port: 5219,
  keyIds: ['network.dns', 'network.forward', 'network.props', 'network.snapshot', 'network.tcpip', 'network.timezone'],

  extra: async ({ evaluate, settle, check, expand }) => {
    const count = await evaluate(`document.querySelectorAll('article.tool').length`);
    check('六张卡一张不少', count === 6, `实际 ${count} 张`);

    await expand('network.dns');
    const form = await evaluate(`(() => {
      const el = document.querySelector('article.tool[data-tool-id="network.dns"]');
      return {
        form: Boolean(el?.querySelector('.tool__form')),
        fields: el?.querySelectorAll('.tool__form .input, .tool__form select, .tool__form textarea').length ?? 0,
      };
    })()`);
    check('参数表单渲染出来了', form.form === true && form.fields > 0, `字段 ${form.fields} 个`);
  },
});
