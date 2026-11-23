/**
 * 多端适配审计。
 *
 * 手工把浏览器拖成四个宽度逐个点导航，靠的是眼睛和记性，改一次样式就得重来。
 * 这个脚本把「适配是否过关」变成可执行的硬指标：
 *
 * 1. 横向溢出 —— 页面出现左右滚动条，内容被挤到屏幕外
 * 2. 越界元素 —— 元素右边缘超出视口（溢出常由它引起，但根元素没滚动时也要抓）
 * 3. 触控目标 —— 窄屏下可点区域小于 44px，手指点不中
 * 4. 抽屉出口 —— 窄屏侧边栏展开后，点遮罩与按 Esc 都要能关掉
 *
 * 只在窄屏（≤ 768px）检查触控目标：桌面端 32px 高的按钮是 Apple HIG 的
 * macOS 常规尺寸，硬拉到 44px 只会让界面变得臃肿。
 *
 * 用法：node scripts/verify-layout.mjs [--json]
 * 前置：先 npm run build（读 dist/），并需要一个可用的 Chrome
 * 退出码：0 全过；1 有 P0 问题（溢出 / 越界 / 遮挡 / 抽屉关不掉）
 */

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createProfile, teardown } from './lib/temp-profile.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const JSON_OUT = process.argv.includes('--json');

/**
 * 视口矩阵：宽度 × 高度两维。
 *
 * 上一版只有四档宽度、高度统统写死 900px。本轮把高度加进来才看清：
 * 手机横屏（812×375）下侧边栏九个导航项被 flex 压扁到 **24px**，
 * 顶栏按钮 26px —— 全部低于 44px 命中区，而四档宽度在全绿时一句都没提。
 * 因为 375 / 768 / 1024 / 1440 配 900px 高，纵向从来没紧张过。
 *
 * `touch` 标记这一档是不是手指操作的设备。它决定两件事：
 * 1. 审计要不要开触控模拟（`Emulation.setTouchEmulationEnabled`）——
 *    不开的话 `(pointer: coarse)` 永远是 false，按它写的样式一条都不生效；
 * 2. 要不要按 44px 判命中区。判据读页面自己的 `matchMedia('(pointer: coarse)')`，
 *    而不是这里的标记 —— 审计要量「浏览器实际认成了什么」，不是「我以为它认成了什么」。
 */
const VIEWPORTS = [
  { w: 375, h: 812, touch: true, label: '手机竖屏' },
  { w: 768, h: 1024, touch: true, label: '平板竖屏' },
  { w: 1024, h: 768, touch: false, label: '平板横屏' },
  { w: 1440, h: 900, touch: false, label: '桌面' },
  { w: 812, h: 375, touch: true, label: '手机横屏' },
  { w: 768, h: 500, touch: true, label: '平板矮窗' },
  { w: 1024, h: 600, touch: false, label: '桌面矮窗' },
  /*
   * 1440×420：笔记本外接 1366×768 屏再被浏览器工具栏与书签栏吃掉一截之后
   * 常见的高度。这一档不是为了凑数 —— `nav-item` 的 `flex-shrink` 缺陷
   * 只在「高度装不下九个导航项」时出现（约 420px 以下），
   * 1024×600 实测仍是 34px，全绿。少这一档，那条修复就没有判据守着。
   */
  { w: 1440, h: 420, touch: false, label: '桌面极矮' },
];
/** 导航里的分区 id，逐个点进去量 */
const MODULES = ['device', 'apps', 'display', 'files', 'system', 'battery', 'diagnostics', 'monitor', 'network', 'vendor', 'terminal', 'audit'];
/** 窄屏判定阈值：低于它按 44px 判命中区（触控设备另有判据，见 VIEWPORTS 注释） */
const TOUCH_BREAKPOINT = 768;
/** WCAG 2.5.5 / Apple HIG 的最小可点区域 */
const MIN_TARGET = 44;

/**
 * 导航项的声明高度下限（`layout.css` 的 `height: 34px` 减去 1px 舍入）。
 *
 * 为什么鼠标设备也要管这一个尺寸：44px 那条是「手指点得中」，
 * 而这条是「字看得清」。1440×380 的矮桌面窗口实测九项各被压到 25px，
 * 中文标签上下各被截掉半行 —— 不是点不中，是读不出来。两者是不同缺陷，
 * 判据也不能合并：把桌面的按钮一律拉到 44px 会让界面变臃肿，
 * 但「导航项不许被压得比声明值矮」对任何指针设备都成立。
 */
const NAV_ITEM_MIN = 33;

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};

