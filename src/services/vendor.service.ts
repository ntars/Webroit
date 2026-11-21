/**
 * 品牌专属服务：各厂商 ROM 独有的可停用组件与专属设置项。
 *
 * 为什么要单独一层：
 * 同一件事在不同品牌上做法完全不同。以「关闭系统广告」为例——
 * 小米是停用 `com.miui.systemAdSolution`，OPPO 是停用
 * `com.coloros.oppoguardelf`，华为是改 `hw_app_ad` 开关。
 * 如果混在通用应用管理里，用户面对的是一个几千项的包名列表，
 * 根本不知道该动哪个。
 *
 * 所以这里按品牌维护「已知可安全停用的组件清单」，
 * 每项都标注实际作用，让用户看得懂再决定。
 *
 * 安全边界：
 * - 只做「停用」（pm disable-user），不卸载 —— 停用可一条命令完全恢复
 * - 不碰系统框架、不碰与通话/短信/输入法相关的组件
 * - 清单里的每一项都经过「停用后不影响开机与基本功能」的筛选
 */

import type { ShellContext } from '@/core/shell';
import type { VendorId } from '@/tools/registry';
import { quote, raceAbort } from '@/core/utils';

/** 批量中途停下时，剩余项的原因文案（与 app.service 同口径） */
const VENDOR_STOPPED = '连接已中断，这一条没有执行';

/** 用户自己按下停止时，剩余项的原因文案（与 app.service 同口径） */
const VENDOR_CANCELLED = '已按你的要求停止，这一条没有执行';

/** 正在执行的那一条被掐断：命令已发出，结果未知（与 app.service 同口径） */
const VENDOR_UNKNOWN = '命令已发出但没有等到回应，这一条的结果未知';

/**
 * 品牌组件批量的进度回调。
 *
 * 与 `app.service` 的 `BatchProgress` 同签名，但这里单独声明一次：
 * 两个服务互不引用，共用一个类型会把它们绑在一起，而它们的批次语义
 * 本来就可以各自演进（品牌侧将来可能要按分组上报）。
 */
export type VendorBatchProgress = (done: number, total: number, current: string) => void;

/**
 * 品牌组件的单条批量结果。
 *
 * 与 `app.service` 的 `BatchResult` 形状不同（这里用 `package`/`ok`），
 * 所以各自具名一次；但两处都带 `skipped`，含义相同：
 * 命令没发出去，不是设备拒绝。
 */
export interface VendorBatchResult {
  package: string;
  ok: boolean;
  message: string;
  /** 连接中途断了，这一条没有执行 */
  skipped?: boolean;
  /** 命令已发出但没等到回应就停下 —— 结果未知，与「没执行」不是一回事 */
  unknown?: boolean;
}

/** 一个可停用的组件 */
export interface BloatItem {
  /** 包名 */
  package: string;
  /** 客观功能描述，说明它负责什么 */
  label: string;
  /** 分组，用于 UI 分栏 */
  group: string;
  /** 停用后可能的影响，为空表示无明显影响 */
  impact?: string;
  /** 默认是否建议停用 */
  recommended: boolean;
}

/** 品牌设置项 */
export interface VendorSetting {
  key: string;
  label: string;
  description: string;
  /** settings 命令的作用域 */
  scope: 'system' | 'secure' | 'global';
  name: string;
  /** 开启值 */
  on: string;
  /** 关闭值 */
  off: string;
}

/** 品牌配置 */
interface VendorProfile {
  bloat: BloatItem[];
  settings: VendorSetting[];
}

/**
 * 各品牌清单。
 *
 * 只收录「停用后系统仍能正常启动与使用」的项。
 * 涉及系统框架（如 com.android.systemui）、通信（telephony）、
 * 输入法、应用商店核心服务的，一律不收。
 */
