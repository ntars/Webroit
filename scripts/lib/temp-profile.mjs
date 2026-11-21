/**
 * 探针用的临时浏览器目录：建、收、清，只在这里实现一次。
 *
 * 为什么必须收成一处：
 *
 * 九份脚本各自起无头 Chrome，各自给 `--user-data-dir` 指一个目录。
 * 这个目录每次运行会写入 4.6–17 MB 的缓存、Local Storage、IndexedDB ——
 * 没人清就是纯垃圾。清点前的实际状态有三种坏法，全都在同一件事上出错：
 *
 * 1. **删了但会炸**：`probe-focus.mjs` 直接调 `rmSync(..., {force:true})`，
 *    没有 try。Chrome 子进程尚未释放文件句柄时 POSIX 的 `rmdir` 报
 *    `ENOTEMPTY`，异常一路冒到顶层，把**一个全绿的结果**改成退出码 1。
 *    连续三次实测：1 次 exit 0、2 次 exit 1，而三次输出都是「16 项，通过 16」。
 *    这条脚本在 CI 里，等于流水线有约三分之二的概率在成功上报红。
 * 2. **根本不删**：`probe-hydrate` / `probe-term-cancel` 建了目录，
 *    全文件零处清理。
 * 3. **固定路径、永不删**：`/tmp/probe-confirm-profile` 这类写死的路径，
 *    跑一次留一个，路径里带 pid 或随机串的那些同样跑完就成孤儿。
 *
 * 实测残留：本机 14 个目录、合计 281 MB。这不是「偶尔一点缓存」。
 *
 * 两条设计约束：
 *
 * - **清理失败绝不能改变退出码。** 校验脚本的退出码是判据的结论，
 *    不是磁盘状态。删不掉就 warn 一句、把路径打出来，让人手动处理；
 *    让清理把绿灯改成红灯，等于用噪声掩盖真结论。
 * - **目录名必须唯一且带可识别前缀。** 固定名在上一轮异常退出后会留
 *    `SingletonLock`，下一次启动被判成「已有实例在跑」并秒退，表现为
 *    「Chrome 启动超时」—— 而真因是上一轮的残留。前缀统一为 `webroit-`，
 *    另外让「有没有漏删」这件事可以被一条命令数出来。
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 所有临时目录的统一前缀，`sweepStale()` 与校验脚本都按它认 */
export const PREFIX = 'webroit-';

/**
 * 尚未回收的目录。进程退出时兜底扫一遍。
 *
 * 用 Set 而不是单个变量：`verify-layout` 一次运行要开八档视口，
 * 每一档一个目录，逐个建、逐个删，中途有一档失败不能连累其余。
 */
const live = new Set();

/**
 * 建一个唯一命名的临时目录。
 *
 * @param {string} tag 用途标签，出现在目录名里，残留时一眼看出是谁留下的
 * @returns {string} 绝对路径
 */
export function createProfile(tag) {
  const dir = mkdtempSync(join(tmpdir(), `${PREFIX}${tag}-`));
  live.add(dir);
  return dir;
}

/**
 * 同步尝试删一次。
 *
 * `maxRetries` 只管 Windows 的 EBUSY/EPERM，POSIX 上的 `ENOTEMPTY` 它不重试 ——
 * 所以真正管用的是外层那个重试循环，这里的参数是顺手给 Windows 的。
 *
 * @returns {boolean} 目录是否已经不在了
 */
function sweepOnce(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {
    // 下面的 existsSync 统一判定，这里不区分错误类型
  }
  return !existsSync(dir);
}

/**
 * 等子进程退出。
 *
 * 删目录前必须等它真的退 —— Chrome 在退出过程中仍在刷盘，
 * 句柄没放开时 `rmdir` 必然拿到 `ENOTEMPTY`。这正是原实现炸掉的那一步。
 *
 * @param {import('node:child_process').ChildProcess | null | undefined} child
 * @param {{ timeout?: number }} [options] 超时后不再等，交给重试循环兜底
 */
export function waitForExit(child, { timeout = 3000 } = {}) {
  if (!child) return Promise.resolve();
  // 已经退了（被信号杀掉时 exitCode 为 null，所以要两个都看）
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeout);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/**
 * 杀掉仍在使用这个 profile 目录的所有进程（含 Chrome 的辅助进程）。
 *
 * 为什么必须做这一步：
 *
 * `child.kill()` 只结束主进程。Chrome 会另起一批辅助进程 ——
 * `crashpad_handler`、组件更新器、写 `VariationsSeedV2` 与
 * `segmentation_platform` 的那几个，它们不随主进程退出，
 * 命令行里仍带着 `--user-data-dir=<我们的目录>`。
 *
 * 实测后果：目录删掉之后被它们按原结构重建回来 —— 18 个条目、108–348 KB，
 * 看起来完全像一份没删的 profile。本机跑一轮全量校验，15 份 profile
 * 里 15 份都这样留了下来（layout 八档视口就占八个）。
 *
 * 判据很直接：命令行里出现这个路径，就是我们的进程，杀掉。
 * 用 `ps` 而不是 pid 树，是因为辅助进程会被 init 收养，ppid 早已不是主进程。
 *
 * 失败不抛出 —— 杀不掉最多是留个目录，绝不能因此改变退出码。
 *
 * @param {string} dir profile 目录的绝对路径
 * @returns {number} 杀掉的进程数（供日志与探针观察）
 */
