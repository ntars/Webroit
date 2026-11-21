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
 * 本轮建过的全部目录，`releaseProfile()` 成功之后也**不**移除。
 *
 * 为什么不能只靠 `live`：回收成功不等于目录真的没了。Chrome 的辅助进程
 * （crashpad、组件更新器、写 `VariationsSeedV2` 的那几个）会在主进程退出后
 * 再撑一会儿，把 18 个条目按原结构写回来 —— 实测 15 份 profile 里 15 份如此。
 *
 * `releaseProfile()` 已经做了「删完再等 200ms 复查」，但还是会漏：复查通过
 * 之后仍可能有更迟的写入。一旦它把 dir 从 `live` 里摘掉，就再没人看管这个路径，
 * 于是退出兜底也扫不到它 —— 这正是 20:32–20:36 那轮全量校验留下一片
 * 108–348 KB 目录、而每份脚本的退出码都是 0 的原因。
 *
 * 所以另存一份只增不减的台账，退出时对**每一个**路径复查一次。
 * 开销可忽略：退出那一刻只剩几十次 `existsSync`，而它换掉的是「跑完全绿但满地垃圾」。
 */
const everCreated = new Set();

/**
 * 建一个唯一命名的临时目录。
 *
 * **建之前先扫一遍上一轮的孤儿。** 这一步不是锦上添花，是唯一能收掉迟到写入的办法：
 *
 * 实测时序（外部轮询 25ms 一帧，连跑三份探针）—— 目录在第 2 秒建、第 6.6 秒删掉，
 * 然后在**第 33 秒**被按原结构写回来 20 个条目。写回那一刻 `ps` 里已经查不到任何
 * 带这个路径的进程，所以「杀干净」根本没有对象可杀；任何 `await` 等待也都够不着它
 * —— 那时探针早已退出，事件循环都没了。
 *
 * 结论：**进程自己没法善终，只能由下一个进程替它收尸。** 于是把清扫挂在这里：
 * 每一份探针启动时先扫一遍，上一轮的迟到写入被这一轮收掉；最后一个跑完的留下
 * 由下一次运行收，日常使用下临时目录稳定在 0 附近，不会越跑越多。
 *
 * 只扫「不在本进程台账里」的目录 —— 同一进程里八档视口各建一个，绝不能互删。
 *
 * @param {string} tag 用途标签，出现在目录名里，残留时一眼看出是谁留下的
 * @returns {string} 绝对路径
 */
export function createProfile(tag) {
  sweepStale();
  const dir = mkdtempSync(join(tmpdir(), `${PREFIX}${tag}-`));
  live.add(dir);
  everCreated.add(dir);
  return dir;
}

/**
 * 扫掉系统临时目录里**不属于本进程**的 `webroit-*` 目录。
 *
 * 调用点两处：`createProfile()` 之前（每一份探针启动时自动扫）、
 * 以及 `verify-temp-cleanup --strict`（CI 跑完全部校验之后断言磁盘归零）。
 *
 * 判据只有一条：路径不在本进程的 `everCreated` 台账里，就是别人的。
 * 不能按「时间戳早于进程启动」判 —— 迟到写入建出来的目录时间戳是**新的**，
 * 按时间过滤会把最该收的那批漏掉。
 *
 * 失败不抛出：扫不掉最多留个目录，绝不能因此改变退出码。
 *
 * @returns {{ removed: number, stubborn: string[] }} 收掉的个数与仍删不掉的路径
 */
