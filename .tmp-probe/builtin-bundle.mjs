// src/tools/host.ts
var fileSink = null;
function bindFileSink(sink) {
  fileSink = sink;
}
function deliver(blob, name) {
  if (!fileSink) {
    throw new Error("\u672A\u6CE8\u518C\u4EA7\u7269\u4EA4\u4ED8\u65B9\u5F0F\uFF0C\u65E0\u6CD5\u4FDD\u5B58\u6587\u4EF6\uFF08\u6D4F\u89C8\u5668\u5E94\u6CE8\u518C\u4E0B\u8F7D\u5B9E\u73B0\uFF0C\u547D\u4EE4\u884C\u5E94\u6CE8\u518C\u5199\u76D8\u5B9E\u73B0\uFF09");
  }
  return Promise.resolve(fileSink(blob, name));
}
var resolver = null;
function bindServices(fn) {
  resolver = fn;
}
function requireServices() {
  const services = resolver?.();
  if (!services) throw new Error("\u8BBE\u5907\u672A\u8FDE\u63A5");
  return services;
}

// src/tools/input.ts
function str(input, key, fallback = "") {
  const value = input[key];
  return value === void 0 || value === null ? fallback : String(value);
}
function num(input, key) {
  return Number(input[key]);
}
function bool(input, key, fallback = false) {
  const value = input[key];
  if (value === void 0 || value === null) return fallback;
  return value === true || value === "true" || value === "on" || value === 1;
}
function packageList(raw) {
  return raw.split(/[,\n\s]+/).map((item) => item.trim()).filter(Boolean);
}

// src/tools/defs/device.ts
var deviceTools = [
  {
    id: "device.reboot",
    module: "device",
    title: "\u91CD\u542F\u8BBE\u5907",
    description: "\u91CD\u542F\u7CFB\u7EDF\u3001\u8FDB\u5165 Recovery / Bootloader / EDL\uFF0C\u6216\u76F4\u63A5\u5173\u673A",
    risk: 3,
    params: [
      {
        key: "mode",
        label: "\u91CD\u542F\u6A21\u5F0F",
        type: "select",
        required: true,
        defaultValue: "system",
        options: [
          { label: "\u91CD\u542F\u7CFB\u7EDF", value: "system" },
          { label: "Recovery \u6A21\u5F0F", value: "recovery" },
          { label: "Bootloader", value: "bootloader" },
          { label: "Fastbootd", value: "fastboot" },
          { label: "EDL\uFF089008\uFF09", value: "edl" },
          { label: "\u5173\u673A", value: "poweroff" }
        ],
        hint: "\u8FDB\u5165 Recovery / Bootloader / EDL \u540E ADB \u8FDE\u63A5\u4F1A\u65AD\u5F00\uFF0C\u5C5E\u6B63\u5E38\u73B0\u8C61"
      }
    ],
    available: () => true,
    async run({ input }) {
      const mode = str(input, "mode", "system");
      const message = await requireServices().device.reboot(mode);
      return { summary: message, destructive: mode !== "system" };
    }
  }
];