const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p === '/' || !extname(p)) p = '/index.html';
    const buf = await readFile(join(DIST, normalize(p)));
    res.writeHead(200, { 'Content-Type': MIME[extname(p)] || 'application/octet-stream' });
    res.end(buf);
  } catch {
    res.writeHead(404);
    res.end('nf');
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

/*
 * 浏览器路径解析。
 *
 * 只做「找得到就用」：不给用户装浏览器，也不猜版本。
 * 找不到就明确说清该装什么、或用 CHROME_PATH 指过去 ——
 * 静默跳过会让「没测」看起来像「没问题」，那是最坏的结果。
 */
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const CHROME = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!CHROME) {
  console.error(
    '找不到 Chrome。本脚本需要无头 Chrome 做真实渲染测量，请安装 Chrome，' +
      '或用 CHROME_PATH=/path/to/chrome 指定路径。',
  );
  process.exit(1);
}

/** 起一个 Chrome 并拿到 CDP 连接 */
async function launch(vp) {
  /*
   * 每档视口一个独立 profile。路径里带视口尺寸只为残留时看得懂是谁的，
   * 唯一性由 `createProfile()` 保证 —— 原来那版拼的是 `pid`，同一轮八档互不冲突，
   * 但跑完一个都不删，八份目录全留在系统临时目录里。
   */
  const profileDir = createProfile(`layout-${vp.w}x${vp.h}`);
  const child = spawn(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--remote-debugging-port=0',
      `--window-size=${vp.w},${vp.h}`,
      `--user-data-dir=${profileDir}`,
      `http://127.0.0.1:${port}/index.html`,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('等待 Chrome 调试端口超时')), 20000);
    child.stderr.on('data', (d) => {
      buf += d.toString();
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
  });

  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });

  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((r) => {
      const i = ++id;
      pending.set(i, r);
      ws.send(JSON.stringify({ id: i, method, params, sessionId }));
    });

  const { result: targets } = await send('Target.getTargets');
  const page = targets.targetInfos.find((t) => t.type === 'page');
  const { result: attached } = await send('Target.attachToTarget', {
    targetId: page.targetId,
    flatten: true,
  });
  const sid = attached.sessionId;

  /*
   * 取表达式结果。
   *
   * 这里必须把异常喊出来：CDP 出错时 `result.result` 是 undefined，
   * 静默返回 undefined 会让上层把「量不到」当成「没问题」，
   * 审计脚本自己假通过是最坏的结果。
   */
  const evaluate = async (expression) => {
    // awaitPromise：关闭抽屉这类操作触发的是框架异步重渲染，同步读状态会读到旧值
    const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sid);
    if (response.error) throw new Error(`CDP 错误：${response.error.message}`);
    if (response.result?.exceptionDetails) {
      const d = response.result.exceptionDetails;
      throw new Error(`页面表达式抛错：${d.exception?.description ?? d.text}`);
    }
    return response.result?.result?.value;
  };

  return { child, ws, send, sid, evaluate, profileDir };
}

/**
 * 页面测量。
 *
 * 溢出分两种，都要抓：
 * - **滚动型**：文档被撑宽，出现横向滚动条
 * - **裁剪型**：祖先容器是 overflow-x:hidden，超出的内容直接被切掉 ——
 *   这种更隐蔽，页面上看不到滚动条，但那部分内容用户永远看不到。
 *   `.content` 就是 overflow-x:hidden，所以只查 scrollWidth 会漏掉真正的溢出。
 *
 * 触控目标按「设备是不是手指操作」判定，而不是按视口宽度。
 *
 * 上一版写的是 `vw <= 768`，于是 812×375 的手机横屏被当成桌面：
 * 触控检查整段跳过，而那一档恰恰是问题最严重的 —— 九个导航项被压到 24px。
 * 宽度不是判据，`(pointer: coarse)` 才是；这里读页面自己的 matchMedia，
 * 不读外面传进来的期望值 —— 审计要量「浏览器实际认成了什么」。
 *
 * `scope` 是本次测量的范围选择器（可选）。弹层打开时传 `.guide-sheet`：
 * 那层遮罩本来就该盖住背景，把被盖住的按钮算成「点不到」是审计脚本自己搞错了对象。
 */
