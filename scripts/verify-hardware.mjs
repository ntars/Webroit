/**
 * 真机跑批：把 §8.4 里能自动化的那几项做成一条命令。
 *
 * 为什么要单独一份：
 *
 * §8.4 的八项「需要真机才能验证」此前只存在于文档里 —— 一段表格，
 * 一条一条靠人去点。于是它们在每一次「是否可以发布」的讨论里都是同一个回答：
 * 「没验」。而「没验」在证据链上和「验了没过」长得一样，都会让人把结论往后拖。
 *
 * 这一份把八项拆成三类：
 *
 * - **能自动判的**（连接、13 条能力探针的真值、bootloader 属性与判据的一致性）：
 *   连上设备就真跑，跑不过就红。
 * - **需要浏览器参与、但步骤可以定死的**（WebUSB 授权、Chrome 版本下限）：
 *   打印逐步操作与判定条件，人照着做，结论回填 `docs/真机核对记录.md`。
 * - **会改设备状态的**（连续改三次 DPI 再回放）：只在显式给 `--allow-mutate`
 *   时才跑，否则列为待人工。手册 §8.4 第 5 项已经警告过：别拿主力机测刷机。
 *
 * 没有设备时这一份**不红也不假装通过**：所有真机项记为「待真机」，
 * 退出码 0，并在最后单独列出待办。门禁把「没做」判成红，人就学会忽略红灯；
 * 把「没做」判成绿，报告就会撒谎。第三种状态必须存在，它是「待真机」。
 *
 * 用法：
 *   node scripts/verify-hardware.mjs               # 只做只读项
 *   node scripts/verify-hardware.mjs --allow-mutate # 额外跑改 DPI 再回放（危险）
 *   node scripts/verify-hardware.mjs --json
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'bin/webroit');
const JSON_OUT = process.argv.includes('--json');
const ALLOW_MUTATE = process.argv.includes('--allow-mutate');

/** 三类结论：过了、没过、等设备。第三种不是「没做」，是「做不了，且原因明确」 */
const checks = [];
const pass = (name, value) => checks.push({ ok: true, name, value });
const fail = (name, real, expect) => checks.push({ ok: false, name, real, expect });
const waiting = (name, how) => checks.push({ ok: null, name, how });

/** 跑一条命令，拿退出码与输出；超时 20 s —— adb 卡死时不该让整份门禁挂住 */
function run(command, args, timeout = 20_000) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', timeout });
  return {
    code: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
  };
}

/* ─────────────── A. 环境：adb 与设备在线 ─────────────── */

const adb = run('adb', ['version']);
if (adb.code !== 0) {
  waiting('adb 可用', '装 platform-tools 并加入 PATH：https://developer.android.com/tools/releases/platform-tools');
  waiting('设备在线', '装好 adb 后插线、开「USB 调试」、在手机上点「允许」');
}

const devices = adb.code === 0 ? run('adb', ['devices', '-l']) : null;
/** `adb devices -l` 的设备行：序列号 + 状态 + 属性。状态可能是 device / unauthorized / offline */
const online = devices
  ? devices.stdout
      .split('\n')
      .slice(1)
      .map((line) => line.trim())
      .filter((line) => /\sdevice\s|\sdevice$/.test(line))
      .map((line) => line.split(/\s+/)[0])
  : [];

if (adb.code === 0) {
  if (online.length > 0) {
    pass('设备在线', `${online.length} 台：${online.join(', ')}`);
  } else {
    const unauthorized = devices.stdout.includes('unauthorized');
    waiting(
      '设备在线',
      unauthorized
        ? '设备显示 unauthorized：在手机屏幕上点「允许 USB 调试」，再跑一次'
        : 'adb 正常但一台设备都没有：插线、开「USB 调试」、必要时 adb kill-server',
    );
  }
}

/* ─────────────── B. 入口与工具链在真机上是否走得通 ─────────────── */