// src/tools/defs/apps.ts
var appTools = [
  {
    id: "apps.inspect",
    module: "apps",
    title: "\u67E5\u770B\u5E94\u7528\u8BE6\u60C5",
    description: "\u7248\u672C\u53F7\u3001\u5B89\u88C5\u8DEF\u5F84\u3001\u7533\u8BF7\u6743\u9650\u3001\u5B89\u88C5\u4E0E\u66F4\u65B0\u65F6\u95F4",
    risk: 0,
    params: [
      { key: "package", label: "\u5305\u540D", type: "text", required: true, placeholder: "com.tencent.mm" }
    ],
    available: (caps) => caps.canUsePm,
    async run({ input }) {
      const detail = await requireServices().apps.detail(str(input, "package"));
      return {
        summary: `${detail.name} v${detail.versionName}${detail.system ? " \xB7 \u7CFB\u7EDF\u5E94\u7528" : ""}`,
        data: detail
      };
    }
  },
  {
    id: "apps.control",
    module: "apps",
    title: "\u542F\u505C\u5E94\u7528",
    description: "\u51BB\u7ED3\uFF08\u505C\u7528\uFF09\u6216\u89E3\u51BB\u5E94\u7528\uFF0C\u4E5F\u53EF\u4EE5\u5F3A\u5236\u7ED3\u675F\u5B83\u7684\u8FDB\u7A0B",
    risk: 2,
    params: [
      { key: "package", label: "\u5305\u540D", type: "text", required: true, placeholder: "com.tencent.mm" },
      {
        key: "action",
        label: "\u52A8\u4F5C",
        type: "select",
        required: true,
        defaultValue: "freeze",
        options: [
          { label: "\u51BB\u7ED3\uFF08\u7B49\u540C\u4E8E\u7CFB\u7EDF\u300C\u505C\u7528\u300D\uFF09", value: "freeze" },
          { label: "\u89E3\u51BB\uFF08\u6062\u590D\u542F\u7528\uFF09", value: "unfreeze" },
          { label: "\u5F3A\u5236\u7ED3\u675F\u8FDB\u7A0B", value: "stop" }
        ],
        hint: "\u51BB\u7ED3\u540E\u5E94\u7528\u56FE\u6807\u4ECD\u5728\uFF0C\u4F46\u65E0\u6CD5\u542F\u52A8\uFF1B\u89E3\u51BB\u53EF\u5B8C\u5168\u6062\u590D\u539F\u72B6"
      }
    ],
    available: (caps) => caps.canUsePm,
    async run({ input }) {
      const name = str(input, "package");
      const action = str(input, "action", "freeze");
      const apps = requireServices().apps;
      if (action === "unfreeze") {
        await apps.enable(name);
        return { summary: `${name} \u5DF2\u6062\u590D\u542F\u7528` };
      }
      if (action === "stop") {
        await apps.forceStop(name);
        return { summary: `${name} \u8FDB\u7A0B\u5DF2\u7ED3\u675F` };
      }
      await apps.disable(name);
      return { summary: `${name} \u5DF2\u51BB\u7ED3`, destructive: true };
    }
  },
  {
    id: "apps.data",
    module: "apps",
    title: "\u6E05\u9664\u5E94\u7528\u6570\u636E",
    description: "\u6E05\u7A7A\u5E94\u7528\u7684\u8D26\u53F7\u3001\u8BBE\u7F6E\u4E0E\u7F13\u5B58\uFF0C\u7B49\u540C\u4E8E\u7CFB\u7EDF\u91CC\u7684\u300C\u6E05\u9664\u5168\u90E8\u6570\u636E\u300D",
    risk: 3,
    params: [
      { key: "package", label: "\u5305\u540D", type: "text", required: true, placeholder: "com.tencent.mm" }
    ],
    available: (caps) => caps.canUsePm,
    async run({ input }) {
      const name = str(input, "package");
      await requireServices().apps.clearData(name);
      return { summary: `${name} \u7684\u6570\u636E\u5DF2\u6E05\u9664\uFF0C\u9700\u8981\u91CD\u65B0\u767B\u5F55`, destructive: true };
    }
  },
  {
    id: "apps.installState",
    module: "apps",
    title: "\u5378\u8F7D\u4E0E\u6062\u590D",
    description: "\u5378\u8F7D\u5E94\u7528\uFF0C\u6216\u628A\u5378\u8F7D\u6389\u7684\u7CFB\u7EDF\u5E94\u7528\u91CD\u65B0\u88C5\u56DE\u6765",
    risk: 3,
    params: [
      { key: "package", label: "\u5305\u540D", type: "text", required: true, placeholder: "com.tencent.mm" },
      {
        key: "action",
        label: "\u52A8\u4F5C",
        type: "select",
        required: true,
        defaultValue: "uninstall",
        options: [
          { label: "\u5378\u8F7D", value: "uninstall" },
          { label: "\u5378\u8F7D\u4F46\u4FDD\u7559\u6570\u636E", value: "uninstall-keep" },
          { label: "\u6062\u590D\u5DF2\u5378\u8F7D\u7684\u7CFB\u7EDF\u5E94\u7528", value: "restore" }
        ]
      }
    ],
    available: (caps) => {
      if (caps.canUsePm) return true;
      return "\u5F53\u524D\u8BBE\u5907\u4E0D\u652F\u6301 pm \u547D\u4EE4";
    },
    async run({ input }) {
      const name = str(input, "package");
      const action = str(input, "action", "uninstall");
      const apps = requireServices().apps;
      if (action === "restore") {
        if (requireServices().capabilities.sdk < 30) {
          throw new Error("\u6062\u590D\u7CFB\u7EDF\u5E94\u7528\u9700\u8981 Android 11\uFF08API 30\uFF09\u53CA\u4EE5\u4E0A");
        }
        await apps.restore(name);
        return { summary: `${name} \u5DF2\u6062\u590D\u5B89\u88C5` };
      }
      if (action === "uninstall-keep") {
        await apps.uninstallKeepData(name);
        return { summary: `${name} \u5DF2\u5378\u8F7D\uFF0C\u6570\u636E\u4FDD\u7559`, destructive: true };
      }
      await apps.uninstall(name);
      return { summary: `${name} \u5DF2\u5378\u8F7D`, destructive: true };
    }
  },
  {
    id: "apps.lock",
    module: "apps",
    title: "\u5378\u8F7D\u4FDD\u62A4",
    description: "\u9501\u5B9A\u540E\u5E94\u7528\u5728\u684C\u9762\u4E0E\u5546\u5E97\u91CC\u65E0\u6CD5\u88AB\u5378\u8F7D\uFF0C\u53EF\u7528\u4E8E\u9632\u8BEF\u5220",
    risk: 2,
    params: [
      { key: "package", label: "\u5305\u540D", type: "text", required: true, placeholder: "com.tencent.mm" },
      {
        key: "lock",
        label: "\u64CD\u4F5C",
        type: "select",
        defaultValue: "true",
        options: [
          { label: "\u5F00\u542F\u4FDD\u62A4", value: "true" },
          { label: "\u89E3\u9664\u4FDD\u62A4", value: "false" }
        ]
      }
    ],
    available: (caps) => caps.canUseCmdPackage || caps.canUsePm,
    async run({ input }) {
      const name = str(input, "package");
      const lock = str(input, "lock", "true") === "true";
      const state = await requireServices().apps.uninstallLock(name, lock);
      return { summary: `${name} ${state ? "\u5DF2\u5F00\u542F" : "\u5DF2\u89E3\u9664"}\u5378\u8F7D\u4FDD\u62A4` };
    }
  },
  {
    id: "apps.batch",
    module: "apps",
    title: "\u6279\u91CF\u5904\u7406",
    description: "\u5BF9\u591A\u4E2A\u5305\u540D\u6267\u884C\u540C\u4E00\u52A8\u4F5C\uFF0C\u9010\u6761\u6267\u884C\u5E76\u6C47\u603B\u6BCF\u6761\u7ED3\u679C",
    risk: 3,
    params: [
      {
        key: "packages",
        label: "\u5305\u540D\u5217\u8868",
        type: "textarea",
        required: true,
        placeholder: "com.a.b\ncom.c.d",
        hint: "\u6BCF\u884C\u4E00\u4E2A\uFF0C\u6216\u7528\u9017\u53F7\u3001\u7A7A\u683C\u5206\u9694"
      },
      {
        key: "action",
        label: "\u52A8\u4F5C",
        type: "select",
        required: true,
        defaultValue: "disable",
        options: [
          { label: "\u51BB\u7ED3", value: "disable" },
          { label: "\u89E3\u51BB", value: "enable" },
          { label: "\u5F3A\u5236\u7ED3\u675F", value: "forceStop" },
          { label: "\u6E05\u9664\u6570\u636E", value: "clearData" },
          { label: "\u5378\u8F7D", value: "uninstall" }
        ]
      }
    ],
    available: (caps) => caps.canUsePm,
    async run({ input }) {
      const names = packageList(str(input, "packages"));
      if (names.length === 0) throw new Error("\u672A\u63D0\u4F9B\u5305\u540D");
      const action = str(input, "action", "disable");
      const results = await requireServices().apps.batch(names, action);
      const ok = results.filter((item) => item.success).length;
      return {
        summary: `${names.length} \u4E2A\u5E94\u7528\uFF0C\u6210\u529F ${ok} \u4E2A\uFF0C\u5931\u8D25 ${names.length - ok} \u4E2A`,
        data: results,
        destructive: action !== "enable"
      };
    }
  }
];

