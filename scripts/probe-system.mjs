/**
 * 系统分区的无头 Chrome 实测：七张卡片（读取 / 写入 / 沉浸 / 状态栏 / 无线 / 回滚 / 应急复位）。
 *
 * 系统分区里有整个应用最危险的一个按钮：应急复位。它要在「显示改坏了、界面已经看不清」
 * 的时候仍然可用，所以它既不能依赖别的分区渲染成功，也不能被确认门槛挡住。
 * 这几条只有把页面真跑起来才看得见。
 *
 * 用法：node scripts/probe-system.mjs
 */

import { probePartition } from './lib/partition-probe.mjs';

await probePartition({
  label: '系统',
  module: 'system',
  port: 5215,
  keyIds: [
    'system.read',
    'system.write',
    'system.immersive',
    'system.statusIcons',
    'system.wifi',
    'system.rollback',
    'system.emergency',
  ],

  extra: async ({ evaluate, settle, check, expand }) => {
    const count = await evaluate(`document.querySelectorAll('article.tool').length`);
    check('七张卡一张不少', count === 7, `实际 ${count} 张`);

    /*
     * 应急复位必须能在「什么都看不清」的前提下被找到：
     * 它得是卡片列表里的一张，标题可读，且展开后按钮不被确认门槛锁死。
     */
    const emergency = await evaluate(`(() => {
      const el = document.querySelector('article.tool[data-tool-id="system.emergency"]');
      if (!el) return null;
      const head = el.querySelector('.tool__head');
      head?.click();
      return { title: (el.querySelector('.tool__title')?.textContent ?? '').trim(), locked: head?.disabled === true };
    })()`);
    check('应急复位在列表里', emergency !== null, emergency ? `标题「${emergency.title}」` : '找不到 system.emergency 卡片');
    check('应急复位卡片未被锁住', emergency?.locked === false, emergency?.locked ? '展开按钮 disabled' : '可展开');

    await settle();
    const actions = await evaluate(
      `Boolean(document.querySelector('article.tool[data-tool-id="system.emergency"] .tool__actions .btn--primary'))`,
    );
    check('应急复位展开后有执行按钮', actions === true, actions ? '按钮在' : '展开后没有按钮');
  },
});
