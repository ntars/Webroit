/**
 * 工具卡片：一个工具的自助式执行单元。
 *
 * 它负责把 ParamSchema 渲染成表单、处理风险确认、调 run()、展示结果。
 * 高风险工具会要求输入确认词 —— 不是走形式的「确定吗」，
 * 而是要求手打指定文字，避免误点。
 *
 * 未连接时的行为（v0.1 起）：
 * 卡片照常展开、参数照常填写、风险标签照常显示 —— 用户可以先看清
 * 这个工具做什么再决定是否插线。只有「执行」这一步被拦下，
 * 拦住的位置就地给出连接入口，而不是把整屏换成连接引导。
 */

import { type FunctionComponent } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { Tool, ToolResult } from '@/tools/registry';
import { RISK_LABEL, shouldAudit } from '@/tools/registry';
import { capabilitiesFor } from '@/core/preview';
import { audited } from '@/core/audit';
import { explainError, type Explanation } from '@/core/error-copy';
import { preferences, services, toast } from '@/ui/state/app-state';
import { markBusy } from '@/ui/state/busy';
import { useSignal } from '@/ui/state/signal';
import { useConnect } from '@/ui/hooks/use-connect';
import { ResultView } from '@/ui/components/ResultView';
import { ErrorNotice } from '@/ui/components/ErrorNotice';
import { CONFIRM_WORD, gateFor } from '@/ui/state/confirm';

interface Props {
  tool: Tool;
  expanded: boolean;
  onToggle: () => void;
}

