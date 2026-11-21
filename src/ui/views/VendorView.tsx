/**
 * 品牌专区视图。
 *
 * 设计重点：让用户看懂「这一项是干什么的、停掉有什么后果」，
 * 而不是给他一个包名列表让他自己猜。
 *
 * 交互上做了一个刻意的取舍：不提供「全选停用」。
 * 一键全关听着省事，但清单里有「系统更新」这类停掉会影响安全的项，
 * 一个按钮把它们一起关掉，出问题后用户根本不知道是哪一步导致的。
 * 所以给的是「仅停用推荐项」—— 推荐项都是纯推广 / 统计类，
 * 停掉不影响任何实际功能。
 */

import { type FunctionComponent } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';

import type { BloatState } from '@/services/vendor.service';
import { vendorMeta, type Tool } from '@/tools/registry';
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
import { disableVendor, enableVendor } from '@/ui/state/mutations';

interface Props {
  tools: Tool[];
}

/** 行级标记的文案与样式统一放在 `state/batch-report`，两视图共用一份 */

export const VendorView: FunctionComponent<Props> = ({ tools }) => {
  const current = useSignal(services);
  const [items, setItems] = useState<BloatState[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Explanation | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  /** 当前批量的取消源，与 `AppsView` 同口径：操作级，不动连接 */
  const batchAbort = useRef<AbortController | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  /** 上一次操作里没成功的组件，与 `AppsView` 同一套行级标记 */
  const [marks, setMarks] = useState<Map<string, RowMark>>(() => new Map());
  /*
   * 「只看未成功」与 `AppsView` 同构。
   *
   * 这条开关是 T-021 给应用列表做的，品牌专区当时只接了行级染色 ——
   * 于是同一份标记在一边可筛、一边只能滚着找：清单 37 项分四组，
   * 失败 5 个也要把四个组从头滚到尾。
   */
  const [onlyFailed, setOnlyFailed] = useState(false);

  const meta = current ? vendorMeta(current.vendor) : null;

  const scan = async () => {
    if (!current || loading) return;
    setLoading(true);
    setError(null);
    try {
      const result = await current.vendorService.scan();
      setItems(result);
      // 默认不勾选任何项 —— 停用是变更操作，不该有默认选中
      setSelected(new Set());
      // 重新扫描等于重新对账，只保留仍在清单里的标记
      setMarks((prev) => {
        if (prev.size === 0) return prev;
        const alive = new Set(result.map((item) => item.package));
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
   * 与 `AppsView` 同一形态：连上之后再扫。
   * 空依赖版本在「先浏览、后连接」时会漏掉首次读取，清单永远空着。
   */
  useDeviceLoad(current !== null, scan);

  /*
   * 按标记筛一遍再分组。
   *
   * 顺序不能反：先分组再过滤会留下一堆空组 —— 屏幕上只剩四个标题和「0 项」，
   * 用户以为清单坏了。空组直接不渲染，这跟「筛完什么都没剩」是两件事。
   *
   * `filtering` 带上 `marks.size > 0`：清掉标记之后开关自己消失，
   * 若判据只看 `onlyFailed`，列表会空着且没有任何控件能切回来 —— 死胡同。
   */
  const filtering = onlyFailed && marks.size > 0;
  const visible = useMemo(() => {
    const keep = markPredicate(marks, filtering);
    return items.filter((item) => keep(item.package));
  }, [items, marks, filtering]);

  // 按分组归类，UI 上分栏展示
  const groups = useMemo(() => {
    const map = new Map<string, BloatState[]>();
    for (const item of visible) {
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return [...map.entries()];
  }, [visible]);

  const installed = items.filter((item) => item.installed);
  const disabledCount = items.filter((item) => item.disabled).length;

  const toggle = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const selectRecommended = () => {
    /*
     * 只在「看得见的那些」里选。
     *
     * 筛选开着时若仍按全量选，会把看不见的行也勾上 —— 随后「已选 N 个」
     * 与屏幕上能数出来的勾选框对不上数，用户没法核对即将停用的是哪些。
     * 不筛选时 `visible` 就是全量，行为与原来一致。
     */
    const targets = visible
      .filter((item) => item.installed && !item.disabled && item.recommended)
      .map((item) => item.package);
    setSelected(new Set(targets));
  };

  const apply = async (action: 'disable' | 'enable') => {
    if (!current || selected.size === 0 || busy) return;
    setBusy(true);
    const names = [...selected];
    // 每次批量一把新取消源 —— 复用已 aborted 的会立刻失败
    const controller = new AbortController();
    batchAbort.current = controller;
    const release = markBusy(`批量${action === 'enable' ? '恢复' : '停用'} ${names.length} 个组件`);
    try {
      /*
       * 走动作规格表而不是直调服务：停用系统组件是变更操作，
       * 与工具卡片里同一件事共用确认门与审计留底。
       * 上一版这里是裸调用 —— 勾选十几个组件点一下就全停了，没有一句确认。
       */
      const control = { signal: controller.signal };
      const outcome =
        action === 'enable'
          ? await enableVendor(current, names, control)
          : await disableVendor(current, names, control);
      if (outcome.status === 'cancelled') return;

      // 同 AppsView：交完整结果数组，失败项的名称与原文才有出口
      const normalized = outcome.value.map((item) => ({
        target: item.package,
        ok: item.ok,
        message: item.message,
        skipped: item.skipped,
        // 正在跑的那条被掐断：命令已发出，结果未知（与「未执行」分开）
        unknown: item.unknown,
      }));
      reportBatch(normalized, action === 'enable' ? '恢复' : '停用');
      // 失败与未执行落在行上，用户不必靠包名去清单里翻找
      setMarks((prev) => indexOutcomes(normalized, prev));
      setSelected(new Set());
      await scan();
    } catch (caught) {
      // 用户按了停止，不该弹红条 —— 结局由 reportBatch 说清
      if ((caught as Error)?.name === 'AbortError') return;
      const explained = explainError(caught);
      toast('error', explained.reason);
    } finally {
      if (batchAbort.current === controller) batchAbort.current = null;
      setBusy(false);
      release();
    }
  };

  /*
   * 未连接：品牌要探测才知道，这里不给假品牌名，只说明连接后按品牌显示。
   * 工具卡片照常渲染（ModuleView 在预览期不做品牌过滤，会把 5 个品牌的清单都给出），
   * 但这会让访客看到一堆重复标题的卡片，所以这里改为不展示卡片，
   * 只留一句说明 —— 品牌专区的价值完全依赖真实品牌，预览收益低于噪音。
   */
  if (!current) {
    return (
      <div class="stack">
        <NeedsDevice reason="品牌专区按设备品牌显示对应的可停用组件，需要先连接设备" />
        <div class="empty">
          <div>连接后会自动识别品牌，并在此列出该品牌的可停用系统组件</div>
          <div style={{ fontSize: '12px' }}>
            目前覆盖小米 / OPPO / vivo / 华为 / 三星五个品牌类别
          </div>
        </div>
      </div>
    );
  }

  return (
    <div class="stack">
      <div class="vendor-head">
        <div>
          <h2 class="vendor-head__title">{meta?.name ?? current.capabilities.brand}</h2>
          <p class="vendor-head__desc">
            {meta?.rom ?? '当前系统'} 独有的可停用组件。这些是系统内置的推广、统计与预装应用，
            停用后不会影响系统运行，随时可以恢复。
          </p>
        </div>
        <div class="vendor-head__stats">
          <div class="vendor-head__stat">
            <span class="vendor-head__num">{installed.length}</span>
            <span class="vendor-head__label">可停用</span>
          </div>
          <div class="vendor-head__stat">
            <span class="vendor-head__num">{disabledCount}</span>
            <span class="vendor-head__label">已停用</span>
          </div>
        </div>
      </div>

      {error && (
        <ErrorNotice
          explanation={error}
          title="扫描系统组件失败"
          onRetry={error.retry ? () => void scan() : undefined}
        />
      )}

      <MarksBar
        marked={marks.size}
        onlyMarked={filtering}
        total={items.length}
        onToggle={() => setOnlyFailed((prev) => !prev)}
        onClear={() => {
          setMarks(new Map());
          setOnlyFailed(false);
        }}
      />

      {selected.size > 0 && (
        <div class="vendor-bar">
          <span class="apps__batch-count">
            {busy ? `正在处理 ${selected.size} 个…` : `已选 ${selected.size} 个`}
          </span>
          <button
            type="button"
            class="btn btn--primary btn--sm"
            disabled={busy}
            onClick={() => void apply('disable')}
          >
            停用选中
          </button>
          <button
            type="button"
            class="btn btn--secondary btn--sm"
            disabled={busy}
            onClick={() => void apply('enable')}
          >
            恢复选中
          </button>
          {/* 停止：批量期间唯一的出口，与 AppsView 同口径 */}
          {busy && (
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
            disabled={busy}
            onClick={() => setSelected(new Set())}
          >
            取消
          </button>
        </div>
      )}

      {installed.length === 0 ? (
        <div class="empty">
          {loading ? (
            <>
              <span class="spinner" />
              <div>正在扫描系统组件…</div>
            </>
          ) : (
            <>
              <div>未在这台设备上找到清单内的组件</div>
              <div style={{ fontSize: '12px' }}>
                可能是系统版本较新已移除，或组件名与已知清单不一致
              </div>
            </>
          )}
        </div>
      ) : visible.length === 0 ? (
        /*
         * 只看未成功而结果为空：只可能是「标记所指的组件在重新扫描后已不在清单里」。
         * 这与「设备上根本没有这些组件」是两件事 —— 前者东西可能还在，只是对不上号，
         * 后者才是清单与环境不匹配。文案分开写，否则会把人往错的方向送。
         * 出口也必须有：开关就在上方那条标记条里，这里再说一遍怎么退出来。
         */
        <div class="empty">
          <div>当前筛选下没有标记的组件</div>
          <div style={{ fontSize: '12px', marginTop: '4px' }}>
            标记的 {marks.size} 个组件已不在本次扫描结果里，点上方「显示全部」查看完整清单。
          </div>
        </div>
      ) : (
        <>
          <div class="vendor-toolbar">
            <button type="button" class="btn btn--secondary btn--sm" onClick={selectRecommended}>
              选中推荐项
            </button>
            <button
              type="button"
              class="btn btn--ghost btn--sm"
              onClick={() => void scan()}
              disabled={loading}
            >
              重新扫描
            </button>
            <span class="vendor-toolbar__tip">
              「推荐」标记的是纯推广与数据统计组件，停用不影响任何功能
            </span>
          </div>

          {groups.map(([group, list]) => (
            <section key={group} class="card card--flush">
              <div class="vendor-group">
                <div class="vendor-group__header">
                  <h3 class="vendor-group__title">{group}</h3>
                  <span class="vendor-group__count">{list.length} 项</span>
                </div>
                <div class="vendor-list">
                  {list.map((item) => {
                    const mark = marks.get(item.package);
                    return (
                      <label
                        key={item.package}
                        class="vendor-item"
                        data-disabled={item.disabled}
                        data-missing={!item.installed}
                        data-outcome={mark?.status}
                      >
                        <input
                          type="checkbox"
                          disabled={!item.installed || item.disabled}
                          checked={selected.has(item.package)}
                          onChange={() => toggle(item.package)}
                        />
                        <div class="vendor-item__body">
                          <div class="vendor-item__title-row">
                            <span class="vendor-item__title">{item.label}</span>
                            {item.recommended && (
                              <span class="tag tag--accent">推荐</span>
                            )}
                            {item.disabled && (
                              <span class="tag tag--warning">已停用</span>
                            )}
                            {!item.installed && (
                              <span class="tag tag--neutral">未安装</span>
                            )}
                            {/*
                              * 未成功标记放在最后：前面三个是「设备现状」，
                              * 这一个说的是「上一次操作的结果」，语义不同层，
                              * 排在一起会让人以为停用失败等于状态未知。
                              */}
                            {mark && (
                              <span
                                class={ROW_STATUS_TAG[mark.status]}
                                title={mark.message || ROW_STATUS_HINT[mark.status]}
                              >
                                {ROW_STATUS_LABEL[mark.status]}
                              </span>
                            )}
                          </div>
                          <div class="vendor-item__package">{item.package}</div>
                          {item.impact && (
                            <div class="vendor-item__impact">影响：{item.impact}</div>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            </section>
          ))}
        </>
      )}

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