const MEASURE = (touchBreakpoint, minTarget, navItemMin, scope) => `(() => {
  const TOUCH_MAX = ${Number(touchBreakpoint)};
  const MIN_TARGET = ${Number(minTarget)};
  const NAV_ITEM_MIN = ${Number(navItemMin)};
  const SCOPE = ${scope ? JSON.stringify(scope) : 'null'};
  const vw = window.innerWidth;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const touch = coarse || vw <= TOUCH_MAX;
  const styleOf = (el) => getComputedStyle(el);
  const root = SCOPE ? document.querySelector(SCOPE) : document.body;
  if (SCOPE && !root) return null;

  /* 找最近的横向裁剪祖先：滚动型返回 'scroll'，裁剪型返回 'clip'，都没有返回 null */
  const clipAncestor = (el) => {
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const ox = styleOf(n).overflowX;
      if (ox === 'auto' || ox === 'scroll') return { mode: 'scroll', node: n };
      if (ox === 'hidden' || ox === 'clip') return { mode: 'clip', node: n };
    }
    return null;
  };

  const docOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;

  const overflowing = [];
  const clipped = [];
  const smallMap = new Map();
  const seen = new Set();

  for (const el of root.querySelectorAll('*')) {
    const cs = styleOf(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    if (cs.position === 'fixed') continue;

    /*
     * 1. 溢出判定。
     *
     * 基准不是视口，而是「最近裁剪祖先的右边缘」—— 侧边栏占掉左侧 236px 之后，
     * 内容区右边界比视口左移了同样的距离；元素越过内容区、但还没越过视口时，
     * 只按视口比会漏判，而那部分内容已经被 overflow-x:hidden 切掉了。
     */
    const anc = clipAncestor(el);
    const limit = anc ? anc.node.getBoundingClientRect().right : vw;
    if (rect.right > limit + 1) {
      const cls = typeof el.className === 'string' ? el.className : '';
      const key = (cls || el.tagName) + '@' + Math.round(rect.right);
      if (!seen.has(key)) {
        seen.add(key);
        const item = {
          tag: el.tagName.toLowerCase(),
          cls,
          right: Math.round(rect.right),
          width: Math.round(rect.width),
        };
        // 可滚动容器里的横向滚动是刻意设计（宽表格），不算缺陷；被裁掉才是缺陷
        if (!anc) overflowing.push(item);
        else if (anc.mode === 'clip') {
          clipped.push({
            ...item,
            hidden: Math.round(rect.right - limit),
            by: typeof anc.node.className === 'string' ? anc.node.className : anc.node.tagName,
          });
        }
      }
    }

    // 2. 触控目标（手指操作设备）
    if (touch) {
      const clickable =
        el.tagName === 'BUTTON' ||
        el.tagName === 'SELECT' ||
        el.tagName === 'A' ||
        el.getAttribute('role') === 'button' ||
        el.getAttribute('role') === 'switch' ||
        el.classList.contains('switch');
      if (clickable && !el.disabled && rect.height < MIN_TARGET - 0.5) {
        /*
         * 按「类名 + 高度」聚合计数。
         *
         * 一个分区里同样的按钮会重复出现十几次（每个导航项、每张卡片的执行键），
         * 逐条上报只会刷屏。聚合成「哪一类控件、多高、几个」才能直接定位要改哪条 CSS。
         */
        const cls = typeof el.className === 'string' ? el.className : '';
        const key = cls + '|' + Math.round(rect.height);
        const hit = smallMap.get(key);
        if (hit) hit.count++;
        else {
          smallMap.set(key, {
            tag: el.tagName.toLowerCase(),
            cls,
            h: Math.round(rect.height),
            sample: (el.textContent || '').trim().slice(0, 14),
            count: 1,
          });
        }
      }
    }
  }

  const smallTargets = [...smallMap.values()].sort((a, b) => b.count - a.count);
  const smallTotal = smallTargets.reduce((s, t) => s + t.count, 0);

  /*
   * 3. 遮挡判定：中心点命中测试。
   *
   * 「看得到但点不到」是最典型的窄屏事故 —— 抽屉盖住内容、
   * 固定条压住首行按钮。用 elementFromPoint 打中心点，
   * 命中的不是自己也不是自己的后代，就说明它被什么东西挡住了。
   *
   * **必须先排除「被自己的滚动容器滚出去」**：视口一矮，侧边栏导航
   * 与偏好面板正文都会出现滚动，此时第 10 个导航项的矩形仍在页面上，
   * 但它已经被裁到容器外 —— 中心点命中的是紧挨着的页脚按钮。
   * 不加这一条，矮视口下每个滚动列表都会报一条「被遮挡」，
   * 而那不是缺陷（用户滚一下就能点到），是审计脚本自己搞错了对象。
   * 反过来也不能直接跳过：把「滚出去」的条数单独记下来，
   * 免得「没测」和「没问题」长得一样。
   */
  const clipRectOf = (el) => {
    let box = { left: 0, top: 0, right: vw, bottom: window.innerHeight };
    for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
      const cs2 = styleOf(n);
      const oy = cs2.overflowY;
      if (oy !== 'auto' && oy !== 'scroll' && oy !== 'hidden' && oy !== 'clip') continue;
      const nr = n.getBoundingClientRect();
      box = {
        left: Math.max(box.left, nr.left),
        top: Math.max(box.top, nr.top),
        right: Math.min(box.right, nr.right),
        bottom: Math.min(box.bottom, nr.bottom),
      };
    }
    return box;
  };

  const covered = [];
  const coveredSeen = new Set();
  let scrolledOut = 0;
  for (const el of root.querySelectorAll('button, a, select, .switch')) {
    const cs = styleOf(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || el.disabled) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (r.left < 0 || r.right > vw) continue;
    const box = clipRectOf(el);
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    // 中心点落在裁剪框外 = 滚出去了，不是被盖住
    if (cx < box.left || cx > box.right || cy < box.top || cy > box.bottom) {
      scrolledOut++;
      continue;
    }
    const hit = document.elementFromPoint(cx, cy);
    if (!hit) continue;
    if (hit === el || el.contains(hit) || hit.contains(el)) continue;
    const key = (typeof el.className === 'string' ? el.className : el.tagName) + '|' +
      (typeof hit.className === 'string' ? hit.className : hit.tagName);
    if (coveredSeen.has(key)) continue;
    coveredSeen.add(key);
    covered.push({
      tag: el.tagName.toLowerCase(),
      cls: typeof el.className === 'string' ? el.className : '',
      sample: (el.textContent || '').trim().slice(0, 14),
      by: (typeof hit.className === 'string' && hit.className) || hit.tagName.toLowerCase(),
    });
  }

  /*
   * 4. 导航项是否被压得比声明值矮。
   *
   * 与遮挡判定分开：被压扁的导航项「点得到、也没被盖住」，
   * 只是文字上下被截掉半行。它不会出现在上面任何一条判据里，
   * 所以必须单独量 —— 1440×380 就是这么漏过去的，直到本轮加了矮视口档。
   */
  const navItems = [...document.querySelectorAll('.nav-item')];
  const squashed = navItems
    .map((el) => ({ h: Math.round(el.getBoundingClientRect().height), t: (el.textContent || '').trim() }))
    .filter((item) => item.h < NAV_ITEM_MIN);

  return {
    vw,
    vh: window.innerHeight,
    coarse,
    docOverflow,
    scrolledOut,
    squashed,
    squashedCount: squashed.length,
    overflowing: overflowing.slice(0, 12),
    overflowingCount: overflowing.length,
    clipped: clipped.slice(0, 12),
    clippedCount: clipped.length,
    covered: covered.slice(0, 12),
    coveredCount: covered.length,
    smallTargets,
    smallTargetCount: smallTotal,
  };
})()`;