// src/core/utils.ts
function formatBytes(bytes) {
  let value = Number(bytes) || 0;
  for (const unit of ["B", "KB", "MB", "GB", "TB"]) {
    if (value < 1024) return `${value.toFixed(value < 10 ? 1 : 0)} ${unit}`;
    value /= 1024;
  }
  return `${value.toFixed(1)} PB`;
}

// src/core/snapshot.ts
var MAX_ENTRIES = 200;
var backend = null;
function currentBackend() {
  return backend;
}
var SESSION_ID = (() => {
  try {
    return crypto.randomUUID();
  } catch {
    return `s-${Date.now()}`;
  }
})();
var SnapshotStore = class {
  #entries = [];
  /** 单调递增序号，重启后从已有记录的最大值继续 */
  #seq = 0;
  #listeners = /* @__PURE__ */ new Set();
  #ready;
  constructor() {
    this.#ready = this.#open();
  }
  async #open() {
    const store = currentBackend();
    if (!store) return;
    try {
      const stored = await store.readAll();
      const stale = stored.filter((entry) => entry.sessionId !== SESSION_ID);
      const mine = stored.filter((entry) => entry.sessionId === SESSION_ID).map((entry) => ({
        ...entry,
        seq: Number.isFinite(entry.seq) ? entry.seq : entry.at
      })).sort((a, b) => a.seq - b.seq);
      this.#entries = mine;
      if (stale.length > 0) void store.remove(stale.map((entry) => entry.id));
      this.#seq = mine.reduce((max, entry) => Math.max(max, entry.seq), 0);
      this.#emit();
    } catch {
    }
  }
  /** 就绪等待 */
  async whenReady() {
    return this.#ready;
  }
  /**
   * 重新从后端加载。
   *
   * 用于「后端比单例晚一步注册」的场景：注册后调一次，把已有记录读回来。
   * 只在内存里没有记录时才覆盖，避免把本次会话刚记的改动冲掉。
   */
  async reload() {
    if (this.#entries.length > 0) return;
    await this.#open();
  }
  /** 订阅变化，返回取消函数 */
  subscribe(listener) {
    this.#listeners.add(listener);
    listener(this.#entries);
    return () => this.#listeners.delete(listener);
  }
  #emit() {
    for (const listener of this.#listeners) listener(this.#entries);
  }
  /** 当前会话的全部快照，按时间正序 */
  list() {
    return [...this.#entries];
  }
  /** 记录一条快照，返回 ID */
  record(input) {
    if (input.restore.length === 0) {
      throw new Error("\u5FEB\u7167\u5FC5\u987B\u81F3\u5C11\u5305\u542B\u4E00\u6761\u8FD8\u539F\u547D\u4EE4");
    }
    const entry = {
      id: crypto.randomUUID(),
      sessionId: SESSION_ID,
      at: Date.now(),
      seq: ++this.#seq,
      module: input.module,
      label: input.label,
      restore: input.restore
    };
    this.#entries.push(entry);
    if (this.#entries.length > MAX_ENTRIES) {
      const dropped = this.#entries.splice(0, this.#entries.length - MAX_ENTRIES);
      void this.#removeStored(dropped.map((item) => item.id));
    }
    this.#emit();
    void this.#persist(entry);
    return entry.id;
  }
  /** 删掉指定快照（还原成功或用户确认后调用） */
  async forget(ids) {
    if (ids.length === 0) return;
    const removing = new Set(ids);
    this.#entries = this.#entries.filter((entry) => !removing.has(entry.id));
    this.#emit();
    await this.#removeStored(ids);
  }
  /** 清空本次会话的全部记录（不回滚，只丢记录） */
  async clear() {
    const ids = this.#entries.map((entry) => entry.id);
    await this.forget(ids);
  }
  async #persist(entry) {
    const store = currentBackend();
    if (!store) return;
    try {
      await store.put(entry);
    } catch {
    }
  }
  async #removeStored(ids) {
    if (ids.length === 0) return;
    const store = currentBackend();
    if (!store) return;
    try {
      await store.remove(ids);
    } catch {
    }
  }
};
var snapshots = new SnapshotStore();

// src/services/display.service.ts
var COMMON_KEYS = [
  { label: "\u8FD4\u56DE", code: 4 },
  { label: "\u4E3B\u9875", code: 3 },
  { label: "\u6700\u8FD1\u4EFB\u52A1", code: 187 },
  { label: "\u7535\u6E90", code: 26 },
  { label: "\u97F3\u91CF +", code: 24 },
  { label: "\u97F3\u91CF \u2212", code: 25 },
  { label: "\u9759\u97F3", code: 164 },
  { label: "\u83DC\u5355", code: 82 },
  { label: "\u76F8\u673A", code: 27 },
  { label: "\u641C\u7D22", code: 84 },
  { label: "\u56DE\u8F66", code: 66 },
  { label: "\u9000\u683C", code: 67 },
  { label: "\u4EAE\u5C4F", code: 224 },
  { label: "\u7184\u5C4F", code: 223 },
  { label: "\u622A\u5C4F", code: 120 }
];

