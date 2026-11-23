/**
 * 屏幕录制服务。
 *
 * `screenrecord` 是 Android 4.4+ 自带的 shell 工具；这里用固定时长录制到
 * 设备临时文件，再通过 sync 拉回本地，最后一定删除设备上的临时文件。
 * 不做无限录制 —— WebUSB 通道上的长连接一旦拔线就会留下半截文件。
 */

import type { ShellContext } from '@/core/shell';
import { deliver } from '@/tools/host';
import { assertInteger, safeFileName, timestamp } from '@/core/utils';

export interface RecordOptions {
  seconds?: unknown;
  name?: string;
  signal?: AbortSignal;
}

export class CaptureService {
  #shell: ShellContext;

  constructor(shell: ShellContext) {
    this.#shell = shell;
  }

  async record(options: RecordOptions = {}): Promise<{ name: string; bytes: number }> {
    const seconds = assertInteger(options.seconds ?? 10, 1, 180, '录制时长');
    const remote = `/sdcard/webroit-record-${Date.now()}.mp4`;
    try {
      // time-limit 单位是秒；screenrecord 到时自行结束，signal 由 shell() race 负责
      await this.#shell.mutation(`screenrecord --time-limit ${seconds} ${remote}`, {
        signal: options.signal,
        timeout: (seconds + 30) * 1000,
      });
      const blob = await this.#shell.driver.read(remote, { signal: options.signal });
      const name = safeFileName(options.name || `webroit-record-${timestamp()}.mp4`);
      await deliver(blob, name);
      return { name, bytes: blob.size };
    } finally {
      await this.#shell.text(`rm -f ${remote}`, { log: false, allowFailure: true }).catch(() => '');
    }
  }
}