/** 点一个导航项（用文本匹配，比选择器稳） */
const clickModule = (id) => `(() => {
  const btns = [...document.querySelectorAll('.nav-item')];
  const idx = ${JSON.stringify(MODULES)}.indexOf(${JSON.stringify(id)});
  if (btns[idx]) { btns[idx].click(); return true; }
  return false;
})()`;

/**
 * 展开当前分区所有工具卡片。
 *
 * 表单控件、危险确认区、结果预览都只在展开后才存在。
 * 不展开就量，等于只审计了卡片标题。
 */
const expandAll = `(() => {
  let n = 0;
  for (const head of document.querySelectorAll('.tool__head')) {
    if (head.closest('.tool')?.dataset.expanded === 'true') continue;
    if (head.disabled) continue;
    head.click();
    n++;
  }
  return n;
})()`;

/** 打开「连接步骤」弹层 —— 它是唯一的全屏浮层，最容易被忽略 */
const openGuide = `(() => {
  const btn = [...document.querySelectorAll('.connect-strip .btn')].find(
    (b) => (b.textContent || '').includes('连接步骤'),
  );
  if (!btn) return false;
  btn.click();
  return true;
})()`;

const closeGuide = `(() => {
  const sheet = document.querySelector('.guide-sheet__close');
  if (sheet) { sheet.click(); return true; }
  return false;
})()`;

/** 打开「偏好设置」弹层 —— 六项偏好都藏在这里，漏测等于漏掉整个面板 */
const openSettings = `(() => {
  const btn = document.querySelector('.titlebar__settings');
  if (!btn) return false;
  btn.click();
  return true;
})()`;

