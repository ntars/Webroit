/**
 * ADB 终端视图：真正的交互式 shell 会话。
 *
 * 与底部的命令回显面板不同，这里是可以连续输入、带上下文的会话——
 * 环境变量、工作目录、管道都会保留。所以必须用伪终端（pty），
 * 而不是逐条 exec。
 *
 * 输入处理要点：
 * - 单独输入 `cd xxx` 不能走 pty（cd 只影响当前 shell 进程，
 *   pty 里执行完就退出，目录不会变）。这里的做法是识别 cd 并
 *   在本地维护一个虚拟工作目录，后续命令前置 `cd <dir> &&`。
 * - `clear` 在 pty 里发 Ctrl+L 无效（pty 不是真终端模拟器），
 *   直接清屏更符合预期。
 *
 * 为什么每条命令都经 `runScoped()`：
 * 终端是这个工具里唯一「什么命令都能跑」的地方，而用户在这里最常敲的
 * 恰恰是 `logcat`、`top`、`dumpsys gfxinfo` 这类**永不自己结束**的命令。
 * 早期实现是裸 `await shell.text(...)`，唯一的取消源是拔线触发的连接级
 * `shell.abort()` —— 链路活着、命令不返回时它一点用都没有。结果是
 * `busy` 恒真：输入框、三个快捷命令、「执行」按钮全部 `disabled`，
 * 屏幕上只剩「清空」能点，而清空不解决任何问题。用户只能刷新，
 * 代价是丢掉本次会话的工作目录、命令历史与全部输出 ——
 * 那些恰恰是排查时要用的现场。
 */

import { type FunctionComponent } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { services } from '@/ui/state/app-state';
import { markBusy } from '@/ui/state/busy';
import { useSignal } from '@/ui/state/signal';
import {
  appendLine,
  pushHistory,
  replaceLines,
  sessionStore,
  setCwd,
  type SessionLine,
} from '@/ui/state/terminal-session';
import { explainError } from '@/core/error-copy';
import { NeedsDevice } from '@/ui/components/NeedsDevice';

/**
 * 快捷命令。
 *
 * 常驻在终端顶栏而不是藏进帮助文本里 ——
 * 用户把 DPI 改坏、界面点不动时，这一条是最后的自救手段，
 * 它必须在任何会话里都一眼可见、一次点击就能执行。
 */
const QUICK_COMMANDS: { label: string; command: string; hint: string }[] = [
  {
    label: '还原显示',
    command: 'wm size reset; wm density reset',
    hint: '把分辨率与屏幕密度拉回物理值，界面错位时用',
  },
  {
    label: '当前显示',
    command: 'wm size; wm density',
    hint: '查看物理值与当前覆盖值',
  },
  {
    label: '字体复位',
    command: 'settings put system font_scale 1.0',
    hint: '字体被放大到无法操作时恢复默认',
  },
];

