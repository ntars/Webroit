/**
 * 分区探针的共用骨架：起 vite、起无头 Chrome、用全局 WebSocket 直写 CDP，然后按分区断言。
 *
 * 为什么会有这个文件：
 * 十一个分区的探针从 `probe-focus.mjs` 抄骨架时，把「怎么连 CDP」抄成了两句
 * `await import('@webdevtools/protocol')` 与 `await import('puppeteer-core')`。
 * 前者在 npm 上是 E404，后者从未登记在 `package.json` 里 —— 于是这十一份
 * 自 `30b90fe` 进入仓库起，一次都没有执行成功过，而它们的文件头写着「实测通过」。
 * 把连接段抽到这里，一是只留一份实现（Node 22 自带的全局 `WebSocket`，与
 * `probe-focus.mjs` 同源），二是让每份探针只剩「这个分区该长成什么样」这一件事，
 * 抄骨架时没有第二处可以抄错。
 *
 * 断言的三层，对应界面层真正的失效点：
 *   1. 分区被选中 —— 地址栏给 `?module=<id>`，导航项要真的变成 active；
 *      路由读错参数时页面不会报错，只会停在默认分区，卡片自然「找不到」。
 *   2. 卡片长出来了 —— 注册表里的工具必须渲染成 `article.tool[data-tool-id]`。
 *      `ModuleView` 用 `switch` 分发视图，新分区忘接一条 `case` 就是整块空白，
 *      而单测看不到这一层（它依赖真实 DOM）。
 *   3. 卡片能用 —— 点开必须展开（`data-expanded` 翻转），风险徽标必须带等级。
 *      卡片渲染出来但按钮没接 onClick，看起来与「能用」一模一样。
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createProfile, teardown } from './temp-profile.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

/** 找不到 Chrome 就没什么可测的了：报错要比「点了没反应」明确 */
const CHROME = CHROME_CANDIDATES.find((p) => existsSync(p));

/**
 * 直写 CDP 的最小客户端。
 *
 * 只做三件事：发命令、等对应 id 的响应、超时拒绝。
 * 超时守卫不是可选项：页面进入奇怪状态时某些调用永不返回，
 * 探针会静默挂死，比判失败更难查（`probe-focus.mjs` 的注释记着这次教训）。
 */
function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    let id = 0;
    const pending = new Map();
    socket.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const { ok, fail } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? fail(new Error(msg.error.message)) : ok(msg.result);
      }
    });
    socket.addEventListener('error', reject);
    socket.addEventListener('open', () =>
      resolve({
        send(method, params = {}, sessionId) {
          const mid = ++id;
          return new Promise((ok, fail) => {
            const timer = setTimeout(() => {
              pending.delete(mid);
              fail(new Error(`CDP 超时：${method}`));
            }, 15000);
            pending.set(mid, {
              ok: (v) => {
                clearTimeout(timer);
                ok(v);
              },
              fail: (e) => {
                clearTimeout(timer);
                fail(e);
              },
            });
            socket.send(JSON.stringify({ id: mid, method, params, sessionId }));
          });
        },
        close: () => socket.close(),
      }),
    );
  });
}

/**
 * 起一套页面并返回求值入口。
 *
 * 端口由调用方给：十一份探针各自占一个，避免上一轮残留的 vite 占着端口时，
 * 这一轮以「vite 启动超时」失败 —— 那种报错指向的是进程没退，不是页面有问题。
 */