const closeSettings = `(() => {
  const sheet = document.querySelector('.settings-sheet .settings-head .btn');
  if (sheet) { sheet.click(); return true; }
  return false;
})()`;

/** 切换侧边栏抽屉（窄屏唯一的分区入口，必须单独走查） */
const toggleSidebar = `(() => {
  const btn = document.querySelector('.titlebar__menu');
  // display:none 的元素点不到也没意义，按可见性判断
  if (!btn || btn.getBoundingClientRect().width === 0) return false;
  btn.click();
  return true;
})()`;

/*
 * 抽屉的两个关闭路径 —— 行为级断言，不只是看样式。
 *
 * 两个探针都是 async 并等两帧：点下去之后 Preact 要重新渲染才会把
 * `data-open` 写回 DOM，同步读会永远读到 'true'，把能关的抽屉判成关不掉。
 * 用 requestAnimationFrame 而不是 setTimeout：帧对齐才是渲染完成的信号。
 *
 * 点遮罩：抽屉右侧紧挨着的内容区任意位置取一点，从命中元素核对确实是遮罩
 * 本尊（而不是被别的图层压着），再用真实 click 事件触发。
 */
const closeDrawerByScrim = `(async () => {
  const sb = document.querySelector('.sidebar');
  if (!sb || sb.dataset.open !== 'true') return 'skip';
  const scrim = document.querySelector('.sidebar-scrim');
  if (!scrim) return false;
  const r = scrim.getBoundingClientRect();
  const x = Math.min(r.right - 8, innerWidth - 8);
  const y = Math.round(r.top + r.height / 2);
  const hit = document.elementFromPoint(x, y);
  if (!hit || hit !== scrim) return false;
  scrim.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return sb.dataset.open !== 'true';
})()`;

/* 按 Esc：document 级 keydown，抽屉关闭后才能继续用主区域 */
const closeDrawerByEscape = `(async () => {
  const sb = document.querySelector('.sidebar');
  if (!sb || sb.dataset.open !== 'true') return 'skip';
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return sb.dataset.open !== 'true';
})()`;

/*
 * 「下面还有」提示 —— 极矮窗口下的可滚可见性。
 *
 * 这一条与前四条判据测的是不同的东西：溢出 / 遮挡 / 压扁都是「坏掉了」，
 * 而这一条测的是「好的但用户不知道」。九个分区在 1440×420 下装不下，
 * 容器能滚，但 macOS 默认隐藏滚动条 —— 界面上没有任何迹象告诉用户
 * 最后两项存在。判据说三件事：
 *   1. 装不下时必须挂 `data-more="true"`（提示得出来）
 *   2. 滚到底必须撤掉（提示得会退休，否则骗人一直往下滚）
 *   3. 装得下时必须不挂（不该在能一屏看全时凭空长出一个箭头）
 *
 * 只在 `.sidebar__nav` 真实可滚时检查第 2 条 —— 容器装得下时无从谈起。
 */
const probeScrollHint = `(async () => {
  const wrap = document.querySelector('.sidebar__navwrap');
  const nav = document.querySelector('.sidebar__nav');
  if (!wrap || !nav) return { missing: true };

  const scrollable = nav.scrollHeight - nav.clientHeight > 2;
  const atTop = wrap.dataset.more === 'true';

  // 滚到底再看一次。用真实赋值而不是 scrollTo({behavior:'smooth'})：
  // 平滑滚动要等若干帧，判据不能靠猜时长。
  let atBottom = null;
  if (scrollable) {
    nav.scrollTop = nav.scrollHeight;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    atBottom = wrap.dataset.more === 'true';
    nav.scrollTop = 0;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }

  // 渐隐真的生效了吗：mask-image 是不是挂着（只查属性会被「写了但没应用」骗过）
  const masked = getComputedStyle(nav).maskImage !== 'none' ||
    getComputedStyle(nav).webkitMaskImage !== 'none';

  return {
    missing: false,
    scrollable,
    atTop,
    atBottom,
    masked,
    clientHeight: nav.clientHeight,
    scrollHeight: nav.scrollHeight,
  };
})()`;

const results = [];
/** 抽屉关闭路径的行为断言结果 */
const drawerClose = [];
/** 「下面还有」提示的逐视口结果 */
const scrollHints = [];

/*
 * 逐宽度、逐分区测量。
 *
 * 任一环节抛错都直接让整轮失败：审计脚本报不出问题，
 * 比报出问题更危险 —— 它会让「没测」看起来像「没问题」。
 */
