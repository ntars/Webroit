/** 网络与系统分区工具。 */

import type { Tool } from '@/tools/registry';
import { deliver, requireServices } from '@/tools/host';
import { str } from '@/tools/input';
import { toArrayBuffer } from '@/core/utils';

export const networkTools: Tool[] = [
  {
    id: 'network.snapshot',
    module: 'network',
    title: '网络信息',
    description: 'Wi-Fi 状态、IP 地址、DNS 与时区',
    risk: 0,
    params: [],
    available: (caps) => caps.canUseDumpsys,
    async run({ signal }) {
      const snapshot = await requireServices().network.snapshot(signal);
      return {
        summary: `${snapshot.interfaces.length} 个网络接口，时区 ${snapshot.timezone || '未知'}`,
        data: snapshot,
      };
    },
  },
  {
    id: 'network.dns',
    module: 'network',
    title: 'Private DNS',
    description: '设置或恢复私密 DNS 主机名',
    risk: 1,
    params: [
      { key: 'action', label: '操作', type: 'select', defaultValue: 'set', options: [
        { label: '设置 DNS 主机', value: 'set' },
        { label: '恢复默认', value: 'reset' },
      ] },
      { key: 'host', label: 'DNS 主机地址', type: 'text', placeholder: '223.5.5.5', hint: '填写 IPv4 地址' },
    ],
    available: (caps) => caps.canUseSettings,
    async run({ input }) {
      const network = requireServices().network;
      if (str(input, 'action', 'set') === 'reset') return { summary: await network.resetDns() };
      const host = await network.setDns(str(input, 'host'));
      return { summary: `Private DNS 已设为 ${host}`, destructive: true };
    },
  },
  {
    id: 'network.timezone',
    module: 'network',
    title: '修改时区',
    description: '设置 persist.sys.timezone，需要重启后完全生效',
    risk: 1,
    params: [
      { key: 'zone', label: '时区', type: 'text', required: true, defaultValue: 'Asia/Shanghai', placeholder: 'Asia/Shanghai' },
    ],
    available: () => true,
    async run({ input }) {
      const zone = await requireServices().network.setTimezone(str(input, 'zone'));
      return { summary: `时区已设为 ${zone}`, destructive: true };
    },
  },
  {
    id: 'network.props',
    module: 'network',
    title: '系统属性',
    description: '读取全部 getprop，或修改单个可写属性',
    risk: 1,
    params: [
      { key: 'action', label: '操作', type: 'select', defaultValue: 'read', options: [
        { label: '读取全部', value: 'read' },
        { label: '修改属性', value: 'write' },
      ] },
      { key: 'key', label: '属性名', type: 'text', placeholder: 'persist.sys.timezone' },
      { key: 'value', label: '属性值', type: 'text', placeholder: 'Asia/Shanghai' },
      { key: 'save', label: '保存为文件', type: 'boolean', defaultValue: false },
    ],
    available: () => true,
    async run({ input }) {
      const network = requireServices().network;
      if (str(input, 'action', 'read') === 'write') {
        const message = await network.setProperty(str(input, 'key'), str(input, 'value'));
        return { summary: message, destructive: true };
      }
      const props = await network.properties();
      if (input.save === true || input.save === 'true') {
        const text = Object.entries(props).map(([key, value]) => `[${key}]: [${value}]`).join('\n');
        await deliver(new Blob([toArrayBuffer(new TextEncoder().encode(text))], { type: 'text/plain' }), 'webroit-getprop.txt');
      }
      return { summary: `已读取 ${Object.keys(props).length} 项属性`, data: props };
    },
  },
  {
    id: 'network.tcpip',
    module: 'network',
    title: 'ADB 网络模式',
    description: '开启 TCP/IP 端口或切回 USB；切换后当前连接会断开',
    risk: 2,
    params: [
      { key: 'action', label: '模式', type: 'select', defaultValue: 'usb', options: [
        { label: '切回 USB', value: 'usb' },
        { label: '开启 TCP/IP 端口', value: 'tcpip' },
      ] },
      { key: 'port', label: '端口', type: 'number', min: 1024, max: 65535, defaultValue: 5555 },
    ],
    available: () => true,
    async run({ input }) {
      const connection = requireServices().connection;
      if (str(input, 'action', 'usb') === 'tcpip') {
        const message = await connection.tcpip(Number(input.port ?? 5555));
        return { summary: message, destructive: true };
      }
      return { summary: await connection.usb() };
    },
  },
  {
    id: 'network.forward',
    module: 'network',
    title: '端口转发',
    description: '把本地 TCP 端口转发到设备端口；也可移除现有转发',
    risk: 1,
    params: [
      { key: 'action', label: '操作', type: 'select', defaultValue: 'add', options: [
        { label: '添加转发', value: 'add' },
        { label: '移除转发', value: 'remove' },
      ] },
      { key: 'local', label: '本地端口', type: 'number', min: 1024, max: 65535, required: true, placeholder: '8080' },
      { key: 'remote', label: '远端地址', type: 'text', defaultValue: 'tcp:8080', placeholder: 'tcp:8080' },
    ],
    available: () => true,
    async run({ input }) {
      const message = await requireServices().connection.forward(
        Number(input.local),
        str(input, 'remote', 'tcp:8080'),
        str(input, 'action', 'add') === 'remove',
      );
      return { summary: message, destructive: str(input, 'action', 'add') === 'remove' };
    },
  },
];