// src/tools/defs/display.ts
var displayTools = [
  {
    id: "display.read",
    module: "display",
    title: "\u8BFB\u53D6\u663E\u793A\u53C2\u6570",
    description: "\u5F53\u524D\u5206\u8FA8\u7387\u3001\u5C4F\u5E55\u5BC6\u5EA6\u3001\u6700\u5C0F\u5BBD\u5EA6 dp",
    risk: 0,
    params: [],
    available: (caps) => caps.canUseWmSize,
    async run() {
      const status = await requireServices().display.status();
      return {
        summary: `${status.width ?? "?"} \xD7 ${status.height ?? "?"} @ ${status.dpi ?? "?"} dpi`,
        data: status
      };
    }
  },
  {
    id: "display.write",
    module: "display",
    title: "\u4FEE\u6539\u663E\u793A\u53C2\u6570",
    description: "\u8C03\u6574\u5206\u8FA8\u7387\u6216\u5C4F\u5E55\u5BC6\u5EA6\uFF0C\u4E5F\u53EF\u4EE5\u8FD8\u539F\u4E3A\u51FA\u5382\u503C",
    risk: 3,
    params: [
      {
        key: "target",
        label: "\u4FEE\u6539\u9879",
        type: "select",
        required: true,
        defaultValue: "resolution",
        options: [
          { label: "\u5206\u8FA8\u7387", value: "resolution" },
          { label: "\u5C4F\u5E55\u5BC6\u5EA6\uFF08DPI\uFF09", value: "density" },
          { label: "\u8FD8\u539F\u5230\u51FA\u5382\u503C", value: "reset" }
        ],
        hint: "\u6539\u9519\u53EF\u80FD\u5BFC\u81F4\u754C\u9762\u9519\u4F4D\uFF0C\u53EF\u7528\u300C\u8FD8\u539F\u5230\u51FA\u5382\u503C\u300D\u6062\u590D"
      },
      {
        key: "width",
        label: "\u5BBD\u5EA6",
        type: "number",
        min: 320,
        max: 7680,
        placeholder: "1080",
        hint: "\u4EC5\u300C\u5206\u8FA8\u7387\u300D\u9700\u8981\u586B\u5199"
      },
      {
        key: "height",
        label: "\u9AD8\u5EA6",
        type: "number",
        min: 320,
        max: 7680,
        placeholder: "2400",
        hint: "\u4EC5\u300C\u5206\u8FA8\u7387\u300D\u9700\u8981\u586B\u5199"
      },
      {
        key: "density",
        label: "\u5C4F\u5E55\u5BC6\u5EA6",
        type: "number",
        min: 72,
        max: 1e3,
        placeholder: "420",
        hint: "\u4EC5\u300C\u5C4F\u5E55\u5BC6\u5EA6\u300D\u9700\u8981\u586B\u5199\uFF0C\u5355\u4F4D DPI"
      }
    ],
    available: (caps) => caps.canUseWmSize,
    async run({ input }) {
      const target = str(input, "target", "resolution");
      const display = requireServices().display;
      if (target === "reset") {
        const afterSize = await display.reset("size");
        const afterDensity = await display.reset("density");
        return {
          summary: `\u5DF2\u8FD8\u539F\uFF1A${afterSize.width} \xD7 ${afterSize.height} @ ${afterDensity.dpi} dpi`,
          data: afterDensity
        };
      }
      if (target === "density") {
        const result2 = await display.setDensity(num(input, "density"), "dpi");
        return {
          summary: `\u5C4F\u5E55\u5BC6\u5EA6\u5DF2\u6539\u4E3A ${result2.dpi} dpi`,
          data: result2,
          destructive: true
        };
      }
      const result = await display.setResolution(num(input, "width"), num(input, "height"));
      return {
        summary: `\u5206\u8FA8\u7387\u5DF2\u6539\u4E3A ${result.width} \xD7 ${result.height}`,
        data: result,
        destructive: true
      };
    }
  },
  {
    id: "display.screenshot",
    module: "display",
    title: "\u622A\u5C4F",
    description: "\u622A\u53D6\u5F53\u524D\u5C4F\u5E55\u5E76\u4FDD\u5B58\u5230\u672C\u5730",
    risk: 0,
    params: [],
    available: (caps) => caps.canUseScreenshot && caps.canUseSync,
    async run() {
      const services = requireServices();
      const shot = await services.display.screenshot();
      try {
        await deliver(shot.blob, shot.name);
      } finally {
        await services.display.removeTemp(shot.remote);
      }
      return { summary: `\u5DF2\u622A\u5C4F\uFF1A${shot.name}\uFF08${formatBytes(shot.blob.size)}\uFF09` };
    }
  },
  {
    id: "display.input",
    module: "display",
    title: "\u6A21\u62DF\u64CD\u4F5C",
    description: "\u53D1\u9001\u6309\u952E\u3001\u70B9\u51FB\u5750\u6807\u3001\u6ED1\u52A8\u6216\u8F93\u5165\u6587\u5B57",
    risk: 2,
    params: [
      {
        key: "kind",
        label: "\u64CD\u4F5C\u7C7B\u578B",
        type: "select",
        required: true,
        defaultValue: "key",
        options: [
          { label: "\u6309\u952E", value: "key" },
          { label: "\u70B9\u51FB\u5750\u6807", value: "tap" },
          { label: "\u6ED1\u52A8", value: "swipe" },
          { label: "\u8F93\u5165\u6587\u5B57", value: "text" }
        ]
      },
      {
        key: "key",
        label: "\u6309\u952E",
        type: "select",
        defaultValue: "4",
        options: COMMON_KEYS.map((key) => ({ label: key.label, value: String(key.code) })),
        hint: "\u4EC5\u300C\u6309\u952E\u300D\u9700\u8981\u9009\u62E9"
      },
      {
        key: "longPress",
        label: "\u957F\u6309\u6309\u952E",
        type: "boolean",
        defaultValue: false,
        hint: "\u4EC5\u300C\u6309\u952E\u300D\u6709\u6548\uFF0C\u5982\u957F\u6309\u7535\u6E90\u952E\u5F39\u51FA\u5173\u673A\u83DC\u5355"
      },
      { key: "x1", label: "\u8D77\u70B9 X", type: "number", min: 0, max: 16384, placeholder: "540" },
      { key: "y1", label: "\u8D77\u70B9 Y", type: "number", min: 0, max: 16384, placeholder: "1200" },
      {
        key: "x2",
        label: "\u7EC8\u70B9 X",
        type: "number",
        min: 0,
        max: 16384,
        placeholder: "540",
        hint: "\u4EC5\u300C\u6ED1\u52A8\u300D\u9700\u8981\u586B\u5199"
      },
      {
        key: "y2",
        label: "\u7EC8\u70B9 Y",
        type: "number",
        min: 0,
        max: 16384,
        placeholder: "400",
        hint: "\u4EC5\u300C\u6ED1\u52A8\u300D\u9700\u8981\u586B\u5199"
      },
      {
        key: "text",
        label: "\u6587\u5B57",
        type: "text",
        placeholder: "hello world",
        hint: "\u4EC5\u300C\u8F93\u5165\u6587\u5B57\u300D\u9700\u8981\u586B\u5199\uFF0C\u53EA\u652F\u6301 ASCII"
      }
    ],
    available: (caps) => caps.canUseInput,
    async run({ input }) {
      const kind = str(input, "kind", "key");
      const display = requireServices().display;
      if (kind === "tap") {
        await display.tap(num(input, "x1"), num(input, "y1"));
        return { summary: `\u5DF2\u5728 (${num(input, "x1")}, ${num(input, "y1")}) \u70B9\u51FB` };
      }
      if (kind === "swipe") {
        await display.swipe(
          num(input, "x1"),
          num(input, "y1"),
          num(input, "x2"),
          num(input, "y2")
        );
        return { summary: `\u5DF2\u4ECE (${num(input, "x1")}, ${num(input, "y1")}) \u6ED1\u52A8\u5230 (${num(input, "x2")}, ${num(input, "y2")})` };
      }
      if (kind === "text") {
        await display.inputText(str(input, "text"));
        return { summary: "\u6587\u5B57\u5DF2\u53D1\u9001" };
      }
      const code = str(input, "key", "4");
      const long = bool(input, "longPress");
      await display.pressKey(code, long);
      const label = COMMON_KEYS.find((key) => String(key.code) === code)?.label ?? code;
      return { summary: `\u5DF2\u53D1\u9001${long ? "\u957F\u6309" : ""}\u6309\u952E\uFF1A${label}` };
    }
  }
];