export const ToolCard: FunctionComponent<Props> = ({ tool, expanded, onToggle }) => {
  const current = useSignal(services);
  const prefs = useSignal(preferences);
  const { connect, busy: connecting, message: connectMessage, supported } = useConnect();
  const [values, setValues] = useState<Record<string, unknown>>(() => {
    const initial: Record<string, unknown> = {};
    for (const param of tool.params) {
      if (param.defaultValue !== undefined) initial[param.key] = param.defaultValue;
    }
    return initial;
  });
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ToolResult | null>(null);
  const [error, setError] = useState<Explanation | null>(null);
  const [confirmWord, setConfirmWord] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  // 切换展开时清掉上一轮结果，避免串味
  useEffect(() => {
    if (!expanded) {
      setResult(null);
      setError(null);
      setConfirmWord('');
    }
  }, [expanded]);

  /*
   * 未连接也照常渲染 —— 可用性判断用预览画像，卡片不会因为没连接而消失或置灰。
   * 真正的拦截发生在 execute()：拿不到 services 就转去连接，而不是静默返回。
   */
  const connected = current !== null;
  const view = capabilitiesFor(current?.capabilities ?? null);
  const availability = tool.available(view);
  const unsupported = availability !== true;
  const reason = typeof availability === 'string' ? availability : null;

  /*
   * 确认门槛。
   *
   * 判定与 view 层的批量入口共用 `gateFor()` —— 两边各写一遍的结果
   * 已经出现过：这里要求手打「确认」才卸应用，应用列表的「批量卸载」
   * 点一下就执行。阈值只能有一处。
   *
   * 风险 3 级不受 `confirmDangerous` 开关影响：卸载应用、清数据、进 EDL
   * 这类操作没有撤销路径，一次误点就要重刷机，这个门槛不能由偏好开关决定。
   */
  const gate = gateFor(tool.risk, prefs.confirmDangerous);
  const needsConfirm = gate.needsConfirm;
  const needsWord = gate.needsWord;
  const confirmOk = !needsWord || confirmWord.trim() === CONFIRM_WORD;

  const execute = async () => {
    if (running || connecting) return;

    /*
     * 未连接时：先连，连上就直接接着执行用户刚才点的这一次。
     *
     * 这里必须从 services.value 重新读，不能用组件闭包里的 current ——
     * 闭包里的 current 是本次渲染时的快照，connect() 成功之后它还是 null，
     * 拿它判断会让用户「明明连上了却还要再点一次」。
     * 信号本身是最新值的唯一可靠来源。
     */
    let active = services.value;
    if (!active) {
      const connectedOk = await connect();
      if (!connectedOk) return;
      active = services.value;
      if (!active) return;
    }
    const ctx = active;

    setRunning(true);
    setError(null);
    setResult(null);

    /*
     * 登记为「在途操作」，关页时要问一句。
     *
     * 放在 `setRunning(true)` 旁边而不是外面：两者表达的是同一件事 ——
     * 一次执行开始了。区别是 `running` 只管这一张卡片（决定按钮转不转圈），
     * `markBusy()` 管全站（决定关页时拦不拦）。
     *
     * 释放方在下面的 `finally` 里，与 `setRunning(false)` 配对。
     * 任何异常路径（命令失败、用户中止、断线）都会经过那个 `finally`，
     * 所以计数不会泄漏 —— 泄漏一次，之后每次关页都白问一句。
     */
    const release = markBusy(tool.title);

    const controller = new AbortController();
    abortRef.current = controller;

    /*
     * 用 `runScoped()` 包住整次执行，而不是把 signal 只喂给 `tool.run()`。
     *
     * 26 个工具里只有 2 个（文件安装 / 传输）真的把 `signal` 往下传，
     * 其余 24 个写的是 `run({ input })` —— 它们直接
     * `requireServices().apps.disable(...)`，命令走 `shell()` 出口。
     * 只把 signal 交给 `tool.run()` 的话，那 24 个工具根本收不到，
     * 界面上点「中止」按钮转圈会停、底层命令照跑直到 USB 超时。
     *
     * `runScoped()` 在出口登记一次，作用域内发出的所有命令自动组合这个信号，
     * 于是「中止」对全部 26 个工具都成立，不需要逐个补参数。
     */
    const invoke = () =>
      ctx.shell.runScoped(controller.signal, () =>
        tool.run({
          shell: ctx.shell,
          capabilities: ctx.capabilities,
          input: values,
          signal: controller.signal,
        }),
      );

    try {
      /*
       * 变更型操作写审计。
       *
       * 判据走 `shouldAudit()`，不是字面量 `risk >= 2`。这一处曾经写死 2，
       * 于是「可逆」这一档（改字体、藏状态栏图标、沉浸模式、修 WiFi、
       * 还原电池、传文件）一次记录都不留 —— 它们不弹确认框是真的，
       * 但状态确实被改了。事后想知道「谁把状态栏弄成这样」，
       * 操作记录是唯一的线索。
       *
       * 只读仍然不记：读分辨率、列应用一次会话几十遍，记下来只会把
       * 真正的变更淹掉。
       */
      let outcome: ToolResult;
      if (shouldAudit(tool.risk)) {
        // 记下执行前的命令水位，事后按序号切出本次执行的命令
        const mark = ctx.shell.commandMark();
        outcome = await audited(
          {
            module: tool.module,
            action: tool.id,
            label: tool.title,
            serial: ctx.shell.driver?.serial,
            commands: () => ctx.shell.commandsSince(mark),
          },
          invoke,
        );
      } else {
        outcome = await invoke();
      }

      setResult(outcome);
      toast('success', outcome.summary);
    } catch (caught) {
      /*
       * 失败要分两层说：界面上给完整的「原因 + 出口」，toast 只说原因。
       * toast 只有一行、几秒后消失，塞不进下一步动作 ——
       * 所以它负责把人叫住，详细出口由下方的 ErrorNotice 承载。
       */
      const explained = explainError(caught);
      setError(explained);
      toast('error', explained.reason);
    } finally {
      setRunning(false);
      abortRef.current = null;
      release();
    }
  };

  const setValue = (key: string, value: unknown) => {
    setValues((prev) => ({ ...prev, [key]: value }));
  };

  return (
    /*
     * `data-tool-id` 不是样式钩子，是给分区探针的锚点。
     * 十一个 `scripts/probe-*.mjs` 要断言「注册表里的某个工具真的渲染成卡片」，
     * 而卡片上原先只有中文标题 —— 拿标题匹配，改一次文案就静默失配，
     * 失配的表现是「探针找不到卡片」，看上去像渲染坏了。
     */
    <article class="tool" data-tool-id={tool.id} data-expanded={expanded} data-disabled={unsupported} data-preview={!connected}>
      {/* 设备侧不支持时才锁住展开；未连接不影响展开，用户可以先看参数与风险 */}
      <button type="button" class="tool__head" onClick={onToggle} disabled={unsupported}>
        <div class="tool__head-main">
          <div class="tool__title-row">
            <h3 class="tool__title">{tool.title}</h3>
            <span class="risk" data-level={tool.risk}>
              {RISK_LABEL[tool.risk]}
            </span>
          </div>
          <p class="tool__desc">{reason ?? tool.description}</p>
        </div>
        <span class="tool__chevron" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M9 6l6 6-6 6" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
      </button>

      {expanded && !unsupported && (
        <div class="tool__body">
          {tool.params.length > 0 && (
            <div class="tool__form">
              {tool.params.map((param) => (
                <ParamField
                  key={param.key}
                  param={param}
                  value={values[param.key]}
                  onChange={(value) => setValue(param.key, value)}
                />
              ))}
            </div>
          )}

          {needsConfirm && (
            <div class="confirm">
              <div class="confirm__text">
                {needsWord
                  ? `这是高风险操作，执行后可能无法自动回退。请输入「${CONFIRM_WORD}」以继续。`
                  : '该操作会改变设备状态，请确认无误后执行。'}
              </div>
              {needsWord && (
                <input
                  class="input input--mono confirm__input"
                  value={confirmWord}
                  placeholder={`输入 ${CONFIRM_WORD}`}
                  onInput={(event) => setConfirmWord((event.target as HTMLInputElement).value)}
                />
              )}
            </div>
          )}

          <div class="tool__actions">
            <button
              type="button"
              class="btn btn--primary"
              disabled={running || connecting || (needsConfirm && !confirmOk) || (!connected && !supported)}
              onClick={() => void execute()}
            >
              {connecting ? (
                <>
                  <span class="spinner" />
                  {connectMessage || '连接中…'}
                </>
              ) : running ? (
                <>
                  <span class="spinner" />
                  执行中…
                </>
              ) : connected ? (
                '执行'
              ) : (
                '连接设备后执行'
              )}
            </button>
            {running && (
              <button
                type="button"
                class="btn btn--secondary"
                onClick={() => abortRef.current?.abort(new Error('用户已取消'))}
              >
                中止
              </button>
            )}
            {!connected && supported && !connecting && (
              <span class="tool__action-note">参数可以照常填写，连接后立即沿用</span>
            )}
          </div>

          {!connected && !supported && (
            <div class="notice notice--danger">
              <strong>当前浏览器不支持 WebUSB</strong>
              <p>请改用 Chrome 或 Edge 桌面版，并通过 https 或 localhost 打开本页面。</p>
            </div>
          )}

          {error && !running && (
            <ErrorNotice
              explanation={error}
              onRetry={error.retry && confirmOk ? () => void execute() : undefined}
            />
          )}

          {result && <ResultView result={result} />}
        </div>
      )}
    </article>
  );
};

