/**
 * 日志与诊断服务。
 *
 * 这里刻意不做「无限 logcat 流」：WebUSB 是一条共享管道，常驻读取会把
 * 其他工具的 stdout/stderr 挤在一起，而且用户真正需要的通常是「抓一段」。
 * 所以 logcat 走 `-t N -d` 快照，实时感由前端定时刷新给出，任何时候都能停。
 *
 * bugreport 与 dumpsys 输出都经 FileSink 交付：浏览器触发下载，CLI 写盘。
 * 服务层不碰 document，也不碰 fs，两种传输共用同一份实现。
 */

import type { ShellContext } from '@/core/shell';
import { deliver } from '@/tools/host';
import {
  type LogcatLine,
  parseLogcatLine,
  safeFileName,
  timestamp,
  toArrayBuffer,
} from '@/core/utils';

export interface LogcatOptions {
  lines?: number;
  level?: string;
  tag?: string;
  signal?: AbortSignal;
}

export interface LogcatResult {
  lines: LogcatLine[];
  text: string;
}

export class DiagnosticService {
  #shell: ShellContext;

  constructor(shell: ShellContext) {
    this.#shell = shell;
  }

  /** 抓取一段 logcat，按时间倒序展示（最新的在最前） */
  async logcat(options: LogcatOptions = {}): Promise<LogcatResult> {
    const lines = Math.min(5000, Math.max(10, Math.trunc(options.lines ?? 200)));
    const level = /^[VDIWEAF]$/.test(options.level ?? '') ? options.level : '';
    const tag = /^[\w.*-]{1,64}$/.test(options.tag ?? '') ? options.tag : '';
    const parts = ['logcat', '-v', 'threadtime', '-d', '-t', String(lines)];
    if (tag) parts.push('-s', `${tag}:${level || 'V'}`);
    else if (level) parts.push(`*:${level}`);

    const text = await this.#shell.text(parts.join(' '), {
      log: false,
      signal: options.signal,
      timeout: 30_000,
    });
    const parsed = text
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map(parseLogcatLine)
      .reverse();
    return { lines: parsed, text };
  }

  /** 读取 bugreport 并交给宿主保存 */
  async bugreport(name?: string, signal?: AbortSignal): Promise<{ name: string; bytes: number }> {
    const remote = `/sdcard/webroit-bugreport-${Date.now()}.txt`;
    try {
      await this.#shell.mutation(`bugreport ${remote}`, { signal, timeout: 180_000 });
      const blob = await this.#shell.driver.read(remote, { signal });
      const fileName = safeFileName(name || `webroit-bugreport-${timestamp()}.txt`);
      await deliver(blob, fileName);
      return { name: fileName, bytes: blob.size };
    } finally {
      await this.#shell.text(`rm -f ${remote}`, { log: false, allowFailure: true }).catch(() => '');
    }
  }

  /** 执行一条只读 dumpsys 命令，并把输出保存为文本文件 */
  async dump(service: string, name?: string, signal?: AbortSignal): Promise<{ name: string; bytes: number }> {
    if (!/^[\w.-]{1,80}$/.test(service)) throw new Error('dumpsys 服务名只能是字母、数字、点、下划线或连字符');
    const text = await this.#shell.text(`dumpsys ${service}`, { signal, timeout: 60_000 });
    const blob = new Blob([toArrayBuffer(new TextEncoder().encode(text))], { type: 'text/plain' });
    const fileName = safeFileName(name || `webroit-${service}-${timestamp()}.txt`);
    await deliver(blob, fileName);
    return { name: fileName, bytes: blob.size };
  }
}