// src/tools/defs/files.ts
var fileTools = [
  {
    id: "files.install",
    module: "files",
    title: "\u5B89\u88C5 APK",
    description: "\u5B89\u88C5\u5355\u4E2A APK\uFF0C\u6216\u4E00\u6B21\u9009\u4E2D\u591A\u4E2A\u5206\u5377\u5305\u5B8C\u6210\u6574\u5957\u5B89\u88C5",
    risk: 2,
    params: [
      {
        key: "file",
        label: "APK \u6587\u4EF6",
        type: "file",
        required: true,
        hint: "\u5206\u5377\u5305\u8BF7\u4E00\u6B21\u9009\u4E2D\u5168\u90E8 .apk \u6587\u4EF6"
      },
      {
        key: "downgrade",
        label: "\u5141\u8BB8\u964D\u7EA7",
        type: "boolean",
        defaultValue: false,
        hint: "\u5B89\u88C5\u7248\u672C\u53F7\u4F4E\u4E8E\u5F53\u524D\u5DF2\u88C5\u7248\u672C\u7684\u5305"
      }
    ],
    available: (caps) => caps.canUsePm && caps.canUseSync,
    async run({ input, signal }) {
      const raw = input.file;
      const files = (Array.isArray(raw) ? raw : [raw]).filter(
        (item) => item instanceof File
      );
      if (files.length === 0) throw new Error("\u672A\u9009\u62E9\u6587\u4EF6");
      const results = await requireServices().files.install(files, {
        // 多文件必然是分卷包，自动走 install-create 流程
        split: files.length > 1,
        allowDowngrade: bool(input, "downgrade"),
        signal
      });
      const ok = results.filter((item) => item.success).length;
      return {
        summary: `\u5B89\u88C5\u5B8C\u6210\uFF1A\u6210\u529F ${ok} \u4E2A\uFF0C\u5931\u8D25 ${results.length - ok} \u4E2A`,
        data: results
      };
    }
  },
  {
    id: "files.transfer",
    module: "files",
    title: "\u4F20\u8F93\u6587\u4EF6",
    description: "\u628A\u672C\u5730\u6587\u4EF6\u63A8\u9001\u5230\u624B\u673A\uFF0C\u6216\u4ECE\u624B\u673A\u62C9\u53D6\u6587\u4EF6\u5230\u672C\u5730",
    risk: 1,
    params: [
      {
        key: "direction",
        label: "\u65B9\u5411",
        type: "select",
        required: true,
        defaultValue: "push",
        options: [
          { label: "\u63A8\u9001\u5230\u624B\u673A", value: "push" },
          { label: "\u4ECE\u624B\u673A\u62C9\u53D6", value: "pull" }
        ]
      },
      {
        key: "file",
        label: "\u672C\u5730\u6587\u4EF6",
        type: "file",
        hint: "\u4EC5\u300C\u63A8\u9001\u5230\u624B\u673A\u300D\u9700\u8981\u9009\u62E9"
      },
      {
        key: "remote",
        label: "\u624B\u673A\u4E0A\u7684\u8DEF\u5F84",
        type: "text",
        required: true,
        defaultValue: "/sdcard/Download/",
        placeholder: "/sdcard/Download/a.txt",
        hint: "\u63A8\u9001\u65F6\u4EE5 / \u7ED3\u5C3E\u8868\u793A\u76EE\u5F55\uFF0C\u4F1A\u81EA\u52A8\u8865\u4E0A\u6587\u4EF6\u540D\uFF1B\u62C9\u53D6\u65F6\u586B\u5B8C\u6574\u6587\u4EF6\u8DEF\u5F84"
      }
    ],
    available: (caps) => caps.canUseSync,
    async run({ input, signal }) {
      const direction = str(input, "direction", "push");
      const remote = str(input, "remote");
      const files = requireServices().files;
      if (direction === "pull") {
        const pulled = await files.pull(remote, signal);
        await deliver(pulled.blob, pulled.name);
        return { summary: `\u5DF2\u62C9\u53D6 ${pulled.name}\uFF08${formatBytes(pulled.blob.size)}\uFF09` };
      }
      const file = input.file;
      if (!(file instanceof File)) throw new Error("\u672A\u9009\u62E9\u6587\u4EF6");
      const target = await files.push(file, remote, signal);
      return { summary: `\u5DF2\u63A8\u9001\u5230 ${target}` };
    }
  },
  {
    id: "files.extract",
    module: "files",
    title: "\u63D0\u53D6\u5B89\u88C5\u5305",
    description: "\u628A\u5DF2\u5B89\u88C5\u5E94\u7528\u7684 APK \u5BFC\u51FA\u5230\u672C\u5730\uFF0C\u5206\u5377\u5E94\u7528\u81EA\u52A8\u6253\u5305\u6210 zip",
    risk: 0,
    params: [
      { key: "package", label: "\u5305\u540D", type: "text", required: true, placeholder: "com.tencent.mm" }
    ],
    available: (caps) => caps.canUsePm && caps.canUseSync,
    async run({ input }) {
      const result = await requireServices().files.extractApk(str(input, "package"));
      await deliver(result.blob, result.name);
      return {
        summary: `\u5DF2\u5BFC\u51FA ${result.name}\uFF08${formatBytes(result.blob.size)}\uFF09${result.split ? "\uFF0C\u542B\u5206\u5377\u5305" : ""}`
      };
    }
  },
  {
    id: "files.list",
    module: "files",
    title: "\u6D4F\u89C8\u76EE\u5F55",
    description: "\u5217\u51FA\u624B\u673A\u4E0A\u67D0\u4E2A\u76EE\u5F55\u7684\u6587\u4EF6\u4E0E\u5B50\u76EE\u5F55",
    risk: 0,
    params: [
      {
        key: "path",
        label: "\u76EE\u5F55\u8DEF\u5F84",
        type: "text",
        required: true,
        defaultValue: "/sdcard",
        placeholder: "/sdcard"
      }
    ],
    available: () => true,
    async run({ input }) {
      const entries = await requireServices().files.list(str(input, "path", "/sdcard"));
      return { summary: `\u5171 ${entries.length} \u9879`, data: entries };
    }
  }
];