export const TerminalView: FunctionComponent = () => {
  const current = useSignal(services);
  /*
   * 会话三件套（输出 / 工作目录 / 命令历史）从状态层取，不住在这里。
   *
   * 原实现是三个 `useState`，而 `ModuleView` 用 `switch` 换组件 ——
   * 切走分区即卸载整棵子树，三者一起归零。实测（375px 真浏览器）：
   * 敲两条命令、`cd /data`、切到应用管理再切回来 ——
   * 输出 4 行变 1 行、路径 `/data` 变 `/sdcard`、↑ 翻出的输入框是空的。
   * 而 README 把这个分区写成「带工作目录、命令历史」，复选框清理那一步
   * 恰恰要靠回去看刚才的输出。
   */
  const sessionState = useSignal(sessionStore());
  const lines = sessionState.lines;
  const cwd = sessionState.cwd;
  const history = sessionState.history;
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const bodyRef = useRef<HTMLDivElement>(null);

  /**
   * 当前在跑的那一条命令的取消源。
   *
   * 与连接级 `shell.abort()` 严格分开：那个一响整条连接就废了（拔线才该用），
   * 用户只想停掉眼前这一条 —— `runScoped()` 接收的正是这种操作级信号。
   */
  const abortRef = useRef<AbortController | null>(null);

  /** 停掉当前命令。没有在跑的就什么都不做 */
  const stop = () => {
    abortRef.current?.abort(new Error('用户已取消'));
  };

  /** 把一段操作包进操作级作用域，并登记可中止句柄 */
  const runScoped = async <T,>(work: () => Promise<T>): Promise<T> => {
    const active = current;
    if (!active) throw new Error('设备未连接');
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      return await active.shell.runScoped(controller.signal, work);
    } finally {
      // 只清自己那一把，避免把后一条命令的句柄抹掉
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  // 新输出出现时滚到底
  useEffect(() => {
    const element = bodyRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [lines.length]);

  const append = (kind: SessionLine['kind'], text: string) => {
    appendLine(kind, text);
  };

  /** 执行一条命令（未经 trim 的原始输入） */
  const exec = async (raw: string) => {
    if (!current || busy || !raw) return;

    append('command', `${cwd} $ ${raw}`);

    // 本地命令优先处理
    if (raw === 'clear') {
      replaceLines([]);
      return;
    }
    if (raw === 'help') {
      append(
        'info',
        [
          '可用命令：',
          '  clear            清空当前输出',
          '  cd <目录>        切换工作目录（仅影响本会话）',
          '  pwd              显示当前工作目录',
          '  其他命令          直接交给设备的 sh 执行',
        ].join('\n'),
      );
      return;
    }
    if (raw === 'pwd') {
      append('output', cwd);
      return;
    }

    // cd 特殊处理：pty 里执行 cd 不会保留状态，需在本地维护
    const cdMatch = raw.match(/^cd\s+(.+)$/);
    if (cdMatch) {
      const target = cdMatch[1].trim();
      const resolved = target.startsWith('/')
        ? target
        : `${cwd.replace(/\/$/, '')}/${target}`;
      setBusy(true);
      // 终端里跑的命令常常永不自己结束（logcat / top），关页时更该问一句
      const releaseCd = markBusy(`终端：${target}`);
      try {
        // 验证目标目录存在，不存在则报错且不改变 cwd
        const check = await runScoped(() =>
          current.shell.text(`[ -d ${JSON.stringify(resolved)} ] && echo ok || echo no`, {
            log: false,
            allowFailure: true,
          }),
        );
        if (check.trim() === 'ok') {
          setCwd(resolved.replace(/\/+/g, '/'));
        } else {          append('error', `目录不存在：${resolved}`);
        }
      } catch (caught) {
        // cd 也要能被停：同一条命令通路，不该有第二个洞
        const explained = explainError(caught);
        append('error', explained.raw || explained.reason);
        append('info', `原因：${explained.reason} 下一步：${explained.next}`);
      } finally {
        setBusy(false);
        releaseCd();
      }
      return;
    }

    setBusy(true);
    /*
     * 终端命令一律登记为在途操作。
     *
     * 这一处尤其要紧：全站最长的等待都发生在终端里 —— `logcat`、`top`、
     * `dumpsys gfxinfo` 这类命令永不自己结束，而要看的输出恰恰要等它跑一会。
     * 用户盯着滚动的日志，手指碰到刷新，回来时输出全空。
     */
    const releaseExec = markBusy(`终端：${raw}`);
    try {
      // 每条命令都显式带上工作目录，保证相对路径行为符合直觉
      const command = cwd === '/' ? raw : `cd ${JSON.stringify(cwd)} 2>/dev/null; ${raw}`;
      const result = await runScoped(() =>
        current.shell.text(command, { log: false, allowFailure: true }),
      );
      if (result.trim()) append('output', result.trimEnd());
      else append('info', '（无输出）');
    } catch (caught) {
      /*
       * 终端里的报错要「就地可读」：用户盯着这个面板敲命令，
       * 弹到右上角的 toast 会让他视线离开输出。所以两行都写进会话记录：
       * 一行原文（他熟悉这个形式），一行是翻译后的原因与出口。
       */
      const explained = explainError(caught);
      append('error', explained.raw || explained.reason);
      append('info', `原因：${explained.reason} 下一步：${explained.next}`);
    } finally {
      setBusy(false);
      releaseExec();
    }
  };

  const run = async () => {
    const raw = input.trim();
    if (!raw) return;
    setInput('');
    pushHistory(raw);
    setHistoryIndex(-1);
    await exec(raw);
  };

  /** 上下键翻历史命令 */
  const onKeyDown = (event: KeyboardEvent) => {
    // 卡住时 Esc 是键盘用户的唯一出口：输入框此刻是 disabled，收不到键，
    // 所以这条分支实际由外层容器兜（见下方 onKeyDown 兜底），这里保留以防未来放开输入框
    if (event.key === 'Escape' && busy) {
      event.preventDefault();
      stop();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void run();
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (history.length === 0) return;
      const next = historyIndex < 0 ? history.length - 1 : Math.max(0, historyIndex - 1);
      setHistoryIndex(next);
      setInput(history[next]);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (historyIndex < 0) return;
      const next = historyIndex + 1;
      if (next >= history.length) {
        setHistoryIndex(-1);
        setInput('');
      } else {
        setHistoryIndex(next);
        setInput(history[next]);
      }
    }
  };

  /**
   * 挂一个全局 Esc 监听。
   *
   * 卡住时输入框是 `disabled` 的，焦点不在任何输入元素上，按键事件到不了
   * 组件的 `onKeyDown`。键盘用户此刻需要一个出口 —— 鼠标能点停止键，
   * 键盘至少得能按 Esc，否则又是「界面上有个东西，但你用不到」。
   */
  useEffect(() => {
    if (!busy) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      stop();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [busy]);

  // 未连接：终端必须真机才能跑，直接给连接入口比给一个输入框更诚实
  if (!current) {
    return (
      <div class="terminal-view">
        <NeedsDevice reason="ADB 终端需要先连接设备才能执行命令" />
        <div class="empty">
          <div>连接后可以直接输入 shell 命令，工作目录与命令历史在本次连接内保留</div>
          <div style={{ fontSize: '12px' }}>上方三个快捷命令可随时把显示参数拉回物理值</div>
        </div>
      </div>
    );
  }

  return (
    <div class="terminal-view">
      <div class="terminal-view__bar">
        <span class="terminal-view__path" title="当前工作目录">{cwd}</span>
        <div class="terminal-view__quick">
          {QUICK_COMMANDS.map((item) => (
            <button
              key={item.label}
              type="button"
              class="btn btn--ghost btn--sm"
              title={item.hint}
              disabled={busy}
              onClick={() => void exec(item.command)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {/*
          * 停止键只在有命令在跑时出现。
          *
          * 常驻会让顶栏多一个平时无意义的按钮（这个界面刻意保持安静）；
          * 但它必须在 busy 的第一帧就出现 —— 用户此刻最需要的就是它。
          * 用 `btn--danger` 而不只是 ghost：这个按钮做的事是「打断」，
          * 与旁边三个「执行」性质的按钮必须一眼分得开。
          */}
        {busy && (
          <button
            type="button"
            class="btn btn--danger btn--sm terminal-view__stop"
            title="停掉正在跑的命令（也可以按 Esc）"
            onClick={stop}
          >
            停止
          </button>
        )}
        <button
          type="button"
          class="btn btn--ghost btn--sm"
          onClick={() => replaceLines([])}
        >
          清空
        </button>
      </div>

      <div class="terminal-view__body" ref={bodyRef}>
        {lines.map((line) => (
          <div key={line.id} class={`tv-line tv-line--${line.kind}`}>
            {line.text}
          </div>
        ))}
        {busy && (
          <div class="tv-line tv-line--info">
            <span class="spinner" /> 执行中…
          </div>
        )}
      </div>

      <div class="terminal-view__input">
        <span class="terminal-view__prompt">$</span>
        <input
          class="terminal-view__field"
          value={input}
          placeholder="输入命令，回车执行；↑↓ 翻历史"
          disabled={busy}
          onInput={(event) => setInput((event.target as HTMLInputElement).value)}
          onKeyDown={(event) => onKeyDown(event as unknown as KeyboardEvent)}
        />
        <button
          type="button"
          class="btn btn--primary btn--sm"
          onClick={() => void run()}
          disabled={busy || !input.trim()}
        >
          执行
        </button>
      </div>
    </div>
  );
};