const PROFILES: Record<VendorId, VendorProfile> = {
  xiaomi: {
    bloat: [
      {
        package: 'com.miui.systemAdSolution',
        label: '系统广告服务',
        group: '广告推送',
        impact: '系统应用内的推广位会消失，不影响应用功能',
        recommended: true,
      },
      {
        package: 'com.miui.analytics',
        label: '使用数据统计',
        group: '广告推送',
        impact: '不再上报使用行为，系统更新不受影响',
        recommended: true,
      },
      {
        package: 'com.xiaomi.mipicks',
        label: '应用商店推荐位',
        group: '广告推送',
        recommended: true,
      },
      {
        package: 'com.miui.msa.global',
        label: 'MSA 广告标识服务',
        group: '广告推送',
        recommended: true,
      },
      {
        package: 'com.miui.hybrid',
        label: '快应用框架',
        group: '快应用',
        impact: '快应用无法启动，普通应用不受影响',
        recommended: false,
      },
      {
        package: 'com.miui.hybrid.accessory',
        label: '快应用支撑组件',
        group: '快应用',
        recommended: false,
      },
      {
        package: 'com.miui.videoplayer',
        label: '小米视频',
        group: '预装应用',
        recommended: false,
      },
      {
        package: 'com.miui.player',
        label: '小米音乐',
        group: '预装应用',
        recommended: false,
      },
      {
        package: 'com.xiaomi.gamecenter',
        label: '游戏中心',
        group: '预装应用',
        recommended: false,
      },
      {
        package: 'com.miui.bugreport',
        label: '用户反馈',
        group: '预装应用',
        recommended: true,
      },
      {
        package: 'com.miui.miservice',
        label: '服务与反馈',
        group: '预装应用',
        recommended: false,
      },
    ],
    settings: [
      {
        key: 'miui_optimization',
        label: 'MIUI 优化',
        description: '关闭后部分系统接口行为回归原生 Android，可能影响权限弹窗与后台限制',
        scope: 'secure',
        name: 'miui_optimization',
        on: '1',
        off: '0',
      },
    ],
  },

  oppo: {
    bloat: [
      {
        package: 'com.coloros.oppoguardelf',
        label: '系统广告与安全推广',
        group: '广告推送',
        impact: '安全中心内的推广位消失，安全扫描功能保留',
        recommended: true,
      },
      {
        package: 'com.heytap.browser',
        label: '自带浏览器',
        group: '预装应用',
        recommended: false,
      },
      {
        package: 'com.heytap.market',
        label: '软件商店',
        group: '预装应用',
        impact: '无法从商店更新应用，可改用其他渠道',
        recommended: false,
      },
      {
        package: 'com.heytap.music',
        label: '音乐',
        group: '预装应用',
        recommended: false,
      },
      {
        package: 'com.heytap.vip',
        label: '会员服务',
        group: '广告推送',
        recommended: true,
      },
      {
        package: 'com.nearme.instant.platform',
        label: '快应用平台',
        group: '快应用',
        recommended: false,
      },
      {
        package: 'com.oppo.exserviceui',
        label: '体验改善计划',
        group: '广告推送',
        recommended: true,
      },
    ],
    settings: [],
  },

  vivo: {
    bloat: [
      {
        package: 'com.vivo.abe',
        label: '行为与体验分析',
        group: '广告推送',
        recommended: true,
      },
      {
        package: 'com.vivo.browser',
        label: '自带浏览器',
        group: '预装应用',
        recommended: false,
      },
      {
        package: 'com.vivo.appstore',
        label: '应用商店',
        group: '预装应用',
        recommended: false,
      },
      {
        package: 'com.vivo.gallery',
        label: '相册',
        group: '预装应用',
        impact: '将无法查看本机照片，建议保留',
        recommended: false,
      },
      {
        package: 'com.vivo.pushservice',
        label: '系统推送服务',
        group: '广告推送',
        impact: '部分应用的通知可能无法送达',
        recommended: false,
      },
      {
        package: 'com.bbk.theme',
        label: '主题商店',
        group: '预装应用',
        recommended: false,
      },
    ],
    settings: [],
  },

  huawei: {
    bloat: [
      {
        package: 'com.huawei.android.hwouc',
        label: '系统更新',
        group: '预装应用',
        impact: '无法接收系统更新，建议保留',
        recommended: false,
      },
      {
        package: 'com.huawei.browser',
        label: '自带浏览器',
        group: '预装应用',
        recommended: false,
      },
      {
        package: 'com.huawei.appmarket',
        label: '应用市场',
        group: '预装应用',
        recommended: false,
      },
      {
        package: 'com.huawei.hwid',
        label: '华为账号服务',
        group: '系统服务',
        impact: '依赖账号的功能会失效，如云同步、查找设备',
        recommended: false,
      },
      {
        package: 'com.huawei.vassistant',
        label: '语音助手',
        group: '预装应用',
        recommended: false,
      },
      {
        package: 'com.huawei.intelligent',
        label: '智慧助手·今天',
        group: '广告推送',
        impact: '负一屏内容不再加载',
        recommended: true,
      },
    ],
    settings: [],
  },

  samsung: {
    bloat: [
      {
        package: 'com.samsung.android.app.spage',
        label: 'Samsung Free 资讯页',
        group: '广告推送',
        impact: '负一屏不再显示资讯内容',
        recommended: true,
      },
      {
        package: 'com.samsung.android.bixby.agent',
        label: 'Bixby 语音助手',
        group: '预装应用',
        recommended: false,
      },
      {
        package: 'com.samsung.android.game.gamehome',
        label: '游戏中心',
        group: '预装应用',
        recommended: false,
      },
      {
        package: 'com.samsung.android.voc',
        label: 'Samsung Members',
        group: '预装应用',
        recommended: false,
      },
      {
        package: 'com.samsung.android.themestore',
        label: '主题商店',
        group: '预装应用',
        recommended: false,
      },
    ],
    settings: [],
  },

  // 原生 Android 与其他设备没有品牌专属清单
  generic: { bloat: [], settings: [] },
};

