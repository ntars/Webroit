/** 性能监控分区工具。 */

import type { Tool } from '@/tools/registry';
import { requireServices } from '@/tools/host';

export const monitorTools: Tool[] = [
  {
    id: 'monitor.snapshot',
    module: 'monitor',
    title: '性能快照',
    description: '一次读取进程、CPU 频率与内存汇总，适合定位卡顿',
    risk: 0,
    params: [],
    available: (caps) => caps.canUseProcesses || caps.canUseMemInfo,
    async run({ signal }) {
      const snapshot = await requireServices().monitor.snapshot(signal);
      return {
        summary: `进程 ${snapshot.processes.length} 个，CPU 核心 ${snapshot.cpu.length} 个`,
        data: snapshot,
      };
    },
  },
  {
    id: 'monitor.processes',
    module: 'monitor',
    title: '进程列表',
    description: '按 CPU 占用排序列出当前进程',
    risk: 0,
    params: [],
    available: (caps) => caps.canUseProcesses,
    async run({ signal }) {
      const processes = await requireServices().monitor.processes(signal);
      return { summary: `当前 ${processes.length} 个进程`, data: processes };
    },
  },
];
