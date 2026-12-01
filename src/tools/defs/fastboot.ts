/**
 * Fastboot 分区工具（M12）。
 *
 * 这个分区与 `vendor` 分区的区别，是「按功能分类」对「按品牌分类」：
 * `vendor` 里的工具只在对应品牌的设备上出现，本分区则是所有设备共用的一组按钮。
 * 八项工具曾经都声明了「小米专属」的品牌字段（从品牌模板复制骨架时留下的），
 * 让 `catalogStats()` 把它们当成品牌专属工具扣掉，于是 `webroit tools --stats`
 * 报「通用 43 / 每台 45」，而界面实际是 51 / 53 —— 一条只存在于统计里的八项差。
 * 现在不再声明 `vendor`，与 `visibleTools()` 的判定（只看 `module === 'vendor'`）一致。
 */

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

/*
 * 八项工具的可用性判据：`DeviceCapabilities` 里专为 fastboot 新增的那个布尔位。
 *
 * 为什么不是 `canUseWmSize`：那是分辨率探针的结果，与刷机没有关系。早前八项都借它
 * 判断，于是真机上 `wm size` 被拒（部分 ROM 允许读、不允许改）时，整组刷机按钮会
 * 一起消失 —— 一个和刷机无关的命令决定刷机分区是否可见。
 *
 * 为什么不是 `() => true`：`fastboot.flash` / `flash_sparse` / `erase` 是 risk:3，
 * 无条件排在最危险的位置、只靠确认词兜底，是把不可逆操作当成默认能力。
 *
 * 为什么不是当场跑一条 `fastboot getvar`：fastboot 是另一种 USB 模式，adb 会话里
 * 连不上它，这条命令必然失败；拿它的结果当判据等于永远不可用。
 *
 * 取值来源与它的不确定性写在 `src/core/session/device-session.ts` 的同名字段注释里：
 * 现在用的是 bootloader 属性这一**代理判据**，能证明「有 bootloader」，
 * 不证明「现在能进 fastboot」。实机核对项见手册 §8.4 / `T-FIX-05b`。
 * 真判据是「已建立 fastboot 会话」，属会话状态，会话层新增字段后这里换成它即可 ——
 * 八个调用点各自一行，没有集中的函数可改，这是为了让每一处都显式写出判据名字。
 */

export const fastbootTools: Tool[] = [
  {
    id: 'fastboot.connect',
    module: 'fastboot',
    title: 'Fastboot 连接',
    description: '切换到 Fastboot 模式，建立 WebUSB 连接',
    risk: 1,
    params: [],
    available: (caps) => caps.canUseFastboot,
    async run({ signal }) {
      const message = await requireServices().fastboot.connect(signal);
      return { summary: message, destructive: true };
    },
  },
  {
    id: 'fastboot.info',
    module: 'fastboot',
    title: '设备信息',
    description: '读取 fastboot 设备变量（序列号、BL 版本等）',
    risk: 0,
    params: [],
    available: (caps) => caps.canUseFastboot,
    async run({ signal }) {
      const info = await requireServices().fastboot.info(signal);
      return {
        summary: `${info.serialno} · BL ${info.versionBootloader}`,
        data: info,
      };
    },
  },
  {
    id: 'fastboot.partitions',
    module: 'fastboot',
    title: '分区列表',
    description: '列出所有可用分区及其大小',
    risk: 0,
    params: [],
    available: (caps) => caps.canUseFastboot,
    async run({ signal }) {
      const partitions = await requireServices().fastboot.listPartitions(signal);
      return {
        summary: `共 ${partitions.length} 个分区`,
        data: partitions,
      };
    },
  },
  {
    id: 'fastboot.flash',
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
    available: (caps) => caps.canUseFastboot,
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
    id: 'fastboot.flash_sparse',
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
    available: (caps) => caps.canUseFastboot,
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
    id: 'fastboot.boot',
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
    available: (caps) => caps.canUseFastboot,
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
    id: 'fastboot.erase',
    module: 'fastboot',
    title: '擦除分区',
    description: '擦除指定分区（白名单外禁止擦除）',
    risk: 3,
    params: [
      { key: 'partition', label: '分区名', type: 'text', required: true, placeholder: 'cache' },
    ],
    available: (caps) => caps.canUseFastboot,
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
    id: 'fastboot.activate-slot',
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
    available: (caps) => caps.canUseFastboot,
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
