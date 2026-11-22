/**
 * 应用外壳：侧边栏 + 主区域 + 终端抽屉。
 *
 * 布局用 CSS Grid 而非 flex，因为三块区域的高度关系需要明确约束：
 * 主区域可滚动，侧边栏与终端固定。grid 的 1fr 比 flex 的 flex: 1
 * 更不容易在内容溢出时把侧边栏挤变形。
 */

import { type FunctionComponent } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { type ModuleId, visibleModules } from '@/tools/registry';
import { PREVIEW_CAPABILITIES } from '@/core/preview';
import {
  activeModule,
  adoptModuleFromUrl,
  clearTerminal,
  closeConnection,
  disconnectReason,
  pendingUpdate,
  phase,
  preferences,
  session,
  sidebarOpen,
  switchModule,
  terminalLines,
  updatePreferences,
} from '@/ui/state/app-state';
import { route, routeOf, syncRoute } from '@/ui/routing/route';
import { useSignal } from '@/ui/state/signal';
import { nextThemeOnToggle, renderedTheme } from '@/ui/theme/apply';
import { Terminal } from '@/ui/components/Terminal';
import { InstallButton, UpdateBanner } from '@/ui/components/PwaPrompt';
import { useConnect } from '@/ui/hooks/use-connect';
import { ModuleView } from '@/ui/views/ModuleView';
import { ConnectPanel } from '@/ui/views/ConnectPanel';
import { EmergencyReset } from '@/ui/views/EmergencyReset';
import { BrandBadge } from '@/ui/components/BrandBadge';
import { ToastHost } from '@/ui/components/ToastHost';
import { SettingsSheet } from '@/ui/components/SettingsSheet';
import { ProgressStrip } from '@/ui/components/ProgressStrip';
import { ErrorBoundary } from '@/ui/components/ErrorBoundary';
import { ConfirmSheet } from '@/ui/components/ConfirmSheet';
import { useFocusTrap } from '@/ui/hooks/use-focus-trap';
import { useScrollHint } from '@/ui/hooks/use-scroll-hint';
import { useUnsavedGuard } from '@/ui/hooks/use-unsaved-guard';
import { busyHint, isBusy } from '@/ui/state/busy';
import { askConfirm } from '@/ui/state/confirm';

