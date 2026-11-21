/**
 * 应用管理视图。
 *
 * 核心交互是「列表 + 搜索 + 选中后批量操作」，而不是一个填包名的表单 ——
 * 用户通常不认识包名，只能靠应用名找。但 PC 端 ADB 拿不到应用的中文名
 * （那是 launcher 的事），所以退一步：
 * 用包名搜索 + 系统/第三方/停用分类 + 状态可视化来补偿。
 *
 * 性能要点：应用数量常达 300+，列表用 CSS 渲染而不做虚拟滚动，
 * 因为每行只有一个文本和一个状态标签，300 行的 DOM 开销在桌面端可忽略。
 */

import { type FunctionComponent } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';

import type { PackageEntry } from '@/services/app.service';
import type { Tool } from '@/tools/registry';
import { explainError, type Explanation } from '@/core/error-copy';
import { services, toast } from '@/ui/state/app-state';
import { useSignal } from '@/ui/state/signal';
import { useDeviceLoad } from '@/ui/hooks/use-device-load';
import { ToolCard } from '@/ui/components/ToolCard';
import { NeedsDevice } from '@/ui/components/NeedsDevice';
import { ErrorNotice } from '@/ui/components/ErrorNotice';
import { reportBatch } from '@/ui/state/actions';
import { markBusy } from '@/ui/state/busy';
import {
  indexOutcomes,
  markPredicate,
  ROW_STATUS_HINT,
  ROW_STATUS_LABEL,
  ROW_STATUS_TAG,
  type RowMark,
} from '@/ui/state/batch-report';
import { MarksBar } from '@/ui/components/MarksBar';
import { disableApp, disableApps, enableApp, enableApps, stopApp, uninstallApps } from '@/ui/state/mutations';

interface Props {
  tools: Tool[];
}

type Filter = 'all' | 'third' | 'system' | 'disabled';

/** 完成后的提示词。风险等级与确认文案在 `state/mutations.ts`，这里只管播报 */
const ACTION_DONE: Record<'enable' | 'disable' | 'forceStop' | 'uninstall', string> = {
  enable: '已启用',
  disable: '已冻结',
  forceStop: '已停止',
  uninstall: '已卸载',
};

/** 行级标记的文案与样式统一放在 `state/batch-report`，两视图共用一份 */

