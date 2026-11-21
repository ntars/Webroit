/**
 * 应用服务：包列表、冻结/启用、卸载、清数据、提取 APK。
 *
 * 全部走 `pm` / `cmd package` / `am` / `monkey` 标准命令，
 * 不需要 root，也不需要 Shizuku —— 这正是 Webroit 的能力边界。
 *
 * 一条重要的边界说明：
 * 「冻结」用的是 `pm disable-user --user 0`，效果等价于停用应用，
 * 应用会从桌面消失且不再后台运行，执行 `pm enable` 即可完全恢复。
 * 这不是 root 级的「深度冻结」，但对绝大多数使用场景已经够用。
 */

import type { ShellContext } from '@/core/shell';
import { assertPackageName, quote, raceAbort } from '@/core/utils';

/** 应用条目 */
export interface PackageEntry {
  /** 包名 */
  name: string;
  /** 是否系统应用 */
  system: boolean;
  /** 是否已停用（冻结） */
  disabled: boolean;
  /** 是否已卸载但保留数据（pm uninstall -k 的结果） */
  uninstalled?: boolean;
}

/** 应用详情 */
export interface PackageDetail {
  name: string;
  versionName: string;
  versionCode: string;
  targetSdk: string;
  minSdk: string;
  /** 安装时间（设备本地时间字符串） */
  firstInstallTime: string;
  lastUpdateTime: string;
  /** APK 路径，多路径说明是 split APK */
  paths: string[];
  /** 申请的危险权限 */
  permissions: string[];
  /** 是否系统应用 */
  system: boolean;
}

/** 批量操作的单条结果 */
export interface BatchResult {
  name: string;
  success: boolean;
  message: string;
  /**
   * 这一条根本没执行。
   *
   * 与 `success: false` 分开的原因：连接在批量途中中断时，剩下的项既没成功
   * 也没失败 —— 命令压根没发出去。把两者混成一个「失败」，用户会去排查
   * 那些包的权限或存储问题，而真正的原因是线掉了。
   */
  skipped?: boolean;
  /**
   * 命令已经发出去，但没等到回应就停下了 —— 结果未知。
   *
   * 为什么必须与 `skipped` 分开：`skipped` 的契约是「命令压根没发出去」，
   * 重试一定安全。而正在执行时被掐断的那一条**已经发到了设备**：`uninstall`
   * 幂等无所谓，`clearData` 不幂等 —— 用户若按「未执行」的理解去重试，
   * 会清掉中断之后新产生的数据。两句话混作一句，代价是数据。
   */
  unknown?: boolean;
}

/**
 * 批量中途停下时，剩余项的原因文案。
 *
 * 写清「没执行」而不是「失败」，用户才知道不用去查这些包本身。
 */
const STOPPED_MESSAGE = '连接已中断，这一条没有执行';

/**
 * 正在执行的那一条被掐断时的文案。
 *
 * 为什么不能和上面两句共用：那两句说的是「没有执行」，而这一条**命令已经
 * 发出去了**，只是没等到回应 —— 设备到底改没改，这里不知道。把它说成
 * 「没有执行」，用户会放心重试；可 `clearData` 这类动作不幂等，重试会清掉
 * 中断之后新产生的数据。所以这一条只能如实说「结果未知」。
 */
const UNKNOWN_MESSAGE = '命令已发出但没有等到回应，这一条的结果未知';

/**
 * 用户自己按下停止时，剩余项的原因文案。
 *
 * 与断线分开：两者都让剩余项「未执行」，但下一步完全不同 ——
 * 断线要去查数据线，主动停止只需要知道「剩下的我没让它跑」。
 * 混成一句，用户会以为自己把线弄松了。
 */
const CANCELLED_MESSAGE = '已按你的要求停止，这一条没有执行';

/**
 * 批量进度回调。
 *
 * `done` 是**已经开始处理**的条数（含正在跑的这一条），`total` 是勾选总数。
 * 界面据此显示「第 3 / 共 20 个」，用户才知道还剩多久 —— 在此之前批量
 * 全程只有一句「处理中…」，200 个应用要跑几分钟，中间没有任何刻度。
 *
 * 为什么这个回调从 T-015 声明到 T-033 才真正接上：`batch()` 第三个参数
 * 早就写着，但四个调用点一个都没传。声明存在不等于有人消费，
 * 与 T-012「progress 信号零消费」是同一个形状。
 */
export type BatchProgress = (done: number, total: number, current: string) => void;

/** uninstallLock 的 service call 事务号，按 API 等级对应 */
const UNINSTALL_LOCK_TRANSACTION: Record<number, number> = {
  25: 145,
  26: 151,
  27: 151,
  28: 152,
  29: 151,
  30: 156,
  31: 136,
  32: 136,
  33: 133,
  34: 134,
  35: 138,
  36: 139,
};