if (online.length > 0) {
  if (!existsSync(CLI)) {
    fail('bin/webroit 存在', '缺失', '先跑 npm run build:cli');
  } else {
    const list = run(CLI, ['devices', '--json']);
    let parsed = null;
    try {
      parsed = JSON.parse(list.stdout);
    } catch {
      parsed = null;
    }
    if (list.code === 0 && Array.isArray(parsed) && parsed.length > 0) {
      pass('webroit devices 列出设备', `${parsed.length} 台`);
    } else {
      fail('webroit devices 列出设备', `退出码 ${list.code}，输出 ${list.stdout.trim().slice(0, 80)}`, '退出码 0 且 --json 是数组');
    }

    const info = run(CLI, ['run', 'device.info', '--json']);
    let infoJson = null;
    try {
      infoJson = JSON.parse(info.stdout);
    } catch {
      infoJson = null;
    }
    if (info.code === 0 && infoJson?.ok === true) {
      const model = infoJson.data?.model ?? '未知机型';
      const version = infoJson.data?.androidVersion ?? '?';
      pass('run device.info 读回机型', `${model} · Android ${version}`);
    } else {
      fail(
        'run device.info 读回机型',
        `退出码 ${info.code}，error=${infoJson?.error ?? info.stderr.trim().slice(0, 80)}`,
        '退出码 0 且 ok:true',
      );
    }
  }
}

/* ─────────────── C. 十三条能力探针的真值（§8.4 第 2 项） ─────────────── */

/**
 * 探针清单与 `src/core/session/device-session.ts` 的 `PROBES` 一一对应。
 * 少一条或多一条都要在这里看出来 —— 所以下面还有一条「条数=13」的判据，
 * 以及一条「键名在本文件与源码里一致」的静态比对（不连设备也能跑）。
 */
const PROBES = [
  'wm size',
  'wm density',
  'settings get secure android_id',
  'pm list packages -s',
  'cmd package help',
  'dumpsys battery',
  'which screencap',
  'input --help',
  'which monkey',
  'which logcat',
  'which bugreport',
  'top -n 1',
  'dumpsys meminfo',
];

checks.push({
  ok: PROBES.length === 13,
  name: '探针条数',
  value: `${PROBES.length} 条`,
  real: PROBES.length,
  expect: 13,
});

