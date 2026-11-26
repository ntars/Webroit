/** Fastboot 分区工具（M12）。 */

import type { Tool } from '@/tools/registry';
import { requireServices } from '@/tools/host';
import { str } from '@/tools/input';

export interface FastbootPartition {
  name: string;
  size: number;
  sizeStr: string;
  currentSlot?: string;
}

export interface FastbootInfo {
  serialno: string;
  version: string;
  versionBootloader: string;
  versionBaseband: string;
  processor: string;
  platform: string;
  board: string;
  secure: 'yes' | 'no';
  unlocked?: 'yes' | 'no';
  state?: string;
}

/** 格式化字节数 */
function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.floor(bytes / 1024)} KB`;
}

export const fastbootTools: Tool[] = [
  {
    id: 'vendor.fastboot-connect',
    module: 'fastboot',
    title: 'Fastboot 连接',
    description: '切换到 Fastboot 模式，建立 WebUSB 连接',
    risk: 1,
    params: [],
    vendor: 'xiaomi',
    available: (caps) => caps.canUseWmSize,
    async run({ signal }) {
      const message = await requireServices().fastboot.connect(signal);
      return { summary: message, destructive: true };
    },
  },
  {
    id: 'vendor.fastboot-info',
    module: 'fastboot',
    title: '设备信息',
    description: '读取 fastboot 设备变量（序列号、BL 版本等）',
    risk: 0,
    params: [],
    vendor: 'xiaomi',
    available: (caps) => caps.canUseWmSize,
    async run({ signal }) {
      const info = await requireServices().fastboot.info(signal);
      return {
        summary: `${info.serialno} · BL ${info.versionBootloader}`,
        data: info,
      };
    },
  },
  {
    id: 'vendor.fastboot-partitions',
    module: 'fastboot',
    title: '分区列表',
    description: '列出所有可用分区及其大小',
    risk: 0,
    params: [],
    vendor: 'xiaomi',
    available: (caps) => caps.canUseWmSize,
    async run({ signal }) {
      const partitions = await requireServices().fastboot.listPartitions(signal);
      return {
        summary: `共 ${partitions.length} 个分区`,
        data: partitions,
      };
    },
  },
  {
    id: 'vendor.fastboot-flash',
    module: 'fastboot',
    title: '刷写分区',
    description: '刷写单个分区镜像（需校验文件名与分区名匹配）',
    risk: 3,
    params: [
      { key: 'partition', label: '分区名', type: 'text', required: true, placeholder: 'boot' },
      {
        key: 'file',
        label: '镜像文件',
        type: 'file',
        required: true,
        hint: '选择对应的 .img 文件',
      },
    ],
    vendor: 'xiaomi',
    available: (caps) => caps.canUseWmSize,
    async run({ input, signal }) {
      const part = str(input, 'partition');
      const file = input.file;
      
      if (!(file instanceof File)) throw new Error('未选择镜像文件');
      if (file.size === 0) throw new Error('文件为空');

      const result = await requireServices().fastboot.flash(part, file, signal);
      return {
        summary: `已刷写 ${part}（${formatBytes(file.size)}）`,
        data: result,
        destructive: true,
      };
    },
  },
  {
    id: 'vendor.fastboot-flash_sparse',
    module: 'fastboot',
    title: '刷写大镜像',
    description: '自动分片刷写超出单次下载上限的大镜像',
    risk: 3,
    params: [
      { key: 'partition', label: '分区名', type: 'text', required: true, placeholder: 'system' },
      {
        key: 'file',
        label: '镜像文件',
        type: 'file',
        required: true,
        hint: '支持 sparse.img 或普通 img 文件',
      },
    ],
    vendor: 'xiaomi',
    available: (caps) => caps.canUseWmSize,
    async run({ input, signal }) {
      const part = str(input, 'partition');
      const file = input.file;
      
      if (!(file instanceof File)) throw new Error('未选择镜像文件');

      const result = await requireServices().fastboot.flashSparse(part, file, signal);
      return {
        summary: `已刷写 ${part}（${formatBytes(file.size)}，分 ${result.chunks} 片）`,
        data: result,
        destructive: true,
      };
    },
  },
  {
    id: 'vendor.fastboot-boot',
    module: 'fastboot',
    title: '临时启动',
    description: '不写盘，直接从内存启动镜像（适合验 recovery）',
    risk: 2,
    params: [
      {
        key: 'file',
        label: '镜像文件',
        type: 'file',
        required: true,
        hint: '选择 boot/recovery 镜像',
      },
    ],
    vendor: 'xiaomi',
    available: (caps) => caps.canUseWmSize,
    async run({ input, signal }) {
      const file = input.file;
      
      if (!(file instanceof File)) throw new Error('未选择镜像文件');

      await requireServices().fastboot.boot(file, signal);
      return {
        summary: `已加载 ${file.name}，设备将在重启后启动该镜像`,
        data: { filename: file.name, bytes: file.size },
        destructive: true,
      };
    },
  },
  {
    id: 'vendor.fastboot-erase',
    module: 'fastboot',
    title: '擦除分区',
    description: '擦除指定分区（白名单外禁止擦除）',
    risk: 3,
    params: [
      { key: 'partition', label: '分区名', type: 'text', required: true, placeholder: 'cache' },
    ],
    vendor: 'xiaomi',
    available: (caps) => caps.canUseWmSize,
    async run({ input }) {
      const part = str(input, 'partition');
      
      // 危险分区白名单（允许擦除的）
      const allowed = ['cache', 'data', 'metadata', 'vendor_boot'];
      if (!allowed.includes(part)) {
        throw new Error(`禁止擦除分区 "${part}"。危险分区白名单：${allowed.join(', ')}`);
      }

      await requireServices().fastboot.erase(part);
      return {
        summary: `分区 ${part} 已擦除`,
        destructive: true,
      };
    },
  },
  {
    id: 'vendor.fastboot-activate-slot',
    module: 'fastboot',
    title: 'A/B 槽位切换',
    description: '切换 A/B 分区的活跃槽位（A 或 B）',
    risk: 2,
    params: [
      { key: 'slot', label: '目标槽位', type: 'select', required: true, defaultValue: 'a', options: [
        { label: '槽位 A', value: 'a' },
        { label: '槽位 B', value: 'b' },
      ]},
    ],
    vendor: 'xiaomi',
    available: (caps) => caps.canUseWmSize,
    async run({ input }) {
      const slot = str(input, 'slot', 'a');
      
      await requireServices().fastboot.activateSlot(slot);
      return {
        summary: `已切换至槽位 ${slot.toUpperCase()}，重启后生效`,
        destructive: true,
      };
    },
  },
];