export class AppService {
  #shell: ShellContext;
  #sdk: number;

  constructor(shell: ShellContext, sdk: number) {
    this.#shell = shell;
    this.#sdk = sdk;
  }

  /** 列出全部包名 */
  async listPackages(): Promise<string[]> {
    const output = await this.#shell.text('pm list packages', { log: false });
    return output
      .split(/\r?\n/)
      .map((line) => line.replace(/^package:/, '').trim())
      .filter((name) => /^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+$/.test(name))
      .sort();
  }

  /**
   * 列出应用并带上状态。
   * 用 `pm list packages -f -d -s -u` 一次性拿全信息再合并，
   * 避免对每个包单独查（几百个包会卡几十秒）。
   */
  async listWithState(): Promise<PackageEntry[]> {
    const [allText, disabledText, systemText, uninstalledText] = await Promise.all([
      this.#shell.text('pm list packages', { log: false }),
      this.#shell.text('pm list packages -d', { log: false, allowFailure: true }),
      this.#shell.text('pm list packages -s', { log: false, allowFailure: true }),
      this.#shell.text('pm list packages -u', { log: false, allowFailure: true }),
    ]);

    const parse = (text: string): Set<string> =>
      new Set(
        text
          .split(/\r?\n/)
          .map((line) => line.replace(/^package:/, '').trim())
          .filter(Boolean),
      );

    const all = parse(allText);
    const disabled = parse(disabledText);
    const system = parse(systemText);
    const withUninstalled = parse(uninstalledText);

    return [...all]
      .sort()
      .map((name) => ({
        name,
        system: system.has(name),
        disabled: disabled.has(name),
        // 出现在 -u 里但不在默认列表里，说明是「已卸载保留数据」
        uninstalled: withUninstalled.has(name) && !all.has(name),
      }));
  }

  /** 查 APK 路径，多路径 = split APK */
  async paths(name: string): Promise<string[]> {
    const packageName = assertPackageName(name);
    const text = await this.#shell.text(`pm path ${quote(packageName)}`, { log: false });
    const paths = text
      .split(/\r?\n/)
      .filter((line) => line.startsWith('package:'))
      .map((line) => line.slice(8).trim());
    if (!paths.length) throw new Error(`${packageName} 未安装或无权访问`);
    return paths;
  }

  /** 应用详情 */
  async detail(name: string): Promise<PackageDetail> {
    const packageName = assertPackageName(name);
    const [infoText, paths, systemText] = await Promise.all([
      this.#shell.text(`dumpsys package ${quote(packageName)}`, { log: false }),
      this.paths(packageName),
      this.#shell.text('pm list packages -s', { log: false, allowFailure: true }),
    ]);

    const pick = (pattern: RegExp): string => infoText.match(pattern)?.[1]?.trim() || '—';

    // 申请的危险权限：dumpsys 里 requested permissions 段落下的行
    const permissions: string[] = [];
    const permSection = infoText.split(/requested permissions:/)[1]?.split(/\n\s*\n/)[0] ?? '';
    for (const line of permSection.split(/\r?\n/)) {
      const match = line.match(/^\s*(android\.permission\.[A-Z_]+)\s*$/);
      if (match) permissions.push(match[1]);
    }

    return {
      name: packageName,
      versionName: pick(/versionName=([^\s]+)/),
      versionCode: pick(/versionCode=(\d+)/),
      targetSdk: pick(/targetSdk=(\d+)/),
      minSdk: pick(/minSdk=(\d+)/),
      firstInstallTime: pick(/firstInstallTime=(.+)/),
      lastUpdateTime: pick(/lastUpdateTime=(.+)/),
      paths,
      permissions,
      system: systemText.split(/\r?\n/).some((line) => line.trim() === `package:${packageName}`),
    };
  }

  /** 是否能以「当前用户」维度操作该包（系统应用的限制更多） */
  async isSystemPackage(name: string): Promise<boolean> {
    const packageName = assertPackageName(name);
    const text = await this.#shell.text('pm list packages -s', { log: false, allowFailure: true });
    return text.split(/\r?\n/).some((line) => line.trim() === `package:${packageName}`);
  }

  /* ─────────────────── 单项操作 ─────────────────── */

  /** 启用应用（解冻） */
  async enable(name: string): Promise<string> {
    const packageName = assertPackageName(name);
    return this.#shell.mutation(`pm enable --user 0 ${quote(packageName)}`);
  }

