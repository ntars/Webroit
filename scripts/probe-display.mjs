/**
 * 显示与输入分区的无头 Chrome 实测：五张卡片（读取 / 写入 / 截屏 / 录屏 / 模拟输入）。
 *
 * 显示分区是「改错了就看不见界面」的地方，卡片上的风险徽标与确认门槛是用户唯一的路标。
 * 徽标读的是 `tool.risk`，`gateFor()` 读的也是它 —— 徽标显示「高危」而按钮不拦截，
 * 或按钮拦截了而徽标写着「可逆」，都是这一层才能发现的错位。
 *
 * 用法：node scripts/probe-display.mjs
 */

import { probePartition } from './lib/partition-probe.mjs';

await probePartition({
  label: '显示与输入',
  module: 'display',
  port: 5213,
  keyIds: ['display.read', 'display.write', 'display.screenshot', 'display.record', 'display.input'],

  extra: async ({ evaluate, settle, check, expand }) => {
    const count = await evaluate(`document.querySelectorAll('article.tool').length`);
    check('五张卡一张不少', count === 5, `实际 ${count} 张`);

    /* 徽标等级与确认门槛必须一致：risk>=2 要有 .confirm，risk:3 要有输入框 */
    const levels = await evaluate(
      `[...document.querySelectorAll('article.tool')].map((el) => ({
        id: el.dataset.toolId,
        risk: Number(el.querySelector('.risk')?.dataset.level ?? -1),
      }))`,
    );
    const badLevels = levels.filter((item) => !(item.risk >= 0 && item.risk <= 3));
    check(
      '每张卡的风险等级是 0–3',
      badLevels.length === 0,
      badLevels.length === 0 ? levels.map((l) => `${l.id}:${l.risk}`).join(' ') : `异常：${JSON.stringify(badLevels)}`,
    );

    const risk3 = levels.find((item) => item.risk === 3);
    if (risk3) {
      await evaluate(`document.querySelector('article.tool[data-tool-id="${risk3.id}"] .tool__head')?.click()`);
      await settle();
      const hasInput = await evaluate(
        `Boolean(document.querySelector('article.tool[data-tool-id="${risk3.id}"] .confirm__input'))`,
      );
      check(`risk:3 的 ${risk3.id} 要求确认词`, hasInput === true, hasInput ? '有输入框' : '缺输入框');
    } else {
      check('risk:3 的卡片存在', false, '五张卡里没有 risk:3，显示写入应当是高危');
    }
  },
});