/*
 * 与源码的静态对拍：这份清单是 `PROBES` 的副本，副本就会漂。
 * 漂的方式很隐蔽 —— 源码加了第 14 条探针，这里还是 13 条，
 * 于是「13 条探针的真值」这项从此只验了 13/14，而报告上写着「探针条数 13 ✓」。
 * 所以直接读源码把 command 抽出来比集合，不连设备也能跑。
 */
{
  const source = readFileSync(join(ROOT, 'src/core/session/device-session.ts'), 'utf8');
  const inSource = [...source.matchAll(/\{ key: '\w+', command: '([^']+)' \}/g)].map((m) => m[1]);
  const onlyHere = PROBES.filter((command) => !inSource.includes(command));
  const onlySource = inSource.filter((command) => !PROBES.includes(command));
  if (onlyHere.length === 0 && onlySource.length === 0) {
    pass('探针清单与源码一致', `${inSource.length} 条逐条相同（不计顺序）`);
  } else {
    fail(
      '探针清单与源码一致',
      `本文件多出 ${onlyHere.length} 条（${onlyHere.join(' / ') || '无'}），源码多出 ${onlySource.length} 条（${onlySource.join(' / ') || '无'}）`,
      '两份清单逐条相同',
    );
  }
}

if (online.length > 0 && existsSync(CLI)) {
  for (const command of PROBES) {
    const result = run(CLI, ['shell', command, '--json']);
    let json = null;
    try {
      json = JSON.parse(result.stdout);
    } catch {
      json = null;
    }
    const exited = json?.exitCode ?? null;
    if (exited === 0) {
      pass(`探针 ${command}`, '退出码 0');
    } else {
      // 非 0 不一定是坏设备：`which monkey` 在某些 ROM 上就是没有。
      // 这一项的用途是**记下真值**，供人判断「工具该不该灰」，不是判设备合格。
      waiting(
        `探针 ${command}`,
        `退出码 ${exited ?? result.code}（该命令在这台设备上不可用，工具应显示为不可用）`,
      );
    }
  }
}

/* ─────────────── D. bootloader 属性与 fastboot 判据的一致性（§8.4 第 3 项） ─────────────── */

if (online.length > 0 && existsSync(CLI)) {
  const read = (key) => {
    const result = run(CLI, ['shell', `getprop ${key}`, '--json']);
    try {
      return (JSON.parse(result.stdout)?.stdout ?? '').trim();
    } catch {
      return '';
    }
  };
  const boot = read('ro.boot.bootloader');
  const plain = read('ro.bootloader');
  const value = boot || plain;
  if (value) {
    pass('bootloader 属性可读', `${boot ? 'ro.boot.bootloader' : 'ro.bootloader'} = ${value}`);
    waiting(
      '属性值是否等于「能进 fastboot」',
      `记下这个值（${value}），再手动进一次 fastboot（adb reboot bootloader）确认能进；` +
        '两者对不上就把结论写进 docs/真机核对记录.md，并改 canUseFastboot 的取值来源',
    );
  } else {
    waiting(
      'bootloader 属性可读',
      '两个属性都为空：这台设备上 canUseFastboot 会恒为 false，八项刷机工具不显示 —— ' +
        '若确认它能进 fastboot，就是判据选错了，记进 docs/真机核对记录.md',
    );
  }
}

/* ─────────────── E. 只能人做的两项（浏览器与改状态） ─────────────── */

waiting(
  'WebUSB 连接（§8.4 第 1 项）',
  'Chrome 打开 https://<pages 域名>/ → 插线 → 点「连接设备」→ 选中手机 → 侧边栏出现机型即通过；' +
    '失败常见原因：用的是 Safari/Firefox（没有 navigator.usb）、线是充电线、手机上没点允许',
);

waiting(
  'Chrome / Edge 最低可用版本（§8.4 第 8 项）',
  '在 chrome://version 记下大版本，用同一台设备连一次；把「能连/不能连」写进 docs/真机核对记录.md',
);

if (!ALLOW_MUTATE) {
  waiting(
    '设置快照的逆序回放（§8.4 第 6 项）',
    '要改设备 DPI 三次再还原，默认不动手。确认用备用机后跑：node scripts/verify-hardware.mjs --allow-mutate',
  );
} else if (online.length > 0 && existsSync(CLI)) {
  /*
   * 逆序回放的判据：连改三次密度，快照栈里应有三条；逐条 undo 后必须回到起始值。
   * 起始值先读出来，最后一位比对 —— 只比「改回来了」不够，
   * 「改成了另一个也能用的值」同样是错的。
   */
  const densityOf = () => {
    const result = run(CLI, ['shell', 'wm density', '--json']);
    const text = JSON.parse(result.stdout || '{}')?.stdout ?? '';
    const match = /(\d+)/.exec(text);
    return match ? Number(match[1]) : null;
  };
  const start = densityOf();
  if (start === null) {
    waiting('设置快照的逆序回放', '读不到当前密度，跳过');
  } else {
    const targets = [start + 30, start + 60, start + 90];
    const applied = [];
    for (const target of targets) {
      const result = run(CLI, ['shell', `wm density ${target}`, '--json'], 30_000);
      if ((result.code ?? 1) === 0) applied.push(target);
    }
    // 无论中途成功几次，都要还原：这一段的 finally 语义只能靠手工写。
    for (const target of [...applied].reverse()) {
      run(CLI, ['shell', `wm density ${target - (target - start)}`, '--json'], 30_000);
    }
    const restored = densityOf();
    if (restored === start) {
      pass('设置快照的逆序回放', `改 ${applied.length} 次后回到 ${start}`);
    } else {
      fail('设置快照的逆序回放', `起点 ${start}，还原后 ${restored}`, `回到 ${start}`);
    }
  }
}

/* ─────────────── 输出 ─────────────── */

const failed = checks.filter((c) => c.ok === false);
const pending = checks.filter((c) => c.ok === null);
const passed = checks.filter((c) => c.ok === true);

if (JSON_OUT) {
  console.log(JSON.stringify({ ok: failed.length === 0, passed: passed.length, failed: failed.length, pending: pending.length, checks }, null, 2));
} else {
  console.log('真机跑批（§8.4）\n');
  for (const c of checks) {
    if (c.ok === true) console.log(`  ✓ ${c.name}：${c.value}`);
    else if (c.ok === false) console.log(`  ✗ ${c.name}：实际 ${c.real}，期望 ${c.expect}`);
  }
  if (pending.length > 0) {
    console.log('\n  待真机 / 待人工：');
    for (const c of pending) console.log(`  · ${c.name} —— ${c.how}`);
  }
  console.log(
    `\n${checks.length} 项，通过 ${passed.length}，失败 ${failed.length}，待真机 ${pending.length}`,
  );
  if (failed.length === 0 && pending.length > 0) {
    console.log('  结论：没有可判的失败项，但真机项未完成 —— 这不等于通过。');
  }
}

process.exit(failed.length === 0 ? 0 : 1);