  /** 停用应用（冻结） */
  async disable(name: string): Promise<string> {
    const packageName = assertPackageName(name);
    return this.#shell.mutation(`pm disable-user --user 0 ${quote(packageName)}`);
  }

  /** 启动应用 */
  async launch(name: string): Promise<string> {
    const packageName = assertPackageName(name);
    return this.#shell.mutation(
      `monkey -p ${quote(packageName)} -c android.intent.category.LAUNCHER 1`,
    );
  }

  /** 强行停止 */
  async forceStop(name: string): Promise<string> {
    const packageName = assertPackageName(name);
    return this.#shell.mutation(`am force-stop ${quote(packageName)}`);
  }

  /** 清除全部数据 */
  async clearData(name: string): Promise<string> {
    const packageName = assertPackageName(name);
    return this.#shell.mutation(`pm clear --user 0 ${quote(packageName)}`);
  }

  /**
   * 卸载。
   * - 系统应用加 `-k` 保留数据，便于随时 install-existing 恢复
   * - 普通应用直接卸干净
   */
  async uninstall(name: string): Promise<string> {
    const packageName = assertPackageName(name);
    const isSystem = await this.isSystemPackage(packageName);
    return this.#shell.mutation(
      `pm uninstall ${isSystem ? '-k ' : ''}--user 0 ${quote(packageName)}`,
    );
  }

  /** 卸载但保留数据 */
  async uninstallKeepData(name: string): Promise<string> {
    const packageName = assertPackageName(name);
    return this.#shell.mutation(`pm uninstall -k --user 0 ${quote(packageName)}`);
  }

  /** 恢复被卸载的系统应用（Android 7+ 的 cmd package） */
  async restore(name: string): Promise<string> {
    const packageName = assertPackageName(name);
    return this.#shell.mutation(`cmd package install-existing --user 0 ${quote(packageName)}`);
  }

  /**
   * 读 / 写「卸载锁定」标记。
   *
   * 这是 Android 隐藏的 PackageManager 接口，只能用 service call 调，
   * 且事务号随 API 版本变化，所以按版本映射。
   * 不支持时明确报错，不猜测。
   */
  async uninstallLock(name: string, value?: boolean): Promise<boolean> {
    const packageName = assertPackageName(name);
    const transaction = UNINSTALL_LOCK_TRANSACTION[this.#sdk];
    if (!transaction) {
      throw new Error(`当前 Android API ${this.#sdk} 没有可验证的卸载限制接口，已停止操作`);
    }
    if (await this.isSystemPackage(packageName)) {
      throw new Error('卸载锁定仅适用于第三方应用');
    }
    await this.paths(packageName);

    if (value === undefined) {
      const result = await this.#shell.text(
        `service call package ${transaction + 1} s16 ${quote(packageName)} i32 0`,
        { log: false },
      );
      const words = [...result.matchAll(/\b([0-9a-f]{8})\b/gi)].map((m) => parseInt(m[1], 16));
      // 第一个返回值是状态码，第二个是布尔结果
      if (words[0] !== 0 || ![0, 1].includes(words[1])) {
        throw new Error('系统返回的卸载限制状态无法识别，未执行修改');
      }
      return Boolean(words[1]);
    }

    await this.#shell.mutation(
      `service call package ${transaction} s16 ${quote(packageName)} i32 ${value ? 1 : 0} i32 0`,
    );
    // 回读校验，确认系统真的接受了修改
    const actual = await this.uninstallLock(packageName);
    if (actual !== value) throw new Error('系统未接受卸载限制修改');
    return actual;
  }

  /* ─────────────────── 批量操作 ─────────────────── */

  /**
   * 批量操作。逐条执行并收集结果，单个失败不影响后续。
   * 通过 onProgress 回传进度，UI 可以显示进度条。
   *
   * **两种停手都要认**：
   * - 拔线（连接级 `shell.abort()`）—— 剩余项标「连接已中断」；
   * - 用户点「停止」（操作级 `runScoped` 登记的信号）—— 剩余项标「已按你的要求停止」。
   *
   * 判据是 `#shell.aborted`（连接级）+ 循环外那个 `stopped()`。
   * 只判连接级的话，用户在批量跑到第 3 个时点停止，循环会继续把剩下 197 个
   * 一条条发给仍然活着的链路 —— 命令确实会成功，但那不是用户要的。
   * 工程上更糟：`runScoped` 只是把信号合进每次命令，循环本身不响应，
   * 于是「界面停了、设备还在被改」，而这正是 T-019 修过的形状。
   */
  async batch(
    names: string[],
    action: 'enable' | 'disable' | 'uninstall' | 'clearData' | 'forceStop',
    onProgress?: BatchProgress,
    signal?: AbortSignal,
  ): Promise<BatchResult[]> {
    /**
     * 循环级停止判据。
     *
     * 两个来源取或：连接断了、或用户按了停止。用函数而不是在两个地方
     * 各写一遍 —— 循环里每处都判，漏一处就等于那条路径停不下来。
     */
    const stopped = (): boolean => this.#shell.aborted || signal?.aborted === true;
    /** 停止原因：连接断了优先，因为它决定了用户该查线还是查别的 */
    const stopMessage = (): string =>
      this.#shell.aborted ? STOPPED_MESSAGE : CANCELLED_MESSAGE;

    /** 单条动作，抽成闭包是为了能整体 race 一次取消信号 */
    const runOne = async (name: string): Promise<string> => {
      switch (action) {
        case 'enable':
          return this.enable(name);
        case 'disable':
          return this.disable(name);
        case 'uninstall':
          return this.uninstall(name);
        case 'clearData':
          return this.clearData(name);
        case 'forceStop':
          return this.forceStop(name);
      }
    };

    const results: BatchResult[] = [];
    /** 已经因为停止而退出循环 —— 收尾时据此决定要不要把进度推到满 */
    let halted = false;

    for (let i = 0; i < names.length; i++) {
      const name = names[i];

      // 连接已结束 / 用户已按停止：剩下的一次性标记「未执行」并退出
      if (stopped()) {
        for (const rest of names.slice(i)) {
          results.push({ name: rest, success: false, skipped: true, message: stopMessage() });
        }
        halted = true;
        break;
      }

      /*
       * 进度上报用 i + 1 而不是 i。
       *
       * `i` 是「已完成几条」，用户看到「第 0 / 共 20 个」会以为卡住了 ——
       * 此刻正在处理第一条。所以报「正在处理第几条」，从 1 起数。
       */
      onProgress?.(i + 1, names.length, name);
      try {
        /*
         * 单条动作包成可中止的。
         *
         * 为什么循环里的判据还不够：那条检查只在两条命令**之间**生效，
         * 而真正卡人的是正在等的那一条 —— 底层 spawn 的 Promise 可能
         * 永远不兑现（数据线没了，谁来回它？）。所以要 race 一次信号。
         *
         * 复合信号要同时含连接级与操作级：只拼连接级的话，用户点停止
         * 时当前这一条仍要跑到命令自己返回。
         */
        const output = await raceAbort(runOne(name), this.#operationSignal(signal));
        results.push({ name, success: true, message: output.trim() || '成功' });
      } catch (error) {
        /*
         * 因为「停止」而抛出的这一条，既不算成功也不算「未执行」。
         *
         * 命令在这之前已经交给了驱动 —— 它是被我们自己掐断的，设备那边
         * 到底改没改，这里拿不到答案。所以标 `unknown` 而不是 `skipped`：
         * `skipped` 会被播报成「剩余 N 个没有执行」，而这一条并不在
         * 「没有执行」里。数字多算一个，用户就会少去核实一个。
         *
         * 剩余项才标 `skipped` —— 它们的命令确实一条都没发出去。
         */
        if (stopped()) {
          results.push({ name, success: false, unknown: true, message: UNKNOWN_MESSAGE });
          for (const rest of names.slice(i + 1)) {
            results.push({ name: rest, success: false, skipped: true, message: stopMessage() });
          }
          halted = true;
          break;
        }
        results.push({
          name,
          success: false,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    /*
     * 中途停下时不要把进度推到满 —— 那会让进度条走到 100% 然后弹一条
     * 「剩余 26 个没执行」，两句话互相打脸。停下就停在停下的位置。
     */
    if (!halted && !stopped()) onProgress?.(names.length, names.length, '');
    return results;
  }

  /**
   * 批量用的复合取消信号：连接级 + 操作级。
   *
   * 单独写在这里而不是复用 `shell()` 内部的 `#composeSignal`：后者是私有的，
   * 而且它每次调用都会新拼一个对象 —— 循环里 N 次调用会建 N 个复合信号。
   * 这里只拼一次给整批用，语义也更准：整批操作共用一个操作级信号。
   */
  #operationSignal(signal?: AbortSignal): AbortSignal {
    const sources = [this.#shell.signal, ...(signal ? [signal] : [])].filter(
      (item, index, list) => list.indexOf(item) === index,
    );
    if (sources.length === 1) return sources[0];
    if (typeof AbortSignal.any === 'function') return AbortSignal.any(sources);
    const controller = new AbortController();
    const forward = () => controller.abort(sources.find((item) => item.aborted)?.reason);
    if (sources.some((item) => item.aborted)) forward();
    else for (const item of sources) item.addEventListener('abort', forward, { once: true });
    return controller.signal;
  }
}
