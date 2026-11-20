/**
 * `mcp/protocol.ts` 与 `stdio.ts` 的单元测试。
 *
 * 这两层守的是同一个缺陷的两个面：
 * 1. 协议层 `send()` 必须走写守卫，不许直接写 `process.stdout`；
 * 2. 写守卫在流断开后必须**静默丢弃**，不许把 `EPIPE` 抛给调用方。
 *
 * 为什么单元测试不真的销毁 `process.stdout`：那样会把跑测试的这个进程
 * 的输出管道弄坏，vitest 自己就报不出结果了。所以用 `markBroken()`
 * 直接置状态 —— 真实管道断开的那条路径由 `verify-entrypoints` 起真进程验证。
 */

import { afterEach, describe, expect, it } from 'vitest';

import { PROTOCOL_VERSIONS, SERVER_INFO, negotiateVersion, send, sendError, sendResult, textResult } from './protocol';
import { isBroken, markBroken, resetBroken, writeStream } from '../stdio';

afterEach(() => {
  resetBroken();
});

describe('协商协议版本', () => {
  it('客户端要的版本在支持列表里就照办', () => {
    for (const version of PROTOCOL_VERSIONS) {
      expect(negotiateVersion(version)).toBe(version);
    }
  });

  it('要了一个没见过的版本时回最新的那一档', () => {
    expect(negotiateVersion('1999-01-01')).toBe(PROTOCOL_VERSIONS[0]);
  });

  it('版本字段缺失或类型不对时也回最新档，不抛错', () => {
    expect(negotiateVersion(undefined)).toBe(PROTOCOL_VERSIONS[0]);
    expect(negotiateVersion(null)).toBe(PROTOCOL_VERSIONS[0]);
    expect(negotiateVersion(42)).toBe(PROTOCOL_VERSIONS[0]);
    expect(negotiateVersion({})).toBe(PROTOCOL_VERSIONS[0]);
  });

  it('支持列表按新到旧排列，第一项就是最新版', () => {
    const sorted = [...PROTOCOL_VERSIONS].sort().reverse();
    expect(PROTOCOL_VERSIONS).toEqual(sorted);
  });
});

describe('textResult', () => {
  it('只有一段文本，成功态', () => {
    const result = textResult('完成');
    expect(result).toEqual({ content: [{ type: 'text', text: '完成' }], isError: false });
  });

  it('第二个参数为真时标记为错误，正文原样保留', () => {
    const result = textResult('设备未连接', true);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toBe('设备未连接');
  });

  it('content 的类型固定为 text，客户端据此渲染', () => {
    expect(textResult('x').content.every((part) => part.type === 'text')).toBe(true);
  });
});

describe('stdout 写守卫', () => {
  it('正常状态下写入成功并返回真', () => {
    // 这条会真的往 stdout 写一行 JSON；跑测试时它夹在其余输出里，无害
    expect(writeStream('stdout', '')).toBe(true);
    expect(isBroken('stdout')).toBe(false);
  });

  it('标记断开后 send 不抛异常，且返回假', () => {
    markBroken('stdout');
    expect(() => send({ jsonrpc: '2.0', id: 1, result: {} })).not.toThrow();
    expect(send({ jsonrpc: '2.0' })).toBe(false);
  });

  it('断开后 sendResult / sendError 同样静默，不抛', () => {
    markBroken('stdout');
    expect(sendResult(1, { ok: true })).toBe(false);
    expect(sendError(1, -32601, '未实现')).toBe(false);
  });

  it('stderr 断开不影响 stdout 仍可写', () => {
    markBroken('stderr');
    expect(isBroken('stderr')).toBe(true);
    expect(isBroken('stdout')).toBe(false);
    expect(writeStream('stdout', '')).toBe(true);
  });

  it('resetBroken 能复位两条流，用例之间不串味', () => {
    markBroken('stdout');
    markBroken('stderr');
    resetBroken();
    expect(isBroken('stdout')).toBe(false);
    expect(isBroken('stderr')).toBe(false);
  });
});

describe('SERVER_INFO', () => {
  it('名字固定为 webroit，客户端靠它识别服务', () => {
    expect(SERVER_INFO.name).toBe('webroit');
  });

  it('带版本号与可读标题', () => {
    expect(SERVER_INFO.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(SERVER_INFO.title.length).toBeGreaterThan(0);
  });
});
