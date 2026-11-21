/**
 * PWA 注册与更新提示。
 *
 * 三个约束决定了这里的写法：
 *
 * 1. 只在生产构建注册。开发时 Service Worker 会把 Vite 的模块请求
 *    也一起缓存，改代码不生效，排查起来极其费时。
 * 2. 不用 skipWaiting 自动接管。用户可能正在执行设备操作，
 *    中途换掉资源会造成界面与设备状态不一致。改为提示用户手动刷新。
 * 3. 注册失败必须静默。Service Worker 注册失败（无痕模式、
 *    旧版浏览器、HTTP 环境）不应影响主功能，连接设备与它无关。
 */

/** 是否处于可注册环境 */
function canRegister(): boolean {
  if (typeof window === 'undefined') return false;
  if (!('serviceWorker' in navigator)) return false;
  // 非安全上下文下 register 会直接抛错，提前判断省一次异常
  if (!window.isSecureContext) return false;
  return import.meta.env.PROD;
}

/** 把等待中的新版本激活，随后刷新页面 */
function activateWaiting(worker: ServiceWorker): void {
  worker.postMessage('skip-waiting');
  // 等 controllerchange 再刷新，避免刷新后仍是旧版本
  navigator.serviceWorker.addEventListener(
    'controllerchange',
    () => location.reload(),
    { once: true },
  );
}

/**
 * 注册 Service Worker。
 *
 * @param onUpdate 发现新版本时调用，由界面决定如何提示用户
 */
export function registerServiceWorker(onUpdate: (apply: () => void) => void): void {
  if (!canRegister()) return;

  window.addEventListener('load', () => {
    // 相对路径注册，使子目录部署（GitHub Pages 的 /Webroit/）也能正确划定作用域
    navigator.serviceWorker
      .register(new URL('sw.js', document.baseURI).href, {
        scope: new URL('./', document.baseURI).pathname,
      })
      .then((registration) => {
        const notify = (worker: ServiceWorker | null) => {
          if (!worker) return;
          onUpdate(() => activateWaiting(worker));
        };

        // 页面加载时就已经有一个等待中的新版本
        notify(registration.waiting);

        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            // 有 controller 说明不是首次安装，而是版本更新
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              notify(installing);
            }
          });
        });
      })
      .catch((error) => {
        console.warn('[pwa] Service Worker 注册失败，离线能力不可用', error);
      });
  });
}

/** 当前是否以独立窗口运行（已安装为应用） */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
  // iOS Safari 的私有属性，标准里没有，只能这样判断
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/**
 * 独立窗口状态的订阅者。
 *
 * 为什么需要订阅：`isStandalone()` 是「此刻」的快照。组件若只在挂载时读一次，
 * 之后就再也不会变 —— 用户装完应用从桌面图标打开，顶栏仍挂着「安装」按钮，
 * 点下去 `promptInstall()` 没有可用事件，静默无事发生。用户会以为装失败了，
 * 反复点。
 */
const standaloneListeners = new Set<(installed: boolean) => void>();

/** 是否已经挂上那两个监听。挂载是幂等的，重复调不会重复注册 */
let standaloneWatching = false;

/** 把「现在是独立窗口吗」推给所有订阅者 */
function emitStandalone(): void {
  const installed = isStandalone();
  for (const listener of standaloneListeners) listener(installed);
}

/**
 * 一次性挂上两条变化源。
 *
 * 两条路都要，原因不同：
 * - `display-mode` 的 change：Chrome / Edge 装完之后，同一个标签页会切换模式
 * - `appinstalled`：iOS Safari 的「添加到主屏幕」不改变当前标签页的 display-mode，
 *   只派发这个事件。少听它，iOS 上按钮永远不会消失
 *
 * `addEventListener` 走可选链：老版本 Safari 的 MediaQueryList 只有
 * `addListener`，没有就静默少听一路，不影响主功能。
 */
function watchStandalone(): void {
  if (standaloneWatching || typeof window === 'undefined') return;
  standaloneWatching = true;

  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', emitStandalone);
  window.addEventListener('appinstalled', emitStandalone);
}

/**
 * 订阅「是否已安装为独立应用」。
 *
 * 与 `onInstallAvailable` 同一形态：订阅而非轮询。轮询会让整个顶栏
 * 每秒重渲染一次，而这个状态一辈子只变一次。
 *
 * @returns 取消订阅的函数
 */
export function onStandaloneChange(listener: (installed: boolean) => void): () => void {
  watchStandalone();
  standaloneListeners.add(listener);
  // 立即回报当前值：订阅可能晚于变化，也可能晚于首次渲染
  listener(isStandalone());
  return () => standaloneListeners.delete(listener);
}

/** 安装提示事件，Chrome 系专有 */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let installPrompt: InstallPromptEvent | null = null;

/** 可安装状态变化的订阅者 */
const installListeners = new Set<(available: boolean) => void>();

/**
 * 把可安装状态推给所有订阅者。
 *
 * 收成一个出口是有原因的：这个状态有三条变化路径（拿到事件、被消费、
 * 用户从菜单装完），最初三条各自 `for (…) listener(…)` 抄一遍，
 * 抄漏的恰恰是「被消费」那条 —— 于是用户点了「取消」之后按钮还在，
 * 再点只会静默 `return false`。三条路径共用一个出口就不会再漏。
 */
function emitInstall(available: boolean): void {
  for (const listener of installListeners) listener(available);
}

/** 提前捕获安装事件，供界面按需触发 */
export function watchInstallPrompt(): void {
  if (typeof window === 'undefined') return;

  window.addEventListener('beforeinstallprompt', (event) => {
    // 默认的迷你信息条会盖住终端输出，改为自己控制时机
    event.preventDefault();
    installPrompt = event as InstallPromptEvent;
    // 事件只会触发一次，这里主动通知订阅者，界面无需轮询
    emitInstall(true);
  });

  // 用户从浏览器菜单直接安装时，按钮也要及时消失
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    emitInstall(false);
  });
}

/**
 * 订阅可安装状态。
 *
 * 用订阅而非轮询：beforeinstallprompt 的触发时机不确定，
 * 但每秒查一次状态会让整个顶栏每秒重渲染一次，没有必要。
 *
 * @returns 取消订阅的函数
 */
export function onInstallAvailable(listener: (available: boolean) => void): () => void {
  installListeners.add(listener);
  // 立即回报当前状态，避免订阅晚于事件触发时漏掉
  if (installPrompt) listener(true);
  return () => installListeners.delete(listener);
}

/** 是否可主动唤起安装 */
export function canInstall(): boolean {
  return installPrompt !== null;
}

/**
 * 唤起安装流程。
 *
 * @returns 用户是否接受安装。不可安装时返回 false。
 */
export async function promptInstall(): Promise<boolean> {
  if (!installPrompt) return false;
  const event = installPrompt;
  /*
   * 事件只能用一次，无论用户选什么都作废 —— 但「作废」必须通知界面。
   *
   * 只把这里的引用置空而不发信号，界面那份 `available` 会一直停在 `true`：
   * 用户点了「取消」，按钮留着，再点一次 `promptInstall()` 立刻
   * `return false`、什么都不发生。用户看到的正是「安装按钮点了没反应」，
   * 于是反复点。实测（375px 真浏览器）确认过这条路。
   *
   * 所以先作废再广播，顺序与「拿事件」相反但语义一致：状态只有一个出口。
   */
  installPrompt = null;
  emitInstall(false);
  await event.prompt();
  const choice = await event.userChoice;
  return choice.outcome === 'accepted';
}
