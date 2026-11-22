/**
 * 主题落到 DOM 的唯一入口。
 *
 * 为什么单独一个文件：主题有三条来源 —— 首屏启动、用户在设置面板里改、
 * 系统深浅色变化。三条路都要写 `data-theme`，如果各写一遍，
 * 总有一条会忘。上一版正是如此：顶栏的主题按钮只更新了偏好、没有写属性，
 * 于是用户点一下界面纹丝不动，点两下再刷新才变色。
 *
 * 这里用模块级的 `current` 记住「用户选的模式」，系统变化时先看它 ——
 * 用户从「跟随系统」切到「深色」之后，系统再变色就不该把界面抢回去。
 *
 * ── 两个必须分清的词（T-043）──
 *
 *   偏好（`Preferences.theme`）：`'dark' | 'light' | 'auto'`，
 *     回答「用户是怎么要求的」。
 *   渲染主题（`RenderedTheme`）：`'dark' | 'light'`，
 *     回答「屏幕上现在是什么」。
 *
 * 选 `'auto'` 时两者不相等：偏好说「跟着系统」，屏幕上是深是浅取决于系统。
 *
 * 上一版的顶栏按钮拿**偏好**去推导下一步：
 *   `prefs.theme === 'dark' ? 'light' : 'dark'`
 * 在 `auto` + 系统深色时算出的结果是 `'dark'`，而屏幕本来就是深色 ——
 * 点了没有任何变化，第二次点击才生效。这条路径命中率极高：
 * `'auto'` 是默认值，绝大多数人第一次打开就是它。
 *
 * 所以「点一下会变成什么」必须从**渲染主题**推导，也就是 `resolveTheme(mode)`，
 * 而不是偏好的字面值。这个推导抽成 `nextThemeOnToggle()` 放在这里，
 * 界面层不许再自己写一遍三元表达式 —— 写两遍就必然分叉。
 */

import { type ThemeMode, resolveTheme } from '@/core/storage';
import { signal } from '@/ui/state/signal';

/** 实际渲染的主题（屏幕上真正生效的那一个） */
export type RenderedTheme = 'dark' | 'light';

/** 用户当前选择的主题模式；系统主题变化时据此判断要不要跟随 */
let current: ThemeMode = 'auto';

/**
 * 屏幕当前的颜色，供界面订阅。
 *
 * 为什么需要广播：图标要表达「点一下会变成什么」，这个含义取决于屏幕
 * 当前是什么颜色。`auto` 模式下系统配色一变，CSS 立刻跟着变，但按钮
 * 不会自己重渲染 —— 图标就会指向一个不再成立的方向。
 *
 * 用现成的 `signal` 而不是另写一套订阅：本项目只有这一套状态广播机制，
 * 多一套就多一处「订阅了但没人通知」的漏洞。初值取 `'dark'` 与
 * `index.html` 上 `data-theme="dark"` 的预置值一致，避免首帧闪一下。
 */
export const renderedTheme = signal<RenderedTheme>('dark');

/** 写 DOM 并广播 */
function commit(theme: RenderedTheme): void {
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = theme;
  renderedTheme.set(theme);
}

/** 把主题写到根元素 */
export function applyTheme(mode: ThemeMode): void {
  current = mode;
  commit(resolveTheme(mode));
}

/**
 * 点一次主题按钮之后该变成什么 —— 唯一判据。
 *
 * 输入是**偏好当前值**，输出是一个显式模式（绝不返回 `'auto'`）：
 * 用户点了这个按钮，就是明确表态「我要这个颜色」，不该再被系统抢走。
 *
 * 关键在这一行用的是 `resolveTheme(mode)` 而不是 `mode`：
 *
 *   | 偏好  | 系统（auto 时） | 屏幕现在 | 点一次之后 |
 *   |-------|-----------------|----------|------------|
 *   | auto  | 深色            | 深色     | light      |
 *   | auto  | 浅色            | 浅色     | dark       |
 *   | light | 不参与          | 浅色     | dark       |
 *   | dark  | 不参与          | 深色     | light      |
 *
 * 每一行的「点一次之后」都是「屏幕现在的反面」，也就是用户看到的那一下
 * 一定翻转。上一版按偏好字面值推导，第一行算成 `dark`，成了原样不动。
 */
export function nextThemeOnToggle(mode: ThemeMode): RenderedTheme {
  return resolveTheme(mode) === 'dark' ? 'light' : 'dark';
}

/**
 * 监听系统深浅色变化。
 *
 * 只注册一次，且只在用户选的是「跟随系统」时才改动界面 ——
 * 显式选了深色的用户不该被系统设置劫持。
 */
export function watchSystemTheme(): void {
  if (typeof matchMedia === 'undefined') return;
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    if (current !== 'auto') return;
    commit(resolveTheme('auto'));
  });
}