export const AppsView: FunctionComponent<Props> = ({ tools }) => {
  const current = useSignal(services);
  const [entries, setEntries] = useState<PackageEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Explanation | null>(null);
  const [filter, setFilter] = useState<Filter>('third');
  const [keyword, setKeyword] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  /**
   * 当前批量的取消源。
   *
   * 与连接级 `shell.abort()` 严格分开：那个一响整条会话就废（拔线才该用），
   * 用户只想停掉这一次批量。传进 `runMutation` 后会经 `runScoped()` 登记，
   * 作用域内的每条命令都认它 —— 于是「停止」能真的让第 4 个之后一条都发不出去。
   */
  const batchAbort = useRef<AbortController | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  /*
   * 上一次操作里没成功的行。
   *
   * 存在理由：播报把「哪几个失败了」写进提示条与终端，但用户接下来要做的
   * 是回到列表里找到那几行 —— 300 行列表 + 5 秒后消失的 toast，等于让用户
   * 拿包名去搜索框里逐个捞。所以把结果折成行级标记留在原地，直到下一次读取。
   */
  const [marks, setMarks] = useState<Map<string, RowMark>>(() => new Map());
  const [onlyFailed, setOnlyFailed] = useState(false);
  /*
   * 筛选判据带上「有标记」这一条。
   *
   * 刷新列表时 `load()` 会把「行已不存在」的标记清掉 —— 若那几条恰好是全部标记，
   * `marks.size` 归零、标记条整个不渲染，而 `onlyFailed` 仍为真：
   * 列表空着，屏幕上没有任何控件能切回来。与品牌专区同一处理。
   */
  const filtering = onlyFailed && marks.size > 0;

  const load = async () => {
    if (!current || loading) return;
    setLoading(true);
    setError(null);
    try {
      const list = await current.apps.listWithState();
      setEntries(list);
      /*
       * 标记跟着行走：卸载成功的包不再有行，标记留着也无处显示。
       * 只清掉「行已不存在」的那几条 —— 保留仍在列表里的失败标记，
       * 否则批量卸载后 `await load()` 会把刚设好的标记一起抹掉。
       */
      setMarks((prev) => {
        if (prev.size === 0) return prev;
        const alive = new Set(list.map((entry) => entry.name));
        const next = new Map([...prev].filter(([name]) => alive.has(name)));
        return next.size === prev.size ? prev : next;
      });
    } catch (caught) {
      setError(explainError(caught));
    } finally {
      setLoading(false);
    }
  };

  /*
   * 连上设备之后再读，而不是「挂载时读一次」。
   *
   * 访客按「先浏览、后连接」进来时，这个组件是在未连接状态下挂载的：
   * 空依赖的 effect 跑一次、`load()` 因为 `!current` 直接返回，之后再也不会跑。
   * 于是插线授权全部顺利，同一屏仍然空着，还配一句「本机可能只有系统应用」——
   * 把「没读」说成了「没有」。
   */
  useDeviceLoad(current !== null, load);

  // 筛选与搜索在内存里做，切换即时生效，不重新读设备
  const filtered = useMemo(() => {
    const key = keyword.trim().toLowerCase();
    /*
     * 「只看未成功」的判定与品牌专区共用 `markPredicate()`。
     * 两边各写一遍 `marks.has()` 看着无害，但它正是上一轮
     * 「一边可筛、一边只能滚着找」的成因。
     */
    const keepMarked = markPredicate(marks, filtering);
    return entries.filter((entry) => {
      if (!keepMarked(entry.name)) return false;
      if (filter === 'third' && entry.system) return false;
      if (filter === 'system' && !entry.system) return false;
      if (filter === 'disabled' && !entry.disabled) return false;
      if (key && !entry.name.toLowerCase().includes(key)) return false;
      return true;
    });
  }, [entries, filter, keyword, filtering, marks]);

  const toggle = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleAll = () => {
    if (selected.size === filtered.length) setSelected(new Set());
    else setSelected(new Set(filtered.map((entry) => entry.name)));
  };

  /**
   * 执行单个应用的状态变更，完成后局部更新，避免整表重读。
   *
   * 动作规格与门槛在 `state/mutations.ts`，这里只表达意图。
   * 上一版是直调服务 —— 于是「卡片要打确认词、列表点一下就走」两套门槛并存。
   */
  const act = async (name: string, action: 'enable' | 'disable' | 'forceStop') => {
    if (!current || busy) return;
    setBusy(name);
    /*
     * 单条也要登记在途：批量跑到 200 个时的「丢现场」代价最大，
     * 但单条卸载同样是不可逆动作，刷新一下就要重来一次确认。
     */
    const release = markBusy(`应用：${name}`);
    try {
      const outcome =
        action === 'enable'
          ? await enableApp(current, name)
          : action === 'disable'
            ? await disableApp(current, name)
            : await stopApp(current, name);
      // 用户在确认弹层里取消了：什么都不改，也不报成功
      if (outcome.status === 'cancelled') return;

      setEntries((prev) =>
        prev.map((entry) =>
          entry.name === name && action !== 'forceStop'
            ? { ...entry, disabled: action === 'disable' }
            : entry,
        ),
      );
      // 这一行刚成功，上一轮留下的失败标记要撤掉，否则会一直挂着
      setMarks((prev) => indexOutcomes([{ target: name, ok: true, message: '' }], prev));
      toast('success', `${name} ${ACTION_DONE[action]}`);
    } catch (caught) {
      const explained = explainError(caught);
      // 单条失败同样要落在行上：用户点的是这一行，眼睛也还停在这一行
      setMarks((prev) =>
        indexOutcomes([{ target: name, ok: false, message: explained.reason }], prev),
      );
      toast('error', explained.reason);
    } finally {
      setBusy(null);
      release();
    }
  };

  /** 批量操作：一次一条，串行执行避免命令堆积 */
  const batch = async (action: 'enable' | 'disable' | 'uninstall') => {
    if (!current || selected.size === 0 || busy) return;
    const names = [...selected];
    setBusy('batch');
    /*
     * 每次批量拿一把新的取消源。
     *
     * 复用同一个 controller 会让「点了停止之后再批量一次」立刻失败 ——
     * 那个信号已经是 aborted 状态（T-017 记过同款坑：取消源不能跨操作复用）。
     */
    const controller = new AbortController();
    batchAbort.current = controller;
    /*
     * 批量的在途登记带上条数 —— 提示语要说清「刷新会丢什么」，
     * 「正在执行 1 项操作」不如「正在执行『批量卸载 200 个』」有用。
     */
    const release = markBusy(`批量${ACTION_DONE[action]} ${names.length} 个`);
    try {
      const control = { signal: controller.signal };
      const outcome =
        action === 'enable'
          ? await enableApps(current, names, control)
          : action === 'disable'
            ? await disableApps(current, names, control)
            : await uninstallApps(current, names, control);
      if (outcome.status === 'cancelled') return;

      /*
       * 播报交完整结果数组，不能只交「成功几个」。
       *
       * 失败项的名称与原因全在 `BatchResult.message` 里 —— 只数个数就把它们
       * 扔了，于是提示条上那句「逐条原因见下方记录」的下方什么都不存在。
       */
      reportBatch(
        outcome.value.map((item) => ({
          target: item.name,
          ok: item.success,
          message: item.message,
          // 连接中途断了没跑的项要单独说，不能混成「失败」
          skipped: item.skipped,
          // 正在跑的那条被掐断：命令已发出，结果未知，也不能混成「未执行」
          unknown: item.unknown,
        })),
        ACTION_DONE[action].replace('已', ''),
      );

      // 局部同步状态，不重读整表
      const succeeded = new Set(
        outcome.value.filter((item) => item.success).map((item) => item.name),
      );
      /*
       * 失败与未执行落在行上（T-021）。
       *
       * 与 success 分开处理：成功项既要改本地状态，也要把可能残留的旧标记撤掉；
       * 未成功项只加标记、不动状态 —— 界面与设备保持一致，失败的还是原样。
       */
      const normalized = outcome.value.map((item) => ({
        target: item.name,
        ok: item.success,
        message: item.message,
        skipped: item.skipped,
        unknown: item.unknown,
      }));
      setMarks((prev) => indexOutcomes(normalized, prev));
      setEntries((prev) =>
        prev.map((entry) => {
          // 失败的项不改本地状态 —— 让界面与设备保持一致
          if (!succeeded.has(entry.name)) return entry;
          if (action === 'enable') return { ...entry, disabled: false };
          if (action === 'disable') return { ...entry, disabled: true };
          return entry;
        }),
      );
      setSelected(new Set());
      if (action === 'uninstall') await load();
    } catch (caught) {
      /*
       * 被自己按下的「停止」掐断，不是错误。
       *
       * 不特判的话，用户点停止会看到一条红色 toast 说「操作已停止」——
       * 那是他自己要求的动作，弹红条等于在责怪用户。真正的结局
       * 由上面的 `reportBatch` 说清（已完成几个、剩余标未执行）。
       */
      if ((caught as Error)?.name === 'AbortError') return;
      const explained = explainError(caught);
      toast('error', explained.reason);
    } finally {
      // 只清自己那一把，避免把后一次批量的句柄抹掉
      if (batchAbort.current === controller) batchAbort.current = null;
      setBusy(null);
      release();
    }
  };

  /*
   * 未连接：应用列表读不到，但工具卡片照常渲染。
   * 这里不显示空表格 —— 空表格会让人以为「这台设备没有应用」，
   * 换成明确的连接提示更准确。
   */
  if (!current) {
    return (
      <div class="stack">
        <NeedsDevice reason="读取应用列表需要先连接设备" />
        {tools.length > 0 && (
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
        )}
      </div>
    );
  }

  return (
    <div class="stack">
      <section class="card card--flush">
        <div class="apps__toolbar">
          <div class="apps__search">
            <input
              class="input input--mono"
              placeholder="搜索包名…"
              value={keyword}
              onInput={(event) => setKeyword((event.target as HTMLInputElement).value)}
            />
          </div>
          <div class="segmented">
            {(
              [
                ['third', '第三方'],
                ['system', '系统'],
                ['disabled', '已停用'],
                ['all', '全部'],
              ] as [Filter, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                class="segmented__item"
                data-active={filter === value}
                onClick={() => setFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            class="btn btn--secondary btn--sm"
            onClick={() => void load()}
            disabled={loading}
          >
            {loading ? '读取中…' : '刷新'}
          </button>
        </div>

        {/*
          * 只看未成功：失败与未执行项的唯一出口。
          *
          * 条本身由 `MarksBar` 渲染，与品牌专区共用同一个组件 ——
          * 两处各写一遍的代价是「一边有开关、一边没有」。
          */}
        <MarksBar
          marked={marks.size}
          onlyMarked={filtering}
          total={entries.length}
          onToggle={() => setOnlyFailed((prev) => !prev)}
          onClear={() => {
            setMarks(new Map());
            setOnlyFailed(false);
          }}
        />

        {selected.size > 0 && (
          <div class="apps__batch">
            <span class="apps__batch-count">
              {busy === 'batch' ? `正在处理 ${selected.size} 个…` : `已选 ${selected.size} 个`}
            </span>
            <button
              type="button"
              class="btn btn--secondary btn--sm"
              disabled={busy !== null}
              onClick={() => void batch('disable')}
            >
              批量冻结
            </button>
            <button
              type="button"
              class="btn btn--secondary btn--sm"
              disabled={busy !== null}
              onClick={() => void batch('enable')}
            >
              批量启用
            </button>
            <button
              type="button"
              class="btn btn--danger btn--sm"
              disabled={busy !== null}
              onClick={() => void batch('uninstall')}
            >
              批量卸载
            </button>
            {/*
              停止：批量期间唯一的出口。
              没有它，勾错 200 个卸载之后用户只能刷新页面 ——
              代价是丢掉终端输出、连接会话与选中状态。
            */}
            {busy === 'batch' && (
              <button
                type="button"
                class="btn btn--secondary btn--sm apps__batch-stop"
                onClick={() => batchAbort.current?.abort(new Error('用户已取消'))}
              >
                停止
              </button>
            )}
            <button
              type="button"
              class="btn btn--ghost btn--sm"
              disabled={busy !== null}
              onClick={() => setSelected(new Set())}
            >
              取消选择
            </button>
          </div>
        )}

        {error && (
          <div style={{ margin: '12px' }}>
            <ErrorNotice
              explanation={error}
              title="读取应用列表失败"
              onRetry={error.retry ? () => void load() : undefined}
            />
          </div>
        )}

        <div class="apps__list">
          {filtered.length === 0 ? (
            <div class="empty">
              {loading ? (
                <>
                  <span class="spinner" />
                  <div>正在读取应用列表（首次读取约需数秒）…</div>
                </>
              ) : filtering ? (
                /*
                 * 「只看未成功」而结果为空：只可能是当前分类 / 搜索词把那些行挡住了。
                 * 这时还沿用「没有匹配的应用 + 建议切到其他分类」会把原因说错 ——
                 * 用户要看的东西确实存在，只是不在当前筛选里。
                 */
                <div>
                  <div>当前筛选下没有未成功的应用</div>
                  <div style={{ fontSize: '12px', marginTop: '4px' }}>
                    未成功的 {marks.size} 个在别的分类里，切到「全部」或清空搜索词就能看到。
                  </div>
                </div>
              ) : (
                <div>
                  <div>没有匹配的应用</div>
                  <div style={{ fontSize: '12px', marginTop: '4px' }}>
                    当前筛选为「第三方」，本机可能只有系统应用。切换到其他分类或清空搜索词试试。
                  </div>
                </div>
              )}
            </div>
          ) : (
            <table class="table">
              <thead>
                <tr>
                  <th style={{ width: '32px' }}>
                    <input
                      type="checkbox"
                      checked={selected.size === filtered.length && filtered.length > 0}
                      onChange={toggleAll}
                      aria-label="全选"
                    />
                  </th>
                  <th>包名</th>
                  <th style={{ width: '88px' }}>类型</th>
                  <th style={{ width: '72px' }}>状态</th>
                  <th style={{ width: '150px' }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((entry) => {
                  const mark = marks.get(entry.name);
                  return (
                    <tr
                      key={entry.name}
                      data-selected={selected.has(entry.name)}
                      data-outcome={mark?.status}
                    >
                      <td>
                        <input
                          type="checkbox"
                          checked={selected.has(entry.name)}
                          onChange={() => toggle(entry.name)}
                          aria-label={`选择 ${entry.name}`}
                        />
                      </td>
                      <td class="table__mono">{entry.name}</td>
                      <td>
                        {entry.system ? (
                          <span class="tag tag--neutral">系统</span>
                        ) : (
                          <span class="tag tag--accent">第三方</span>
                        )}
                      </td>
                      <td>
                        {mark ? (
                          <>
                            <span
                              class={ROW_STATUS_TAG[mark.status]}
                              title={mark.message || ROW_STATUS_HINT[mark.status]}
                            >
                              {ROW_STATUS_LABEL[mark.status]}
                            </span>
                            {/*
                              * 原状态仍要显示：失败意味着「没改成」，用户得知道
                              * 它现在还是运行中还是已冻结，才知道下一步该做什么。
                              */}
                            <span class="apps__state-note">
                              {entry.disabled ? '已冻结' : '运行中'}
                            </span>
                          </>
                        ) : entry.disabled ? (
                          <span class="tag tag--warning">已冻结</span>
                        ) : (
                          <span class="tag tag--success">运行中</span>
                        )}
                      </td>
                      <td>
                        <div class="apps__row-actions">
                          {entry.disabled ? (
                            <button
                              type="button"
                              class="btn btn--ghost btn--sm"
                              disabled={busy !== null}
                              onClick={() => void act(entry.name, 'enable')}
                            >
                              启用
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                class="btn btn--ghost btn--sm"
                                disabled={busy !== null}
                                onClick={() => void act(entry.name, 'disable')}
                              >
                                冻结
                              </button>
                              <button
                                type="button"
                                class="btn btn--ghost btn--sm"
                                disabled={busy !== null}
                                onClick={() => void act(entry.name, 'forceStop')}
                              >
                                停止
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div class="apps__footer">
          共 {entries.length} 个应用，当前显示 {filtered.length} 个
        </div>
      </section>

      {tools.length > 0 && (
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
      )}
    </div>
  );
};
