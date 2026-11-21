/**
 * 终端会话的存放层：跨分区存活、断开即清、不就地改。
 *
 * 这一层的三件事都只能靠单测锁住：
 *
 * 1. **整份替换**。`signal` 用 `Object.is` 判等，就地 `push` 之后
 *    `store.set({ ...current, lines: next })` 里的 `next` 与旧引用相同，
 *    订阅方拿到同一个数组、Preact 跳过重渲染 —— 表现是「敲了命令、
 *    输出不涨」。T-023 / T-037 / T-039 都踩过这一形态。
 * 2. **断开即清**。会话是跨导航存活的，所以「什么时候该没了」必须有一个
 *    明确的点。带着上一台设备的 `cwd` 去连下一台时，每条命令都会前置
 *    `cd <旧路径>`，那个路径多半不存在 —— 命令静默跑在 `/` 下。
 * 3. **上限**。`logcat` 一条命令就能刷出几万行，不限就是内存泄漏。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import {
  appendLine,
  pushHistory,
  replaceLines,
  resetTerminalSession,
  sessionState,
  sessionStore,
  setCwd,
} from '@/ui/state/terminal-session';

beforeEach(() => {
  // 模块级单例，用例之间会串（T-035 记过同一形态）
  resetTerminalSession();
});

describe('appendLine', () => {
  it('追加一行后行数 +1', () => {
    const before = sessionState().lines.length;
    appendLine('info', 'hello');
    expect(sessionState().lines.length).toBe(before + 1);
    expect(sessionState().lines.at(-1)?.text).toBe('hello');
  });

  it('每次广播都是新数组，不就地 push', () => {
    /*
     * 这一条锁的是「敲了命令、输出不涨」那个形态。
     * 就地 push 之后 `next === current.lines`，`store.set()` 里的
     * `{ ...current, lines: next }` 虽然外层是新对象，但订阅方拿到的
     * `lines` 引用没变 —— 而视图是按 `lines` 渲染的。
     */
    appendLine('output', 'first');
    const first = sessionState().lines;
    appendLine('output', 'second');
    const second = sessionState().lines;
    expect(second).not.toBe(first);
    expect(first.some((line) => line.text === 'second')).toBe(false);
  });

  it('最多留 1000 行，超出丢最早的', () => {
    for (let i = 0; i < 1005; i += 1) appendLine('output', `line-${i}`);
    const lines = sessionState().lines;
    expect(lines.length).toBe(1000);
    // 丢掉的是最早的 5 条：line-0..line-4 不在，line-5 是头
    expect(lines[0]?.text).toBe('line-5');
    expect(lines.at(-1)?.text).toBe('line-1004');
  });
});

describe('replaceLines', () => {
  it('整份替换（clear 命令与「清空」按钮走这里）', () => {
    appendLine('output', 'something');
    replaceLines([]);
    expect(sessionState().lines.length).toBe(0);
  });

  it('交进来的是副本，外部后续改动不影响仓库', () => {
    const source = [{ id: 1, kind: 'info' as const, text: 'external' }];
    replaceLines(source);
    source.push({ id: 2, kind: 'info' as const, text: 'sneaked' });
    expect(sessionState().lines.length).toBe(1);
  });
});

describe('pushHistory / setCwd', () => {
  it('记命令进历史', () => {
    pushHistory('ls -l');
    expect(sessionState().history).toEqual(['ls -l']);
  });

  it('连续重复的同一条不重复记（shell 的常规行为）', () => {
    pushHistory('ls');
    pushHistory('ls');
    expect(sessionState().history).toEqual(['ls']);
  });

  it('空白输入不进历史', () => {
    pushHistory('   ');
    expect(sessionState().history).toEqual([]);
  });

  it('历史有上限', () => {
    for (let i = 0; i < 205; i += 1) pushHistory(`cmd-${i}`);
    expect(sessionState().history.length).toBe(200);
    expect(sessionState().history.at(-1)).toBe('cmd-204');
  });

  it('切目录后 cwd 变了，切回同一个值不广播', () => {
    setCwd('/data');
    expect(sessionState().cwd).toBe('/data');

    const seen: string[] = [];
    const unsubscribe = sessionStore().subscribe((value) => seen.push(value.cwd));
    setCwd('/data'); // 同值
    setCwd('/system'); // 异值
    unsubscribe();
    expect(seen).toEqual(['/system']);
  });
});

describe('resetTerminalSession', () => {
  it('清空输出、历史，cwd 回到 /sdcard', () => {
    appendLine('output', 'keep me');
    pushHistory('rm -rf /');
    setCwd('/data/x');

    resetTerminalSession();

    const state = sessionState();
    expect(state.cwd).toBe('/sdcard');
    expect(state.history).toEqual([]);
    // 只剩那条开场白 —— 它是「这是新会话」的唯一可见标志
    expect(state.lines.length).toBe(1);
    expect(state.lines[0]?.kind).toBe('info');
  });

  it('每次都交新对象：断开后必须真的通知订阅方', () => {
    /*
     * 若复用同一个 EMPTY 引用，`signal.set()` 的 `Object.is` 会让整次广播
     * 被静默跳过 —— 断开连接后界面还停在上一个设备的会话上，
     * 而这一路上没有任何报错。
     */
    const before = sessionState();
    resetTerminalSession();
    const after = sessionState();
    expect(after).not.toBe(before);
    expect(after.lines).not.toBe(before.lines);
  });
});
