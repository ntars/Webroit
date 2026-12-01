/**
 * 文件分区的无头 Chrome 实测：四张卡片 + 安装卡片的文件选择器。
 *
 * 文件分区最容易被「看着能用」骗过去的地方是参数控件：
 * `files.install` 的 `file` 参数如果被渲染成文本框，用户会被要求手打一个本地路径 ——
 * 而浏览器里那个路径根本不存在。所以这里除了数卡片，还要断言
 * `input[type="file"]` 真的存在（`ToolCard` 的 `param.type === 'file'` 分支）。
 *
 * 用法：node scripts/probe-files.mjs
 */

import { probePartition } from './lib/partition-probe.mjs';

await probePartition({
  label: '文件',
  module: 'files',
  port: 5214,
  keyIds: ['files.install', 'files.list', 'files.transfer', 'files.extract'],

  extra: async ({ evaluate, settle, check, expand }) => {
    const count = await evaluate(`document.querySelectorAll('article.tool').length`);
    check('四张卡一张不少', count === 4, `实际 ${count} 张`);

    await expand('files.install');
    const picker = await evaluate(`(() => {
      const el = document.querySelector('article.tool[data-tool-id="files.install"]');
      return {
        file: Boolean(el?.querySelector('input[type="file"]')),
        text: el?.querySelectorAll('input[type="text"]').length ?? 0,
      };
    })()`);
    check(
      '安装卡片给出文件选择器',
      picker.file === true,
      picker.file ? 'input[type=file] 存在' : `没有文件选择器（文本框 ${picker.text} 个，等于让用户手打路径）`,
    );

    /* 未连接时卡片仍可展开填参，但要说明「连上后才会真的传」 */
    const note = await evaluate(
      `Boolean(document.querySelector('article.tool[data-tool-id="files.install"] .tool__action-note'))`,
    );
    check('未连接时说明执行会先转连接', note === true, note ? '有 .tool__action-note' : '缺说明');
  },
});
