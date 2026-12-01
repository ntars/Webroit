/**
 * 诊断分区的无头 Chrome 实测：三张卡片（logcat / dumpsys / bugreport）。
 *
 * 诊断是 risk:0 分区 —— 三张卡都不该出现确认区。这一条值得断言：
 * 复制卡片时把 `risk` 抄成 2 的代价是每次读日志都多一次确认，
 * 用户会习惯性点「确定」，那个习惯会带到真正危险的按钮上。
 *
 * 用法：node scripts/probe-diagnostics.mjs
 */

import { probePartition } from './lib/partition-probe.mjs';

await probePartition({
  label: '诊断',
  module: 'diagnostics',
  port: 5217,
  keyIds: ['diagnostics.logcat', 'diagnostics.dump', 'diagnostics.bugreport'],

  extra: async ({ evaluate, settle, check, expand }) => {
    const risks = await evaluate(
      `[...document.querySelectorAll('article.tool')].map((el) => Number(el.querySelector('.risk')?.dataset.level ?? -1))`,
    );
    check('三张卡都是只读（risk:0）', risks.every((r) => r === 0), `实际 ${risks.join(',')}`);

    await expand('diagnostics.logcat');
    const confirm = await evaluate(
      `Boolean(document.querySelector('article.tool[data-tool-id="diagnostics.logcat"] .confirm'))`,
    );
    check('只读工具不弹确认区', confirm === false, confirm ? '出现了 .confirm，只读操作被加了门槛' : '没有确认区');
  },
});