try {
  for (const vp of VIEWPORTS) {
    const { w: width, h: height } = vp;
    const { child, ws, send, sid, evaluate, profileDir } = await launch(vp);
    try {
      await send(
        'Emulation.setDeviceMetricsOverride',
        { width, height, deviceScaleFactor: 1, mobile: vp.touch },
        sid,
      );
      /*
       * 触控模拟必须显式开。
       *
       * `setDeviceMetricsOverride` 的 `mobile:true` 只改视口与 UA 语义，
       * **不会**让 `(pointer: coarse)` 变 true（本轮实测：仍是 fine）。
       * 不开这一句，媒体查询里那整段 44px 命中区样式一条都不生效，
       * 审计量到的是「桌面尺寸在手机视口下的样子」—— 一个不存在的组合。
       */
      if (vp.touch) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, sid);
      await new Promise((r) => setTimeout(r, 1800));

      // 页面没渲染出来就直接失败，不许拿空白页当「无溢出」
      const navCount = await evaluate('document.querySelectorAll(".nav-item").length');
      if (!navCount) throw new Error(`${width}×${height} 下导航未渲染，无法审计`);

      // 触控期望与实际必须一致，否则这一档的判定基准就是假的
      const coarse = await evaluate(`matchMedia('(pointer: coarse)').matches`);
      if (coarse !== vp.touch) {
        throw new Error(
          `${width}×${height} 触控模拟未生效：期望 coarse=${vp.touch}，实际 ${coarse}。` +
            '这一档量到的不是真实设备的尺寸，结论不能采信',
        );
      }

      /** 量一次并入库。scope 限定测量范围，避免把「被模态盖住的背景」算成缺陷 */
      const measure = async (moduleId, state, scope = null) => {
        const data = await evaluate(MEASURE(TOUCH_BREAKPOINT, MIN_TARGET, NAV_ITEM_MIN, scope));
        if (!data) throw new Error(`${width}×${height} / ${moduleId} / ${state} 测量结果为空`);
        results.push({ width, moduleId, state, ...data });
      };

      for (const moduleId of MODULES) {
        const ok = await evaluate(clickModule(moduleId));
        if (!ok) continue;
        // 给渲染与动画留一帧以上时间
        await new Promise((r) => setTimeout(r, 260));
        await measure(moduleId, '折叠');

        // 展开全部卡片再量一遍：表单、确认区、结果区都藏在展开态里
        const expanded = await evaluate(expandAll);
        if (expanded) {
          await new Promise((r) => setTimeout(r, 200));
          await measure(moduleId, '展开');
          await evaluate(expandAll); // 收起，避免影响下一个分区
          await new Promise((r) => setTimeout(r, 120));
        }
      }

      /*
       * 导航「下面还有」提示。
       *
       * 放在分区循环之后、弹层之前：此时导航回到常态（没展开卡片、
       * 没被弹层盖住），量到的是用户真看到的那一屏。
       */
      const hint = await evaluate(probeScrollHint);
      scrollHints.push({ width, height, label: vp.label, ...hint });

      /*
       * 浮层单独量一次，且只量浮层内部（scope = .guide-sheet）。
       *
       * 遮罩天生要盖住背景 —— 把被盖住的按钮算成「点不到」，
       * 等于要求模态框不许挡内容。真正要验的是浮层自己有没有溢出、
       * 内部按钮够不够大、关闭键能不能点到。
       */
      if (await evaluate(openGuide)) {
        await new Promise((r) => setTimeout(r, 320));
        await measure('guide', '弹层', '.guide-sheet');
        await evaluate(closeGuide);
        await new Promise((r) => setTimeout(r, 160));
      }

      /*
       * 偏好设置弹层：与连接步骤同理，只量面板内部。
       * 这是唯一能从顶栏进入的弹层，此前从未被任何脚本测量过。
       */
      if (await evaluate(openSettings)) {
        await new Promise((r) => setTimeout(r, 320));
        await measure('settings', '弹层', '.settings-sheet');
        await evaluate(closeSettings);
        await new Promise((r) => setTimeout(r, 160));
      }

      /*
       * 侧边栏抽屉：只在窄屏存在（>860px 时汉堡按钮被 display:none）。
       * 抽屉是窄屏下唯一的分区入口，它自身的溢出与触控尺寸必须单独量。
       *
       * 只量 `.sidebar` 内部同理：抽屉展开时正是要盖住主区域和汉堡按钮，
       * 拿背景元素判遮挡只会得到「抽屉不该存在」这种无意义结论。
       */
      if (width <= 860 && (await evaluate(toggleSidebar))) {
        await new Promise((r) => setTimeout(r, 320));
        await measure('sidebar', '抽屉', '.sidebar');

        /*
         * 抽屉必须能关掉 —— 这是本轮抓到的真缺陷。
         *
         * 抽屉盖住了汉堡按钮、又没有遮罩和 Esc 键，打开后除了点导航项
         * 跳到别的分区，用户没有任何退出路径；而点导航项只在「想换分区」时成立，
         * 想留在原分区继续看的用户会被永久困住。
         * 所以这里做行为断言：点遮罩要能关、按 Esc 要能关，缺一即为 P0。
         *
         * 两条路径必须各自从「抽屉已打开」起手，所以要按实际状态复位 ——
         * 遮罩那条失败时抽屉仍然开着，这时再点一次汉堡按钮是「关」而不是「开」，
         * 结果 Esc 那条永远拿到 'skip'，等于漏测。
         */
        const isOpen = () => evaluate(`document.querySelector('.sidebar')?.dataset.open === 'true'`);
        const ensureOpen = async () => {
          if (!(await isOpen())) await evaluate(toggleSidebar);
          await new Promise((r) => setTimeout(r, 320));
        };

        const byScrim = await evaluate(closeDrawerByScrim);
        await ensureOpen();
        const byEscape = await evaluate(closeDrawerByEscape);
        drawerClose.push({ width, height, byScrim, byEscape });

        // 复位：两条路径都失败时抽屉仍开着，收回去，避免污染后续测量
        if (await isOpen()) {
          await evaluate(toggleSidebar);
          await new Promise((r) => setTimeout(r, 200));
        }
      }
    } finally {
      ws.close();
      /*
       * 等 Chrome 真的退再删 profile。这一档的目录只服务这一档视口，
       * 八档各自回收 —— 原来那版把 `child.kill()` 之后就不管了，
       * 八份 profile 目录（约 4.6 MB 一份）全留在系统临时目录里。
       */
      await teardown({ children: [child], profiles: [profileDir] });
    }
  }
} catch (error) {
  console.error(`审计中断：${error instanceof Error ? error.message : String(error)}`);
  server.close();
  process.exit(1);
}

