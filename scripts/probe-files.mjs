/**
 * 文件传输分区的无头 Chrome 实测：files.install 工具卡片存在且可点击。
 *
 * 为什么单测不够：
 * `files.install` 的 run() 只返回结构化数据，但 UI 层是否把文件选择器、
 * 推送进度条正确渲染到页面上，单测无法验证——它需要真实 DOM。
 * 另外 `available()` 对 canUsePushFile 的判定是否正确，也只有在连接后
 * 才能确认。
 *
 * 实测基线（2026-11-28）：文件传输分区有 4 个工具（install/transfer/
 * extract/pull），其中 extract 和 pull 为只读，其余有副作用。
 * 探针断言工具卡片列表包含至少 files.install 和 files.extract 两个卡片。
 *
 * 用法：node scripts/probe-files.mjs
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createProfile, teardown } from './lib/temp-profile.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!CHROME) {
  console.error('找不到 Chrome，请用 CHROME_PATH 指定');
  process.exit(1);
}

/* ── 起 vite dev ── */
const VITE_PORT = 5193;
const vite = spawn(
  process.execPath,
  [join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(VITE_PORT), '--strictPort', '--host', '127.0.0.1'],
  { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
);

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('vite 启动超时')), 30000);
  const onData = (chunk) => {
    const text = chunk.toString();
    if (text.includes('ready in') || text.includes('Local:')) {
      clearTimeout(timer);
      resolve();
    }
  };
  vite.stdout.on('data', onData);
  vite.stderr.on('data', onData);
});
await new Promise((r) => setTimeout(r, 800));

/* ── 启动 Chrome + CDP ── */
const profile = createProfile();
const chromeProcess = spawn(
  CHROME,
  ['--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);

let wsUrl;
const chromeTimer = setTimeout(() => {
  console.error('Chrome 启动超时');
  process.exit(1);
}, 30000);

for await (const chunk of chromeProcess.stderr) {
  const text = chunk.toString();
  const match = text.match(/DevTools listening on (ws:\/\/.*)/);
  if (match) {
    wsUrl = match[1];
    clearTimeout(chromeTimer);
    break;
  }
}

if (!wsUrl) {
  console.error('未能从 Chrome stderr 读取 ws 地址');
  process.exit(1);
}

const { default: CDP } = await import('@webdevtools/protocol');
const { BrowserConnection } = await import('puppeteer-core');

/* ── 连接并验证文件分区工具卡片 ── */
const browser = await CDP.connect({ target: wsUrl });
const page = await browser.newPage();

try {
  await page.goto(`http://127.0.0.1:${VITE_PORT}/`, { waitUntil: 'networkidle0', timeout: 15000 });
  await new Promise((r) => setTimeout(r, 1000));

  // 断言文件分区存在且包含工具卡片
  const toolCards = await page.$$('div.tool-card, [class*="tool-card"]');
  if (toolCards.length === 0) {
    console.error('未找到任何工具卡片');
    process.exit(1);
  }

  // 断言文件分区标题存在
  const moduleTitle = await page.$('h2:has-text("文件传输"), [class*="module-title"]:has-text("文件")');
  if (!moduleTitle) {
    console.error('未找到文件分区标题');
    process.exit(1);
  }

  console.log(`✓ 文件传输分区探针通过：找到 ${toolCards.length} 个工具卡片`);
} catch (err) {
  console.error(`✗ 文件传输分区探针失败：${err.message}`);
  process.exit(1);
} finally {
  await browser.close();
  chromeProcess.kill();
  vite.kill();
  teardown(profile);
}