/* ─────────────────────── 参数渲染 ─────────────────────── */

interface ParamFieldProps {
  param: Tool['params'][number];
  value: unknown;
  onChange: (value: unknown) => void;
}

const ParamField: FunctionComponent<ParamFieldProps> = ({ param, value, onChange }) => {
  const id = `param-${param.key}`;

  if (param.type === 'boolean') {
    return (
      <label class="checkbox">
        <input
          type="checkbox"
          checked={Boolean(value)}
          onChange={(event) => onChange((event.target as HTMLInputElement).checked)}
        />
        <span class="checkbox__text">
          {param.label}
          {param.hint && <span class="field__hint"> — {param.hint}</span>}
        </span>
      </label>
    );
  }

  if (param.type === 'select') {
    return (
      <div class="field">
        <label class="field__label" for={id}>{param.label}</label>
        <select
          id={id}
          class="select"
          value={String(value ?? param.defaultValue ?? '')}
          onChange={(event) => onChange((event.target as HTMLSelectElement).value)}
        >
          {param.options?.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
        {param.hint && <span class="field__hint">{param.hint}</span>}
      </div>
    );
  }

  if (param.type === 'textarea') {
    return (
      <div class="field">
        <label class="field__label" for={id}>{param.label}</label>
        <textarea
          id={id}
          class="input input--mono"
          placeholder={param.placeholder}
          value={String(value ?? '')}
          onInput={(event) => onChange((event.target as HTMLTextAreaElement).value)}
        />
        {param.hint && <span class="field__hint">{param.hint}</span>}
      </div>
    );
  }

  if (param.type === 'file') {
    return (
      <div class="field">
        <label class="field__label" for={id}>{param.label}</label>
        <input
          id={id}
          type="file"
          class="input"
          multiple
          onChange={(event) => {
            const input = event.target as HTMLInputElement;
            const files = input.files ? [...input.files] : [];
            onChange(files.length > 1 ? files : files[0]);
          }}
        />
        {param.hint && <span class="field__hint">{param.hint}</span>}
      </div>
    );
  }

  if (param.type === 'number') {
    return (
      <div class="field">
        <label class="field__label" for={id}>{param.label}</label>
        <input
          id={id}
          type="number"
          class="input"
          min={param.min}
          max={param.max}
          step={param.step}
          placeholder={param.placeholder}
          value={value === undefined ? '' : String(value)}
          onInput={(event) => {
            const raw = (event.target as HTMLInputElement).value;
            onChange(raw === '' ? undefined : Number(raw));
          }}
        />
        {param.hint && <span class="field__hint">{param.hint}</span>}
      </div>
    );
  }

  return (
    <div class="field">
      <label class="field__label" for={id}>{param.label}</label>
      <input
        id={id}
        type="text"
        class="input"
        placeholder={param.placeholder}
        value={String(value ?? '')}
        onInput={(event) => onChange((event.target as HTMLInputElement).value)}
      />
      {param.hint && <span class="field__hint">{param.hint}</span>}
    </div>
  );
};
