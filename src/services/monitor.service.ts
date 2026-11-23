/**
 * 性能与进程监控服务。
 *
 * 只读采样：top、dumpsys meminfo、CPU 频率。所有命令都允许失败，
 * 失败时返回空列表而不是抛错 —— 厂商裁掉 top 不该让整个分区打不开。
 */

import type { ShellContext } from '@/core/shell';
import type { CpuCore } from '@/core/utils';
import { parseCpuFreq, parseMemInfo, parseTopProcesses, type ProcessInfo } from '@/core/utils';

export interface PerformanceSnapshot {
  processes: ProcessInfo[];
  cpu: CpuCore[];
  memory: { totalKb: number | null; processes: number };
}

export class MonitorService {
  #shell: ShellContext;

  constructor(shell: ShellContext) {
    this.#shell = shell;
  }

  async processes(signal?: AbortSignal): Promise<ProcessInfo[]> {
    const text = await this.#shell.text('top -n 1', {
      log: false,
      allowFailure: true,
      signal,
      timeout: 20_000,
    }).catch(() => '');
    return parseTopProcesses(text);
  }

  async snapshot(signal?: AbortSignal): Promise<PerformanceSnapshot> {
    const run = (command: string) =>
      this.#shell.text(command, { log: false, allowFailure: true, signal }).catch(() => '');

    const cpuCommand =
      'for c in /sys/devices/system/cpu/cpu[0-9]*; do ' +
      'n=${c##*cpu}; f=$(cat "$c/cpufreq/scaling_cur_freq" 2>/dev/null); ' +
      '[ -n "$f" ] && printf "%s:%s\\n" "$n" "$f"; done';

    const [top, memory, cpu] = await Promise.all([
      run('top -n 1'),
      run('dumpsys meminfo'),
      run(cpuCommand),
    ]);

    return {
      processes: parseTopProcesses(top),
      cpu: parseCpuFreq(cpu),
      memory: parseMemInfo(memory),
    };
  }
}
