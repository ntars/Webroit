/**
 * 诊断导出：版本、浏览器、设备能力、最近错误 → JSON 下载。
 *
 * 目的：用户只需提供一样东西——诊断 JSON，维护者就能定位问题。
 * 不收集遥测、不发送任何数据到服务器，纯本地操作。
 */

import type { DeviceCapabilities } from '@/core/session/device-session';

/** 诊断导出数据结构 */
export interface DiagnosticsExport {
  version: string;
  buildAt: string;
  browser: {
    name: string;
    version: string;
    userAgent: string;
  };
  device: {
    serial?: string;
    androidVersion?: string;
    sdk?: number;
    brand?: string;
    model?: string;
    capabilities: Record<string, boolean>;
  };
  errors: Array<{ at: number; text: string }>;
}

/** 从 window.location 读取 version.json（如果存在） */
async function readVersion(): Promise<{ version: string; buildAt: string }> {
  try {
    const resp = await fetch('/version.json');
    if (resp.ok) return resp.json();
  } catch {
    /* version.json 不存在时返回默认值 */
  }
  return { version: 'unknown', buildAt: new Date().toISOString() };
}

/** 解析浏览器名称与版本 */
function parseBrowser(userAgent: string): { name: string; version: string } {
  const ua = userAgent.toLowerCase();

  if (/firefox/.test(ua)) {
    const match = ua.match(/firefox\/(\d+)/);
    return { name: 'Firefox', version: match?.[1] ?? 'unknown' };
  }

  if (/edg(e)?/.test(ua)) {
    const match = ua.match(/(?:edg|edge)\/(\d+)/);
    return { name: 'Edge', version: match?.[1] ?? 'unknown' };
  }

  if (/chrome/.test(ua)) {
    const match = ua.match(/chrome\/(\d+)/);
    return { name: 'Chrome', version: match?.[1] ?? 'unknown' };
  }

  if (/safari/.test(ua)) {
    const match = ua.match(/version\/(\d+)/);
    return { name: 'Safari', version: match?.[1] ?? 'unknown' };
  }

  return { name: 'Unknown', version: 'unknown' };
}

/** 生成诊断导出数据 */
export async function generateDiagnostics(
  capabilities: DeviceCapabilities | null,
  errorLogs: Array<{ at: number; text: string }>,
): Promise<DiagnosticsExport> {
  const versionInfo: { version: string; buildAt: string } = await readVersion();
  const userAgent = navigator.userAgent;
  const browser = parseBrowser(userAgent);

  return {
    version: versionInfo.version,
    buildAt: versionInfo.buildAt,
    browser: {
      name: browser.name,
      version: browser.version,
      userAgent,
    },
    device: {
      serial: capabilities?.props?.['ro.product.serial'],
      androidVersion: capabilities?.release,
      sdk: capabilities?.sdk,
      brand: capabilities?.brand,
      model: capabilities?.model,
      capabilities: {
        canUsePm: capabilities?.canUsePm ?? false,
        canUseLogcat: capabilities?.canUseLogcat ?? false,
        canUseDumpsys: capabilities?.canUseDumpsys ?? false,
        canUseWmSize: capabilities?.canUseWmSize ?? false,
        canUseFastboot: capabilities?.canUseFastboot ?? false,
        canUseScreenshot: capabilities?.canUseScreenshot ?? false,
        canUseInput: capabilities?.canUseInput ?? false,
        canUseMonkey: capabilities?.canUseMonkey ?? false,
        canUseSync: capabilities?.canUseSync ?? false,
        canUseBugreport: capabilities?.canUseBugreport ?? false,
        canWriteSecureSettings: capabilities?.canWriteSecureSettings ?? false,
      },
    },
    errors: errorLogs.slice(-50), // 最近 50 条错误
  };
}

/** 生成并触发 JSON 文件下载 */
export function downloadDiagnostics(
  capabilities: DeviceCapabilities | null,
  errorLogs: Array<{ at: number; text: string }>,
): void {
  generateDiagnostics(capabilities, errorLogs).then((data) => {
    const json = JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `webroit-diagnostics-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });
}
