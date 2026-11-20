/**
 * 「连上设备之后再去读数据」这一件事的单一真源。
 *
 * 为什么需要它：
 * 四个数据视图（应用列表、品牌专区、电池、设备总览）都是同一形态 ——
 * 挂载时读一次设备数据，读到就渲染。原来的写法是
 *
 *     useEffect(() => { void load(); }, []);
 *
 * 而 `load()` 的开头是 `if (!current) return`。访客按 README 承诺的主路径
 * 进来（先浏览、后连接），组件在**未连接**状态下挂载，这一跑就直接返回；
 * 之后 `services` 变成非空，effect 的依赖是空数组，**不会再跑**。
 * 结果：插线、授权、点连接，一切顺利，同一屏仍然空着 ——
 * 而且空态文案还写着「本机可能只有系统应用」，把人往设备上引。
 *
 * 三条设计约束：
 *
 * 1. **依赖只认 `ready`**。挂在 `[load]` 上不行：视图里的 `load` 是每次渲染
 *    新建的函数，依赖它会变成「任何一次重渲染都重新读设备」——
 *    在 300 个包的设备上等于每敲一个字符就发四条 `pm list` 命令。
 *    依赖 `ready`（由 `services` 派生的布尔值）只在「有没有设备」翻转时触发。
 * 2. **闭包走 ref 保鲜**。`load` 里读的是 `current`、`loading` 这些当帧的值，
 *    但 effect 只在 `ready` 变化时跑，拿到的会是首帧闭包的旧值。
 *    用 ref 每次渲染更新，effect 里调 `ref.current()` 就总是最新那份。
 * 3. **只在 ready 为真时读**。`ready` 为假说明没有设备，读也读不到，
 *    调用方那层 `if (!current) return` 保留着也无妨 —— 但不是它负责这件事了。
 */

import { useEffect, useRef } from 'preact/hooks';

/**
 * 设备就绪时执行一次 `load`；未就绪时什么都不做，等它就绪。
 *
 * @param ready 是否已连上设备（通常是 `useSignal(services) !== null`）
 * @param load  读取动作。可以是 async，返回值被忽略
 */
export function useDeviceLoad(ready: boolean, load: () => unknown): void {
  /*
   * 每次渲染都把最新的 load 放进 ref。
   *
   * 这里不能用 `useEffect` 来更新 —— effect 在绘制之后才跑，
   * 而下面那个 effect 可能在同一次提交里就调用它，那时 ref 还是上一轮的。
   * 直接在渲染期赋值是安全的：ref 不是状态，赋值不触发重渲染。
   */
  const latest = useRef(load);
  latest.current = load;

  useEffect(() => {
    if (!ready) return;
    void latest.current();
    // 依赖故意只有 ready：load 的更新走 ref，见上面的第 1、2 条约束
  }, [ready]);
}
