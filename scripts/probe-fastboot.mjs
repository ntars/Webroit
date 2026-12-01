/**
 * Fastboot 分区的无头 Chrome 实测：八张卡片 + 三项高危操作真的要求手打确认词。
 *
 * 这个分区没有连接真机也能验，而最该验的恰恰是门槛：
 * `flash` / `flash_sparse` / `erase` 是 risk:3，界面必须出现「确认」输入框，
 * 未输入时执行按钮锁住，输入后解锁。三条只要缺一条，用户在浏览器里点两下
 * 就能对一个可见的分区发出刷写意图 —— 这是这个仓库里代价最高的一次误操作。
 *
 * 另注：八张卡对所有设备都显示（分区的 `available()` 判据与 Fastboot 无关，
 * 见 README 15.3 第 9 项），所以这里也不该断言「未连接就隐藏」。
 *
 * 用法：node scripts/probe-fastboot.mjs
 */

import { probePartition } from './lib/partition-probe.mjs';

const WORD = '确认';

await probePartition({
  label: 'Fastboot',
  module: 'fastboot',
  port: 5220,
  keyIds: [
    'fastboot.connect',
    'fastboot.info',
    'fastboot.partitions',
    'fastboot.flash',
    'fastboot.flash_sparse',
    'fastboot.boot',
    'fastboot.erase',
    'fastboot.activate-slot',
  ],

  extra: async ({ evaluate, settle, check, expand }) => {
    const count = await evaluate(`document.querySelectorAll('article.tool').length`);
    check('八张卡一张不少', count === 8, `实际 ${count} 张`);

    /*
     * 一次只开一张：通用分区是手风琴语义（`GenericModule` 只记一个 expanded id），
     * 连点三张的结果是只剩最后一张开着 —— 前两张的确认框根本不在 DOM 里，
     * 看上去像「门槛没接上」。探针要按界面的真实语义走，不能连点。
     */
    for (const id of ['fastboot.flash', 'fastboot.flash_sparse', 'fastboot.erase']) {
      await expand(id);
      const gate = await evaluate(`(() => {
        const el = document.querySelector('article.tool[data-tool-id="${id}"]');
        const btn = el?.querySelector('.tool__actions .btn--primary');
        return { hasInput: Boolean(el?.querySelector('.confirm__input')), disabled: Boolean(btn?.disabled) };
      })()`);
      check(`${id} 要求确认词`, gate.hasInput === true, gate.hasInput ? '有输入框' : '缺输入框');
      check(`${id} 未确认前锁住`, gate.disabled === true, gate.disabled ? 'disabled' : '可直接点');
    }

    /* 输入正确确认词后必须解锁 —— 门槛锁死等于把功能删了 */
    await expand('fastboot.flash');
    await evaluate(`(() => {
      const input = document.querySelector('article.tool[data-tool-id="fastboot.flash"] .confirm__input');
      if (!input) return false;
      input.value = ${JSON.stringify(WORD)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await settle();
    const unlocked = await evaluate(
      `document.querySelector('article.tool[data-tool-id="fastboot.flash"] .tool__actions .btn--primary')?.disabled === false`,
    );
    check('输入确认词后按钮解锁', unlocked === true, unlocked ? '可通过' : '输入了仍然锁着');
  },
});
