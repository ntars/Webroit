/**
 * 网络与系统属性服务。
 *
 * 只读信息优先，写操作只覆盖 ADB shell 用户能改的设置项；解析失败时
 * 返回已知字段，不让整个界面因为一台设备缺少某个 sysfs 节点而失效。
 */

import type { ShellContext } from '@/core/shell';
import { parseNetworkInterfaces, parseProps, parseWifiState } from '@/core/utils';
import type { DeviceCapabilities } from '@/core/session/device-session';

export interface NetworkSnapshot {
  wifi: Record<string, string>;
  interfaces: { name: string; address: string; state: string }[];
  dns: string;
  timezone: string;
}

export class NetworkService {
  #shell: ShellContext;
  #caps: DeviceCapabilities;

  constructor(shell: ShellContext, capabilities: DeviceCapabilities) {
    this.#shell = shell;
    this.#caps = capabilities;
  }

  async snapshot(signal?: AbortSignal): Promise<NetworkSnapshot> {
    const read = (command: string) =>
      this.#shell.text(command, { log: false, allowFailure: true, signal }).catch(() => '');

    const [wifi, addresses, dns, timezone] = await Promise.all([
      read('dumpsys wifi'),
      read('ip addr'),
      read('getprop net.dns1'),
      read('getprop persist.sys.timezone'),
    ]);

    return {
      wifi: parseWifiState(wifi),
      interfaces: parseNetworkInterfaces(addresses),
      dns: dns.trim(),
      timezone: timezone.trim(),
    };
  }

  async setDns(value: unknown): Promise<string> {
    const dns = String(value ?? '').trim();
    if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(dns) || dns.split('.').some((part) => Number(part) > 255)) {
      throw new Error('请输入有效的 IPv4 DNS 地址');
    }
    await this.#shell.mutation(`settings put global private_dns_mode hostname`);
    await this.#shell.mutation(`settings put global private_dns_specifier ${dns}`);
    return dns;
  }

  async resetDns(): Promise<string> {
    await this.#shell.text('settings delete global private_dns_mode', { allowFailure: true });
    await this.#shell.text('settings delete global private_dns_specifier', { allowFailure: true });
    return '已恢复默认 DNS 设置';
  }

  async setTimezone(value: unknown): Promise<string> {
    const zone = String(value ?? '').trim();
    if (!/^[A-Za-z_]+(?:\/[A-Za-z_+-]+){0,2}$/.test(zone)) {
      throw new Error('请输入有效的时区，例如 Asia/Shanghai');
    }
    await this.#shell.mutation(`setprop persist.sys.timezone ${zone}`);
    return zone;
  }

  async properties(): Promise<Record<string, string>> {
    return parseProps(await this.#shell.text('getprop', { log: false }));
  }

  async setProperty(key: unknown, value: unknown): Promise<string> {
    const name = String(key ?? '').trim();
    if (!/^[a-zA-Z0-9._-]{1,100}$/.test(name)) throw new Error('属性名包含非法字符');
    const text = String(value ?? '').trim();
    if (text.length > 500 || /[\r\n]/.test(text)) throw new Error('属性值不能包含换行且不得超过 500 字');
    // quote 由 core/utils 提供，此处通过 shell 的双层单引号手工包装：
    // setprop 的参数由 shell 解析，单引号内部仅允许转义的单引号。
    const escaped = text.replace(/'/g, `'\\''`);
    await this.#shell.mutation(`setprop ${name} '${escaped}'`);
    return `${name} 已更新`;
  }

  get sdk(): number {
    return this.#caps.sdk;
  }
}
