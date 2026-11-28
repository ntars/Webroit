/**
 * 审计分区工具。

 * 两项：查看操作日志与清空日志，覆盖审计模块的全部只读能力。
 * audit 是 viewOnly 分区，不提供独立 UI，通过 ModuleView 渲染工具卡片。
 */

import type { Tool } from '@/tools/registry';
import { auditLog } from '@/core/audit';

export const auditTools: Tool[] = [
  {
    id: 'audit.list',
    module: 'audit',
    title: '查看操作日志',
    description: '列出最近的操作记录，包括成功 / 失败状态与执行命令',
    risk: 0,
    params: [
      {
        key: 'limit',
        label: '最大条数',
        type: 'number',
        required: false,
        defaultValue: 50,
      },
    ],
    available: () => true,
    async run({ input }) {
      const limit = Number(input.limit) || 50;

      await auditLog.whenReady();
      const entries = auditLog.list().slice(-Math.min(500, Math.max(1, limit)));

      return {
        summary: `获取 ${entries.length} 条审计记录`,
        data: entries,
      };
    },
  },
  {
    id: 'audit.clear',
    module: 'audit',
    title: '清空操作日志',
    description: '清除所有审计记录，此操作不可恢复',
    risk: 1,
    params: [],
    available: () => true,
    async run() {
      await auditLog.whenReady();
      const count = await auditLog.clear({
        module: 'audit',
        action: 'audit.clear',
        label: '用户手动清空审计日志',
      });

      return { summary: `已清空 ${count} 条审计记录`, data: null };
    },
  },
];
