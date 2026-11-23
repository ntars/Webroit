/**
 * ADB 连接服务：tcpip / usb 与端口转发。
 *
 * control() 是 DeviceDriver 上与 ADB server 对话的唯一入口，WebUSB 与
 * 本机 adb 两侧各自实现协议翻译；这里只组装服务串，不碰 socket。
 */

import type { ShellContext } from '@/core/shell';

export class ConnectionService {
  #shell: ShellContext;

  constructor(shell: ShellContext) {
    this.#shell = shell;
  }

  async tcpip(port: unknown): Promise<string> {
    const value = Number(port);
    if (!Number.isInteger(value) || value < 1024 || value > 65535) {
      throw new Error('端口需在 1024 — 65535 之间');
    }
    const result = await this.#shell.driver.control(`tcpip:${value}`);
    return result || `已在 ${value} 端口开启 ADB TCP/IP`;
  }

  async usb(): Promise<string> {
    const result = await this.#shell.driver.control('usb:');
    return result || '已切回 USB 模式';
  }

  async forward(local: unknown, remote: unknown, remove = false): Promise<string> {
    const localPort = Number(local);
    if (!Number.isInteger(localPort) || localPort < 1024 || localPort > 65535) {
      throw new Error('本地端口需在 1024 — 65535 之间');
    }
    const target = String(remote ?? '').trim();
    if (!/^(?:tcp:\d+|localabstract:[\w.-]+|unix:[\w./-]+)$/.test(target)) {
      throw new Error('远端地址格式应为 tcp:端口、localabstract:名称或 unix:路径');
    }
    if (remove) {
      try {
        const result = await this.#shell.driver.control(`killforward:tcp:${localPort}`);
        return result || `已移除 tcp:${localPort} 转发`;
      } catch {
        // WebUSB/Chrome 不能创建 ADB server 转发时，退到设备侧 socat 清理
      }
    }

    // 浏览器侧优先走设备上的 socat —— WebUSB 会话不等于主机 adb server，
    // createSocket('forward:...') 在 Chrome 里没有可落地的本地端口。
    // 命令行侧由 NodeDriver.control 做同样的翻译前先试原生服务。
    const which = await this.#shell.probe('which socat');
    if (which.includes('socat')) {
      const remotePort = target.match(/^tcp:(\d+)$/)?.[1];
      if (remotePort) {
        const listen = remove
          ? `kill $(ps -A | grep "socat TCP-LISTEN:${localPort}," | grep -v grep | awk '{print $1}')`
          : `socat TCP-LISTEN:${localPort},fork,reuseaddr TCP:127.0.0.1:${remotePort} &`;
        await this.#shell.mutation(listen);
        return remove ? `已停止 tcp:${localPort} 转发` : `设备侧 tcp:${localPort} → 127.0.0.1:${remotePort}`;
      }
    }

    const service = remove
      ? `killforward:tcp:${localPort}`
      : `forward:tcp:${localPort};${target}`;
    const result = await this.#shell.driver.control(service);
    return result || (remove ? `已移除 tcp:${localPort} 转发` : `tcp:${localPort} → ${target}`);
  }
}
