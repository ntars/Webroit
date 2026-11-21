/**
 * `pwa.ts` 的订阅层单元测试。
 *
 * 为什么这一层值得测：
 *
 * 顶栏的「安装」按钮读两个「一辈子只变一次」的状态，而这两个状态都不是
 * 组件自己产生的 —— 一个来自 `beforeinstallprompt`，一个来自
 * `display-mode` 的 change 或 `appinstalled`。组件唯一能做对的事就是
 * **订阅**；订阅接错、或者变化来了没广播，界面就会一直停在上一个值上，
 * 而那种错在浏览器里表现为「点了没反应」，最难归因。
 *
 * 环境说明：`environment` 是 node，没有真 DOM 与 navigator，
 * 所以先铺一层最小替身再 `await import('@/core/pwa')`。
 *
 * 关键约束：那三个订阅集合与「监听是否已挂」都是**模块级单例**。
 * 若所有用例共用一个模块实例，第二个用例就会拿到第一个留下的监听器，
 * 断言看着全绿而实际测的是上一条的残留 —— 这种顺序依赖比不测更糟。
 * 所以每个用例开头 `vi.resetModules()` + 重新 import，让模块回到初始态。
 */

import { afterAll, beforeEach, expect, it, vi } from 'vitest';

type Fn = (event: unknown) => void;

/** 记录 window 上挂了哪些监听，供断言「两条变化源都接上了」 */
let winListeners: { type: string; fn: Fn }[] = [];
/** `display-mode` 那条 MediaQueryList 的 change 监听 */
let mediaListeners: Fn[] = [];
let standaloneMatches = false;

/** 最小 window / navigator 替身。必须在 import 被测模块之前铺好 */
function installFakeWindow(): void {
  const fakeWindow = {
    addEventListener: (type: string, fn: Fn) => {
      winListeners.push({ type, fn });
    },
    matchMedia: (query: string) => ({
      get matches() {
        return query === '(display-mode: standalone)' ? standaloneMatches : false;
      },
      addEventListener: (type: string, fn: Fn) => {
        if (query === '(display-mode: standalone)' && type === 'change') mediaListeners.push(fn);
      },
    }),
  };
  vi.stubGlobal('window', fakeWindow);
  vi.stubGlobal('navigator', { serviceWorker: undefined });
}

beforeEach(() => {
  winListeners = [];
  mediaListeners = [];
  standaloneMatches = false;
  installFakeWindow();
  vi.resetModules();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

/** 取出某类监听并逐个调用，返回命中的个数 */
function fire(type: string, event: unknown = {}): number {
  const targets = winListeners.filter((l) => l.type === type);
  for (const target of targets) target.fn(event);
  return targets.length;
}

/** 每个用例都要重新拿模块实例，因此统一走这个入口 */
const loadPwa = () => import('@/core/pwa');

it('订阅时立刻回报当前值', async () => {
  const pwa = await loadPwa();
  const seen: boolean[] = [];
  pwa.onStandaloneChange((installed) => seen.push(installed));

  /*
   * 立刻回报守的是「订阅晚于变化」那条路：用户装完才第一次打开面板，
   * 面板挂载时才订阅，若只在变化时回调，它要等到下一次模式切换才正确。
   */
  expect(seen).toEqual([false]);

  standaloneMatches = true;
  const late: boolean[] = [];
  pwa.onStandaloneChange((installed) => late.push(installed));
  expect(late).toEqual([true]);
});

it('两条变化源都接上', async () => {
  const pwa = await loadPwa();
  pwa.onStandaloneChange(() => {});

  /*
   * `display-mode` 的 change 与 `appinstalled` 缺一不可。
   * 少听后者，Safari 的「添加到主屏幕」永远关不掉按钮 ——
   * 它不改变当前标签页的 display-mode，只派发这个事件。
   */
  expect(mediaListeners.length).toBe(1);
  expect(winListeners.filter((l) => l.type === 'appinstalled').length).toBe(1);
});

it('切换 display-mode 会广播已安装', async () => {
  const pwa = await loadPwa();
  const seen: boolean[] = [];
  pwa.onStandaloneChange((installed) => seen.push(installed));

  standaloneMatches = true;
  for (const fn of mediaListeners) fn({ type: 'change' });
  expect(seen).toEqual([false, true]);

  standaloneMatches = false;
  for (const fn of mediaListeners) fn({ type: 'change' });
  expect(seen).toEqual([false, true, false]);
});

it('派发 appinstalled 会广播已安装', async () => {
  const pwa = await loadPwa();
  const seen: boolean[] = [];
  pwa.onStandaloneChange((installed) => seen.push(installed));

  /*
   * Safari 这条路上 `matchMedia` 一直是 false，唯一信号就是这个事件。
   * 若实现写成「读 matchMedia 再判断」，这里会拿到 false。
   */
  standaloneMatches = true;
  fire('appinstalled');
  expect(seen.at(-1)).toBe(true);
});

it('可安装事件到达时广播 true', async () => {
  const pwa = await loadPwa();
  pwa.watchInstallPrompt();

  const available: boolean[] = [];
  pwa.onInstallAvailable((value) => available.push(value));
  expect(available).toEqual([]);
  expect(pwa.canInstall()).toBe(false);

  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: async () => {},
    userChoice: Promise.resolve({ outcome: 'accepted' as const }),
  });
  fire('beforeinstallprompt', event);

  expect(available).toEqual([true]);
  expect(pwa.canInstall()).toBe(true);
});

it('事件被消费后广播不可安装，无论用户接受还是取消', async () => {
  const pwa = await loadPwa();
  pwa.watchInstallPrompt();

  const available: boolean[] = [];
  pwa.onInstallAvailable((value) => available.push(value));

  const makeEvent = (outcome: 'accepted' | 'dismissed') =>
    Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => {},
      userChoice: Promise.resolve({ outcome }),
    });

  /* 用户接受 */
  fire('beforeinstallprompt', makeEvent('accepted'));
  await expect(pwa.promptInstall()).resolves.toBe(true);
  expect(available).toEqual([true, false]);
  expect(pwa.canInstall()).toBe(false);

  /*
   * 用户取消 —— 这是实现上最容易漏的分支。
   *
   * 事件只能用一次是正确语义，但不通知界面就会留下一个永远只会
   * 静默 `return false` 的死键：按钮还在，点了什么都不发生。
   * 所以这条断言的主语不是返回值，而是**广播有没有发出去**。
   */
  fire('beforeinstallprompt', makeEvent('dismissed'));
  await expect(pwa.promptInstall()).resolves.toBe(false);
  expect(available).toEqual([true, false, true, false]);
});

it('从浏览器菜单装完也广播不可安装', async () => {
  const pwa = await loadPwa();
  pwa.watchInstallPrompt();

  const available: boolean[] = [];
  pwa.onInstallAvailable((value) => available.push(value));

  fire(
    'beforeinstallprompt',
    Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => {},
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    }),
  );
  expect(pwa.canInstall()).toBe(true);

  /* 用户从浏览器菜单直接装：应用收不到 prompt 调用，只能靠这个事件 */
  fire('appinstalled');
  expect(available).toEqual([true, false]);
  expect(pwa.canInstall()).toBe(false);
});

it('退订之后不再收到广播', async () => {
  const pwa = await loadPwa();
  const seen: boolean[] = [];
  const off = pwa.onStandaloneChange((installed) => seen.push(installed));
  off();

  standaloneMatches = true;
  for (const fn of mediaListeners) fn({ type: 'change' });

  /* 只剩首次回报那一条 */
  expect(seen).toEqual([false]);
});