// src/services/system.service.ts
var STATUS_ICON_SLOTS = [
  { label: "\u65F6\u95F4", key: "clock" },
  { label: "\u5B9A\u4F4D", key: "location" },
  { label: "\u8033\u673A", key: "headset" },
  { label: "\u6295\u5C04", key: "cast" },
  { label: "\u95F9\u949F", key: "alarm_clock" },
  { label: "\u58F0\u97F3", key: "volume" },
  { label: "\u4FE1\u53F7", key: "mobile" },
  { label: "\u98DE\u884C\u6A21\u5F0F", key: "airplane" },
  { label: "\u84DD\u7259", key: "bluetooth" },
  { label: "\u7535\u6C60", key: "battery" },
  { label: "\u65E0\u7EBF", key: "wifi" },
  { label: "NFC", key: "nfc" }
];

// src/tools/defs/system.ts
var systemTools = [
  {
    id: "system.read",
    module: "system",
    title: "\u8BFB\u53D6\u7CFB\u7EDF\u53C2\u6570",
    description: "\u5F53\u524D\u5B57\u4F53\u7F29\u653E\u3001\u4E09\u79CD\u52A8\u753B\u500D\u7387\u3001\u81EA\u52A8\u9501\u5C4F\u65F6\u95F4",
    risk: 0,
    params: [],
    available: (caps) => caps.canUseSettings,
    async run() {
      const state = await requireServices().system.tuning();
      const show = (value) => value === null ? "\u672A\u8BBE\u7F6E" : `${value}\xD7`;
      return {
        summary: `\u5B57\u4F53 ${show(state.fontScale)} \xB7 \u52A8\u753B ${show(state.windowAnimation)}`,
        data: state
      };
    }
  },
  {
    id: "system.write",
    module: "system",
    title: "\u4FEE\u6539\u7CFB\u7EDF\u53C2\u6570",
    description: "\u8C03\u6574\u5B57\u4F53\u7F29\u653E\u3001\u52A8\u753B\u500D\u7387\u6216\u81EA\u52A8\u9501\u5C4F\u65F6\u95F4",
    risk: 1,
    params: [
      {
        key: "key",
        label: "\u53C2\u6570",
        type: "select",
        required: true,
        defaultValue: "window_animation_scale",
        options: [
          { label: "\u7A97\u53E3\u52A8\u753B\u500D\u7387", value: "window_animation_scale" },
          { label: "\u8FC7\u6E21\u52A8\u753B\u500D\u7387", value: "transition_animation_scale" },
          { label: "\u5C5E\u6027\u52A8\u753B\u500D\u7387", value: "animator_duration_scale" },
          { label: "\u5B57\u4F53\u7F29\u653E", value: "font_scale" },
          { label: "\u81EA\u52A8\u9501\u5C4F\u65F6\u95F4\uFF08\u79D2\uFF09", value: "screen_off_timeout" }
        ]
      },
      {
        key: "value",
        label: "\u6570\u503C",
        type: "number",
        required: true,
        step: 0.1,
        min: 0,
        max: 86400,
        defaultValue: 0.5,
        hint: "\u52A8\u753B\u500D\u7387\u586B 0~4\uFF080 \u5173\u95ED\u30011 \u9ED8\u8BA4\uFF09\uFF1B\u5B57\u4F53\u586B 0.85~1.3\uFF1B\u9501\u5C4F\u65F6\u95F4\u586B 15~1800 \u79D2"
      }
    ],
    available: (caps) => caps.canUseSettings,
    async run({ input }) {
      const key = str(input, "key", "window_animation_scale");
      const value = num(input, "value");
      const system = requireServices().system;
      if (key === "screen_off_timeout") {
        await system.setScreenTimeout(value);
        return { summary: `\u81EA\u52A8\u9501\u5C4F\u5DF2\u8BBE\u4E3A ${value} \u79D2` };
      }
      await system.setTuning(key, value);
      const labels = {
        window_animation_scale: "\u7A97\u53E3\u52A8\u753B",
        transition_animation_scale: "\u8FC7\u6E21\u52A8\u753B",
        animator_duration_scale: "\u5C5E\u6027\u52A8\u753B",
        font_scale: "\u5B57\u4F53\u7F29\u653E"
      };
      return { summary: `${labels[key] ?? key}\u5DF2\u8BBE\u4E3A ${value}\xD7` };
    }
  },
  {
    id: "system.statusIcons",
    module: "system",
    title: "\u72B6\u6001\u680F\u56FE\u6807",
    description: "\u9690\u85CF\u72B6\u6001\u680F\u4E0A\u4E0D\u9700\u8981\u7684\u56FE\u6807\uFF0C\u4FDD\u7559\u5176\u4F59\u8BBE\u7F6E\u4E0D\u53D8",
    risk: 1,
    params: [
      {
        key: "hidden",
        label: "\u8981\u9690\u85CF\u7684\u56FE\u6807",
        type: "text",
        defaultValue: "",
        placeholder: "nfc, alarm_clock",
        hint: `\u7559\u7A7A\u8868\u793A\u5168\u90E8\u6062\u590D\u3002\u53EF\u9009\uFF1A${STATUS_ICON_SLOTS.map((slot) => slot.key).join(" / ")}`
      }
    ],
    available: (caps) => caps.canWriteSecureSettings,
    async run({ input }) {
      const hidden = packageList(str(input, "hidden"));
      await requireServices().system.setStatusIcons(hidden);
      return {
        summary: hidden.length ? `\u5DF2\u9690\u85CF ${hidden.length} \u4E2A\u72B6\u6001\u680F\u56FE\u6807` : "\u5DF2\u6062\u590D\u5168\u90E8\u72B6\u6001\u680F\u56FE\u6807"
      };
    }
  },
  {
    id: "system.immersive",
    module: "system",
    title: "\u6C89\u6D78\u6A21\u5F0F",
    description: "\u9690\u85CF\u72B6\u6001\u680F\u6216\u5BFC\u822A\u680F\uFF0C\u83B7\u5F97\u5B8C\u6574\u5C4F\u5E55\u663E\u793A",
    risk: 1,
    params: [
      {
        key: "kind",
        label: "\u6A21\u5F0F",
        type: "select",
        defaultValue: "full",
        options: [
          { label: "\u5168\u5C4F\uFF08\u72B6\u6001\u680F + \u5BFC\u822A\u680F\uFF09", value: "full" },
          { label: "\u4EC5\u9690\u85CF\u72B6\u6001\u680F", value: "status" },
          { label: "\u4EC5\u9690\u85CF\u5BFC\u822A\u680F", value: "navigation" },
          { label: "\u9000\u51FA\u6C89\u6D78\u6A21\u5F0F", value: "reset" }
        ]
      }
    ],
    available: (caps) => caps.canWriteSecureSettings,
    async run({ input }) {
      const kind = str(input, "kind", "full");
      await requireServices().system.immersive(kind);
      return { summary: kind === "reset" ? "\u5DF2\u9000\u51FA\u6C89\u6D78\u6A21\u5F0F" : "\u5DF2\u8FDB\u5165\u6C89\u6D78\u6A21\u5F0F" };
    }
  },
  {
    id: "system.wifi",
    module: "system",
    title: "\u4FEE\u590D WiFi \u9A8C\u8BC1",
    description: "\u89E3\u51B3\u5DF2\u8FDE\u63A5 WiFi \u5374\u63D0\u793A\u300C\u65E0\u6CD5\u8BBF\u95EE\u7F51\u7EDC\u300D\u7684\u611F\u53F9\u53F7\u95EE\u9898",
    risk: 1,
    params: [],
    available: (caps) => caps.canUseSettings,
    async run() {
      const steps = await requireServices().system.fixWifi();
      return { summary: `\u5DF2\u5E94\u7528 ${steps.length} \u9879\u7F51\u7EDC\u4FEE\u6B63`, data: steps };
    }
  },
  {
    id: "system.rollback",
    module: "system",
    title: "\u4E00\u952E\u8FD8\u539F\u8BBE\u7F6E",
    description: "\u628A\u672C\u6B21\u4F1A\u8BDD\u6539\u8FC7\u7684\u5206\u8FA8\u7387\u3001DPI\u3001\u7CFB\u7EDF\u53C2\u6570\u6309\u9006\u5E8F\u8FD8\u539F\u5230\u6539\u52A8\u524D\u7684\u503C",
    risk: 1,
    params: [
      {
        key: "scope",
        label: "\u8FD8\u539F\u8303\u56F4",
        type: "select",
        defaultValue: "all",
        options: [
          { label: "\u5168\u90E8\u6539\u52A8", value: "all" },
          { label: "\u4EC5\u663E\u793A\u53C2\u6570", value: "display" },
          { label: "\u4EC5\u7CFB\u7EDF\u53C2\u6570", value: "system" }
        ],
        hint: "\u53EA\u8FD8\u539F\u672C\u6B21\u4F1A\u8BDD\u5185\u7684\u6539\u52A8\uFF0C\u4E0D\u4F1A\u78B0\u672C\u6B21\u4F1A\u8BDD\u4E4B\u524D\u7684\u72B6\u6001"
      }
    ],
    available: () => true,
    async run({ input }) {
      const services = requireServices();
      const scope = str(input, "scope", "all");
      const report = scope === "all" ? await services.rollback.restoreAll() : await services.rollback.restoreModule(scope);
      if (report.total === 0) {
        return { summary: "\u672C\u6B21\u4F1A\u8BDD\u6CA1\u6709\u9700\u8981\u8FD8\u539F\u7684\u6539\u52A8" };
      }
      return {
        summary: report.failed === 0 ? `\u5DF2\u8FD8\u539F ${report.restored} \u9879\u6539\u52A8` : `\u8FD8\u539F ${report.restored} \u9879\uFF0C${report.failed} \u9879\u5931\u8D25\uFF08\u53EF\u5728\u7ED3\u679C\u91CC\u67E5\u770B\u539F\u56E0\uFF09`,
        data: report.steps
      };
    }
  },
  {
    id: "system.emergency",
    module: "system",
    title: "\u5E94\u6025\u91CD\u7F6E\u663E\u793A",
    description: "\u754C\u9762\u5927\u5230\u70B9\u4E0D\u52A8\u65F6\u7528\u8FD9\u4E2A\uFF1A\u5F3A\u5236\u628A\u5206\u8FA8\u7387\u3001DPI\u3001\u5B57\u4F53\u62C9\u56DE\u7269\u7406\u503C",
    risk: 2,
    params: [],
    available: () => true,
    async run() {
      const message = await requireServices().system.emergencyRestore();
      return { summary: message };
    }
  }
];

