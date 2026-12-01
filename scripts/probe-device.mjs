/**
 * 设备总览分区的无头 Chrome 实测：三张卡片（信息 / 重启 / 序列号）渲染出来。
 *
 * `device` 是唯一先渲染总览面板再挂卡片的视图（`DeviceOverview`），
 * 它与电池一样绕开了 `GenericModule` —— 视图分支写错时页面照样不报错。
 *
 * 用法：node scripts/probe-device.mjs
 */

import { probePartition } from './lib/partition-probe.mjs';

await probePartition({
  label: '设备总览',
  module: 'device',
  port: 5211,
  keyIds: ['device.info', 'device.reboot', 'device.serial'],

  extra: async ({ evaluate, settle, check, expand }) => {
    const count = await evaluate(`document.querySelectorAll('article.tool').length`);
    check('三张卡一张不少', count === 3, `实际 ${count} 张`);

    /* 重启是 risk:2：展开后要有确认区，且执行按钮在确认前不可点 */
    await expand('device.reboot');
    const gate = await evaluate(`(() => {
      const el = document.querySelector('article.tool[data-tool-id="device.reboot"]');
      return {
        confirm: Boolean(el?.querySelector('.confirm')),
        disabled: Boolean(el?.querySelector('.tool__actions .btn--primary')?.disabled),
      };
    })()`);
    check('重启给出确认区', gate.confirm === true, gate.confirm ? '有 .confirm' : '缺确认区');
    check('确认前执行按钮锁住', gate.disabled === true, gate.disabled ? 'disabled' : '可直接点');
  },
});
