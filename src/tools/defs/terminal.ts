/**
 * 终端分区工具。

 * 两项：Shell 命令执行与 Logcat 日志查看，覆盖终端模块的全部只读 / 有副作用能力。
 * terminal 是 viewOnly 分区，不提供独立 UI，通过 ModuleView 渲染工具卡片。
 */

import type { Tool } from '@/tools/registry';
import { requireServices } from '@/tools/host';
import { str } from '@/tools/input';

export const terminalTools: Tool[] = [
  {
    id: 'terminal.run',
    module: 'terminal',
    title: '执行 Shell 命令',
    description: '在设备上运行任意 ADB shell 命令，返回 stdout / stderr / 退出码',
    risk: 1,
    params: [
      {
        key: 'command',
        label: 'Shell 命令',
        type: 'textarea',
        required: true,
        placeholder: 'pm list packages -3',
        hint: '支持多行命令；危险操作（rm / setprop 等）需二次确认',
      },
    ],
    available: () => true,
    async run({ input }) {
      const command = str(input, 'command', '');
      const services = requireServices();

      if (!services.shell) {
        return { summary: '当前设备不支持 Shell 命令', data: null };
      }

      const result = await services.shell.shell(command);
      return {
        summary: `命令执行完成（退出码 ${result.exitCode}）`,
        data: result,
      };
    },
  },
  {
    id: 'terminal.logcat',
    module: 'terminal',
    title: '查看 Logcat 日志',
    description: '实时抓取设备 Logcat 输出，支持过滤标签与优先级',
    risk: 0,
    params: [
      {
        key: 'tag',
        label: '标签过滤',
        type: 'text',
        required: false,
        placeholder: 'ActivityManager',
      },
      {
        key: 'priority',
        label: '最低优先级',
        type: 'select',
        required: false,
        defaultValue: 'info',
        options: [
          { label: '全部', value: 'all' },
          { label: '调试（Debug）', value: 'debug' },
          { label: '信息（Info）', value: 'info' },
          { label: '警告（Warn）', value: 'warn' },
          { label: '错误（Error）', value: 'error' },
        ],
      },
      {
        key: 'lines',
        label: '最大行数',
        type: 'number',
        required: false,
        defaultValue: 100,
      },
    ],
    available: (caps) => caps.canUseLogcat,
    async run({ input }) {
      const tag = str(input, 'tag', '');
      const priority = str(input, 'priority', 'info') as string;

      const services = requireServices();

      if (!services.diagnostic) {
        return { summary: '当前设备不支持 Logcat 查看', data: null };
      }

      const result = await services.diagnostic.logcat({ tag, level: priority === 'all' ? '' : priority.toUpperCase() });
      return {
        summary: `获取 ${result.lines.length} 行日志`,
        data: result,
      };
    },
  },
];