async function openPage({ module, port, width = 1280, height = 900 }) {
  const vite = spawn(
    process.execPath,
    [join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort', '--host', '127.0.0.1'],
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
  await new Promise((r) => setTimeout(r, 600));

  // profile 每次新建：固定目录在上一轮异常退出时会留下 SingletonLock，
  // 下一次启动被判成「已有实例在跑」并秒退，表现为「Chrome 启动超时」
  const profile = createProfile(`probe-${module}`);
  const child = spawn(
    CHROME,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--remote-debugging-port=0',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${profile}`,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

  const browserWs = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('Chrome 启动超时')), 30000);
    child.stderr.on('data', (chunk) => {
      buf += chunk.toString();
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
  });

  const browser = await connect(browserWs);
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });

  const evaluate = async (expression) => {
    const result = await browser.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
    );
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? '求值异常');
    }
    return result.result.value;
  };

  await browser.send('Page.enable', {}, sessionId);
  await browser.send('Runtime.enable', {}, sessionId);
  await browser.send(
    'Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  /*
   * 分区靠 hash 而不是查询参数：`moduleOf()` 只认 `#/<id>`（`src/ui/routing/route.ts:103`）。
   * 早先的探针写的是 `?module=apps`，页面照常渲染，只是停在默认分区 ——
   * 于是「找不到卡片」被当成渲染坏了。地址写错的失败长得和功能坏掉一模一样。
   */
  await browser.send('Page.navigate', { url: `http://127.0.0.1:${port}/#/${module}` }, sessionId);

  for (let i = 0; i < 150; i++) {
    if (await evaluate('Boolean(document.querySelector(".app"))')) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  /**
   * 等渲染落定：两帧之后再读 DOM（Preact 的信号更新是异步的）。
   * 但无头 Chrome 在页面被判不可见时会掐掉 rAF，只等 rAF 会永不兑现，
   * 所以配 500 ms 兜底，谁先到算谁。
   */
  const settle = () =>
    evaluate(`new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(true); } };
      requestAnimationFrame(() => requestAnimationFrame(finish));
      setTimeout(finish, 500);
    })`);

  return {
    evaluate,
    settle,
    close: async () => {
      browser.close();
      await teardown({ children: [child, vite], profiles: [profile] });
    },
  };
}

/**
 * 跑一个分区的探针。
 *
 * @param {object} spec
 * @param {string} spec.label    中文分区名，用于报错
 * @param {string} spec.module   分区 id，与 `MODULES` 一致
 * @param {number} spec.port     vite 端口，十一份各占一个
 * @param {string[]} spec.keyIds 这个分区必须出现的工具 id（从注册表取，不猜）
 * @param {(ctx) => Promise<void>} [spec.extra] 分区特有的断言
 */
export async function probePartition({ label, module, port, keyIds, expectCards = true, extra }) {
  if (!CHROME) {
    console.error('找不到 Chrome，请用 CHROME_PATH 指定');
    process.exit(1);
  }

  const results = [];
  const check = (name, ok, detail = '') => {
    results.push({ name, ok, detail });
    console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? `：${detail}` : ''}`);
  };

  let page;
  let expand = async () => {};
  try {
    page = await openPage({ module, port });
    const { evaluate, settle } = page;

    /**
     * 确保某张卡是展开状态。
     *
     * 不能直接 click：展开是切换语义，上一段检查已经点开过第一张卡时，
     * 再点一次就把它关掉了 —— 于是「展开后有参数区」这条会红，
     * 而错的是探针不是界面。
     */
    expand = async (id) => {
      await evaluate(`(() => {
        const el = document.querySelector('article.tool[data-tool-id="${id}"]');
        if (!el) return false;
        if (el.dataset.expanded !== 'true') el.querySelector('.tool__head')?.click();
        return true;
      })()`);
      await settle();
    };

    // 1. 分区真的被选中
    const active = await evaluate(
      `document.querySelector('.nav-item[data-active="true"] .nav-item__text')?.textContent ?? ''`,
    );
    check('分区被选中', active.length > 0, active || '导航项没有 active 标记，路由可能没读到 ?module=');

    // 2. 卡片长出来了
    const cards = await evaluate(
      `[...document.querySelectorAll('article.tool')].map((el) => ({
        id: el.dataset.toolId ?? '',
        title: (el.querySelector('.tool__title')?.textContent ?? '').trim(),
        risk: el.querySelector('.risk')?.dataset.level ?? '',
        disabled: el.dataset.disabled === 'true',
        expanded: el.dataset.expanded === 'true',
      }))`,
    );
    /*
     * 品牌专区在预览期是有意不渲染卡片的（`VendorView` 的注释：预览收益低于噪音），
     * 所以那一条用 `expectCards: false` 关掉，由它自己的断言接管「0 张 + 说明齐全」。
     */
    if (expectCards) {
      check('分区里有工具卡片', cards.length > 0, `${cards.length} 张`);

      const missing = keyIds.filter((id) => !cards.some((card) => card.id === id));
      check(
        `${label}的关键工具都在页面上`,
        missing.length === 0,
        missing.length === 0 ? keyIds.join('、') : `缺 ${missing.join('、')}`,
      );
    }

    // 3. 每张卡都自洽：有 id、有标题、有风险等级；分类内 id 唯一
    const broken = cards.filter((card) => !card.id || !card.title || !card.risk);
    check(
      '每张卡都有 id、标题与风险等级',
      broken.length === 0,
      broken.length === 0 ? `${cards.length} 张全部完整` : `不全：${broken.map((c) => c.id || '(无 id)').join('、')}`,
    );
    const ids = cards.map((card) => card.id);
    check('卡片 id 不重复', new Set(ids).size === ids.length, `${ids.length} 张 / ${new Set(ids).size} 个 id`);

    const foreign = ids.filter((id) => !id.startsWith(`${module}.`));
    check(
      '页面上只有本分区的工具',
      foreign.length === 0,
      foreign.length === 0 ? `全部以 ${module}. 开头` : `混入 ${foreign.join('、')}`,
    );

    // 4. 卡片能用：点开要展开
    const firstId = ids[0];
    if (firstId) {
      const opened = await evaluate(`(() => {
        const el = document.querySelector('article.tool[data-tool-id="${firstId}"]');
        if (!el) return null;
        const head = el.querySelector('.tool__head');
        if (!head || head.disabled) return 'disabled';
        head.click();
        return 'clicked';
      })()`);
      await settle();
      const expanded = await evaluate(
        `document.querySelector('article.tool[data-tool-id="${firstId}"]')?.dataset.expanded ?? ''`,
      );
      check(
        '卡片能展开',
        opened === 'clicked' && expanded === 'true',
        opened === 'disabled' ? '卡片被锁住（设备不支持），展开按钮是 disabled' : `data-expanded=${expanded || '缺失'}`,
      );
    }

    if (extra) await extra({ evaluate, settle, check, expand });
  } catch (err) {
    check('探针执行', false, err.message);
  } finally {
    if (page) await page.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${label}：${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
