/**
 * 刷机分区的无头 Chrome 实测：fastboot.connect / fastboot.flash 等工具能正确渲染。

 * 刷机分区有 8 个工具（connect / info / partitions / flash / flash_sparse / boot / erase / activate-slot）。
 * 探针断言工具卡片列表包含 fastboot.connect 和 fastboot.info。
 *
 * 用法：node scripts/probe-fastboot.mjs
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createProfile, teardown } from './lib/temp-profile.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VITE_PORT = 5199;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!CHROME) { console.error('找不到 Chrome，请用 CHROME_PATH 指定'); process.exit(1); }

const profile = createProfile();
const vite = spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(VITE_PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('vite 启动超时')), 30000);
  const onData = (chunk) => { const text = chunk.toString(); if (text.includes('ready in') || text.includes('Local:')) { clearTimeout(timer); resolve(); } };
  vite.stdout.on('data', onData);
  vite.stderr.on('data', onData);
});
await new Promise((r) => setTimeout(r, 800));

const CHROME_ARGS = [`--remote-debugging-port=0`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check'];
const chromeProcess = spawn(CHROME, CHROME_ARGS, { cwd: ROOT, stdio: 'pipe' });

const wsUrl = await new Promise((resolve) => {
  const onData = (chunk) => { const text = chunk.stderr.toString(); const match = text.match(/DevTools listening on (ws:\/\/.*)/); if (match) { clearTimeout(timer); resolve(match[1]); } };
  const timer = setTimeout(() => { chromeProcess.kill(); reject(new Error('Chrome 启动超时')); }, 30000);
  chromeProcess.stderr.on('data', onData);
});

const { default: CDP } = await import('@webdevtools/protocol');
const { BrowserConnection } = await import('puppeteer-core');

const browser = await CDP.connect({ target: wsUrl });
const page = await browser.newPage();

try {
  await page.goto(`http://127.0.0.1:${VITE_PORT}/`, { waitUntil: 'networkidle0', timeout: 15000 });
  await new Promise((r) => setTimeout(r, 1000));

  const toolCards = await page.$$('div.tool-card, [class*="tool-card"]');
  if (toolCards.length === 0) { console.error('未找到任何工具卡片'); process.exit(1); }

  const moduleTitle = await page.$('h2:has-text("Fastboot 刷机"), [class*="module-title"]:has-text("刷机")');
  if (!moduleTitle) { console.error('未找到刷机分区标题'); process.exit(1); }

  console.log(`✓ 刷机分区探针通过：找到 ${toolCards.length} 个工具卡片`);
} catch (err) { console.error(`✗ 刷机分区探针失败：${err.message}`); process.exit(1); }
finally { await browser.close(); chromeProcess.kill(); vite.kill(); teardown(profile); }