export function killProfileUsers(dir) {
  if (!dir) return 0;
  let raw = '';
  try {
    raw = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return 0; // 拿不到进程表不是错误：交给后面的重试循环
  }
  let killed = 0;
  const self = process.pid;
  for (const line of raw.split('\n')) {
    if (!line.includes(dir)) continue;
    const pid = Number(line.trim().split(/\s+/, 1)[0]);
    if (!Number.isInteger(pid) || pid <= 0 || pid === self) continue;
    try {
      process.kill(pid, 'SIGKILL');
      killed += 1;
    } catch {
      // 已经退了，或者没权限 —— 都不该影响结论
    }
  }
  return killed;
}
/**
 * 回收一个临时目录，失败只 warn。
 *
 * 四段，缺一不可：
 *
 * 1. **先杀干净还在用它的进程**：Chrome 的辅助进程不随主进程退出，
 *    命令行里仍带着我们的 `--user-data-dir`。只删目录会被它们按原结构重建。
 * 2. **重试**：「子进程刚退出、句柄还没完全放开」是一个真实的时间窗。
 * 3. **删后再确认**：删成功不等于删干净，迟到写入会把目录建回来，
 *    所以成功之后还要隔一会儿复查。
 * 4. **失败只 warn**：校验脚本的退出码是判据的结论，不是磁盘状态。
 *    让清理把绿灯改成红灯，等于用噪声掩盖真结论 —— 那正是本模块存在的原因。
 *
 * @param {string} dir
 * @param {{ timeout?: number }} [options]
 * @returns {Promise<boolean>} 是否删干净了
 */
export async function releaseProfile(dir, { timeout = 3000 } = {}) {
  live.delete(dir);
  if (!dir) return true;

  const deadline = Date.now() + timeout;
  // 至少走一轮「杀 → 删 → 等 → 复查」，即便目录此刻不存在（可能已被上一轮删掉又被建回）
  for (let round = 0; round < 8; round++) {
    killProfileUsers(dir);
    if (existsSync(dir)) sweepOnce(dir);
    await new Promise((r) => setTimeout(r, 120));
    if (!existsSync(dir)) {
      // 再等一轮确认没有迟到写入把目录建回来
      await new Promise((r) => setTimeout(r, 200));
      if (!existsSync(dir)) return true;
    }
    if (Date.now() > deadline) break;
  }

  console.warn(`[temp-profile] 临时目录清理失败，可手动删除：${dir}`);
  return false;
}

/**
 * 统一收尾：先停子进程、再删目录。
 *
 * 顺序不能反 —— 先删目录会让还在跑的 Chrome 把缓存重新写回去，
 * 于是删除看起来成功、目录却又长出来。`await` 出来的结果才是真的。
 *
 * 调用方拿到控制权后自行 `process.exit()`，退出码只由判据决定。
 *
 * @param {{ children?: Array<any>, profiles?: string[] }} parts
 */
export async function teardown({ children = [], profiles = [] } = {}) {
  for (const child of children) {
    try {
      child?.kill();
    } catch {
      // 进程可能已经退了，这不是问题
    }
  }
  await Promise.all(children.map((child) => waitForExit(child)));
  for (const dir of profiles) await releaseProfile(dir);
}

/**
 * 列出系统临时目录下所有本项目留下的目录。
 *
 * 给 `scripts/verify-temp-cleanup.mjs` 用：判据要能回答
 * 「跑完之后还剩几个」，而不是只看源码里有没有写 `rmSync`。
 *
 * @returns {string[]} 绝对路径
 */
export function listLeftovers() {
  const dir = tmpdir();
  try {
    return readdirSync(dir)
      .filter((name) => name.startsWith(PREFIX))
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
}

/*
 * 进程退出兜底。
 *
 * 任何一条 `process.exit()` 路径（包括判据打红后的 exit(1)、
 * 以及上方那些 `if (!CHROME) process.exit(1)` 的提前退出）都会走到这里。
 * 同步删、失败不吭声 —— 这一刻已经没有机会再 await，也不该改退出码。
 */
process.on('exit', () => {
  for (const dir of live) sweepOnce(dir);
});
