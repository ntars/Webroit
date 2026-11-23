/** 日志诊断分区工具。 */

import type { Tool } from '@/tools/registry';
import { deliver, requireServices } from '@/tools/host';
import { num, str } from '@/tools/input';

export const diagnosticTools: Tool[] = [
  {
    id: 'diagnostics.logcat',
    module: 'diagnostics',
    title: '抓取日志',
    description: '读取最近的 logcat，可按级别与标签过滤，支持一键保存',
    risk: 0,
    params: [
      { key: 'lines', label: '条数', type: 'number', min: 10, max: 5000, defaultValue: 200, hint: '最多 5000 条，避免占满设备缓冲区' },
      {
        key: 'level',
        label: '最低级别',
        type: 'select',
        defaultValue: 'V',
        options: [
          { label: '全部（V）', value: 'V' },
          { label: '调试（D）', value: 'D' },
          { label: '信息（I）', value: 'I' },
          { label: '警告（W）', value: 'W' },
          { label: '错误（E）', value: 'E' },
        ],
      },
      { key: 'tag', label: '标签过滤', type: 'text', placeholder: 'ActivityManager', hint: '可留空；支持 * 通配符' },
      {
        key: 'save',
        label: '保存为文件',
        type: 'boolean',
        defaultValue: false,
        hint: '浏览器下载 / 命令行写盘，与当前入口一致',
      },
    ],
    available: (caps) => caps.canUseLogcat,
    async run({ input, signal }) {
      const result = await requireServices().diagnostic.logcat({
        lines: num(input, 'lines'),
        level: str(input, 'level', 'V'),
        tag: str(input, 'tag'),
        signal,
      });
      if (input.save === true || input.save === 'true') {
        const name = `webroit-logcat-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`;
        await deliver(new Blob([result.text], { type: 'text/plain' }), name);
      }
      return {
        summary: `已读取 ${result.lines.length} 条日志`,
        data: result.lines.slice(0, 200),
      };
    },
  },
  {
    id: 'diagnostics.dump',
    module: 'diagnostics',
    title: '导出 dumpsys',
    description: '读取指定系统服务的完整诊断输出并保存为文本',
    risk: 0,
    params: [
      { key: 'service', label: '服务名', type: 'text', required: true, defaultValue: 'activity', placeholder: 'activity / window / package / battery' },
      { key: 'name', label: '文件名', type: 'text', placeholder: '留空自动生成' },
    ],
    available: (caps) => caps.canUseDumpsys,
    async run({ input, signal }) {
      const result = await requireServices().diagnostic.dump(str(input, 'service', 'activity'), str(input, 'name'), signal);
      return { summary: `已导出 ${result.name}（${result.bytes} 字节）` };
    },
  },
  {
    id: 'diagnostics.bugreport',
    module: 'diagnostics',
    title: '生成 bugreport',
    description: '抓取系统完整诊断报告；耗时较长，可随时中止',
    risk: 0,
    params: [
      { key: 'name', label: '文件名', type: 'text', placeholder: '留空自动生成' },
    ],
    available: (caps) => caps.canUseBugreport,
    async run({ input, signal }) {
      const result = await requireServices().diagnostic.bugreport(str(input, 'name'), signal);
      return { summary: `bugreport 已保存：${result.name}` };
    },
  },
];
