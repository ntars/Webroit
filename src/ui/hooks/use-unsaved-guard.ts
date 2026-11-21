/**
 * 离开守卫：在途操作没结束前，关页 / 刷新时让浏览器问一句。
 *
 * 为什么必须做这一层：
 * WebUSB 的会话依附标签页生命周期 —— 页面一刷，USB 会话立刻断。
 * 读代码时这不难理解，但用户不会读代码：他把一个 2 GB 的包传到 90%，
 * 手指碰到地址栏回车，页面白一下，回来时终端空了、进度条归零、已传字节作废。
 * 全程没有任何一句问话，也没有任何地方事后能告诉他「刚才断在 90%」。
 *
 * README 15.1 第 1 条把这件事列为架构性限制，应对写着「界面明示」——
 * 但在这一层落地之前，全仓 `beforeunload` 命中数为 0，界面从未明示过。
 *
 * 三条设计约束：
 *
 * 1. **只在忙时拦**。空闲时拦一下等于每次关页都多一次点击，
 *    用户很快就会形成「无条件点离开」的肌肉记忆 —— 那时真在传文件
 *    也拦不住了。**守卫的价值全在「平时不出现」上。**
 * 2. **用 `beforeunload` 而不是自己弹确认框**。浏览器的原生对话框是唯一
 *    在「用户已经在关闭标签」这一刻还能拦住的方式：那时页面可能已经不接受
 *    点击，自定义浮层画不出来。代价是它不受主题控制、文案不可定制 ——
 *    这是这个场景下必须付的，因为**别的做法根本拦不住**。
 * 3. **`returnValue` 必须设**。Chrome 自 119 起不再读取返回字符串的内容，
 *    但仍要求 `preventDefault()` 与 `returnValue` 任一出现才弹框；
 *    只 `preventDefault()` 在部分内核上被视为「没有未保存更改」，一声不响地放行。
 *    设置一个非空字符串是跨内核最稳的写法。
 */

import { useEffect } from 'preact/hooks';

import { isBusy } from '@/ui/state/busy';

/**
 * 挂上离开守卫。整个应用只需调用一次（在外壳里）。
 *
 * 不接收参数：忙态从 `busy` 信号读，hook 内部实时判断。
 * 这样调用方不必关心「什么时候该开、什么时候该关」——
 * 那件事由 `markBusy()` 的配对释放负责，只有一处。
 */
export function useUnsavedGuard(): void {
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!isBusy()) return;
      event.preventDefault();
      /*
       * 现代浏览器忽略这里的字符串内容，统一显示自己的本地化文案
       * （「系统可能不会保存你所做的更改」之类）。设它只为兼容仍读它的内核，
       * 以及向读代码的人说明「这里确实在拒绝离开」。
       */
      event.returnValue = '有操作正在执行，离开会中断并丢失现场。';
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);
}