server.close();

/* ─────────────── 判定 ─────────────── */

/**
 * P0：内容被挤出视口、被裁掉、被挡住、导航项被压扁，或抽屉关不掉 ——
 *     用户看不到、点不到、读不出、或出不去。
 * P1：手指操作下可点区域过小，手指点不中。
 */
const isP0 = (r) =>
  r.docOverflow > 1 ||
  r.overflowingCount > 0 ||
  r.clippedCount > 0 ||
  r.coveredCount > 0 ||
  r.squashedCount > 0;
const p0 = results.filter(isP0);
const p1 = results.filter((r) => r.smallTargetCount > 0);
/** 抽屉关不掉的宽度：true/false/'skip'，只有 false 才算缺陷 */
const drawerStuck = drawerClose.filter((d) => d.byScrim === false || d.byEscape === false);
/**
 * 「下面还有」提示的失败项。
 *
 * 三态各算一条缺陷，而不是只判「装不下时有没有提示」：
 * - 装不下 + 顶部没提示 → 用户不知道能滚（这条提示存在的唯一理由）
 * - 装不下 + 滚到底还提示 → 骗人继续滚，比没提示更坏
 * - 装不下 + 渐隐没生效 → `data-more` 挂上了但样式没跟上，
 *   箭头在、渐隐不在，看起来像界面画错了
 * 装得下那一档不挂提示是对的，不进缺陷。
 */
const hintFails = scrollHints.filter(
  (h) => h.missing || (h.scrollable && !(h.atTop && !h.atBottom && h.masked)),
);

