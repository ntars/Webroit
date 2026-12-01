/**
 * 监控分区的无头 Chrome 实测：两张卡片（进程快照 / 采样）。
 *
 * 监控分区的工具都会「一直读」，它们的失败模式不是报错而是卡住：
 * 采样没停、按钮一直转圈。卡片层能验的是「执行按钮存在且初始可点」，
 * 以及未连接时给出「先连接」的说明而不是静默禁用。
 *
 * 用法：node scripts/probe-monitor.mjs
 */

import { probePartition } from './lib/partition-probe.mjs';

await probePartition({
  label: '监控',
  module: 'monitor',
  port: 5218,
  keyIds: ['monitor.processes', 'monitor.snapshot'],

  extra: async ({ evaluate, settle, check, expand }) => {
    const count = await evaluate(`document.querySelectorAll('article.tool').length`);
    check('两张卡一张不少', count === 2, `实际 ${count} 张`);

    await expand('monitor.processes');
    const state = await evaluate(`(() => {
      const el = document.querySelector('article.tool[data-tool-id="monitor.processes"]');
      const btn = el?.querySelector('.tool__actions .btn--primary');
      return { btn: Boolean(btn), spinning: Boolean(el?.querySelector('.spinner')) };
    })()`);
    check('执行按钮在且未处于运行态', state.btn === true && state.spinning === false, JSON.stringify(state));
  },
});
