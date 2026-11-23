/** 性能监控视图：进程、CPU 与内存快照。 */

import { type FunctionComponent } from 'preact';
import { useState } from 'preact/hooks';

import type { PerformanceSnapshot } from '@/services/monitor.service';
import type { Tool } from '@/tools/registry';
import { explainError } from '@/core/error-copy';
import { services } from '@/ui/state/app-state';
import { useSignal } from '@/ui/state/signal';
import { useDeviceLoad } from '@/ui/hooks/use-device-load';
import { ToolCard } from '@/ui/components/ToolCard';
import { NeedsDevice } from '@/ui/components/NeedsDevice';
import { ErrorNotice } from '@/ui/components/ErrorNotice';

interface Props {
  tools: Tool[];
}

export const MonitorView: FunctionComponent<Props> = ({ tools }) => {
  const current = useSignal(services);
  const [snapshot, setSnapshot] = useState<PerformanceSnapshot | null>(null);
  const [error, setError] = useState<ReturnType<typeof explainError> | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = async () => {
    if (!current) return;
    try {
      setSnapshot(await current.monitor.snapshot());
      setError(null);
    } catch (caught) {
      setError(explainError(caught));
    }
  };

  useDeviceLoad(current !== null, load);

  const cards = tools.length > 0 ? (
    <div class="tool-grid">
      {tools.map((tool) => (
        <ToolCard
          key={tool.id}
          tool={tool}
          expanded={expanded === tool.id}
          onToggle={() => setExpanded(expanded === tool.id ? null : tool.id)}
        />
      ))}
    </div>
  ) : null;

  if (!current) {
    return (
      <div class="stack">
        <NeedsDevice reason="读取性能快照需要先连接设备" />
        {cards}
      </div>
    );
  }

  return (
    <div class="stack">
      {error && <ErrorNotice explanation={error} title="读取性能数据失败" onRetry={() => void load()} />}
      <div class="metrics">
        <div class="metric"><span class="metric__label">进程</span><strong class="metric__value">{snapshot?.processes.length ?? '—'}</strong></div>
        <div class="metric"><span class="metric__label">CPU 核心</span><strong class="metric__value">{snapshot?.cpu.length ?? '—'}</strong></div>
        <div class="metric"><span class="metric__label">内存 PSS</span><strong class="metric__value">{snapshot?.memory.totalKb ? `${Math.round(snapshot.memory.totalKb / 1024)} MB` : '—'}</strong></div>
      </div>
      <section class="card card--flush">
        <div class="card__header" style={{ padding: 'var(--space-4)', marginBottom: 0, borderBottom: '1px solid var(--border-subtle)' }}>
          <div>
            <h2 class="card__title">进程排行</h2>
            <p class="field__hint">按 CPU 占用排序；数据为连接时刻的一次快照。</p>
          </div>
          <button class="btn btn--ghost" type="button" onClick={() => void load()}>刷新</button>
        </div>
        <div class="table-wrap" style={{ border: 0, borderRadius: 0 }}>
          <table class="data-table">
            <thead><tr><th>PID</th><th>用户</th><th>CPU</th><th>进程</th></tr></thead>
            <tbody>
              {(snapshot?.processes ?? []).slice(0, 50).map((proc) => (
                <tr key={proc.pid}>
                  <td>{proc.pid}</td><td>{proc.user}</td><td>{proc.cpu.toFixed(1)}%</td><td>{proc.name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {cards}
    </div>
  );
};
