/** 日志诊断视图：抓取一段 logcat 后按颜色分级展示，可一键保存。 */

import { type FunctionComponent } from 'preact';
import { useState } from 'preact/hooks';

import type { LogcatLine } from '@/core/utils';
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

export const DiagnosticsView: FunctionComponent<Props> = ({ tools }) => {
  const current = useSignal(services);
  const [lines, setLines] = useState<LogcatLine[]>([]);
  const [error, setError] = useState<ReturnType<typeof explainError> | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = async () => {
    if (!current) return;
    try {
      const result = await current.diagnostic.logcat({ lines: 200 });
      setLines(result.lines);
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
        <NeedsDevice reason="读取日志需要先连接设备" />
        {cards}
      </div>
    );
  }

  return (
    <div class="stack">
      {error && <ErrorNotice explanation={error} title="读取日志失败" onRetry={() => void load()} />}
      <section class="card card--flush">
        <div class="card__header" style={{ padding: 'var(--space-4)', marginBottom: 0, borderBottom: '1px solid var(--border-subtle)' }}>
          <div>
            <h2 class="card__title">最近日志</h2>
            <p class="field__hint">最新 200 条 threadtime 日志；卡片里的「抓取日志」可以保存完整结果。</p>
          </div>
          <button class="btn btn--ghost" type="button" onClick={() => void load()}>刷新</button>
        </div>
        <div class="log-list" role="log" aria-label="最近日志">
          {lines.length === 0 ? (
            <p class="field__hint">暂无日志，或设备没有开放 logcat。</p>
          ) : (
            lines.map((line, index) => (
              <div class="log-line" data-level={line.level || '-'} key={`${line.raw}-${index}`}>
                <span class="log-line__level">{line.level || '?'}</span>
                <span class="log-line__time">{line.time}</span>
                <span class="log-line__tag">{line.tag}</span>
                <span class="log-line__msg">{line.message}</span>
              </div>
            ))
          )}
        </div>
      </section>
      {cards}
    </div>
  );
};