export function sweepStale() {
  const removed = [];
  const stubborn = [];
  for (const dir of listLeftovers()) {
    // 本进程自己建的目录由 releaseProfile / exit 兜底负责，这里不插手
    if (everCreated.has(dir)) continue;
    /*
     * 先杀再删，顺序与 reclaimSync 一致。
     *
     * 孤儿目录常常还有辅助进程挂在上面（上一轮主进程已被杀、辅助进程被 init 收养），
     * 直接删会被它们按原结构写回来 —— 所以这里也必须先按命令行认领进程。
     */
    killProfileUsers(dir);
    if (sweepOnce(dir)) {
      removed.push(dir);
    } else {
      killProfileUsers(dir);
      if (sweepOnce(dir)) removed.push(dir);
      else stubborn.push(dir);
    }
  }
  if (removed.length > 0) {
    console.warn(`[temp-profile] 清扫上一轮残留 ${removed.length} 个目录`);
  }
  return { removed: removed.length, stubborn };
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
 * **为什么重试预算要这么大（8 秒、16 轮）：**
 *
 * 实测压测出来的：连跑三轮同一份探针，前三轮里总有一轮留下一个 18 条目的目录。
 * 而那个目录 `ps` 查不到任何进程占用、一条 `rm -rf` 就删掉了 ——
 * 说明不是「删不掉」，是**删早了**：Chrome 冷启动退出时仍在刷
 * `VariationsSeedV2`、`segmentation_platform` 那几份，`rmdir` 撞上
 * `ENOTEMPTY`，而旧的 3 秒预算在冷启动那一轮刚好用完。
 *
 * 代价可接受：探针本来就要跑十几秒，多等两秒换来「跑完不留渣」。
 *
 * @param {string} dir
 * @param {{ timeout?: number }} [options]
 * @returns {Promise<boolean>} 是否删干净了
 */
export async function releaseProfile(dir, { timeout = 8000 } = {}) {
  live.delete(dir);
  if (!dir) return true;

  const deadline = Date.now() + timeout;
  // 至少走一轮「杀 → 删 → 等 → 复查」，即便目录此刻不存在（可能已被上一轮删掉又被建回）
  for (let round = 0; round < 16; round++) {
    killProfileUsers(dir);
    if (existsSync(dir)) sweepOnce(dir);
    await new Promise((r) => setTimeout(r, 150));
    if (!existsSync(dir)) {
      /*
       * 再等两轮确认没有迟到写入把目录建回来。
       *
       * 一轮 200ms 在冷启动那一轮不够：实测删掉之后仍有目录被重建回 18 个条目。
       * 改成两轮、共 500ms，并且第二轮之后还要再看一眼。
       */
      await new Promise((r) => setTimeout(r, 250));
      if (!existsSync(dir)) {
        await new Promise((r) => setTimeout(r, 250));
        if (!existsSync(dir)) return true;
      }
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
  /*
   * 收尾再扫一遍别人的孤儿。
   *
   * 与 `createProfile()` 那次一前一后将残留夹住：开跑前扫一次（收上一轮），
   * 收尾再扫一次（收同一时刻跑着的别份脚本刚留下的）。中间那些落在
   * 第 33 秒的迟到写入仍然只能交给下一次运行 —— 这就是为什么清扫必须常驻。
   *
   * 注意这里**不能**把自己的目录交给 sweepStale：`everCreated` 保护会让它跳过，
   * 那是对的 —— 自己的目录由 `releaseProfile()` 逐个负责，这里只管别人的。
   */
  sweepStale();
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

/**
 * 同步睡一会儿。
 *
 * `releaseProfile()` 里的「杀 → 等 → 删」靠 `await` 排队，而 `exit` 事件里
 * 只允许同步操作，await 在这时已经不会再被调度。用一个共享内存做阻塞等待，
 * 是唯一既同步、又不烧 CPU 的办法。
 *
 * 为什么非等不可：`SIGKILL` 返回不代表进程已消失，内核还要收尸、释放文件句柄。
 * 紧接着 `rmSync` 会拿到 `ENOTEMPTY`；更坏的是它稍后仍把目录按原结构写回来。
 *
 * @param {number} ms
 */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * 同步回收一个目录，照 `releaseProfile()` 的顺序，只是不能 await。
 *
 * 只在 `exit` 事件与信号处理里用：那一刻事件循环已经停止调度，
 * `await` 出去的续体永远不会被调用，所以整段必须是同步的。
 *
 * @param {string} dir
 */
function reclaimSync(dir) {
  // 三轮：正常一轮就够，留三轮是因为辅助进程可能正在 fork，杀完又冒出来
  for (let round = 0; round < 3; round++) {
    killProfileUsers(dir);
    sleepSync(150);
    if (existsSync(dir) && !sweepOnce(dir)) continue;
    // 删掉之后还要确认一次：迟到写入会把目录按原结构建回来
    sleepSync(150);
    if (!existsSync(dir)) return true;
  }
  return false;
}

/**
 * 进程退出兜底。
 *
 * 任何一条 `process.exit()` 路径（包括判据打红后的 exit(1)、
 * 以及上方那些 `if (!CHROME) process.exit(1)` 的提前退出）都会走到这里。
 * 同步做、失败不吭声 —— 这一刻已经没有机会再 await，也不该改退出码。
 *
 * **必须先杀进程再删，不能只删。** 这一条是实测补上的：
 *
 * `probe-unload.mjs` 顶层的 await 一旦抛出（本轮两次崩在
 * `Cannot read properties of null (reading 'click')` 与导入名写错），
 * 那行 `await teardown(...)` 根本走不到，进程被 Node 直接结束。旧版本这里
 * 只调 `sweepOnce()`，于是：
 *
 *   - Chrome 主进程没人结束，继续持有 `--user-data-dir` 往目录里写；
 *   - 删除先失败（`ENOTEMPTY`），或被它按原结构重建回来。
 *
 * 实测留痕：两个 `webroit-probe-unload-*` 目录各 34–36 MB、18 个条目，
 * 对应的两个无头 Chrome 主进程在崩溃 18 分钟后仍然活着。而
 * `verify-temp-cleanup` 的七项判据全绿 —— 它审的是写法，不是结果。
 */
process.on('exit', () => {
  const stubborn = [];
  for (const dir of everCreated) {
    // 已经被 releaseProfile 删干净的路径不在磁盘上，`reclaimSync` 会很快返回
    if (!reclaimSync(dir) && existsSync(dir)) stubborn.push(dir);
  }
  /*
   * 残留要说出来，不能默默留下。
   *
   * 这一句是这次补的：上一版删不掉时不吭声，于是两个 34 MB 的目录
   * 在「全绿」的结论下躺了 18 分钟，直到清点临时目录才发现。
   * 退出码仍然不动 —— 那是判据的结论；但磁盘状态必须有人知道。
   */
  if (stubborn.length > 0) {
    console.warn(
      `[temp-profile] 退出时仍有 ${stubborn.length} 个目录没删掉，可手动处理：\n${stubborn
        .map((dir) => `  ${dir}`)
        .join('\n')}`,
    );
  }
});

/**
 * 被信号打断时也走同一套回收。
 *
 * 这是上一条漏掉的另一半：`SIGINT`/`SIGTERM` 的默认行为是直接结束进程，
 * **不触发 `exit` 事件**。所以 Ctrl-C 打断一轮校验，Chrome 与目录都会留下 ——
 * 那 10 个 `layout-*` 正是这么来的（八档视口跑到一半被叫停，
 * 实测八个目录的时间戳集中在同一分钟）。
 *
 * 收完必须把信号重新抛给自己：注册监听器就等于接管了默认行为，
 * 不重新抛，进程会挂在那里不退。
 *
 * 为什么用「摘掉监听器再自杀」而不是 `process.exit(130)`：
 * 退出码是判据的结论，不是清理模块的职责 —— 这里只是把打断原样传下去，
 * 让内核按惯例给出 128 + 信号编号。写死一个数字等于替调用方做决定。
 */
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    for (const dir of everCreated) reclaimSync(dir);
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  });
}
