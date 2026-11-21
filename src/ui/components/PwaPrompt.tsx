/**
 * PWA 相关的两处界面：安装入口与更新提示。
 *
 * 两者都刻意做成「小而安静」的形态，不弹模态框：
 * 用户来这里是操作设备的，任何盖住主界面的东西都是干扰。
 */

import { type FunctionComponent } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { canInstall, isStandalone, onInstallAvailable, onStandaloneChange, promptInstall } from '@/core/pwa';
import { busyCount, busyHint, isBusy } from '@/ui/state/busy';
import { askConfirm } from '@/ui/state/confirm';
import { useSignal } from '@/ui/state/signal';

/** 顶栏的安装按钮，仅在浏览器确认可安装、且尚未安装时出现 */
export const InstallButton: FunctionComponent = () => {
  const [available, setAvailable] = useState(canInstall);
  /*
   * 已安装为独立窗口时不再提示，否则用户会看到自己的应用里有个「安装自己」按钮。
   *
   * 这里必须**订阅**而不是 `useState(isStandalone)` 读一次：
   * 后者的值是挂载那一刻的快照，之后永不更新。实测（375px 真浏览器）：
   * 装完后同一个标签页切进 standalone 模式，按钮仍在，点下去
   * `promptInstall()` 没有可用事件、`return false`，界面一声不响。
   * 用户看到的是「安装按钮点了没反应」，于是反复点。
   *
   * 初始值仍取 `isStandalone()` 是为了首帧就正确（订阅要等 effect 才生效，
   * 用 `false` 打底会让已装用户看到按钮闪一下）。
   */
  const [installed, setInstalled] = useState(isStandalone);

  useEffect(() => onInstallAvailable(setAvailable), []);
  useEffect(() => onStandaloneChange(setInstalled), []);

  if (installed || !available) return null;

  return (
    <button
      type="button"
      class="btn btn--ghost btn--sm"
      title="安装为桌面应用，可离线打开"
      /*
       * 点完不必自己判结果：事件一被消费，`promptInstall()` 就广播
       * `available = false`，界面跟着收起来。用户选「取消」也一样 ——
       * 那个事件确实已经用掉了，留着一个点了没反应的按钮才是问题。
       */
      onClick={() => void promptInstall()}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
      </svg>
    </button>
  );
};

/**
 * 新版本提示条。
 *
 * 不使用自动刷新：用户可能正在跑一条耗时命令，刷新会丢掉终端输出。
 * 由用户自己决定什么时候换版本。
 *
 * 但「不自动刷新」只解决了一半 —— 上一版的「立即刷新」直接调 `onApply`，
 * 也就是直接 `location.reload()`。用户正在传 2 GB 的包到 90%，看到顶栏一句
 * 「新版本已就绪」，手指一点：USB 会话断、终端输出清空、进度条归零、
 * 已传字节作废。防住了「自己刷」，没防住「让人误点刷」。
 *
 * 所以按钮先问一句，并且把那句话说到具体：不是「确定要刷新吗」（用户当然确定，
 * 他看到的是「新版本已就绪」），而是「正在执行什么、刷新会丢什么」。
 * 空闲时照旧一点就走 —— 守卫平时不出现，出现时才有分量。
 */
export const UpdateBanner: FunctionComponent<{ onApply: (() => void) | null }> = ({ onApply }) => {
  // 订阅忙碌计数：按钮文案要随在途状态变化，不能只在点击那一刻读一次
  useSignal(busyCount);

  if (!onApply) return null;

  const guarded = async () => {
    if (!isBusy()) {
      onApply();
      return;
    }
    const ok = await askConfirm({
      title: '现在刷新会中断正在执行的操作',
      reason: `${busyHint()}。刷新会断开设备连接，终端输出与传输进度都会丢失，未完成的命令不会继续。`,
      confirmLabel: '仍要刷新',
    });
    // 用户选择留下：什么都不做，横幅继续在，等他忙完再点
    if (ok) onApply();
  };

  return (
    <div class="update-banner" role="status">
      <span class="update-banner__text">新版本已就绪，刷新后生效</span>
      <button type="button" class="btn btn--primary btn--sm" onClick={() => void guarded()}>
        立即刷新
      </button>
    </div>
  );
};