/** SVG 图标 */
function Icon({ path, size = 16 }: { path: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

/**
 * 未连接时的顶部提示条。
 *
 * 为什么是「条」而不是「整屏」：用户来这个站点的第一诉求是看清它能做什么，
 * 而不是先被要求插线。整屏连接引导适合做落地页首屏，但会让访客在
 * 看到任何功能之前就流失。所以判断放在这里 —— 浏览随便，执行再说。
 *
 * 三种未连接状态要分开说，因为用户该做的事完全不同：
 * - 从未连接      → 告诉他浏览不受限，随时可连
 * - 浏览器不支持  → 换浏览器，连按钮都不该给
 * - 连接被中断    → 必须先说清「刚才断过」，再让他重连
 */
const ConnectStrip: FunctionComponent<{
  supported: boolean;
  busy: boolean;
  message: string;
  /** 上一次连接是否意外中断 */
  lost: boolean;
  onConnect: () => void;
  onShowGuide: () => void;
}> = ({ supported, busy, message, lost, onConnect, onShowGuide }) => (
  <div class="connect-strip" data-warn={!supported} data-lost={lost}>
    <div class="connect-strip__text">
      {!supported ? (
        <>
          <strong>当前浏览器不支持 WebUSB</strong>
          <span>请改用 Chrome 或 Edge 桌面版，并通过 https 或 localhost 打开。</span>
        </>
      ) : lost ? (
        <>
          <strong>与设备的连接已中断</strong>
          <span>数据线可能松了，或设备重启过。重新插拔后点「重新连接」；中断时未完成的操作请复查结果。</span>
        </>
      ) : (
        <>
          <strong>当前未连接设备</strong>
          <span>功能与参数都可以先看，执行操作时会提示连接。</span>
        </>
      )}
    </div>
    <div class="connect-strip__actions">
      <button type="button" class="btn btn--ghost btn--sm" onClick={onShowGuide}>
        连接步骤
      </button>
      <button
        type="button"
        class="btn btn--primary btn--sm"
        disabled={!supported || busy}
        onClick={onConnect}
      >
        {busy ? (
          <>
            <span class="spinner" />
            {message || '连接中…'}
          </>
        ) : lost ? (
          '重新连接'
        ) : (
          '连接设备'
        )}
      </button>
    </div>
  </div>
);

/**
 * 连接步骤弹层。
 *
 * 单独抽成组件而不是写在 App 的 JSX 里，唯一原因是焦点陷阱是个 hook ——
 * hook 不能无条件调用，而 `guide` 是条件渲染。抽出来之后这个弹层的生命周期
 * 就是「挂载即打开、卸载即关闭」，焦点陷阱的装卸时机天然对齐。
 *
 * 三种退出方式与偏好面板、确认弹层统一：关闭按钮、点遮罩、按 Esc。
 * 之前这里少了 Esc 一条 —— 同一个界面上的三个浮层有三种退出规则，
 * 用户没法形成肌肉记忆。
 */
const ConnectGuide: FunctionComponent<{ onClose: () => void; onConnected: () => void }> = ({
  onClose,
  onConnected,
}) => {
  const sheetRef = useRef<HTMLDivElement>(null);
  useFocusTrap(sheetRef);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      class="guide-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="连接步骤"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div class="guide-sheet" ref={sheetRef}>
        <button
          type="button"
          class="btn btn--ghost btn--sm guide-sheet__close"
          onClick={onClose}
          aria-label="关闭"
        >
          关闭
        </button>
        <ConnectPanel onConnected={onConnected} />
      </div>
    </div>
  );
};

export const App: FunctionComponent = () => {
  const currentModule = useSignal(activeModule);
  const currentPhase = useSignal(phase);
  const currentSession = useSignal(session);
  const prefs = useSignal(preferences);
  /*
   * 屏幕上实际是什么颜色 —— 与 `prefs.theme` 不是一回事。
   *
   * 偏好是 `'auto'` 时，屏幕上是深是浅取决于系统；主题按钮要做的
   * 「点一下翻转」必须按屏幕上的颜色算，不能按偏好字面值算。
   * 订阅而不是现算：系统配色变化时 CSS 立刻跟着变，按钮也得跟着重渲染。
   */
  const theme = useSignal(renderedTheme);
  const lines = useSignal(terminalLines);
  const sidebarVisible = useSignal(sidebarOpen);
  const updateHandler = useSignal(pendingUpdate);
  const lostReason = useSignal(disconnectReason);
  const terminalRef = useRef<HTMLDivElement>(null);
  const currentRoute = useSignal(route);
  const emergency = currentRoute === 'emergency';
  const [guide, setGuide] = useState(false);
  const [settings, setSettings] = useState(false);
  const { connect, busy: connecting, message: connectMessage, supported } = useConnect();

  /*
   * 离开守卫：有操作在跑时，关页 / 刷新让浏览器拦一句。
   *
   * 为什么放在外壳而不是各视图：`beforeunload` 是全局事件，视图里挂一遍
   * 就意味着「切走那个分区就失去保护」—— 而用户恰恰常在切分区之后关页。
   * 忙态由 `busy` 信号统一记录，这里只负责把它接到浏览器那一侧。
   */
  useUnsavedGuard();

  /*
   * 主动断开也要问一句。
   *
   * 与刷新同一个道理：断开之后 USB 会话就没了，在途的命令全部落空。
   * 上一版这个按钮是裸调用 —— 传文件传到一半，点侧边栏「断开连接」，
   * 一句话不问，进度条直接消失。
   */
  const disconnect = async () => {
    if (!currentSession) return;
    if (isBusy()) {
      const ok = await askConfirm({
        title: '现在断开连接会中断正在执行的操作',
        reason: `${busyHint()}。断开后需要重新插线授权，未完成的命令不会继续。`,
        confirmLabel: '仍要断开',
      });
      if (!ok) return;
    }
    // 主动断开：先清状态再关连接，断线监听据此不弹「意外中断」
    closeConnection();
    void currentSession.close().catch(() => {});
  };

  /*
   * 地址变化要能切换页面 —— 分两种变化，处理方式不同。
   *
   * 1. **分区 hash**（`#/apps` → `#/files`）：界面跟着地址走，
   *    但不回写地址。用户按后退键时浏览器已经改好了地址，再 push 一遍
   *    会让历史越堆越多，后退键永远退不完。
   * 2. **应急页入口**（`#/reset-display`、`?reset-display`）：整页换渲染，
   *    这时地址是「用户手打的」，不需要跟分区对齐。
   *
   * 两种事件都要监听：hash 变化给 hashchange，`history.pushState` /
   * `replaceState`（点导航、退出应急页）只给 popstate。少听一个就有一种
   * 路径点完没反应 —— 而应急页正是「别的路都走不通」时用的。
   */
  useEffect(() => {
    const sync = () => {
      const nowEmergency = routeOf(location.hash, location.search) === 'emergency';
      syncRoute();
      /* 应急页优先：那一页不读分区，也不该把分区写进它的地址 */
      if (!nowEmergency) adoptModuleFromUrl();
    };
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);

  /*
   * ── 抽屉的两个退出口 ──
   *
   * 窄屏下侧边栏是 position:fixed 的抽屉，展开后正好盖住汉堡按钮本身。
   * 上一版只留了「点导航项跳分区」这一条路 —— 那等于强迫用户换分区才能退出；
   * 想留在当前分区继续看的人会被永久困住。所以补两条不改变意图的出口：
   *
   * 1. Esc：键盘用户的通用习惯，与「取消」语义一致
   * 2. 遮罩点击：手指用户唯一顺手的位置
   *
   * 桌面端不受影响：`sidebarOpen` 只在窄屏被汉堡按钮翻转，
   * 且遮罩在 >860px 时由 CSS 隐藏，这里不做断点判断，避免两处各存一份逻辑。
   */
  useEffect(() => {
    if (!sidebarVisible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') sidebarOpen.set(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [sidebarVisible]);

  // 连接成功后自动滚到终端底部，让用户看到第一条命令输出
  useEffect(() => {
    const element = terminalRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [lines.length]);

  const connected = currentPhase === 'ready' && currentSession !== null;

  /*
   * 分区列表在未连接时也完整给出。
   *
   * 老做法是未连接就只列通用分区、并禁用全部导航项 —— 结果是访客只能看到
   * 一屏连接引导，完全不知道这个工具到底能做什么。现在改成：
   * 导航全部可点，各分区照常渲染，读不到的数据由内联提示说明原因。
   */
  const modules = connected
    ? visibleModules(currentSession!.capabilities)
    : visibleModules(PREVIEW_CAPABILITIES, true);

  /*
   * 「下面还有」提示。
   *
   * 挂在 `modules.length` 上是因为它还兼作内容版本号：连上设备后品牌分区
   * 会多出几项，容器高度没变、用户也没滚，靠 scroll / resize 两个事件
   * 一个都收不到 —— 而这时底部恰恰从「装得下」变成了「装不下」。
   */
  const navRef = useRef<HTMLElement>(null);
  const moreBelow = useScrollHint(navRef, modules.length);

  /*
   * 应急页完全独立渲染，不套侧边栏与外框 ——
   * 界面被撑大时，任何外层布局都可能把按钮挤出可视区。
   *
   * 但提示层与确认层必须跟着走：这一页自己就有 2 处 toast（重置成功、重置失败），
   * 少挂一个 ToastHost 就等于让「重置到底成没成」再次变成猜谜。
   * 它是 position:fixed 的独立浮层，不参与应急页那套「单列大按钮」布局。
   * 确认层同理：这一页将来若接入变更类工具，没有它就会绕过门槛。
   */
  if (emergency) {
    return (
      <>
        <EmergencyReset />
        <ToastHost />
        <ConfirmSheet />
      </>
    );
  }

  return (
    <div class="app" data-sidebar={prefs.sidebarCollapsed ? 'collapsed' : 'expanded'}>
      {/* 抽屉遮罩：窄屏展开时铺满，点它即关闭；桌面端由 CSS 隐藏 */}
      <div
        class="sidebar-scrim"
        data-open={sidebarVisible}
        aria-hidden="true"
        onClick={() => sidebarOpen.set(false)}
      />

      {/* ── 侧边栏 ── */}
      <aside class="sidebar" data-open={sidebarVisible} aria-label="功能分区">
        <div class="sidebar__brand">
          <div class="sidebar__logo" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <rect x="7" y="2" width="10" height="20" rx="2.5" stroke="currentColor" stroke-width="1.8" />
              <path d="M10 19h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
              <circle cx="12" cy="8" r="2.2" stroke="currentColor" stroke-width="1.6" />
            </svg>
          </div>
          <div class="sidebar__title">
            <span class="sidebar__name">Webroit</span>
            <span class="sidebar__version">v0.1 开发版</span>
          </div>
        </div>

        {/*
          导航列表外面这层只负责一件事：在矮窗口装不下九个分区时，
          告诉用户「下面还有」。外层不滚、内层滚，提示才能钉在可视区底边
          （详见 layout.css 的 `.sidebar__navwrap`）。
        */}
        <div class="sidebar__navwrap" data-more={moreBelow}>
          <nav class="sidebar__nav" aria-label="功能分区" ref={navRef}>
            {modules.map((module) => (
              <button
                key={module.id}
                type="button"
                class="nav-item"
                data-active={module.id === currentModule}
                data-preview={!connected}
                onClick={() => switchModule(module.id as ModuleId)}
                title={module.description}
              >
                <span class="nav-item__icon">
                  <Icon path={module.icon} />
                </span>
                <span class="nav-item__text">{module.title}</span>
              </button>
            ))}
          </nav>
        </div>

        <div class="sidebar__footer">
          {connected && currentSession ? (
            <>
              <BrandBadge />
              <button
                type="button"
                class="btn btn--ghost btn--sm btn--block"
                onClick={() => {
                  void disconnect();
                }}
              >
                断开连接
              </button>
            </>
          ) : (
            <div class="sidebar__connect">
              <div class="sidebar__hint">
                {supported ? '浏览不受限，执行操作时再连接' : '当前浏览器不支持 WebUSB'}
              </div>
              <button
                type="button"
                class="btn btn--ghost btn--sm btn--block"
                disabled={!supported || connecting}
                onClick={() => void connect()}
              >
                {connecting ? (
                  <>
                    <span class="spinner" />
                    {connectMessage || '连接中…'}
                  </>
                ) : (
                  '连接设备'
                )}
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* ── 主区域 ── */}
      <main class="main">
        <header class="titlebar">
          <div class="titlebar__left">
            <button
              type="button"
              class="btn btn--ghost btn--sm titlebar__menu"
              onClick={() => sidebarOpen.set(!sidebarVisible)}
              aria-label={sidebarVisible ? '收起侧边栏' : '展开侧边栏'}
              aria-expanded={sidebarVisible}
            >
              <Icon path="M4 6h16M4 12h16M4 18h16" />
            </button>
            <h1 class="titlebar__title">
              {modules.find((module) => module.id === currentModule)?.title ?? 'Webroit'}
            </h1>
          </div>
          <div class="titlebar__right">
            <InstallButton />
            <button
              type="button"
              class="btn btn--ghost btn--sm titlebar__settings"
              onClick={() => setSettings(true)}
              title="偏好设置"
              aria-label="偏好设置"
              aria-expanded={settings}
            >
              <Icon
                path="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
              />
            </button>
            {/*
              主题按钮。
              三件事一齐改，缺一件就有一种「点了不对」的形态：

              1. 点击用 `nextThemeOnToggle(theme)` —— 入参是**屏幕当前的颜色**，
                 不是偏好。偏好为 auto 时屏幕已经是深色，按偏好算会得到
                 「深色→深色」，也就是点了纹丝不动（T-043 实测缺陷）。
              2. 图标指向「点一下会变成什么」：屏幕深色时画太阳。原来按偏好画，
                 深色界面上挂着月亮，含义是「点它变深」—— 正是屏幕当前的样子，
                 用户没有任何理由点。
              3. `aria-label` 说清楚这一下会做什么。原来只有 `title`，
                 读屏用户拿到的是「按钮」，而这个按钮换的是整屏配色。
            */}
            <button
              type="button"
              class="btn btn--ghost btn--sm"
              onClick={() => updatePreferences({ theme: nextThemeOnToggle(theme) })}
              title={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
              aria-label={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
            >
              <Icon
                path={
                  theme === 'dark'
                    ? 'M12 3v1m0 16v1M4.2 4.2l.7.7m14.2 14.2l.7.7M3 12h1m16 0h1M4.2 19.8l.7-.7M19.1 4.9l.7-.7M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z'
                    : 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z'
                }
              />
            </button>
          </div>
        </header>

        <div class="content">
          <div class="section-label" aria-hidden="true">
            <span class="section-label__index">SYS / 01</span>
            <span>当前分区</span>
          </div>
          <UpdateBanner onApply={updateHandler?.apply ?? null} />
          {/*
            未连接时在内容区顶部放一条窄提示，而不是把整屏换成连接引导。
            访客可以直接往下浏览每个分区的功能与参数，只有真正要执行时才需要连接。
          */}
          {!connected && (
            <ConnectStrip
              supported={supported}
              busy={connecting}
              message={connectMessage}
              lost={lostReason === 'lost'}
              onConnect={() => void connect()}
              onShowGuide={() => setGuide(true)}
            />
          )}
          {/*
            分区渲染包在错误边界里。

            实测过没有它的后果：一个分区算错字段，Preact 会把整棵子树从 DOM 卸掉，
            主区域只剩一张连接提示条，且切到别的分区也不恢复 —— 用户以为整个工具坏了。
            边界挂在这一级 + `resetKey` 给当前分区 id：坏的那一块就地变成说明块，
            切分区自动重试渲染，其余部分（侧边栏、终端）照常可用。
          */}
          <ErrorBoundary
            label={modules.find((module) => module.id === currentModule)?.title}
            resetKey={currentModule}
          >
            <ModuleView module={currentModule} />
          </ErrorBoundary>
        </div>

        {/* ── 终端 ── */}
        <section class="terminal-panel" data-collapsed={!connected}>
          <div class="terminal-panel__header">
            <span class="terminal-panel__label">命令输出</span>
            <button
              type="button"
              class="btn btn--ghost btn--sm"
              onClick={clearTerminal}
              disabled={lines.length === 0}
            >
              清空
            </button>
          </div>
          <div class="terminal-panel__body" ref={terminalRef}>
            <Terminal
              lines={lines}
              fontSize={prefs.terminalFontSize}
              showCommandEcho={prefs.showCommandEcho}
            />
          </div>
          {/*
            传输进度：贴在终端面板底部而不是顶部 ——
            顶部是「命令输出」标题行，进度插在那里会把标题挤走；
            底部紧邻最后一行输出，正好是用户此刻的视线位置。
          */}
          <ProgressStrip />
        </section>
      </main>

      {/* 全局提示层：单例挂在最后，任何分区的执行结果都从这里出声 */}
      <ToastHost />

      {/*
        确认层：`askConfirm()` 的渲染端，全站只有这一份。
        视图层不再自己画确认框 —— 各自实现的结果必然是门槛不一致。
      */}
      <ConfirmSheet />

      {/* 偏好设置：改即生效，无「保存」按钮 */}
      {settings && <SettingsSheet onClose={() => setSettings(false)} />}

      {/* 连接步骤：从提示条按需打开，不占用主浏览路径 */}
      {guide && (
        <ConnectGuide
          onClose={() => setGuide(false)}
          onConnected={() => {
            setGuide(false);
            switchModule('device');
          }}
        />
      )}
    </div>
  );
};
