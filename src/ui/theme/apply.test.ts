/**
 * 主题推导测试。
 *
 * 守的是一条判断：**「点一下会变成什么」必须从屏幕当前的颜色推导，
 * 不能从偏好的字面值推导**。两者在 `auto` 下不相等 ——
 * 偏好说「跟着系统」，屏幕上是深是浅由系统说了算。
 *
 * 缺陷实况（T-043）：默认偏好就是 `auto`，系统深色时屏幕已是深色，
 * 旧代码 `prefs.theme === 'dark' ? 'light' : 'dark'` 算出 `dark`，
 * 点一下界面纹丝不动，要点第二下才变浅。这不是边缘情境，
 * 是大多数人第一次打开的那个状态。
 *
 * 四态全测，不是为了覆盖率好看 —— 少测一态就漏一种「点了不对」的形态：
 * 只测 auto 两态，显式 light / dark 写反了没人发现。
 */

import { afterEach, describe, expect, it } from 'vitest';

import { nextThemeOnToggle } from '@/ui/theme/apply';
import { resolveTheme } from '@/core/storage';

/**
 * 伪造系统的深浅色偏好。
 *
 * 应用读的正是 `prefers-color-scheme: light` 这一条，
 * 所以只需让 `matchMedia` 的 `matches` 跟着参数走。
 */
function setSystemTheme(scheme: 'dark' | 'light'): void {
  (globalThis as { matchMedia?: unknown }).matchMedia = (query: string) => ({
    matches: query.includes('light') ? scheme === 'light' : scheme === 'dark',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
}

afterEach(() => {
  delete (globalThis as { matchMedia?: unknown }).matchMedia;
});

describe('nextThemeOnToggle', () => {
  it('跟随系统 + 系统深色 → 变浅', () => {
    // 旧缺陷的现场：偏好 auto、屏幕深色。按偏好字面值算会得到 dark，
    // 也就是「点了没反应」。这里必须得到 light。
    setSystemTheme('dark');
    expect(nextThemeOnToggle('auto')).toBe('light');
  });

  it('跟随系统 + 系统浅色 → 变深', () => {
    setSystemTheme('light');
    expect(nextThemeOnToggle('auto')).toBe('dark');
  });

  it('显式浅色 → 变深', () => {
    // 显式模式下系统不参与，屏幕就是偏好本身
    setSystemTheme('dark');
    expect(nextThemeOnToggle('light')).toBe('dark');
  });

  it('显式深色 → 变浅', () => {
    setSystemTheme('light');
    expect(nextThemeOnToggle('dark')).toBe('light');
  });

  it('输出永远是显式模式，不会回到 auto', () => {
    // 用户点了按钮就是明确表态「我要这个颜色」。
    // 若返回 auto，系统一动界面就又被抢走，用户会以为按钮失效了。
    for (const scheme of ['dark', 'light'] as const) {
      setSystemTheme(scheme);
      for (const mode of ['auto', 'light', 'dark'] as const) {
        expect(nextThemeOnToggle(mode)).not.toBe('auto');
      }
    }
  });

  it('六种组合（两系统色 × 三偏好）里，点了之后屏幕必然翻转', () => {
    /*
     * 这条才是判据本身：**用户看到的那一下必须变**。
     * 上面四条是逐格抄表，这条是对照不变量写的 —— 将来加了第三种偏好值，
     * 只要还满足这一条，按钮就不会「点了不响」。
     *
     * 注意拿什么做比较：屏幕当前颜色是 `resolveTheme(mode)`，
     * 不是系统配色。显式模式下系统不参与，屏幕就是偏好本身；
     * 早先版本在这里写成「输出 = 系统配色的反面」，把显式模式那四格判红了 ——
     * 那是我判据写错了，不是实现错了。
     */
    for (const scheme of ['dark', 'light'] as const) {
      setSystemTheme(scheme);
      for (const mode of ['auto', 'light', 'dark'] as const) {
        const screen = resolveTheme(mode);
        const after = nextThemeOnToggle(mode);
        expect(after, `${scheme} + ${mode}`).not.toBe(screen);
        // 输出是显式模式，落屏即是它本身，所以「点了之后屏幕」= after
        expect(resolveTheme(after), `${scheme} + ${mode} 落屏`).toBe(after);
      }
    }
  });

  it('没有 matchMedia 时不抛错，按深色兜底', () => {
    // 无浏览器环境（单测、将来可能有的 SSR 预渲染）下不能崩。
    // resolveTheme 自身的兜底是深色，这里跟着它，不另立一套。
    expect(nextThemeOnToggle('auto')).toBe('light');
  });
});