// src/tools/defs/battery.ts
var batteryTools = [
  {
    id: "battery.simulate",
    module: "battery",
    title: "\u6A21\u62DF\u7535\u6C60",
    description: "\u4F2A\u9020\u7535\u91CF\u3001\u6E29\u5EA6\u3001\u7535\u538B\uFF0C\u6216\u6A21\u62DF\u4E0D\u540C\u7684\u5145\u7535\u6765\u6E90",
    risk: 2,
    params: [
      {
        key: "kind",
        label: "\u6A21\u62DF\u9879\u76EE",
        type: "select",
        required: true,
        defaultValue: "level",
        options: [
          { label: "\u7535\u91CF\u767E\u5206\u6BD4", value: "level" },
          { label: "\u7535\u6C60\u6E29\u5EA6", value: "temperature" },
          { label: "\u7535\u6C60\u7535\u538B", value: "voltage" },
          { label: "\u5145\u7535\u72B6\u6001", value: "status" },
          { label: "\u5145\u7535\u6765\u6E90", value: "source" }
        ]
      },
      {
        key: "value",
        label: "\u6570\u503C / \u9009\u9879",
        type: "text",
        placeholder: "15",
        hint: "\u7535\u91CF 0~100\uFF1B\u6E29\u5EA6 -50~150\u2103\uFF1B\u7535\u538B 3000~5000mV\uFF1B\u5145\u7535\u72B6\u6001\u53EF\u586B unknown / charging / discharging / not-charging / full\uFF1B\u5145\u7535\u6765\u6E90\u53EF\u586B usb / ac / wireless / unplugged"
      }
    ],
    available: (caps) => caps.canUseDumpsys,
    async run({ input }) {
      const kind = str(input, "kind", "level");
      const raw = input.value;
      const battery = requireServices().battery;
      if (kind === "source") {
        const source = String(raw ?? "usb").trim();
        const result2 = await battery.setSource(source, source !== "unplugged");
        return {
          summary: `\u5DF2\u6A21\u62DF\u4E3A ${source} \u4F9B\u7535\u72B6\u6001`,
          data: result2,
          destructive: true
        };
      }
      const result = await battery.set(
        kind,
        raw
      );
      return {
        summary: `\u5DF2\u6A21\u62DF\uFF1A\u7535\u91CF ${result.level ?? "?"}% \xB7 \u6E29\u5EA6 ${result.temperature ?? "?"}\u2103 \xB7 ${result.status ?? "?"}`,
        data: result,
        destructive: true
      };
    }
  },
  {
    id: "battery.restore",
    module: "battery",
    title: "\u8FD8\u539F\u7535\u6C60\u72B6\u6001",
    description: "\u628A\u6A21\u62DF\u8FC7\u7684\u53C2\u6570\u9010\u9879\u5199\u56DE\u771F\u5B9E\u503C",
    risk: 1,
    params: [],
    available: (caps) => caps.canUseDumpsys,
    async run() {
      const message = await requireServices().battery.restore();
      return { summary: message };
    }
  }
];

