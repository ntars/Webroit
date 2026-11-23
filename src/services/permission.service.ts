/**
 * 应用权限服务。
 *
 * ADB shell 可以用 pm grant/revoke 操作运行时权限（dangerous permissions），
 * 这是玩机场景里的高频需求：给无障碍工具、自动化工具补权限。
 * 操作会改设备状态，因此工具定义标记为可逆（1）或需确认（2）。
 */

import type { ShellContext } from '@/core/shell';
import { assertPackageName } from '@/core/utils';

export interface PermissionInfo {
  permission: string;
  granted: boolean;
}

export class PermissionService {
  #shell: ShellContext;
  #sdk: number;

  constructor(shell: ShellContext, sdk: number) {
    this.#shell = shell;
    this.#sdk = sdk;
  }

  async list(packageName: unknown): Promise<PermissionInfo[]> {
    const name = assertPackageName(packageName);
    const output = await this.#shell.text(`dumpsys package ${name}`, { log: false });
    const result: PermissionInfo[] = [];
    // Android 13+ 的 runtime permissions 区块里有 `android.permission.X: granted=true`
    for (const match of output.matchAll(/^\s+(android\.permission\.[\w.]+):\s*granted=(true|false)/gm)) {
      result.push({ permission: match[1], granted: match[2] === 'true' });
    }
    return result.sort((a, b) => a.permission.localeCompare(b.permission));
  }

  async grant(packageName: unknown, permission: unknown): Promise<string> {
    const name = assertPackageName(packageName);
    const perm = this.assertPermission(permission);
    await this.#shell.mutation(`pm grant ${name} ${perm}`);
    return `${name} 已获得 ${perm}`;
  }

  async revoke(packageName: unknown, permission: unknown): Promise<string> {
    const name = assertPackageName(packageName);
    const perm = this.assertPermission(permission);
    await this.#shell.mutation(`pm revoke ${name} ${perm}`);
    return `${name} 已失去 ${perm}`;
  }

  get sdk(): number {
    return this.#sdk;
  }

  private assertPermission(value: unknown): string {
    const perm = String(value ?? '').trim();
    if (!/^android\.permission\.[\w.]+$/.test(perm)) {
      throw new Error('请输入完整的运行时权限名，例如 android.permission.CAMERA');
    }
    return perm;
  }
}