if (JSON_OUT) {
  console.log(
    JSON.stringify(
      {
        results,
        drawerClose,
        scrollHints,
        p0: p0.length,
        p1: p1.length,
        drawerStuck: drawerStuck.length,
        hintFails: hintFails.length,
      },
      null,
      2,
    ),
  );
} else {
  console.log('多端适配审计（视口档 × 分区）\n');
  for (const vp of VIEWPORTS) {
    const rows = results.filter((r) => r.width === vp.w && r.vh === vp.h);
    if (rows.length === 0) continue;
    const bad = rows.filter(isP0);
    const small = rows.filter((r) => r.smallTargetCount > 0);
    const touchTag = vp.touch ? '触控' : '鼠标';
    console.log(
      `${vp.w}×${vp.h} ${vp.label}（${touchTag}）—— ${rows.length} 次测量，溢出 ${bad.length}，触控不达标 ${small.length}`,
    );
    for (const r of bad) {
      console.log(
        `  ✗ ${r.moduleId}（${r.state}）：文档横向溢出 ${r.docOverflow}px，越界 ${r.overflowingCount} 个，被裁 ${r.clippedCount} 个，被遮挡 ${r.coveredCount} 个，导航压扁 ${r.squashedCount} 个`,
      );
      if (r.squashedCount > 0) {
        console.log(
          `      导航项高 ${r.squashed[0].h}px（应 ≥ ${NAV_ITEM_MIN}px）：「${r.squashed[0].t}」等 ${r.squashedCount} 项`,
        );
      }
      for (const o of r.overflowing.slice(0, 4)) {
        console.log(`      ${o.tag}.${o.cls || '（无类名）'} 右边缘 ${o.right}px，宽 ${o.width}px`);
      }
      for (const o of r.clipped.slice(0, 4)) {
        console.log(
          `      ${o.tag}.${o.cls || '（无类名）'} 被 .${o.by} 裁掉 ${o.hidden}px（右边缘 ${o.right}px）`,
        );
      }
      for (const o of r.covered.slice(0, 4)) {
        console.log(`      ${o.tag}.${o.cls || '（无类名）'}「${o.sample}」被 .${o.by} 盖住`);
      }
    }
    if (small.length) {
      /*
       * 合并所有分区、所有状态的同类控件。
       * 同一个侧边栏按钮在每个分区里都会出现一次，按分区报只会看到十条一样的结论。
       */
      const merged = new Map();
      for (const r of small) {
        for (const t of r.smallTargets) {
          const key = t.cls + '|' + t.h;
          const hit = merged.get(key);
          if (hit) hit.count += t.count;
          else merged.set(key, { ...t, count: t.count });
        }
      }
      const list = [...merged.values()].sort((a, b) => b.count - a.count);
      if (list.length) {
        const total = list.reduce((s, t) => s + t.count, 0);
        console.log(`  ! 触控目标：${total} 处低于 ${MIN_TARGET}px，涉及 ${list.length} 类控件`);
        for (const t of list) {
          console.log(
            `      ${t.tag}.${t.cls || '（无类名）'} 高 ${t.h}px × ${t.count}  「${t.sample}」`,
          );
        }
      }
    }
  }
  /*
   * 抽屉关闭路径单独汇总。
   *
   * 单独报而不是并进 P0 计数，是因为它的症状和「溢出」完全不同：
   * 溢出是「看不到」，抽屉关不掉是「出不去」，定位时要看的地方也不一样。
   */
  if (drawerClose.length) {
    console.log('\n抽屉关闭路径：');
    for (const d of drawerClose) {
      const scrim = d.byScrim === 'skip' ? '未打开' : d.byScrim ? '可关' : '关不掉';
      const esc = d.byEscape === 'skip' ? '未打开' : d.byEscape ? '可关' : '关不掉';
      const mark = d.byScrim === false || d.byEscape === false ? '✗' : '✓';
      console.log(`  ${mark} ${d.width}×${d.height} —— 点遮罩：${scrim}，按 Esc：${esc}`);
    }
  }

  /*
   * 「下面还有」提示单独汇总。
   *
   * 与抽屉那条同理：它的症状是「不知道要滚」，既不是溢出也不是点不到，
   * 混进 P0 计数就分不清该改样式还是改逻辑。
   */
  if (scrollHints.length) {
    console.log('\n导航「下面还有」提示：');
    for (const h of scrollHints) {
      if (h.missing) {
        console.log(`  ✗ ${h.width}×${h.height} —— 找不到 .sidebar__navwrap，提示层未挂上`);
        continue;
      }
      if (!h.scrollable) {
        console.log(
          `  · ${h.width}×${h.height} —— 一屏装得下（${h.scrollHeight}/${h.clientHeight}px），未挂提示`,
        );
        continue;
      }
      const mark = h.atTop && !h.atBottom && h.masked ? '✓' : '✗';
      console.log(
        `  ${mark} ${h.width}×${h.height} —— 装不下（${h.scrollHeight}/${h.clientHeight}px）：` +
          `顶部${h.atTop ? '有' : '无'}提示，滚到底${h.atBottom ? '仍有' : '撤掉'}，渐隐${h.masked ? '生效' : '未生效'}`,
      );
    }
  }

  console.log(
    `\nP0（溢出/裁剪/遮挡）${p0.length} 项，P1（触控目标）${p1.length} 项，P0（抽屉关不掉）${drawerStuck.length} 项，P0（滚不动提示）${hintFails.length} 项`,
  );
}

process.exit(p0.length === 0 && drawerStuck.length === 0 && hintFails.length === 0 ? 0 : 1);