// src/tools/defs/vendor.ts
function vendorTools(vendor, bloatLabel) {
  return [
    {
      id: `vendor.${vendor}.scan`,
      module: "vendor",
      title: `\u626B\u63CF${bloatLabel}`,
      description: "\u5217\u51FA\u53EF\u505C\u7528\u7684\u7CFB\u7EDF\u7EC4\u4EF6\u53CA\u5176\u5F53\u524D\u72B6\u6001\uFF0C\u6BCF\u9879\u90FD\u6807\u6CE8\u5B9E\u9645\u4F5C\u7528",
      risk: 0,
      vendor,
      params: [],
      available: () => true,
      async run() {
        const items = await requireServices().vendorService.scan();
        const disabled = items.filter((item) => item.disabled).length;
        return {
          summary: `\u5171 ${items.length} \u4E2A\u53EF\u505C\u7528\u7EC4\u4EF6\uFF0C\u5DF2\u505C\u7528 ${disabled} \u4E2A`,
          data: items
        };
      }
    },
    {
      id: `vendor.${vendor}.disable`,
      module: "vendor",
      title: "\u505C\u7528 / \u6062\u590D\u7EC4\u4EF6",
      description: "\u6279\u91CF\u505C\u7528\u9009\u4E2D\u7684\u7CFB\u7EDF\u7EC4\u4EF6\uFF0C\u53EF\u968F\u65F6\u6062\u590D",
      risk: 2,
      vendor,
      params: [
        {
          key: "packages",
          label: "\u7EC4\u4EF6\u5305\u540D",
          type: "textarea",
          required: true,
          placeholder: "com.miui.systemAdSolution",
          hint: "\u4ECE\u626B\u63CF\u7ED3\u679C\u91CC\u9009\u586B\uFF1B\u4EC5\u5141\u8BB8\u505C\u7528\u6E05\u5355\u5185\u7684\u7EC4\u4EF6"
        },
        {
          key: "action",
          label: "\u52A8\u4F5C",
          type: "select",
          defaultValue: "disable",
          options: [
            { label: "\u505C\u7528", value: "disable" },
            { label: "\u6062\u590D", value: "enable" }
          ]
        }
      ],
      available: () => true,
      async run({ input }) {
        const names = packageList(str(input, "packages"));
        if (names.length === 0) throw new Error("\u672A\u63D0\u4F9B\u7EC4\u4EF6\u5305\u540D");
        const action = str(input, "action", "disable");
        const vendorService = requireServices().vendorService;
        const results = action === "enable" ? await vendorService.enable(names) : await vendorService.disable(names);
        const ok = results.filter((item) => item.ok).length;
        return {
          summary: `${names.length} \u4E2A\u7EC4\u4EF6\uFF0C${action === "enable" ? "\u6062\u590D" : "\u505C\u7528"}\u6210\u529F ${ok} \u4E2A`,
          data: results,
          destructive: action === "disable"
        };
      }
    }
  ];
}
var LABEL = "\u7CFB\u7EDF\u5E7F\u544A\u4E0E\u9884\u88C5\u7EC4\u4EF6";
var vendorToolsAll = [
  ...vendorTools("xiaomi", LABEL),
  ...vendorTools("oppo", LABEL),
  ...vendorTools("vivo", LABEL),
  ...vendorTools("huawei", LABEL),
  ...vendorTools("samsung", LABEL)
];

// src/tools/builtin.ts
var BUILTIN_TOOLS = [
  ...deviceTools,
  ...appTools,
  ...displayTools,
  ...fileTools,
  ...systemTools,
  ...batteryTools,
  ...vendorToolsAll
];
export {
  BUILTIN_TOOLS,
  bindFileSink,
  bindServices
};
