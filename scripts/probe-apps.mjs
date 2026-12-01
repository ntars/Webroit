/**
 * 应用管理分区的无头 Chrome 实测：七张工具卡片真的渲染出来、能展开、危险项带门槛。
 *
 * 为什么单测不够：`apps.*` 的 `run()` 只回答「命令发不发得对」，
 * 而「注册表里的工具在 `ModuleView` 里是否真的变成了卡片」只有真实 DOM 能回答 ——
 * `ModuleView` 用 `switch` 分发视图，漏一条 `case` 就是整块空白，类型与单测都不报。
 *
 * 这一份曾是「写好了但从没跑通过一次」的十一分之一：它抄了 `probe-focus.mjs` 的骨架，
 * 却留下两句指向不存在包的 import（`@webdevtools/protocol` 在 npm 上是 E404），
 * 文件头却写着「实测通过」。连接段现在收在 `scripts/lib/partition-probe.mjs`。
 *
 * 用法：node scripts/probe-apps.mjs
 */

import { probePartition } from './lib/partition-probe.mjs';

await probePartition({
  label: '应用管理',
  module: 'apps',
  port: 5212,
  // 七个 id 取自注册表实测（`./bin/webroit tools --json`），不是从标题猜的
  keyIds: ['apps.inspect', 'apps.permissions', 'apps.data', 'apps.control', 'apps.batch', 'apps.lock', 'apps.installState'],

  extra: async ({ evaluate, settle, check, expand }) => {
    const count = await evaluate(`document.querySelectorAll('article.tool').length`);
    check('七张卡一张不少', count === 7, `实际 ${count} 张`);

    /*
     * 清数据是 risk:3：展开后必须出现「确认」输入框，且未输入时执行按钮锁住。
     * 只断言「有卡片」是这十一份探针最初的毛病 —— 卡片在、按钮点一下就执行，
     * 界面看起来完全正常，而风险门槛根本没接上。
     */
    await expand('apps.data');
    const gate = await evaluate(`(() => {
      const el = document.querySelector('article.tool[data-tool-id="apps.data"]');
      const input = el?.querySelector('.confirm__input');
      const btn = el?.querySelector('.tool__actions .btn--primary');
      return { hasInput: Boolean(input), disabled: Boolean(btn?.disabled) };
    })()`);
    check('清数据要求手打确认词', gate.hasInput === true, gate.hasInput ? '有输入框' : '缺输入框，risk:3 的门槛没接上');
    check('未输入时执行按钮锁住', gate.disabled === true, gate.disabled ? 'disabled' : '可直接点');
  },
});