/** 组件状态 */
export interface BloatState extends BloatItem {
  /** 当前是否已被停用 */
  disabled: boolean;
  /** 是否实际安装（有的组件在某些版本上不存在） */
  installed: boolean;
}

/** 品牌服务 */
export class VendorService {
  #shell: ShellContext;
  #vendor: VendorId;

  constructor(shell: ShellContext, vendor: VendorId) {
    this.#shell = shell;
    this.#vendor = vendor;
  }

  get vendor(): VendorId {
    return this.#vendor;
  }

  /** 当前品牌是否有专属能力 */
  get supported(): boolean {
    const profile = PROFILES[this.#vendor];
    return profile.bloat.length > 0 || profile.settings.length > 0;
  }

  /** 品牌专属设置项清单 */
  settings(): VendorSetting[] {
    return PROFILES[this.#vendor].settings;
  }

  /**
   * 读取组件清单的实际状态。
   *
   * 不逐个 `pm list packages` 查 —— 几千个包逐个查要几分钟。
   * 一次拿全量列表在内存里比对，一条命令搞定。
   */
  async scan(): Promise<BloatState[]> {
    const profile = PROFILES[this.#vendor];
    if (profile.bloat.length === 0) return [];

    const [enabledText, disabledText] = await Promise.all([
      this.#shell.text('pm list packages', { log: false, allowFailure: true }),
      this.#shell.text('pm list packages -d', { log: false, allowFailure: true }),
    ]);

    const installed = new Set(
      enabledText
        .split(/\r?\n/)
        .filter((line) => line.startsWith('package:'))
        .map((line) => line.slice(8).trim()),
    );
    const disabled = new Set(
      disabledText
        .split(/\r?\n/)
        .filter((line) => line.startsWith('package:'))
        .map((line) => line.slice(8).trim()),
    );

    return profile.bloat.map((item) => ({
      ...item,
      installed: installed.has(item.package) || disabled.has(item.package),
      disabled: disabled.has(item.package),
    }));
  }

  /**
   * 批量停用组件。
   *
   * 逐条执行并收集失败原因 —— 某些组件在特定 ROM 版本上受保护，
   * 整批一起发会中途抛错导致后面的漏掉。
   *
   * 两种停手都认，与应用侧同口径：连接断了标「连接已中断」，
   * 用户按停止标「已按你的要求停止」。只认前者的话，用户在 37 项里
   * 跑到第 5 项发现勾错了，剩下的 32 项会继续被停用 —— 而他自己按了停止。
   */
  async disable(
    packages: string[],
    onProgress?: VendorBatchProgress,
    signal?: AbortSignal,
  ): Promise<VendorBatchResult[]> {
    return this.#applyBatch(packages, 'disable', onProgress, signal);
  }

  /** 批量恢复组件 */
  async enable(
    packages: string[],
    onProgress?: VendorBatchProgress,
    signal?: AbortSignal,
  ): Promise<VendorBatchResult[]> {
    return this.#applyBatch(packages, 'enable', onProgress, signal);
  }

  /**
   * 停用 / 恢复的共用循环。
   *
   * 两条路径此前各写一遍循环，于是「剩余项标什么」和「进度怎么报」
   * 迟早会分叉 —— 实际已经分叉过一次（应用侧补了 `skipped`，
   * 品牌侧晚一轮才补）。差异只有命令与成功文案，其余收在这里。
   */
  async #applyBatch(
    packages: string[],
    action: 'disable' | 'enable',
    onProgress?: VendorBatchProgress,
    signal?: AbortSignal,
  ): Promise<VendorBatchResult[]> {
    const allowed = new Set(PROFILES[this.#vendor].bloat.map((item) => item.package));
    const results: VendorBatchResult[] = [];
    const stopped = (): boolean => this.#shell.aborted || signal?.aborted === true;
    const stopMessage = (): string =>
      this.#shell.aborted ? VENDOR_STOPPED : VENDOR_CANCELLED;
    const command =
      action === 'disable'
        ? (name: string) => `pm disable-user --user 0 ${quote(name)}`
        : (name: string) => `pm enable ${quote(name)}`;
    const doneText = action === 'disable' ? '已停用' : '已恢复';
    const outsideText =
      action === 'disable'
        ? '不在当前品牌的可停用清单内'
        : '不在当前品牌的可恢复清单内';
    const active = this.#operationSignal(signal);

    for (let i = 0; i < packages.length; i++) {
      const name = packages[i];

      // 连接断了 / 用户按了停止：剩余项一次性标记「未执行」并退出
      if (stopped()) {
        for (const rest of packages.slice(i)) {
          results.push({ package: rest, ok: false, skipped: true, message: stopMessage() });
        }
        return results;
      }

      // 只允许操作清单内的组件，防止有人通过改 UI 传入任意包名
      if (!allowed.has(name)) {
        results.push({ package: name, ok: false, message: outsideText });
        continue;
      }

      onProgress?.(i + 1, packages.length, name);
      try {
        // 正在执行的这一条也要能被停：底层 spawn 可能永远不兑现
        const output = await raceAbort(this.#shell.mutation(command(name)), active);
        results.push({ package: name, ok: true, message: output.trim() || doneText });
      } catch (error) {
        /*
         * 被我们自己掐断的这一条不是失败，也不是「未执行」——
         * 命令已经发出去了，只是没等到回应。标 `unknown` 才不会
         * 把「剩余 N 个没有执行」的数字多算一个。
         */
        if (stopped()) {
          results.push({ package: name, ok: false, unknown: true, message: VENDOR_UNKNOWN });
          for (const rest of packages.slice(i + 1)) {
            results.push({ package: rest, ok: false, skipped: true, message: stopMessage() });
          }
          return results;
        }
        results.push({
          package: name,
          ok: false,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return results;
  }

  /**
   * 批量用的复合取消信号：连接级 + 操作级。
   *
   * 与 `app.service` 同形状。两处各写一遍的代价是「只拼了一半」——
   * 只拼连接级时，点停止后当前那条仍要跑到命令自己返回。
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

  /** 读品牌设置项当前值 */
  async readSetting(setting: VendorSetting): Promise<boolean | null> {
    const text = (
      await this.#shell.text(`settings get ${setting.scope} ${setting.name}`, {
        log: false,
        allowFailure: true,
      })
    ).trim();
    if (text === 'null' || text === '') return null;
    return text === setting.on;
  }

  /** 写品牌设置项 */
  async writeSetting(setting: VendorSetting, enabled: boolean): Promise<string> {
    return this.#shell.mutation(
      `settings put ${setting.scope} ${setting.name} ${enabled ? setting.on : setting.off}`,
    );
  }
}

/** 取某品牌的可停用清单（给 UI 做数量提示用，不查设备） */
export function bloatCount(vendor: VendorId): number {
  return PROFILES[vendor].bloat.length;
}

/** 取某品牌建议停用的数量 */
export function recommendedCount(vendor: VendorId): number {
  return PROFILES[vendor].bloat.filter((item) => item.recommended).length;
}
