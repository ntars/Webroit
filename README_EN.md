[简体中文](./README.md) | **English**

# Webroit

**Connect a data cable and open a browser tab to tinker with an Android device: install apps, transfer files, open a terminal, adjust the display, check the battery, enter Fastboot — with features automatically routed by phone brand. No drivers to install, no environment to configure, no commands to memorize; every operation happens between the browser and the cable, with no server and no data collection, and it can also be installed as an offline PWA.**

Traditional tinkering starts with a command-line toolchain whose errors are unreadable to newcomers. Webroit connects over WebUSB and turns every step into an explicit UI action, without a backend — nothing leaves your computer.

**Webroit** is an in-browser Android tinkering toolbox that performs ADB operations on devices directly. It removes the entire layer of "install drivers, configure the environment, type commands" from the user side, keeping only one tab: app management, file transfer, terminal, display tuning, system tuning, battery diagnostics — 61 tools today (61 `Tool` objects), all taking place between the browser and the data cable, without any server.

![Status](https://img.shields.io/badge/status-v0.1%20prototype-8957e5?style=flat-square)
[![Version](https://img.shields.io/badge/version-0.1.0--dev-fb8500.svg?style=flat-square)](https://github.com/ntars/Webroit/releases)
[![GitHub license](https://img.shields.io/github/license/ntars/Webroit?style=flat-square)](./LICENSE)
[![GitHub Star](https://img.shields.io/github/stars/ntars/Webroit?style=flat-square)](https://github.com/ntars/Webroit/stargazers)
[![GitHub Fork](https://img.shields.io/github/forks/ntars/Webroit?style=flat-square)](https://github.com/ntars/Webroit/network/members)
![GitHub Repo size](https://img.shields.io/github/repo-size/ntars/Webroit?style=flat-square&color=3cb371)
[![GitHub Repo Languages](https://img.shields.io/github/languages/top/ntars/Webroit?style=flat-square)](https://github.com/ntars/Webroit/search?l=typescript)

[![WebUSB](https://img.shields.io/badge/WebUSB-required-4285F4.svg?style=flat-square)](https://developer.chrome.com/docs/capabilities/usb)
[![Chrome](https://img.shields.io/badge/Chrome-supported-4285F4.svg?style=flat-square&logo=googlechrome&logoColor=white)](https://www.google.com/chrome/)
[![Edge](https://img.shields.io/badge/Edge-supported-0078D7.svg?style=flat-square&logo=microsoftedge&logoColor=white)](https://www.microsoft.com/edge)

[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6.svg?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Preact](https://img.shields.io/badge/Preact-10.29-673AB8.svg?style=flat-square&logo=preact&logoColor=white)](https://preactjs.com/)
[![Backend](https://img.shields.io/badge/backend-none-2ea44f.svg?style=flat-square)](#)
[![PWA](https://img.shields.io/badge/PWA-installable-5A0FC8.svg?style=flat-square)](#)
[![Telemetry](https://img.shields.io/badge/telemetry-none-2ea44f.svg?style=flat-square)](#)

| Item | Content |
|---|---|
| Product | Webroit |
| Version | 0.1.0-dev |
| Status | Working prototype: 61 tools implemented and passing build plus type checking; 13 functional sections including per-vendor branching (51 tools on stock Android, 53 on a listed vendor device) |
| Live demo | <https://ntars.github.io/Webroit/> |
| Repository | <https://github.com/ntars/Webroit> |
| License | Apache-2.0 / MIT (layered) |
| Form factor | Browser single-page application (PWA, installable, opens offline) |
| Trademark | The "Webroit" name and interface belong to Ntarstudio |
| Backend | None. Static hosting, zero server |
| Code size | 135 source files, 27,247 lines (CSS and tests included) |
| Artifact size | 547 KB across 13 files; first paint roughly 80.4 KB gzipped |
| Dependencies | 25 components, all MIT / ISC / BSD / Apache-2.0 |

---

## 1. Name and Positioning

> **仓库描述 / Description**：`Webroit：连接数据线、打开浏览器标签页，即可进行 Android 玩机——装应用、传文件、开终端、调显示、看电池、进 Fastboot，功能按品牌分流，无后端、不收集数据，可装成 PWA。 | Webroit: tinker with Android from a browser tab — apps, files, terminal, display, battery, Fastboot, with no backend.`
>
> **话题标签 / Topics**（20 个，仅英文）： `adb` `android` `android-debug-bridge` `android-tools` `browser` `client-side` `device-manager` `fastboot` `file-manager` `no-backend` `no-install` `preact` `privacy-first` `pwa` `screen-mirroring` `scrcpy` `typescript` `vite` `webusb` `webusb-adb`


**Name**: Webroit. A coined word joining `Web` and `roit`, carrying no acronym meaning. The sole reason for choosing a coined term is search uniqueness — generic labels such as `WebADB` are already used by several comparable sites and cannot serve as a distinct identifier.

**One-line positioning**: move everything Android tinkering requires into the browser — zero installation, zero drivers, zero backend, with data never leaving the local machine.

**Three boundaries of this positioning**:

1. **It is a toolbox, not a protocol library.** ADB is implemented underneath by Tango; what this project delivers is an interface and workflow a tinkerer can use directly, not an API for developers to call.
2. **It is a local direct connection, not remote control.** The device must be plugged into your own computer with a cable, and you tap "Allow" on your own phone screen. No path exists for operating someone else's device remotely.
3. **It is auditable open-source software, not a black box service.** All code is in the repository, all dependencies are in NOTICE, and no data is uploaded.

> **A note on the name**: during early planning the project used `WebADB` and later abandoned it deliberately. `WebADB` had become the community's generic term for the "ADB in a browser" category — `webadb.com`, `webadb.online`, `mirko-it/webadb` and others all use it — so it could neither identify this project nor avoid the impression that this project is a fork of one of those sites. The current name `Webroit` is specific to this project and **is not affiliated with any of the sites above**.

---

## 2. Overview

### 2.1 Background

The barrier to Android tinkering was never "can you use the commands" — it is **everything you must complete before those few lines of commands can be typed**.

To install an app, read a log, or change the DPI, you first have to: find the right Platform-Tools version, configure PATH, install a USB driver on Windows, write udev rules on Linux, and pray that the driver does not fight with Device Manager. Switch computers and all of it repeats. Borrow someone else's computer and you do not dare install anything.

What actually makes people give up, though, are the moments where "it is installed and it still will not connect" — you cannot tell whether the problem is the cable, the port, the driver, or an `adb.exe` still holding the interface in the background.

### 2.2 Problems Addressed

| Problem | Concrete manifestation |
|---|---|
| High environment cost | Installing tools, configuring paths, installing drivers consumes most of the time |
| Environment is not portable | Every new computer repeats the setup; public computers cannot be touched |
| Commands are not memorable | You know the DPI needs changing, not what follows `wm density` |
| Fragmented tooling | One program for installing packages, one for screen mirroring, another for logs |
| Risk is invisible | A copied command gives no hint what it changes or whether it can be undone |
| Results are not auditable | What a closed-source tool did is unknowable to the user |

### 2.3 Core Approach

**Delete the entire "environment preparation" layer; implement the tinkering features thoroughly.**

```text
Conventional path:  download tools → configure environment → install drivers → connect device → type commands → check docs → type again
Webroit:            open the page → click connect → click the feature
```

Technically, the **WebUSB API** exposes USB devices to web pages directly, and `@yume-chan/adb` (Tango) implements the full ADB protocol in TypeScript. Combined, the browser becomes an ADB client that needs nothing installed.

In engineering terms, every feature is abstracted as an entry in a **tool registry**, and each entry carries its own parameter description. That single description drives three things at once: the UI form, the atomic step used by script orchestration, and the plugin extension point. This is what makes a broad feature set feasible within a single project.

### 2.4 Intended Use

| Scenario | Concrete usage |
|---|---|
| Personal tinkering | Disable preinstalled apps, change DPI, adjust animation scale, capture logs, extract APK backups |
| Development debugging | Install builds on real hardware, live logs, mirrored operation, cross-device copy and paste |
| Test acceptance | Run one script across several devices in parallel, batch installation, batch screenshot comparison |
| After-sales support | Guide a user to open the page and plug in the phone while you read the device report directly |
| Teaching and demos | Students see the internals of a device without installing the SDK |
| Borrowed computers | Complete one operation on a public machine with zero installation, leaving no trace afterwards |

### 2.5 Non-Goals

1. No cloud ADB relay, no remote control platform.
2. No app store, no bundled APK download source.
3. No accounts, no cloud sync.
4. No iOS or HarmonyOS flashing.
5. No "one-click root".
6. No bootloader unlocking, activation-lock bypass, or screen-lock bypass.
7. No promise of success for EDL, Odin, or Amlogic proprietary protocols.

---

## 3. Core Features

### 3.1 Currently Implemented (v0.1)

Twelve functional sections carry tool cards, while two more are whole interaction surfaces without cards. `npm run build` and `tsc --noEmit` both pass.

| # | Section | Entries | Content |
|---|---|---|---|
| V1 | Device overview | 1 | Automatic hardware profile and live status collection; restart in 6 modes |
| V2 | App management | 6 | List, detail, start/stop, clear data, uninstall and restore, uninstall protection, batch |
| V3 | Display and input | 4 | Resolution and DPI read/write plus restore, screenshot, key/tap/swipe/text injection |
| V4 | File transfer | 4 | APK installation (including split APKs), two-way transfer, APK extraction, directory browsing |
| V5 | System tuning | 7 | Font and animation scale, lock screen timeout, status bar icons, immersive mode, WiFi validation fix, one-click restore, emergency reset |
| V6 | Battery management | 2 | Status reading and power sampling, parameter and charging-source simulation, exact restore |
| V7 | Vendor zone | 2 | Per-vendor lists of disable-able components, batch enable and disable |
| — | ADB terminal | 0 | Interactive shell session with working directory, command history, 3 persistent shortcuts |
| — | Operation log | 0 | Local record of mutating operations, filterable by status, exportable as JSON |

The terminal and operation log are marked 0 because they are not "a set of executable operations" but "a whole interaction surface" with no Tool to register (`ModuleMeta.viewOnly`). Device overview is marked 1 because the hardware profile and live status are collected as soon as the view opens, so no separate read card is needed.

**Where the number 61 comes from**: `src/tools/builtin.ts` ultimately exports 61 `Tool` objects — 51 declared directly by the sections, plus 10 in the vendor zone. The latter are generated from a template by `vendorTools()` (`vendor.{id}.scan` and `vendor.{id}.disable`), two per vendor across five vendors. `visibleTools()` filters by the current device's vendor, so:

| Device | Visible tools | Notes |
|---|---|---|
| Xiaomi / OPPO / vivo / Huawei / Samsung | 53 | 51 generic plus 2 for that vendor |
| Stock Android or any other brand | 51 | The vendor zone is not shown, hence two fewer |

55 therefore denotes **the count visible on a supported vendor's device**, and that is the convention used throughout this document. Running `grep -c "id: '" src/tools/builtin.ts` yields 32 because the two vendor `id` values are built with template literals and do not match the literal pattern.

**Section boundary rule**: a feature appears in exactly one section and is never registered twice.
Typical merges already performed under the principle of "same entry point, same preconditions, complementary results":

| Before merge | After merge | Rationale |
|---|---|---|
| Freeze / unfreeze / force stop | App start-stop (one card plus an `action` parameter) | Same object, same precondition, only the direction differs |
| Change resolution / change DPI / restore display | Modify display parameters (one card) | All are `wm` commands; restore is their inverse |
| Font scale / animation scale / lock screen timeout | Modify system parameters (one card) | All are `settings put`; only the key differs |
| Battery level / temperature / voltage / charging source simulation | Simulate battery (one card) | All belong to the `dumpsys battery set` family |
| Device info card plus device status buttons | Keep only the auto-collected view | The view reads on entry; a second click is redundant |

Before adding a feature, check two things: is there an existing tool in this section with overlapping semantics? If so, add an `action` parameter rather than a new card.

### 3.2 How to Recover from a Bad Change

`settings put` and `wm` commands take effect **silently** — no system dialog, the interface changes immediately. Push the DPI to 1000 or the font scale to 2, and the UI becomes too large to reach any button. Recalling the original value from memory is unrealistic, and looking up "defaults" online is worse (every vendor differs).

Three lines of defence, from lightest to heaviest:

1. **Automatic snapshots.** Every `settings put` / `wm` write records the previous value first, and "one-click restore settings" replays them **in reverse order**. Reverse order is mandatory: change the DPI three times in a row (420 → 300 → 480) and only a backwards walk returns you to the original 420. Snapshots live in IndexedDB and survive a page reload, but are kept only for **the current session** — replaying stale values across sessions computes the wrong result.
2. **A standalone emergency entry** at `#/reset-display`. The whole page is one 462×64 button, with no sidebar and no `em` units. Measured with the root font size scaled to 2.5×, the button's size and position do not change at all, because every dimension on that page is in px and does not follow system scaling.
3. **Persistent terminal shortcuts.** The top bar keeps `wm size reset; wm density reset` permanently available; one tap executes it in any session, independent of the two mechanisms above.

The difference between 2 and 3: a snapshot restore returns to "the value you last set", while the emergency reset pulls back "the device's physical value". Use the former after a bad change, the latter when the interface is no longer operable.

### 3.3 How Vendor Differences Are Branched

The same task is done differently across vendors. Take "turn off system ads": Xiaomi disables `com.miui.systemAdSolution`, OPPO uses `com.coloros.oppoguardelf`, and Huawei goes through the `hw_app_ad` switch. Mixed into generic app management, a user facing thousands of package names has no idea which one to touch.

Vendor-specific capabilities are therefore collected into the **vendor zone**, determined by `detectVendor()` from `ro.product.brand` / `ro.product.manufacturer`, with `visibleTools()` in the tool registry filtering by the current vendor. The result: a Xiaomi device never shows Samsung's component list, and a stock Android device does not show the section at all.

Five vendors are covered today: Xiaomi, OPPO/OnePlus/realme, vivo/iQOO, Huawei/Honor, and Samsung. Every component is labelled with an objective function name and its actual impact, for example:

```text
System ad service        com.miui.systemAdSolution     Impact: promotional slots inside system apps disappear; app functionality unaffected
Usage statistics         com.miui.analytics            Impact: usage behaviour is no longer reported; system updates unaffected
Quick App framework      com.miui.hybrid               Impact: Quick Apps cannot launch; ordinary apps unaffected
```

A "disable everything" button is deliberately absent — the list includes items such as system updates whose removal affects security, and a single button that disables all of them leaves no trail when something breaks. What is offered is "disable recommended items only", and the recommended set is purely promotional and statistical.

### 3.4 The Full Planned Blueprint

14 modules and 152 feature entries (each with risk level, required permissions, dependent commands, and degradation strategy) form the design blueprint. The following are design targets and are **not yet implemented**:

| # | Module | Entries | Summary |
|---|---|---|---|
| M1 | Connection management | 7 | USB direct, wireless pairing, multiple devices, health probing, fault diagnosis |
| M2 | Device information | 12 | Hardware profile, battery, storage, network, sensors, root/BL status, report export |
| M3 | App management | 18 | List, detail, icons, start-stop, uninstall, multi-APK install, extraction, permissions, batch |
| M4 | File management | 14 | Browse, upload and download, edit, recycle bin, permissions, search, large-file ranking, dual-pane compare |
| M5 | Terminal | 9 | Multi-tab PTY, split view, history, shortcuts, root session, export, error explanation |
| M6 | Screen and input | 11 | Mirroring, reverse control, audio, screen recording, screenshots, key and text injection, gesture replay, clipboard |
| M7 | System settings and tuning | 16 | Resolution, DPI, font, animation, status bar, immersive, dark mode, language, time zone, DNS, snapshot restore |
| M8 | Performance and monitoring | 10 | Per-core CPU, frequency, memory, processes, temperature, GPU, frame rate, network, battery power |
| M9 | Logs and diagnostics | 9 | Live logcat, warning highlighting, pause and review, crash records, dumpsys, bugreport, diagnostic wizard |
| M10 | Backup and restore | 7 | App data, full APK, directory backup, index, verification, encryption |
| M11 | Scripting and automation | 8 | Visual orchestration, atomic step library, recording, conditional loops, scheduling, multi-device dispatch, reports |
| M12 | Fastboot and flashing | 12 | Variable reading, partition flashing, large image chunking, temporary boot, erase, A/B switching, update.zip |
| M13 | Advanced and experimental | 9 | Property editing, partition images, battery simulation, weak network simulation, wake locks, proprietary protocol entry points |
| M14 | Platform capabilities | 10 | PWA, offline, plugin system, tool registry, i18n, theming, accessibility, auditing |

### 3.5 Selected Highlights

The following are explicitly split into two groups: those shipped in v0.1 and those that remain design targets. They are separated so that planning does not read as current state.

**Already working:**

**Settings snapshots with reverse-order rollback.** Every `settings put` / `wm` change records its previous value into IndexedDB before execution. "One-click restore settings" replays them in reverse order, returning the device to the state at the start of the current session. This is backed by the `#/reset-display` emergency entry and persistent terminal shortcuts — three layers of fallback.

**Risk grading with confirmation.** Every feature is labelled as one of four levels: read-only / reversible / needs confirmation / high risk. The interface changes shape accordingly: read-only executes immediately, reversible offers a restore path, needs-confirmation raises a dialog, and high risk requires typing the word "confirm" before proceeding. The level-3 gate is unaffected by preference toggles — uninstall, clear data, and entering EDL have no undo path, and that gate must not be switchable by the user. Mutating operations are also written to the local audit record, filterable by status and exportable as JSON.

**PWA offline capability.** The Service Window precaches 12 files (every build artifact except the Service Worker itself), so reopening the page after losing network still renders completely, including the lazily loaded ADB transport layer; the app installs as a desktop application and launches from a desktop icon. Updates do not take over automatically — when a new version appears, a bar at the top lets the user decide when to refresh. This shipped in v0.1; see 4.7 and 5.14 for details.

**Still planned:**

**Multi-device parallel panel.** Three phones connected at once, each with its own session, its own tool state, and its own progress bar; a batch script is dispatched once and reports success per device. The current implementation is single-device; `DeviceSession` is architected to support multiple instances, but the UI has no switching yet.

**Tool registry extended to script orchestration.** Every feature is a `Tool` object: `{ id, risk, params, available(), run() }`, with the form generated from `params` — that part is implemented. What is planned is using the same object as the atomic step for script orchestration and as the plugin interface, so that "adding a feature does not change the framework" also covers the scripting layer.

**Fastboot on the same page.** ADB only covers "while the device is booted"; flashing needs Fastboot. The plan is to integrate `android-fastboot` so that "read information" through "flash a partition" follow one path. Not implemented today.

---

## 4. Core Characteristics

### 4.1 Zero Installation, Zero Drivers, Zero Backend

**Value**: removes the single biggest reason people give up — "half an hour of installation and it still will not connect".

**Implementation**: the browser connects directly to the device's USB interface via WebUSB, and `@yume-chan/adb` implements the complete ADB protocol in TypeScript (handshake, RSA authentication, stream multiplexing, the sync file protocol). The entire application is static files with no server process.

**Differentiation**: desktop GUI toolboxes require installation, administrator rights, and Windows only; the command line requires environment setup; this project needs only a URL, with one codebase running on Windows, macOS, Linux, ChromeOS, and Android phones.

**Evidence**: the output is a static `dist/`, deployable to any HTTPS static host; `grep -r "http" dist/` contains no backend address belonging to this project; there is no database, no container, and no deployment secret.

### 4.2 Data Never Leaves the Machine

**Value**: device operations touch personal information, accounts, and file contents; any upload is unacceptable.

**Implementation**: no backend means no upload path. Device communication runs over USB, local state lives in IndexedDB / localStorage, there are no network reporting calls, and no third-party CDN resources are loaded.

**Differentiation**: most online ADB sites claim "front-end only processing" yet depend on CDNs and analytics scripts, making actual outbound behaviour hard to audit. This project **collects nothing**, and the artifact can be verified with `grep`.

**Evidence**: `grep -rE "gtag|sentry|umami|plausible|google-analytics" dist/` returns nothing. The artifact contains 5 absolute URLs in total, all of which are SVG namespace identifiers or strings written into device settings, producing no browser request whatsoever (itemised in 13.2).

**A further note on offline caching**: the Service Worker caches same-origin resources only and never intercepts cross-origin requests. There is therefore no path by which "the offline cache sends data back to a third party", and this can be read directly from `isCacheable()` in `sw.js`: not GET, not http(s), or not same-origin — any one of the three returns immediately.

### 4.3 Risk Grading Instead of "Feature Pile-Up"

**Value**: the real danger in a tinkering tool is not a shortage of features but dangerous features that do not say so.

**Implementation**: `Tool.risk` has four levels (read-only / reversible / needs confirmation / high risk) that determine the UI shape — the needs-confirmation level raises a dialog, the high-risk level additionally requires typing the word "confirm", and that level is unaffected by preference toggles. When `available()` returns `false` or a reason string, the unusable tool states why in its card description instead of failing after the user clicks. Operations at **reversible level and above** are written to the local audit record, including the actual commands executed; only the read-only level is skipped — reading resolution or listing packages can run dozens of times per session, and recording those would bury the real changes.

"Whether to ask first" and "whether to keep a record" are two separate axes with different thresholds: the confirmation gate sits at risk level 2 (`gateFor()`), while the audit threshold sits at risk level 1 (`AUDITED_RISK` / `shouldAudit()`). Not prompting for reversible actions is right — a mistake can be undone, and an extra dialog is just friction. But those actions do change device state (font scale, status bar icons, immersive mode, WiFi fix, battery readings), and they must remain inspectable afterwards; otherwise the audit page's promise that "what was changed is traceable" would be false for an entire risk level.

**Differentiation**: comparable tools generally execute on a single click and leave the user with no idea what happened when something goes wrong. This project writes "what this step changes and whether it can be undone" next to the button, and genuinely provides a restore path — changes can be reverted, and reversions can be inspected.

**Current boundaries**: there is no "permission declaration" field — `available()` is based on the real device capabilities probed at connection time (whether `wm` / `pm` / `settings` / `dumpsys` work), which is more accurate than a static declaration. There is also no built-in critical-package protection list: `apps.uninstall` sends system apps through `pm uninstall` and lets the system itself refuse, because a whitelist goes stale and blocks legitimate advanced use. Both are planned.

**Evidence**: `Tool.risk` and `available()` live in `src/tools/registry.ts`; audit writes live in `src/core/audit.ts` and `src/ui/components/ToolCard.tsx`.

### 4.4 One Parameter Description, Reused in Four Places

**Value**: if every feature required writing a UI, a script step, and a plugin interface separately, the work would triple and drift.

**Implementation**: `Tool.params` describes parameters as a schema (`text` / `number` / `select` / `boolean` / `file` / `textarea`), and the UI form is rendered from that schema — adding a tool means adding one object to the registry, with zero changes to `ModuleView` or `ToolCard`.

That single schema now serves **four** consumers, all derived from `BUILTIN_TOOLS` at runtime. Not one of them is a hand-written second copy:

| Consumer | How it reads the schema | Code |
|---|---|---|
| Web form | renders `ParamField` by `type` | `src/ui/components/ToolCard.tsx` |
| CLI | `run <tool-id> --key=value`, with type coercion and range checks | `coerceParams()` in `src/node/runtime.ts` |
| MCP Server | converts to JSON Schema for agents | `toInputSchema()` in `src/node/mcp/schema.ts` |
| Skill docs | generates the parameter tables in `references/tools.md` | `scripts/gen-skill-docs.mjs` |

**Differentiation**: comparable projects implement scripting as "a second command interpreter" (a subset of BAT syntax, for instance), and two implementations inevitably diverge. This project has one source of truth — so "what works in the browser also works from the CLI and from an agent, with identical parameter meaning" is verifiable, not just claimed.

**Current boundaries**: script orchestration and the plugin system are not implemented. The plan is for the orchestrator to call `Tool` as an atomic step rather than inventing a separate DSL.

**Evidence**: `src/tools/registry.ts` is the only registration point; `src/tools/catalog.ts` is the only derivation point; `ParamField` in `src/ui/components/ToolCard.tsx` is the only form rendering implementation.

### 4.5 File Transfer Is Streamed, Never Staged to Disk

**Value**: a 500 MB APK or a 1 GB file turns any base64 staging or temporary disk write into a bottleneck and a failure point.

**Implementation**: pushes use the `sync` protocol, feeding `File.stream()` through a `TransformStream` that counts bytes on the way into `sync.write()` without ever reading the whole file into memory; pulls read a `ReadableStream` and accumulate progress per chunk. Both directions accept an `AbortSignal`, and aborting actively calls `dispose()` on the sync session — failing to dispose blocks every subsequent file operation. Per-chunk progress never goes into the terminal; it passes through `src/ui/state/progress.ts`, is throttled, and lands in a progress bar at the foot of the terminal panel — intermediate states under 120 ms apart that do not cross a whole percentage point are dropped, so 1600 callbacks for a 100 MB package render just over a hundred times.

**Differentiation**: common implementations pass base64 strings for convenience, inflating size by 33%, truncating large files, and spiking memory.

**One trade-off worth stating**: screenshots use `screencap -p` into a temporary file on the device followed by a `sync` read-back, deleting the temporary file immediately afterwards, rather than `exec-out screencap -p` receiving bytes directly. The reason is that `exec-out` is unavailable on some older devices and some ROMs, while `screencap` plus `sync` has broader compatibility. The cost is a brief temporary file on the device.

**Evidence**: `write` / `read` in `src/core/transport/driver.ts` are streamed end to end; `screenshot()` in `src/services/display.service.ts` verifies the PNG magic number after read-back and guarantees that `removeTemp` always runs.

### 4.6 Stating Clearly "Why It Cannot Be Used"

**Value**: the most common frustration with tinkering tools is "the button is clickable and nothing happens".

**Implementation**: after connecting, 9 **read-only** probes run in parallel (`wm size`, `wm density`, `settings get`, `pm list packages -s`, `cmd package help`, `dumpsys battery`, `which screencap`, `input --help`, `which monkey`); a single failure does not affect the others, and the results form a `DeviceCapabilities` object. A tool's `available()` returns `true` or a **reason string** based on that object; unusable cards are greyed out with the reason shown in the description slot, so the user need not click in to discover the problem.

One capability probe was deliberately omitted: `WRITE_SECURE_SETTINGS` cannot be verified with a read-only command — it can only be inferred from the Android version and known vendor policies, with the tool layer providing a fallback message when a write actually fails. This is the trade-off of "if it cannot be probed, do not pretend to know".

**Differentiation**: most tools send the command, and on failure display the raw terminal error, which the user cannot interpret.

**Evidence**: `DeviceCapabilities` and the 9 probes live in `src/core/session/device-session.ts`; vendor-specific hints (Xiaomi requires "USB debugging (Security settings)", for instance) come from `vendorHint()` in the same file.

### 4.7 Works Offline, and Updates Never Interrupt an Operation

**Value**: device operations often happen without network access (server rooms, production lines, aeroplanes). At the same time, the worst sin for a tool is "the page reloads itself mid-task".

**Implementation**: the Service Worker uses three strategies — navigation requests go network-first (the newest version matters), content-hashed build artifacts go cache-first (the name changes only when the content does), and everything else uses incremental update. The version number is derived from an **artifact fingerprint** (the first 12 hex characters of a SHA-256 over all filenames and sizes), so the version stays the same as long as the content does.

When a new version is found it **does not take over automatically**: after precaching completes it waits, the top of the page shows a narrow bar, and only a user click activates it and reloads. The rationale is in 5.14.

**Differentiation**: the common approach uses `skipWaiting()` plus `clientsClaim()` to swap versions automatically, and the user discovers mid-operation that the interface changed and state was lost. The trade-off here is "update a little later rather than swap resources in the middle of an operation".

**Evidence**: `npm run verify:offline` performs a genuine offline check — install the Service Worker, close the browser gracefully, stop the local server, then restart the browser with the same profile and open the same address. It asserts three things: the precache covers every artifact in `dist/`, both cache buckets are split by path correctly, and after going offline the navigation item count matches the online run while the lazily loaded ADB chunk is still available. The precache list holds 12 files: entry JS, CSS, HTML, manifest, 5 icons, and the ADB transport chunk. **The ADB chunk is precached too** — its entire use case is "the device is in your hand but there is no network", and saving 73 KB by making "Connect device" fail offline trades the capability you need most for bandwidth you do not.

### 4.8 Same Capabilities, Three Ways In

**Value**: a web page can only be used by a human. But "freeze this batch of preinstalled apps" or "put this machine's DPI back" is work that scripts and AI agents do far faster than people. If the only way to trigger a feature is clicking, its usefulness is capped at "someone is watching the screen".

**Implementation**: the transport layer is extracted into a single interface, `DeviceDriver`. The web side implements it over WebUSB; the CLI implements it over `child_process` calling the local adb binary. `ShellContext` → services → the 61 tools depend only on the interface, so **not a line of business logic was rewritten** — both transports run the same code.

That yields three entry points:

| Entry point | For | How to start |
|---|---|---|
| Web | people | open https://ntars.github.io/Webroit/ , WebUSB direct, no local adb needed |
| CLI | scripts / developers in a terminal | `webroit run display.read --json` |
| MCP Server | AI agents | stdio transport, 62 tools (61 features + device listing) injected automatically |

**Why not "add a chat box to the page"**: that only stuffs a model into the page, and the user still has to open the page and plug in the cable themselves. The actual need is for an **external** agent to read device state and act on it, so this ships as an MCP Server plus a CLI, letting the agent call from its own environment.

**How risk gating stays consistent across entry points**: the web relies on a confirmation dialog (high-risk also requires typing "确认"). The CLI and MCP have no UI, so it becomes an explicit argument — any tool at risk level 2 or above requires `allowDangerous: true` / `--allow-dangerous` and is refused otherwise. That logic lives in one place, `gateTool()`, shared by all three.

**Evidence**: the interface is `src/core/transport/types.ts`; the two implementations are `src/core/transport/driver.ts` (WebUSB) and `src/node/adb-driver.ts` (local adb). `tsconfig.node.json` compiles `services` / `tools` / `core` alongside the Node code, so if the shared layer ever touches `document`, `localStorage` or similar browser APIs, the Node build fails immediately — a mechanical guarantee rather than a matter of discipline.

**Boundaries that must be stated**: WebUSB only runs in a browser; no external process can use that channel. So the CLI and MCP require platform-tools installed locally and a device visible to `adb devices`. That is the opposite of the web version's "zero install" selling point — two independently valid paths, not replacements. The web version also remains fully offline; any outbound traffic happens when an agent calls its model, which is outside this project (see the note in 4.2).

---

## 5. Design Details and Engineering Trade-offs

This chapter covers only what **actually exists in the code**, and marks what is design intent but not yet shipped.

### 5.1 Concurrent Stream Reading to Avoid Deadlock

**Problem**: `adb shell` has two independent pipes for stdout and stderr. Reading stdout while ignoring stderr means that once the stderr buffer fills, the device-side process blocks on write and the whole command hangs. This is the most insidious bug in ADB-over-USB projects.

**Approach**: `ShellContext.shell()` subscribes to both stdout and stderr callbacks concurrently, receives both in parallel, and evaluates the exit code at the end.

This is backed by measurement: in an early version with serial stream reading, "install APK" hung instead of returning an error when the package name was invalid; concurrency removed the hang.

### 5.2 Multiple Records in the Same Millisecond Must Reverse Correctly

**Problem**: settings snapshots must replay **in reverse** to restore the original value. Sorting by `Date.now()` makes records written within the same millisecond indistinguishable, and `Array.sort` is stable — which means **no reversal**. Change the DPI three times (420 → 300 → 480) and the restore lands on 300 instead of 420.

**Approach**: snapshots carry a monotonically increasing `seq`, and the sort key is `seq` rather than `at`. IndexedDB reads re-sort by `seq` and defensively handle legacy records missing `seq` (`undefined` in a subtraction yields `NaN`, and `Array.sort` has undefined behaviour with `NaN`).

**Verification**: a stress case writes 50 records in the same millisecond; the restore order is strictly reversed and all pass.

### 5.3 Audit Command Windows Cannot Be Divided by Timestamp

**Problem**: the operation log must record "which commands this operation executed". Dividing the window with `commandsSince(Date.now())` pulls in the previous operation's last command when the next operation falls in the same millisecond. This is not theoretical — testing actually produced a "disable app" record carrying the previous `wm density` command.

**Approach**: `ShellContext` keeps a command ring buffer (200 entries) and a monotonic `commandSeq`. An operation takes `commandMark()` before it starts and reads `commandsSince(mark)` after it ends, capturing the commands beyond that watermark. Integer comparison has no precision issue.

Ring buffer records are **not affected by the "show command echo" preference**: turning echo off means the user does not want commands on screen, not that they want no audit trail.

### 5.4 Inverse Operations When `settings get` Returns null

**Problem**: reading a `settings` key that was never set returns the string `null`. To restore it, writing that value back produces a setting whose value is `"null"`, which is worse than leaving it unset.

**Approach**: `settingsInverse()` translates the inverse operation into `settings delete` when the original value is empty or `null`, instead of `settings put ... null`.

```ts
export function settingsInverse(scope: string, key: string, original: string): string {
  const value = String(original ?? '').trim();
  if (!value || value === 'null') return `settings delete ${scope} ${key}`;
  return `settings put ${scope} ${key} ${quote(value)}`;
}
```

### 5.5 What to Do When the DPI Is Broken

The fear with DPI changes is an interface so large that the reset button cannot be reached. Three lines of defence, from lightest to heaviest:

1. **Automatic snapshot before the change.** Every `settings put` / `wm` write reads the previous value into IndexedDB (`src/core/snapshot.ts`) first; "one-click restore settings" replays by `seq` in reverse. Snapshots are kept only for **the current session** — replaying stale values across sessions computes the wrong result.
2. **A URL-reachable emergency entry**, accepted in two forms: `#/reset-display` and `?reset-display`. A page with a single button and no sidebar. Every dimension on this page is **in px**, never em or rem — measured with the root font size scaled to 2.5× (24px → 40px), the button remains 462×64 in place with no horizontal scrolling. "Back to the main interface" **clears both markers** (hash and query string) before withdrawing the view. Clearing only one leaves anyone who arrived via the query string stuck on the escape page: the address changes but the page does not. Five assertions in `verify:docs` guard this.
3. **Persistent terminal shortcuts** `wm size reset; wm density reset` in the top bar; one tap executes them in any session, independent of the two mechanisms above.

Its "current connection status" line has three states (connected / connecting… / not connected) and shares the single connection path in `src/ui/state/connect.ts` — including disconnect watching, so it no longer keeps saying "connected" after the cable is pulled.

The difference between 1 and 2/3: a snapshot restores "the value you last set", while the emergency reset pulls back the **device's physical value**. Use the former after a bad change, the latter when the interface is no longer usable — since a snapshot may itself hold a wrong value.

On input ranges: the service layer hard-limits DPI to 72–1600 and resolution to 100–16384. There is no "tick to accept risk outside the common range" interaction, because legitimate DPI varies by device (160 is normal on a low-density panel, 560 on a high-density one), and fixed-band rejection would block legitimate use. The alternative is to make "a bad change can be reverted" a permanent capability.

### 5.6 Section Visibility Cannot Be Decided by "Tool Count > 0"

**Problem**: the terminal and the operation log are "whole interaction surfaces" with no Tool to register, so their tool count is always 0. An early `visibleModules()` checked only the vendor section, and these two entries were hidden as empty sections.

**Approach**: `ModuleMeta` gained a `viewOnly` flag. Sections carrying it are always shown and do not participate in tool-count evaluation.

This was a real bug, found by asserting the DOM of each section in turn (2 of 9 sections reported `nav: false`), not inferred.

### 5.6a Partitions Belong in the Address Bar; the Back Button Must Not Eject the User

**Problem**: before this round, `switchModule()` did two things — set `activeModule` and write the partition to localStorage. The address bar was never touched, and the hash was only used to detect the emergency page. The browser's back button goes to "the previous entry in history", and that entry was the page before the user ever reached this site.

The consequence is not "a missing feature". Measured in a real 1024×768 browser: click "App manager" → click "File transfer" → press back, and **the whole interface unmounts**. The WebUSB session is tied to the tab's lifetime, so an in-flight `pm list packages` is lost outright and reconnecting means authorising from the device picker again. And the gesture is automatic: check a package name in the app list, run one command in the terminal, press back to return to the list.

**Approach**: partitions go into the hash, with both read and write collected in `src/ui/routing/route.ts`:

| Situation | Call | Why |
|---|---|---|
| User clicks navigation | `pushState` | A deliberate jump belongs in history, otherwise back has nothing to return to |
| Startup alignment | `replaceState` | Not the user's choice; putting it in history makes back press through addresses nobody visited |
| Browser back / forward | Change the view only, **never rewrite the address** | The browser already changed it; pushing again piles up entries and back never finishes |
| Unrecognised address | Fall back to device overview and `replace` a valid address | A broken address left in the bar makes the next reload blank out again |

Two boundaries must hold together: **the emergency page wins** (`routeOf()` branches first and the partition callback never touches `#/reset-display`, or the escape hatch gets squeezed out by the routing work), and **leaving the emergency page must restore the partition** (otherwise the address is a bare `/`, the next reload decides "no partition specified", and the screen the user was on changes under them).

The match is exact (`MODULE_IDS.has(id)`), never `includes` / `startsWith`: a loose match treats `#/apps-old` as `#/apps`, so the address says one thing while the screen shows another — and pasting that address to someone else shows them a different screen entirely.

`verify:route` guards 13 checks in a real browser: the address records the partition, back and forward work, reload stays put, a direct link lands correctly, a broken address recovers, and the emergency page still wins and still exits. Four reverse probes each turn it red: removing the address write from `switchModule` → five probe checks fail; making `moduleOf` fuzzy → the static check fails; changing the follow-the-address path to `push` → the static check fails; dropping `adoptModuleFromUrl()` from `App` → three probe checks fail.

### 5.7 Input Validation and Escaping

| Input | Handling |
|---|---|
| Empty string | Blocked at the form layer; no command is sent |
| Negative or out-of-range numbers | Blocked by the parameter's `min` / `max` validation |
| Values containing spaces, Chinese characters, or quotes | Escaped through `quote()`; raw concatenation is never used |
| Package names | Validated against a whitelist by `assertPackageName()` to prevent command injection into the package-name slot |
| Dirty data in preferences | `sanitize()` validates field by field, falling back to defaults so the UI never crashes |

`sanitize()` is the heart of the defensive design: localStorage content can be edited by the user by hand and can also have been written by an older version. Every field receives a type and range check rather than trusting the result of `JSON.parse`.

### 5.8 Closing the Page Is Disconnecting; No Pretence Otherwise

The browser tab is the session. Closing the tab or reloading the page inevitably drops the USB session. This is a hard WebUSB limitation.

Handling: no promise of "continues executing in the background"; the limitation is stated in the documentation rather than left for the user to discover. **Not implemented**: a "do not close this page" prompt during long tasks, and resumable file transfers — both are on the roadmap.

### 5.9 A Local `adb.exe` Holding the Interface

WebUSB and the desktop `adb` service compete for the same USB interface. When a connection fails with an error pointing at interface contention, the connect panel gives the exact command:

| Platform | Action |
|---|---|
| Windows | End `adb.exe` in Task Manager |
| macOS / Linux | `adb kill-server` |

**No attempt is made to kill the process from within the page** — the browser has no such permission, and if it cannot be done, no fake button should be placed in the UI.

### 5.10 Merging Terminal Output to Avoid Flooding

Consecutive text on the same channel is merged into one line before rendering. Listing a directory with several hundred entries would visibly stutter if rendered line by line; merging reduces the line count by an order of magnitude. The terminal caps at 2000 lines, dropping the oldest beyond that.

### 5.11 Theme Follows the System

Defaults to `prefers-color-scheme`, with a manual lock to light or dark. No theming framework is used, only CSS custom properties: `--bg-base`, `--text-primary`, `--accent` and 79 others, 82 variables in total, switched by changing the root node's `data-theme`.

In `auto` mode the app listens for `matchMedia` `change` events, so a system-wide dark mode switch is reflected immediately without a reload.

The round button in the titlebar is the only explicit entry point for this mechanism, and it carries three constraints that are easy to get wrong. `verify:toggle` (14 checks, real browser) guards all of them:

| Constraint | Why |
|---|---|
| The click target is **the opposite of the colour on screen** | The derivation must go through `resolveTheme(mode)`, never compare `prefs.theme === 'dark'`. `auto` is the default; with a dark system the screen is already dark, so a literal preference comparison yields "dark → dark" — **one click does nothing**, and only the second one flips |
| The icon shows **what the next click produces** | A sun on a dark screen. Deriving it from the preference puts a moon on a dark screen, which is exactly what the screen already looks like — there is no reason to press it |
| `aria-label` follows the theme | With `title` alone a screen reader announces "button", and this button repaints the entire screen |

The derivation lives in one place, `nextThemeOnToggle()` in `src/ui/theme/apply.ts`; the view layer may not write that ternary again — two copies inevitably diverge. The colour currently on screen has its own `renderedTheme` signal: when the system itself changes (the day-to-day path on macOS, which switches at sunrise and sunset) CSS follows at once while the button would not re-render, leaving the icon pointing in a direction that no longer holds. Four reverse probes each turn it red: literal `mode === 'dark'` comparison → static check and unit tests both red; click reverting to `prefs.theme` → static check red; icon reverting to the preference → static check red; App not subscribing to `renderedTheme` and hard-coding a value → 5 of the 14 checks go red, including "the icon must be a moon on a light screen" (checking only the dark side stays green there — the reverse probe is what exposed that blind spot).

### 5.11a Palette Is Black, White and Grey Only

Backgrounds, text, borders and the accent colour all come from a neutral grey scale. No hue is introduced anywhere. Hierarchy is carried by lightness difference and font weight alone, never by colour.

| Layer | Dark | Light |
|---|---|---|
| Canvas | `#141414` | `#ededed` |
| Sidebar (recessed) | `#101010` | `#e6e6e6` |
| Card (paper) | `#1e1e1e` | `#fcfcfc` |
| Raised | `#252525` | `#ffffff` |
| Primary text | `#ececec` | `#191919` |
| Secondary text | `#b3b3b3` | `#4a4a4a` |
| Tertiary text | `#949494` | `#656565` |
| Border | `#3a3a3a` | `#d8d8d8` |
| Control border | `#7c7c7c` | `#838383` |
| Accent (solid) | `#ececec` with `#191919` text | `#191919` with `#ffffff` text |

The visual language stays inside the black/white/grey constraint while aiming for a flat, futuristic feel: a very low-contrast dot grid supplies atmosphere only, titles and sections use geometric marks such as diamonds, rails and corner ticks, and hierarchy comes from 11px tracked labels, weight and whitespace rather than neon colours, glass blur or heavy shadows. Decorative layers are all `pointer-events: none` and animations respect `prefers-reduced-motion`.

Two trade-offs:

1. **The accent colour is itself grey.** In dark mode the accent is light grey with dark text; in light mode it inverts. Buttons, selection states and progress bars get their focus from this inversion, not from blue.
2. **Semantic colours keep very low saturation.** Success / warning / danger still use green / amber / red, because those three encode state rather than brand — going fully grey would make "command failed" and "operation succeeded" visually indistinguishable. Their saturation is pushed down to just enough to read as a hue.

**Why the control border is its own step**: `--border-default` is translucent white, which over the input's `#101010` fill measures only 1.84:1 — the control edge is effectively invisible; and `--border-strong` is *darker* than it in dark mode, so hover reads as disabled. WCAG 1.4.11 requires interactive controls to reach 3:1 against adjacent colours, so `--border-control` exists solely for form controls rather than darkening the global border for the sake of one input.

### 5.11b Measured Contrast (WCAG AA)

All 80 colour pairs pass. The numbers are produced live by `npm run verify:theme -- --markdown`, not written by hand. Below is the tightest pair per token (the overlay `--bg-overlay` is the lightest background in dark mode):

| Foreground | Dark min | Light min | Threshold |
|---|---|---|---|
| `--text-primary` | 11.82:1 | 14.09:1 | 4.5:1 |
| `--text-secondary` | 6.66:1 | 7.10:1 | 4.5:1 |
| `--text-tertiary` | 4.60:1 | 4.67:1 | 4.5:1 |
| `--success` | 6.70:1 | 4.94:1 | 4.5:1 |
| `--warning` | 6.61:1 | 4.74:1 | 4.5:1 |
| `--danger` | 4.82:1 | 4.96:1 | 4.5:1 |
| `--terminal-info` | 5.51:1 | 5.68:1 | 4.5:1 |
| `--accent-contrast` on `--accent` | 14.88:1 | 17.58:1 | 4.5:1 |
| `#ffffff` on `--danger-solid` | 5.44:1 | 6.19:1 | 4.5:1 |
| `--border-control` on `--bg-sunken` | 4.56:1 | 3.04:1 | 3:1 |
| `--switch-knob` on `--switch-track-off` | 4.25:1 | 3.36:1 | 3:1 |

The constraint is machine-checked by `npm run verify:theme`: it verifies that every non-semantic token is close to zero chroma, that the accent direction is inverted relative to the theme, and that every pair in the matrix above passes. Early on it only measured 4 pairs, leaving `--text-tertiary`, the semantic colours, the terminal palette and the control border unchecked — and that blind spot hid two real defects (light-mode tertiary text at 3.90:1, light-mode switch knob against its off-track at 1.74:1). It is now a matrix: foregrounds and backgrounds are enumerated independently, any failing pair fails the run, and a new token is covered as soon as it is added to the list.

### 5.12 Dangerous Buttons Are Not Primary

Confirmation buttons for L2/L3 operations do not use the accent colour; they use a neutral colour with an explicit verb ("Confirm uninstall com.example.app" rather than "OK"). The effective way to reduce mis-clicks is not a dialog but making a dangerous action look unlike "the next step".

Level 2 and level 3 are clearly separated in interaction: level 2 raises a dialog, level 3 additionally requires typing the confirmation word, **and level 3 is unaffected by the "disable second confirmation" preference** — turning the preference off reduces friction at level 2 only, never at level 3.

### 5.13 Chinese-First Copy

Every error message states "what happened" first and "what you can do" second. Example:

> Unable to connect the device: the USB interface is held by another program.
> On Windows, end `adb.exe` in Task Manager; on macOS and Linux, run `adb kill-server`, then reconnect.

When a tool is unavailable, the error is not thrown at the user but written directly on the card (as the reason string returned by `available()`).

### 5.14 The Service Worker Does Not Take Over Automatically

When a new version is found, `skipWaiting()` is **not** called to swap versions automatically. The reason: the user may be in the middle of a device operation, and swapping resources mid-flight leaves the interface and the device state inconsistent.

Approach: after precaching completes the worker stays in the waiting state, and a narrow bar at the top reads "A new version is ready and will apply after refresh". Only a user click sends `postMessage('skip-waiting')` and reloads the page.

The `install` phase also avoids atomic failure: a single file failing to precache only warns, rather than failing the entire Service Worker installation — otherwise the user would be stuck on the old version forever.

### 5.15 No Service Worker in Development

The first line of `registerServiceWorker()` checks `import.meta.env.PROD`. Registering a Service Worker in development makes it cache Vite's module requests, so code changes stop taking effect and debugging becomes extremely time-consuming.

Registration failures (incognito mode, older browsers, insecure contexts) only warn silently and do not affect the main functionality — connecting a device never depended on the Service Worker.

---

## 6. Technology Stack and Dependencies

All version numbers are taken from the actual resolution in `package-lock.json` (lockfileVersion 3, generated 2026-11-15). If versions change after `npm install`, this section and [NOTICE](NOTICE) must be updated together.

### 6.1 Core Technology Stack

| Layer | Choice | Version | Rationale |
|---|---|---|---|
| Build | Vite | 7.3.8 | Native ESM dev server with fast cold start; clean multi-chunk output |
| Language | TypeScript | 5.9.3 | `strict` fully on; `exactOptionalPropertyTypes` off so config objects may omit fields |
| UI runtime | Preact | 10.29.8 | 3.6 KB gzipped, React-compatible API, no virtual-DOM overhead concerns |
| State | Hand-written signal | 46 lines | Global state is about a dozen items; MobX or Zustand would not pay off |
| Styling | Native CSS with custom properties | 5 sheets, 159 token lines | No build-time scanning, readable output, theme switch changes only `data-theme` |
| Routing | Hash routing | One pure-function module | Static hosting needs no server rewrite; all nine partitions live in the hash (shareable, back-button-safe), and the emergency page stays reachable at `#/reset-display` |
| ADB protocol | `@yume-chan/adb` | 2.6.4 | Complete ADB in TypeScript, including the sync protocol and RSA authentication |
| Offline | Hand-written Service Worker | — | No Workbox: there are only three cache strategies, and 200 hand-written lines are more controllable than a dependency |

### 6.2 Runtime Direct Dependencies (6)

All are distributed to end users within the artifact, all unmodified release versions.

| Package | Version | Copyright holder | License | Official URL | Purpose |
|---|---|---|---|---|---|
| `@yume-chan/adb` | 2.6.4 | Simon Chan | MIT | <https://github.com/yume-chan/ya-webadb> | ADB protocol: handshake, RSA authentication, stream multiplexing, sync transfer |
| `@yume-chan/adb-daemon-webusb` | 2.3.2 | Simon Chan | MIT | <https://github.com/yume-chan/ya-webadb> | WebUSB transport backend |
| `@yume-chan/adb-credential-web` | 2.1.0 | Simon Chan | MIT | <https://github.com/yume-chan/ya-webadb> | RSA key persistence in IndexedDB |
| `@yume-chan/stream-extra` | 2.6.1 | Simon Chan | MIT | <https://github.com/yume-chan/ya-webadb> | Stream utilities (BufferedReadableStream and others) |
| `@yume-chan/struct` | 2.3.2 | Simon Chan | MIT | <https://github.com/yume-chan/ya-webadb> | Binary struct serialisation |
| `preact` | 10.29.8 | Preact contributors | MIT | <https://github.com/preactjs/preact> | UI runtime |

### 6.3 Runtime Transitive Dependencies (4)

Not imported directly; pulled in by the six packages above.

| Package | Version | Copyright holder | License | Introduced by | Purpose |
|---|---|---|---|---|---|
| `@yume-chan/async` | 4.2.2 | Simon Chan | MIT | `@yume-chan/adb` | Async utilities (AutoDisposable and others) |
| `@yume-chan/event` | 2.0.0 | Simon Chan | MIT | `@yume-chan/adb` | Event dispatch |
| `@yume-chan/no-data-view` | 2.0.0 | Simon Chan | MIT | `@yume-chan/adb` | Zero-copy view operations |
| `@types/w3c-web-usb` | 1.0.14 | DefinitelyTyped contributors | MIT | `@yume-chan/adb-daemon-webusb` | TypeScript declarations for WebUSB |

`@types/w3c-web-usb` carries a `@types` name but sits in `dependencies` rather than `devDependencies`, because `@yume-chan/adb-daemon-webusb` depends on its type shapes at runtime.

### 6.4 Build-Time Dependencies (15)

These do not enter `dist/` and are not distributed with the application.

| Package | Version | Copyright holder | License | Purpose |
|---|---|---|---|---|
| `vite` | 7.3.8 | Evan You and Vite contributors | MIT | Dev server and build |
| `typescript` | 5.9.3 | Microsoft Corporation | Apache-2.0 | Type checking (`tsc --noEmit`) |
| `@types/node` | 24.19.2 | DefinitelyTyped contributors | MIT | Node API types (used by build scripts) |
| `esbuild` | 0.28.2 | Evan Wallace | MIT | Transformer bundled with Vite |
| `rollup` | 4.68.3 | Rich Harris | MIT | Bundler bundled with Vite |
| `postcss` | 8.5.33 | Andrey Sitnik | MIT | CSS processing pipeline |
| `nanoid` | 3.3.20 | Andrey Sitnik | MIT | Internal ID generation |
| `picocolors` | 1.1.1 | Alexey Raspopov | **ISC** | Terminal colouring |
| `picomatch` | 4.0.7 | Jon Schlinkert | MIT | Glob matching |
| `fdir` | 6.5.0 | thecodrr | MIT | File traversal |
| `tinyglobby` | 0.2.17 | Superchupu | MIT | Lightweight globbing |
| `source-map-js` | 1.2.2 | Valentin Semirulnik | **BSD-3-Clause** | Source map parsing |
| `fsevents` | 2.3.3 | fsevents contributors | MIT | macOS file watching (optional, Darwin only) |
| `@types/estree` | 1.0.10 | DefinitelyTyped contributors | MIT | ESTree AST types |
| `undici-types` | 7.24.6 | Node.js contributors | MIT | fetch-related types |

### 6.5 Platform-Specific Optional Binaries (52 entries, 2 families)

`esbuild` and `rollup` each ship 26 platform-specific native binary packages (`@esbuild/*` and `@rollup/rollup-*`), covering aix / android / darwin / freebsd / linux / netbsd / openbsd / openharmony / sunos / win32 across architectures. npm installs only the one matching the current platform; the rest are marked `optional` in the lockfile.

Both families are MIT-licensed, held by Evan Wallace (esbuild) and Rich Harris (rollup). They are not listed individually; the complete inventory is in `package-lock.json`.

### 6.6 License Summary

| License | Count | Components |
|---|---|---|
| MIT | 22 | Everything except the three below |
| ISC | 1 | `picocolors` |
| BSD-3-Clause | 1 | `source-map-js` |
| Apache-2.0 | 1 | `typescript` |

25 non-platform components in total. All four licenses are permissive (MIT / ISC / BSD / Apache-2.0) and fully compatible with this project's own Apache-2.0 / MIT, so no conflict exists.

**No binary components are distributed with the package.** The previously planned `scrcpy-server` (Apache-2.0, Romain Vimont) is not included in the repository or the artifact, because screen mirroring is not implemented.

### 6.7 Deliberately Excluded

| Excluded | Rationale |
|---|---|
| React / Vue | Size conflicts with this project's budget; Preact offers a compatible API at 3.6 KB gzipped |
| UI component libraries (Ant, MUI, and similar) | Large, style-uncontrollable, and at odds with the Apple HIG direction |
| CSS frameworks (Tailwind and similar) | Build-time scanning is in tension with the "readable output" goal |
| Icon libraries | All icons are hand-written SVG paths: 9 section icons, a few interface icons, and 1 favicon, under 3 KB in total |
| Font files | The system font stack is used; no webfont is downloaded |
| axios / lodash | Native `fetch` and ES2022 suffice |
| Workbox | Three cache strategies only; hand-written is shorter than configuration |
| Any analytics or monitoring SDK | Conflicts with the zero-telemetry commitment |

The complete dependency tree, including transitive dependencies and platform binaries, is in [NOTICE](NOTICE).

---

## 7. Installation and Deployment

### 7.1 Requirements

| Item | Requirement | Notes |
|---|---|---|
| Node.js | ≥ 22 | The global `WebSocket` only exists from 22 onwards; the nine `scripts/probe-*.mjs` probes need it for CDP and throw `WebSocket is not defined` on 20. CI and local development are both measured on 22.22.2 |
| Package manager | npm ≥ 10 | `package-lock.json` is provided; `npm ci` is recommended |
| Browser (development and use) | Chrome / Edge / other Chromium-based | Non-Chromium engines have no WebUSB implementation |
| Protocol | HTTPS or `localhost` | WebUSB requires a secure context |

### 7.2 Local Development

```bash
git clone https://github.com/ntars/Webroit.git
cd Webroit
npm ci
npm run dev
```

Open the address printed by the dev server (default `http://127.0.0.1:8124`). `localhost` and loopback addresses are trusted origins in browsers, so HTTPS is not required.

With no device available, open `dev-preview.html` to browse the interface against mock services.

### 7.3 Production Build

```bash
npm run typecheck  # tsc once for the browser side, once for the Node side
npm run lint       # ESLint 9 flat config, with no-explicit-any enabled
npm test           # vitest unit tests over the pure-function layer; no browser or device needed (25 files, 392 cases)
npm run build      # tsc --noEmit → vite build → inject Service Worker
npm run preview    # preview the build output locally
```

`build` is three chained steps and the third cannot be skipped: `dist/sw.js` carries a `__SW_VERSION__` placeholder before injection, and an uninjected version cannot register. Running `vite build` alone produces an unusable Service Worker.

`npm test` runs `src/**/*.test.ts`: 24 files, 383 cases, all confined to the pure-function layer that never touches the DOM (`/core/utils`, `/core/shell`, `/core/snapshot`, `/core/audit`, `/core/transport/stream`, `/core/error-copy`, `/tools/registry`, `/tools/builtin`, `/tools/catalog`, `/core/session/device-session`, `/node/errors`, `/node/mcp/protocol`, `/services/app.service`, `/ui/state/progress`, `/ui/routing/route`, `/ui/components/error-boundary-copy`, `/ui/state/confirm`, `/ui/state/batch-report`, `/ui/hooks/use-focus-trap`, `/ui/hooks/use-scroll-hint`, `/core/pwa`, `/core/session/device-session`). Tests sit next to the files they cover, so they are right there when the code changes.

`src/tools/builtin.test.ts` is a registry snapshot test: now that tool definitions are split across thirteen files under `src/tools/defs/`, assembly order is decided in one place, `builtin.ts`. Dropping a spread (forgetting `...vendorToolsAll`, say) still type-checks, yet the entire vendor section vanishes. The test pins the numbers 61 / 51 / 53, the per-section distribution, id uniqueness, and the vendor pairing.

### 7.3a Consistency Checks

Thirty-four scripts keep "what the docs say", "what the palette should be", "does it work across eight viewports", "does the message say anything useful", "does an unplugged cable stop the work", "does keyboard focus stay inside the dialog", "does clearing the audit log go through the same gate", "can a stuck command in the terminal actually be stopped", "does browse-then-connect actually reconnect", "do the CLI and MCP entry points still run" and "are these scripts actually being run by the pipeline at all" and "do the temp profiles a browser run leaves behind ever get reclaimed" and "does closing the tab mid-operation get a warning" and "does the install button in the title bar retire itself once the app is installed" and "should the 61 tool definitions be split into chunks at all" and "do the batch marks survive a partition switch" and "does the titlebar theme button actually change anything on the first click" and "does a real device connect, and does a missing device read as pending rather than passed" and "what the code does" aligned, so readers never get stale numbers, a styling change never silently breaks the phone layout, and no useless error text is handed to the user.

These scripts start Vite and Vitest with the current Node interpreter instead of relying on a `node_modules/.bin/*` shebang: when several Node installations exist, the shebang can pick one whose signature is incompatible with a native dependency, crashing the check before the first assertion. Browser probes also pass `--no-sandbox --disable-gpu`; CI Linux and some local environments do not need or permit another browser subprocess sandbox, and the checks only read the page and DevTools protocol.

```bash
npm run verify:docs     # README's claims vs the repo (run after build)
npm run verify:theme    # is the palette still pure grey, is contrast sufficient (run after build)
npm run verify:layout   # overflow, touch targets and squashed nav items across eight viewports (run after build)
npm run verify:copy     # do all failure modes give a cause and a next step, and do batch failures have an outlet
npm run verify:confirm  # confirm sheet: request -> sheet -> click -> promise settles, six viewport heights (needs Chrome)
npm run verify:batch    # batch report: does the summary reach the toast and each failure become its own line (needs Chrome)
npm run verify:cancel   # two ways to stop: unplug halts at once and marks the rest not-run, and Abort reaches the driver (needs Chrome)
npm run verify:focus    # does Tab really stay inside the three overlays, and does focus return to the trigger (needs Chrome)
npm run verify:audit    # audit log: new entries appear at once, clearing opens the in-app sheet rather than a native dialog, and clearing leaves a self-describing entry (needs Chrome)
npm run verify:hydrate  # browse-then-connect: disconnected mount, then connect, data must appear on the same screen (needs Chrome)
npm run verify:term     # a hung command in the terminal: can it be stopped in place without losing the scene (needs Chrome)
npm run verify:entrypoints  # CLI and MCP Server: both run for real, including both closed-pipe cases (run after build:cli)
npm run verify:ci       # are all of the above really run by CI: each name is looked up in deploy.yml, one missing step fails
npm run verify:temp     # temp browser profiles: who creates them, who reclaims them, whether the reclaim is guarded, and whether a failed reclaim can turn green into red
npm run verify:install  # once installed, does the install button in the title bar retire itself (needs Chrome)
npm run verify:split    # should the 39 tool definitions be split per partition: bundles twice, measures the deferrable share of first-paint gzip
npm run verify:marks    # batch marks and the "only unsuccessful" toggle: do they survive switching partition and coming back (needs Chrome)
npm run verify:session  # terminal session: do output, working directory and command history survive a partition switch (needs Chrome)
npm run verify:route    # partition routing: does the address bar remember the screen, do back/forward work, direct links and broken addresses (needs Chrome)
```

`verify:docs` checks every fact that can be recomputed from the repository: source file and line counts, artifact file count and size, per-chunk gzip sizes, icon total and first-paint total, tool counts (the 26 / 24 / 34 trio), brand count, the distribution of `any`, unit-test file and case counts, the Service Worker precache manifest, the contrast pair matrix, the Preferences panel chain (fields → mounted → theme written to the DOM → documented wording), and whether the Chinese and English docs have matching section counts. It runs in CI as a post-build step and fails the deploy on any mismatch. The icon and first-paint totals were added this round: those two rows in 12.1 had no check at all, so re-exporting an icon or changing what ships on first paint turned them silently wrong while every other row stayed green.

`verify:hydrate` is this round's new script and it guards the main path promised in section 3: **browse first, connect later**. All four data views (app list, vendor bloat list, battery summary, device overview) used to load with `useEffect(() => { void load(); }, [])` while `load()` starts with `if (!current) return`. A visitor arriving without a cable mounts those components in the disconnected state, that single run returns immediately, and when `services` later becomes non-null the empty dependency array means it never runs again. So the cable goes in, the phone authorises, the connect button succeeds — and the same screen stays empty, with the app list's empty state still reading "this device may only have system apps": "never read once" reported as "read it, there really are none", which sends the user off to suspect their phone. The probe runs a real browser: switch to the app manager while disconnected, then write only the `services` signal to "connect" (the same entry point the real path uses), and count list rows plus the footer total. It also carries a "switch away and come back" control group to separate "the data path is broken" from "the same screen never reloads" — measured before the fix, the main check was red while the control was green, which is exactly the latter. The fix is a single `useDeviceLoad()`: its dependency is only `ready` (a boolean derived from `services`), with `load` kept fresh through a ref — otherwise the per-render `load` identity would re-read the device on every re-render, four `pm list` calls per keystroke on a 300-package device. Statically, part fifteen of `verify:copy` adds three rings: all four views call the hook, no `useEffect` may combine an empty dependency array with a call to a reader inside its body (banning `[]` alone misjudged `BatteryView`'s legitimate cleanup effect — the first version did exactly that), and the hook's dependency must be `ready`, not `load`. Three reverse probes each turn it red.

`verify:term` is also new this round, and it guards the last-resort channel against plugging itself up. The terminal is the only place in the whole app where any command can be run, and the commands people actually type there are exactly the ones that **never end on their own**: `logcat`, `top`, `dumpsys gfxinfo`. `exec()` used to be a bare `await shell.text(...)`, with the connection-level `shell.abort()` (fired when the cable is pulled) as its only cancellation source — useless when the link is alive and the command simply never returns. Measured in a real 375px browser: once a command hangs, `busy` stays true forever and the input field, the three quick commands and the Run button are all `disabled`; the only clickable thing left in the entire terminal is Clear, which solves nothing. Sharpest of all, those three quick commands are the self-rescue the AMP promises ("when you break the DPI and the UI stops responding, this is the last resort") — the rescue lane disappears exactly when it is needed, leaving a page refresh that throws away the session's working directory, command history and full output, which is the very scene you were trying to inspect. The fix routes every command (including the `cd` directory check) through `shell.runScoped(controller.signal, …)`, renders a `btn--danger` Stop button in the bar while busy, and wires Escape too (the input field is `disabled` at that moment so focus is not on an input element, hence the listener sits on `window`). Stopping writes two lines in place — raw text, cause, next step — and keeps every earlier line. Twelve checks: five red before, all green after, and stop-to-usable measured at 1 ms. Two reverse probes: removing the Stop button turns five red (including "the only clickable thing is Clear"); reverting `exec` to a bare await turns three red, and "the button is there but clicking it does nothing" is precisely the shape this defect is most likely to come back as. Statically, part sixteen of `verify:copy` adds three rings — both the main command path and the `cd` branch must go through `runScoped`, a clickable stop entry must exist while busy, and aborting must leave a readable note — each turned red on its own (the first version counted occurrences of `runScoped(`, which stayed green with the `cd` branch reverted to a bare await; counting only `await runScoped(` catches it).

`verify:entrypoints` is the one check that does not test the web page — it spawns `bin/webroit` and `bin/webroit-mcp` for real. It has to exist because `build:cli` produces two deliverables that no `verify:*` ever touched: `verify-docs` only counts the scripts under `scripts/` and does not care whether the two binaries still run. A deliverable that has never been executed is only *assumed* usable. Four sections: the CLI basics (`--help` exit code, the three numbers in `tools --json` matching the README, unique tool ids, and the exit code plus `kind` field for an unknown tool, an ungated dangerous call and an unknown subcommand — the exit code is the contract agents branch on, far steadier than wording); six MCP protocol paths (initialize version negotiation, tools/list count with the device tool first, ping, unknown method `-32601`, unknown tool `-32602`, bad JSON `-32700` with a null id); **surviving both closed-pipe cases**; and a clean protocol channel (every stdout line must be valid JSON — one banner mixed in and the client reports "server not responding"). The third section is where this round's defect lived: when a client closes stdout, `process.stdout.write()` raises `EPIPE`, and with no `error` listener Node exits with a stack and code 1 — while that process may be in the middle of a `pm uninstall`, which leaves the device in an indeterminate state. Both failures are tested because their symptoms differ completely: closed stdout means "the client left" and should exit 0, while closed stderr means "nobody is reading the log" and at that moment **not a single byte of protocol has been written**, so a dead log pipe must not take the protocol down (measured without the fix: 0 bytes on stdout, exit code 1). Two reverse probes each turn it red: removing the `error` listeners from `stdio.ts` makes the two checks report "exit code 1, EPIPE stack in stderr" and "0 bytes on stdout".

`verify:ci` is new this round, and it is the only check that does not test the product — it tests **the pipeline itself**. The trigger was a headcount: the repository held thirteen verification scripts and `deploy.yml` ran seven of them. The other six — `verify:theme` (80 colour pairs), `verify:confirm` (53 checks), `verify:batch` (29), `verify:cancel` (20), `verify:focus` (16), `verify:audit` (16) — added up to 214 assertions that had never executed in CI once. Not "used to run and then got dropped": `git log -S"verify:confirm" -- .github/workflows/deploy.yml` returns zero, so they were never wired in from the day they were written. And those six are exactly the regression lines installed while fixing past P0s — a hung terminal command, batch failure marks, overlay focus trapping, clearing the audit log — each one tracing back to real user loss. A regression line that only runs when someone remembers to run it locally is a line that is broken for everyone else's commit. Three rings: forward (every `verify:*` in `package.json` has a step in `deploy.yml` that really runs it), reverse (every name `deploy.yml` runs exists in `package.json` — one wrong letter and that step fails as "command not found"), and orphans (every `verify-*.mjs` / `probe-*.mjs` under `scripts/` has an npm script — written but never run is worse than not written, because it looks like coverage). It matches the shape `run: npm run verify:<name>`, not a full-text `includes`: a name in a comment or in a pasted README quote must not count. Four reverse probes each turn it red: deleting the `verify:confirm` step names it as missing; adding a fake `verify:fake` to `package.json` names it as unwired; creating a `verify-orphan-probe.mjs` with no npm script fails the orphan ring; and **padding with a duplicate step** (delete `verify:focus`, add a second `verify:theme` step) still names `verify:focus` as missing, because each name counts once.

`verify:temp` is new this round, guarding **whether a run leaves garbage behind** and **whether a failed cleanup can turn green into red**. The trigger was a headcount: nine scripts that launch headless Chrome each point `--user-data-dir` at a directory, and that directory was never really reclaimed. Three failure modes coexisted — `probe-focus.mjs` called `rmSync` with no `try`, so an `ENOTEMPTY` while Chrome still held handles bubbled to the top and turned **an all-green result** into exit code 1 (measured over three runs: one exit 0, two exit 1, while all three printed "16 checks, 16 passed, 0 failed"; that script is in CI, so the pipeline reported red on success roughly two runs out of three, and the preceding green streak was luck, not code); `probe-hydrate` and `probe-term-cancel` created a directory and never cleaned it; and `probe-confirm` / `probe-batch-report` / `probe-cancel` / `verify-layout` / `verify-theme` / `verify-offline` used fixed paths with a pid or random string, leaving one orphan per run. Measured on this machine: 14 directories, 281 MB. The fix is not per-script `rmSync` calls but a single module, `scripts/lib/temp-profile.mjs`: `createProfile(tag)` makes a uniquely named directory, `teardown()` waits for the child to exit before deleting, warns instead of failing when deletion fails, and a `process.on('exit')` hook sweeps whatever is left. Three constraints are worth spelling out: **the exit code belongs to the assertions**, and letting cleanup rewrite it means hiding the real verdict behind noise; **stop the process before deleting the directory**, because the reverse order lets a still-running Chrome write its cache back, so the delete looks successful while the directory reappears; and **re-check after a successful delete**, because Chrome's helper processes (the ones writing `VariationsSeedV2` and `segmentation_platform`) do not exit with the main process — measured, the directory came back with 6 files and 348 KB. The check has eight sections: A no hardcoded temp paths (comments stripped, then `/tmp/` inside strings), B anything that creates a directory must go through the shared module, C every delete inside the module is wrapped in `try` and never calls `process.exit`, D relative imports must actually resolve (a wrong import path only fails at runtime), E something reclaims on process exit, F the reclaim covers both processes and signals (kill before delete, re-raise after a signal, an append-only ledger, and a warning when anything is left), G the disk is the final evidence (count leftovers on the spot; only `--strict` turns that into a failure), H a sweep of the previous run's orphans before creating a directory (which must not delete this process's own directories, must kill before deleting, and must be exported). Every assertion runs on comment-stripped source — the first version did not, treated its own doc-comment counter-examples as real code, and produced three false positives out of seven; a check that cries wolf is worse than no check, because it teaches people to ignore red. Three reverse probes each turn it red: pointing one script's profile back at `/tmp/probe-x-profile` names line 63; removing the `try` around the module's delete reports "1 unguarded rmSync"; inserting `process.exit(1)` at the end of cleanup reports "cleanup must not own the exit code". After the fix, `probe-focus` ran five times with exit code 0 every time and "16 checks, 16 passed, 0 failed" every time, and the system temp directory returned to zero afterwards.

With all seven earlier sections green, directories still survived — because **the late write lands outside every safety window**. External polling at 25ms per frame measured the order: the directory appears at second 2, is deleted at second 6.6, and is then written back structurally at **second 33** with 20 entries, at which point `ps` shows no process holding that path at all. The probe has long exited, the event loop is gone, and the `exit` hook has already run, so neither "kill it properly" nor "wait longer" can work: there is nothing left to kill and nowhere left to wait. Measured by running five probes in sequence (focus / audit / hydrate / batch / cancel): two directories left behind, 17.2 MB total — each one in isolation returned to zero, which is exactly the "green everywhere while garbage accumulates" shape. There is only one way out: **the next process collects the previous one's body**. `sweepStale()` runs before `createProfile()` so every probe reclaims the prior run's orphans on startup, and `teardown()` sweeps again at the end to catch what a concurrently running script left; it only touches paths outside this process's `everCreated` ledger, so `verify-layout`'s eight viewports never delete each other. Whatever genuinely lands at second 33 is still collected by the next run — which is why the sweep must be permanent rather than "just wait longer". Before the fix the machine held 41 leftover directories; one `sweepStale()` reclaimed all of them and the disk went to zero.

`verify:unload` is new this round, guarding **one stray click must not wipe the scene**. Section 15.1 row 1 lists "reloading or closing the page disconnects the device" as an architectural limit, and the mitigation column used to say "stated in the interface" — while before this round the repo-wide count of `beforeunload` was **0**. The interface never stated it; users found out by losing a 2 GB transfer. The same batch of defects had a second, quieter member: `UpdateBanner`'s "Reload now" called `onApply` directly, i.e. `location.reload()`, while its own comment reads "no automatic reload: the user may be running a long command" — it guarded against reloading itself, not against being clicked by accident. The fix has three layers. `state/busy.ts` tracks in-flight work as a **count** (a boolean gets released by whichever task finishes first, so a 2 GB transfer still running reports "not busy" and the leave prompt never fires), `markBusy()` returns a release function that must run in `finally` (one leaked release pins the guard on forever, every close then asks, and after three prompts the user learns to click "Leave" unconditionally — the guard degrades from "stops mistakes" to "one extra click"), and `use-unsaved-guard.ts` wires the count to `beforeunload`, calling `preventDefault()` and setting `returnValue` only while busy. The probe measures sixteen checks: idle does not block, in-flight does, releasing one of two parallel tasks keeps blocking, releasing both returns to idle, "Reload now" asks first while busy and **the page really did not reload when cancelled**, the banner survives a cancel so the user can reload once idle, confirming lets it through, idle reloads without asking, and "Disconnect" asks the same way.

This round also surfaced a third defect, of the "looks implemented, never worked once" kind: `pendingUpdate` was `signal<(() => void) | null>`, and `signal.set()` treats a function argument as an **updater and calls it immediately** (`toasts` and `terminalLines` both rely on that behaviour for appends). So `pendingUpdate.set(apply)` ran `apply()` the moment a new version was detected — `postMessage('skip-waiting')` and `location.reload()` on the spot. The "new version ready" banner never rendered once, and the promise in sections 4.7 and 5.14 that updates never take over automatically was silently overturned; nothing in the UI looked wrong, the user just noticed "why did this site reload itself". Measured: after `pendingUpdate.set(() => { applied += 1 })`, `applied === 1` and `.update-banner` cannot be found in the DOM. The fix is not a comment but a type change — store `{ apply }` so the misuse fails to compile. Statically, part seventeen of `verify:copy` adds four rings: the busy state is a count with idempotent release, the shell really mounts the guard with both calls set, all four in-flight entry points register and their release runs on the exception path, and "Reload now" asks first while busy with `pendingUpdate` forbidden from holding a bare function. Each ring was turned red on its own.

The first version of the third ring's assertion was worthless and is worth recording. It read "any identifier followed by parentheses inside a `finally` block", and every entry point's `finally` necessarily contains `setBusy(false)` or similar — so **deleting the release call entirely still passed**. Measured: changing `releaseExec();` in `TerminalView` to `void releaseExec;` left all 64 checks green and all 302 unit cases green at the time. Matching by name caught it once, then missed a second time: `TerminalView` registers twice (`releaseCd` and `releaseExec`), and taking only the first match happened to pick the well-behaved one, so removing the second still passed. The assertion now requires that **every** `const X = markBusy(...)` has its `X` called inside some `finally` block; removing the release at any of the four entry points now names it explicitly ("terminal: registered true (2 sites) / not released in finally: releaseExec"). **An assertion that keys on shape and ignores the name will always miss the case where one file registers more than once.**

`verify:install` is new this round, and it guards **"when state changes, somebody has to tell the UI"**. The "Install as desktop app" button in the title bar reads two states: whether the browser offers an install prompt, and whether the page is already running as a standalone window. Both are values that change **once in a lifetime**, which makes `useState(fn)` the natural-looking writing — evaluate on mount, never update again. That form is legal, type-correct and lint-clean; only the timeline exposes it. The user installs the app, opens it from the desktop icon, and the title bar still shows an "Install" button; clicking it calls `promptInstall()`, which has no prompt left, returns `false` and says nothing. What the user sees is "the install button does nothing", so they keep clicking. Two layers of fix: `core/pwa.ts` gains `onStandaloneChange()`, funnelling the `display-mode` `change` event and `appinstalled` into one subscription (miss the latter and Safari's "Add to Home Screen" never retires the button, because it does not change the current tab's display mode), and `PwaPrompt.tsx` holds `installed` as subscribed state. Auditing that path turned up a second defect of the same shape: after the user cancels the install panel the event is already consumed, but the UI's `available` stays `true`, leaving a button whose every click quietly returns `false`. The fix routes all three transition paths (prompt received / prompt consumed / installed from the menu) through one broadcast, `emitInstall()` — and the one that got missed was exactly "prompt consumed". Six probe checks: the button appears when installable, disappears on entering standalone, comes back in browser mode, disappears after `appinstalled`, and disappears after a cancel. `Emulation.setEmulatedMedia` does not affect the `display-mode` feature (measured: `matches` stays `false` and no `change` event fires), so the probe installs a `matchMedia` shim before page scripts that takes over only that query — the logic under test is still the app's own subscription. Statically, part eighteen of `verify:copy` adds four rings: the subscription exists with both sources inside the same function, the button really subscribes, the installable state has exactly one broadcast point, and consuming the prompt must broadcast. None of them pass on mere presence — the first two versions were full-file regexes that got fooled by a second same-named call inside `watchInstallPrompt` (removing the real one stayed green), so they now brace-match the function body and match only inside it; only then did all four reverse probes turn red.

`verify:theme` launches headless Chrome and reads real computed styles to check the chroma of every non-semantic token (confirming no hue crept in), the accent direction (must be light in dark mode, dark in light mode), and a full foreground × background contrast matrix (80 pairs, including the terminal palette, accent-on-fill inversion, control border and switch at the 3:1 threshold). Passing `-- --markdown` also prints two ready-to-paste measurement tables generated from the same run, so recolouring means re-running the script rather than transcribing by hand. It used to say "not wired into CI — it needs a Chrome environment", and that reason was never verified: the next script, `verify:layout`, also launches headless Chrome and runs fine on `ubuntu-latest`. The real cause sat on line 83 of the script — the Chrome path was hard-coded to the macOS `/Applications/Google Chrome.app/...`, ignoring both `CHROME_PATH` and any Linux candidate, so it could not even start there. "Not suited for CI" was a plausible-sounding conclusion hiding a fixable defect: with the candidate list aligned to the other six scripts, it now runs in CI.

`verify:layout` also launches headless Chrome, but measures geometry: **eight viewports** (375×812 phone portrait, 768×1024 tablet portrait, 1024×768 tablet landscape, 1440×900 desktop, 812×375 phone landscape, 768×500 tablet short window, 1024×600 desktop short window, 1440×420 desktop extra-short) × every module × five states (collapsed, expanded, connection-steps modal, preferences modal, drawer), checking horizontal overflow, elements past the viewport, content clipped by `overflow-x:hidden`, elements whose centre point is covered by another layer, and nav items squashed below their declared height. Whether a device is finger-operated is decided by the page's own `matchMedia('(pointer: coarse)')`, not by viewport width — the previous version keyed on "width ≤ 768", so an 812×375 phone in landscape skipped the touch checks entirely, and that was the worst case of all (nine nav items at 24px, titlebar buttons at 26px). Before measuring, it asserts that touch emulation actually took effect (`(pointer: coarse)` must become true after `Emulation.setTouchEmulationEnabled`) and aborts otherwise, so no conclusion is drawn from a combination that does not exist. The coverage check first excludes elements scrolled out of their own scroll container, otherwise every short viewport would report a false hit on the footer button next to a scrolled list. The overflow baseline is the nearest clipping ancestor's right edge rather than the viewport — once the sidebar takes 236px on the left, comparing against the viewport misses the slice that has already been clipped. One more check covers the "fine but invisible" case: at 812×375, 768×500 and 1440×420 the nine sections do not fit in the sidebar, the container scrolls, and macOS hides scrollbars by default — nothing on screen tells the user the last two sections exist. This check asserts three rings: a hint must be attached when the content overflows, it must retire once scrolled to the bottom (a hint that never retires teaches people to keep scrolling), and `mask-image` must actually apply (attaching `data-more` without the style leaves the arrow present but the fade missing). It does not guess at timing: it assigns `scrollTop` directly, waits two frames, then reads `data-more`; whether the fade applies is read from computed style rather than declaration text, so "written but not applied" (wrong selector, overridden by a later rule) is caught too. Three reverse probes each turn it red: pinning the hint always on reports "still shown at the bottom" in three viewports; pinning it always off reports "no hint at top, fade not applied"; removing `mask-image` reports "fade not applied" while the arrow remains. It runs in CI, as a post-build step like `verify:docs`.

`verify:confirm` measures the confirm sheet's vertical geometry. The first eight groups walk the behaviour chain (request → sheet → type the word → click → promise settles → Esc → concurrent pre-emption); one group in between covers the **target list's total and folding** (with 30 package names the count stays visible, only 6 rows render, clicking "24 more" puts all 30 in the DOM, both action buttons remain hittable while expanded, Collapse returns to 6 rows, and the expander's hit area is at least 44px), and the ninth is a **viewport-height sweep**: 812×375 phone landscape, 667×320 landscape with a browser toolbar, 568×320 small landscape, 375×300 split-screen window, 768×1024 tablet portrait, and 1440×900 desktop. Each stop asserts the sheet stays inside the viewport, the title is visible and unoccluded, and both buttons answer `elementFromPoint`; the three wide stops also assert the sheet never exceeds 420px. Why height needs its own pass: the 420px cap governs width, while what runs away here is height — the sheet is stacked from a reason, an input and a target list, measured at 341px in phone landscape and 360px in a split-screen window, both taller than the viewport. The symptom is a title pushed off-screen and a Cancel button you cannot reach, leaving refresh as the only exit. The fix splits in two: `.confirm-overlay` gains `overflow-y:auto` and the sheet centres via `margin:auto` (`align-items:center` splits the excess height across both ends when content overflows, so the upward overflow can never be scrolled to), and the detail cap moves from a fixed 96px to `min(240px, 22vh)`. Four reverse probes each turn the suite red: reverting to `align-items` centring, deleting the sheet's `max-height`, deleting the body's `overflow-y`, and deleting the 420px cap. Why the target list gets its own group: `detail` used to be one blob built by `names.join('、')`, so the sheet received 529 characters and nothing else — it could not count how many targets there were, nor say how many were still hidden. Measured with 30 package names: 72% visible at 375×812, 42% at 812×375, 100% only at 1440×900, and no total shown anywhere in any of the three. That asks people to confirm "uninstall these thirty" from the first half of the list. The fix makes the list an array: `detail` accepts `string` (one free-text sentence) or `readonly string[]` (a target list), folding is computed by the pure function `foldTargets()`, the count sits outside the scroll box (inside it, the count scrolls away exactly when it is most needed), and the exit is an "N more" button carrying `aria-expanded`.

`verify:copy` guards one rule: every failure message must be useful. It has twenty-five parts. One of them executes `src/core/error-copy.ts` for real and asserts, over 17 authentic strings across four modes (not connected / empty result / command failed / device disconnected), that a cause is present, the next step is an action, no filler phrase like "operation failed" or "unknown error" appears, and the raw device text is retained. The other half scans the source for two ways of bypassing the translation layer: dumping an exception straight into `<p>{error}</p>`, and hand-writing `instanceof Error ? x.message : String(x)` in a dozen places. The latter is harmless on its own, but scattered everywhere it means nobody owns the "turn this into a next step" part. A third part guards whether the messages can reach the screen at all: it counts every `toast(` call site, then confirms that a component subscribes to the `toasts` signal, that `App.tsx` actually renders it, and that the emergency-reset early-`return` branch carries it too — a message with no renderer is a message that was never written. A fourth part mirrors the third for transfer progress: it counts real `reportProgress(` and `progressSink` call sites, confirms a component subscribes via `useSignal(progress)` and is rendered by `App.tsx`, and additionally asserts that per-chunk progress never goes back into terminal text — transfers call back once per 64 KB block, roughly 1600 times for a 100 MB package, and the 80 ms merge window in `pushOutput` would fold them all into a single DOM text node tens of thousands of pixels wide. A fifth part guards the step before all of them — **what the user sees when rendering itself blows up**. Preact rethrows render-time errors upward, and with no boundary in the tree it unmounts the whole subtree; measured with a single bad field, the main area dropped to nothing but the connect strip and switching modules did not recover it. So this part asserts four rings: the boundary implements both hooks (`getDerivedStateFromError` + `componentDidCatch`) and ships a retry plus a reset key, the module view is really wrapped, the shell's `<App />` render is wrapped too, and both `unhandledrejection` and `error` are listened for. A sixth part guards that **the same action gets the same gate no matter which entry point it comes from**: `gateFor()` is the only place the threshold is decided, `runMutation()` must really `await askConfirm()` and wrap execution in `audited()`, and every action in the spec table whose name contains uninstall / clearData must be recorded as risk 3. It also scans the view layer against a **read-only allowlist** — any service call outside that list counts as bypassing the governance layer. An allowlist rather than a banned-verb list, because a newly added mutating method then defaults to "not callable from a view"; one omission would otherwise open a path with no confirmation and no record. A seventh part guards whether the outcome can be stated at all once the user has confirmed: a partially failed batch used to report "3 succeeded, 2 failed" plus "per-item reasons in the log below", while nothing was below — the failure reasons sat in `BatchResult.message` and the view threw the array away after counting successes. So this part asserts the report is derived from the result array by `buildBatchReport()` (summary to the toast, each failure to the terminal), and reverse-checks that no `reportBatch()` call site passes `.length` as its evidence. A shape ban backs it up: whenever "see below" appears it must be followed by a real region name in quotes, otherwise the message points the user at something that does not exist. The same part also guards the step after stating it — **it has to be visible**: `indexOutcomes()` folds the result array into a row-to-mark map, and both batch views (app list, vendor list) must consume it and put `data-outcome` on the row. Reporting without marking leaves the user scrolling a 300-row list with nothing but package names in the terminal. An eighth part guards the step before any of that: **the batch has to stop before it can report anything**. When a cable is pulled, `batch()`'s for-loop used to have no interruption check at all — the command in flight failed, the catch recorded it as one failure, and the loop went straight on to the next one, sending the remaining seven down a dead USB link where each waited out its timeout. This part asserts five rings: the connection teardown really calls `abort()` (and must do so **before** `services` is cleared, otherwise that ShellContext can never be triggered again), the batch loop checks `aborted`, the in-flight per-item call is wrapped in `raceAbort()` (the cable is gone — who was going to settle the underlying `spawn()` promise?), **`shell()` races the signal itself** (one choke point covering all 76 command call sites in the services layer — single freeze, resolution change and file transfer all go through it, so guarding only the two batch paths is not enough), and the remaining items are marked `skipped` with the report layer actually filtering on it instead of folding them into "failed". The fourth ring also bans the shape that looks like work but is not: calling `raceAbort()` with an empty signal. A ninth part guards the other cancel source — **the user pressing "Abort"**. Unplugging is connection-level (one `abort()` retires the whole session, irreversibly); pressing abort only means this run should stop, and using the connection-level call would make every later operation fail instantly. So the card goes through `ShellContext.runScoped()`, which registers an operation-level scope whose signal every command issued inside it composes, unregistering at the end. This part asserts four things: `runScoped` exists, the signal really reaches `#composeSignal` (registering without wiring is the classic false pass), the card actually wraps execution with it, and the card never calls `shell.abort()`. Why not just have all 26 tools pass a signal down — measured, only 2 do, the other 24 are `run({ input })` calling the services layer directly, and patching them one by one loses one every time a tool is added. No browser needed; it runs in CI. A tenth part guards whether the overlay actually covers anything: all three overlays declare `aria-modal="true"`, but measured behaviour was not modal at all — with the preferences panel open the very first Tab landed on a background titlebar button, and after the ten controls inside the panel it walked straight down the sidebar; the confirm sheet escaped on the second Tab; closing the panel left focus on the sidebar's "Connect device" button, so adjusting another preference meant tabbing from the top of the page. So this part asserts four rings: the trap intercepts Tab's default action (listening without `preventDefault` looks like it holds but the browser still moves on), focus returns to whatever was focused before opening, all three overlays really mount the hook with a `ref` on their container, and the hook's dependency list includes `active` — the confirm sheet stays mounted and renders `null` without a request, so with only `ref` in the deps the effect bails out while the container does not exist yet and never re-runs. That last ring bit this very round: `verify:focus` was green for the panel while the hook had not taken effect, and only splitting the two overlays apart in the probe exposed it. No browser needed; it runs in CI, while real keypress behaviour lives in `verify:focus`. An eleventh part guards a **blind spot in the checker itself**: the previous nine parts all ask "what does the message say" and "does it reach the screen", while the audit log's clear button used `window.confirm` — neither a service call nor a device change, so the read-only allowlist in part six never saw it and every round stayed green. The problems are concrete: the dialog is unstyled (a system-white box over a dark theme), it leaves no room for a typed confirmation word (one stray click wipes the entire trail), and it **blocks the page's execution context** — this round's own probe hung for three minutes on it, and automation and screen readers are equally stuck. So this part bans `window.alert/confirm/prompt` across the UI layer, requires clearing to go through `askConfirm()` and `gateFor(risk 3)`, and requires `auditLog.clear()` to carry a self-describing note: a silently erased log looks exactly like a log that never recorded anything, and traceability is the only reason this page exists. Two reverse probes each turn it red: restoring `window.confirm` gets named by line number, and deleting the confirmation gate while keeping the in-app sheet trips the second check. A final part guards **the threshold being written wrong**, which is harder to spot than a missing style. The 44px hit area sat entirely inside `@media (max-width: 768px)`, so an 812×375 phone in landscape — width 812, greater than 768 — satisfied none of it: nine nav items at 24px, titlebar buttons at 26px, nothing reliably tappable. The four-width audit at 900px height was green because height never came under pressure, and a wrong threshold makes every green light after it meaningless. So this part locates the media query block containing `min-height: 44px` in `components.css` and re-reads its `@media` head for `(pointer: coarse)` (checking the whole file for the phrase is not enough — one stray mention elsewhere would fool it); it also requires `.nav-item` in `layout.css` to declare `flex-shrink: 0`, because as a flex child `height: 34px` cannot hold against shrinking: measured at 29px in a 1440×420 window and 25px at 1440×380, with the Chinese label clipped half a line top and bottom. It breaks neither the 44px rule (not applied to mice), nor overflow, nor coverage — so it lands in neither P0 nor P1 and needs its own check. Two reverse probes turn each one red by name: reverting the media query to width-only, and deleting `flex-shrink`. One more part guards whether the target list can state its own total: when `detail` only accepted a `string`, batch actions had no choice but `names.join('、')`, and the total was lost in the concatenation. So this part checks three layers — the type layer requires `detail` to accept an array and requires `foldTargets()` to exist; the data layer requires all three batch actions to pass arrays and forbids `join`; the presentation layer requires the count to sit in `.confirm-sheet__targets-head` rather than inside `.confirm-sheet__detail` (it renders either way, but inside the scroll box it scrolls away), and requires the "N more" button to carry `aria-expanded` and to be included in the 44px touch rule. Three reverse probes turn it red: restoring one `join('、')`, moving the count inside the scroll box, and dropping the expander from the 44px rule (which reports "26px measured: visible and clickable, but a thumb on a phone lands beside it"). One more part guards that **the same mark is filterable in both places**: the app list got row marks plus an "only unsuccessful" toggle, while the vendor view only got the colouring — a "clear" button with no filter, so the same mark was filterable in one view and merely scrollable in the other; 37 items across four groups meant scrolling all four to find five failures. Four rings: the predicate lives in one place (`markPredicate()`; neither view may write `marks.has()` itself), the bar is a shared `MarksBar` component (neither view may inline `apps__marks-bar`), both views really pass `onToggle` (the component supporting it does not mean the user can reach it), and an empty vendor filter gets its own empty state pointing back at the toggle. Measured at 375px: with all three segments on one line the note had only 122px and wrapped to three lines; giving it a full row on narrow screens yields 309px. The last part guards the Node-side output exits: `webroit tools | head -3` is one of the most common invocations, head closes the read end once it has enough, and the next write raises `EPIPE`; with no `error` listener the process exits with a stack and code 1, so the user sees a baffling error for a call that fully succeeded. Four rings: both streams in `stdio.ts` carry an `error` listener (fixing stdout alone still dies when the client does not read the log — that is the half-dead shape that produced 0 bytes on stdout), `writeStream()` checks the flag first and drops silently, both entry points install the guard before any output, and the protocol layer's `send()` goes through `writeStream` rather than writing directly — with a repo-wide scan of `src/node/` forbidding any remaining `process.stdout.write` / `process.stderr.write`. Why the scan instead of just checking the protocol layer: while fixing this round, the transfer progress bar in `runtime.ts` still wrote directly, once per 64 KB, roughly 1600 times for a 100 MB package — the first write crashes when the client is not reading stderr. There are several exits and guarding one is not enough. Two reverse probes each turn it red: changing `writeStream`'s leading `if (broken[which])` to `if (false)` reports "will retrigger EPIPE", and reverting the progress bar in `runtime.ts` names `src/node/runtime.ts`. One more part guards **whether a broadcast hands out a copy or the live array**: `SnapshotStore` holds one array internally and notifies every subscriber after each change. If the notification passes that array itself, subscribers receive the same reference twice, and the render layer's `Object.is` comparison concludes "unchanged" — the data grows while the list stays put, with types, lint and a naive test suite all green. The subtler half is the reference a subscriber keeps around: one `push` or one `length = 0` on it mutates the store's own state — bypassing `record()`, never persisted, never bumping `seq`, so the rollback order silently lands on the wrong value (change the DPI three times and rollback restores the middle one). The same trap was fixed once in `AuditLog#emit`, but only with a hand-written test asserting "two consecutive callbacks are not the same reference"; no script enforced it, so a new subscriber is unguarded unless its author happens to think about identity. This part therefore checks three rings: `#emit` hands out a copy and never `listener(this.#entries)`, `record()` spreads into a new array and assigns it back (no in-place `push`/`splice`), and `subscribe()`'s first frame hands out a copy too — the first frame is a separate entry point, so fixing only the first two leaves the mount-time reference live.  Each ring turns red on its own. The twenty-second part guards **state that must not live inside a view**: `ModuleView` swaps components with a `switch`, so leaving a partition unmounts the whole subtree and every `useState` inside it resets. The "which rows failed last batch" marks and the "only unsuccessful" toggle both lived exactly there, in `AppsView` / `VendorView` — so the most natural route through this tool (app manager → vendor bloat → app manager) came back to a clean list: marks gone, toggle gone, and the toast had already vanished five seconds earlier, leaving the user to reconstruct from memory which apps that batch touched. This is not the same defect as T-021 ("one side did it, the other forgot"): there, patching the missing side was enough; here both sides did it and neither survives a navigation, so the fix moves the state out of the view (`ui/state/marks.ts`, one entry per `apps` / `vendor` — package names and component names share a namespace, so a single shared map would leak vendor marks into the app list). Four rings: the store exists and keeps one entry per partition, neither view holds a local `useState<Map<string, RowMark>>`, both views read from the store and do not hand-roll "toggle && has marks", and `applyOutcomes()` replaces the map instead of mutating it in place. Four reverse probes each turn one red: reverting either view to a local `useState`, inlining `isFiltering()` as `onlyMarked && marks.size > 0`, deleting the vendor store, and mutating the map before replacing it. A twenty-third part guards **the same root problem resurfacing in another partition**: in the terminal view the output log, working directory and command history were three `useState`s, and `ModuleView` unmounts the whole subtree whenever it swaps components — leave the partition and all three reset. Measured in a real 375px browser: run two commands, `cd /data`, switch to the app manager and come back — output drops from 4 lines to 1, the path goes from `/data` back to `/sdcard`, and ↑ recalls nothing. Same root as T-039 but a different branch: marks follow "the last batch" and can be pruned when the list is re-read, while the session follows **this connection** and must be cleared whole on disconnect — carrying the previous device's `cwd` into the next one makes every command prefix `cd <old path>`, a directory that usually does not exist, so commands run silently in `/`. Four rings: the store holds all three, the view holds none of them, the view really reads and writes through the store, and the reset lives in `resetConnection()` rather than in a view — at disconnect time the terminal view is often not mounted at all, so no component is running to do it. Four reverse probes each turn it red: reverting to a local `useState`, deleting the reset from `resetConnection()`, dropping one field from the store, and replacing `pushHistory` with a local no-op.

### 7.3b CLI and MCP Server

Two entry points beyond the web page, sharing the same business code (rationale in 4.8).

```bash
npm run build:cli      # bundles bin/webroit and bin/webroit-mcp, regenerates the Skill parameter docs
```

Artifacts land in `bin/`, which is not version-controlled (a binary diff on every code change is noise).

**CLI**

```bash
webroit devices                                  # list devices visible to the local adb
webroit tools --verbose                          # the 34 features and their parameters
webroit run display.read --json                  # execute, with --json for scripts
webroit run apps.control --package=com.x --action=freeze --allow-dangerous
webroit shell "dumpsys battery"                  # escape hatch: run any adb shell command
```

Global options: `--serial=<serial>` (required when several devices are online), `--out=<dir>` (where screenshots, pulled files and exported APKs go), `--json`, `--verbose`, `--allow-dangerous`.

Exit codes are fixed, so scripts and agents can branch on them:

| Code | Meaning | Typical cause |
|---|---|---|
| 0 | success | — |
| 1 | execution failed | device disconnected, command errored |
| 2 | usage error | missing argument, out-of-range value, unknown tool, unauthorised high-risk call |

**MCP Server**

stdio transport; register it with any MCP client:

```json
{
  "mcpServers": {
    "webroit": {
      "command": "node",
      "args": ["/path/to/Webroit/bin/webroit-mcp"]
    }
  }
}
```

Tool names follow `webroit_<module>_<action>` (dots get truncated by some clients, hence underscores); the original ID is kept in the description. `webroit_devices` lists devices. The `WEBROIT_SERIAL` environment variable picks a target device, `WEBROIT_OUT_DIR` sets the artifact directory.

**Risk gating without a UI**: tools at risk level 2 or above get an extra `allowDangerous` field in their inputSchema, defaulting to `false`; without it the call is refused. This is the same predicate that backs the web confirmation dialog.

**What it cannot do**: both the CLI and the MCP server depend on the local adb and cannot reuse the browser's WebUSB channel (WebUSB exists only in browsers). The prerequisite is therefore platform-tools installed and a device visible to `adb devices`.

### 7.4 Deploying to Static Hosting

`dist/` is a purely static directory, `base` is set to a relative path (`./`), so it can be served from a domain root or any subdirectory.

**GitHub Pages automatic deployment is configured**, live at <https://ntars.github.io/Webroit/>

The workflow file is `.github/workflows/deploy.yml`, behaving as follows:

| Aspect | Content |
|---|---|
| Trigger | Push to the `main` branch, or manual dispatch from the Actions page |
| Permissions | `contents: read` / `pages: write` / `id-token: write`; no long-lived secrets |
| Concurrency | One deployment at a time, `cancel-in-progress: false` to avoid leaving a half-finished site |
| Steps | Checkout → Node 22 → `npm ci` → type check → unit tests → ESLint → build CLI → CLI smoke → build → **22 checks** → now **34 checks** (all 34 scripts wired) → upload → deploy |
| Checks | `verify:docs` / `verify:layout` / `verify:copy` / `verify:theme` / `verify:confirm` / `verify:batch` / `verify:cancel` / `verify:focus` / `verify:audit` / `verify:ci` / `verify:hydrate` / `verify:term` / `verify:offline` / `verify:entrypoints` / `verify:temp` / `verify:unload` / `verify:install` / `verify:split` / `verify:marks` / `verify:session` / `verify:route` / `verify:toggle` — **all 33 wired into CI**, every one after `build`. Eleven of them are section probes (`probe-apps` / `probe-battery` / `probe-device` / `probe-diagnostics` / `probe-display` / `probe-fastboot` / `probe-files` / `probe-monitor` / `probe-network` / `probe-system` / `probe-vendor`, 112 checks in total): each launches a real browser and verifies, section by section, that the tools in the registry actually render as cards, that they expand, and that risk:3 actions demand the typed confirmation word. Their connect section is shared in `scripts/lib/partition-probe.mjs`. All eleven had never run since `30b90fe` — see 15.3 item 7 |

Of those 33, only seven of the first fourteen were actually wired into the pipeline; the other six (palette, confirm sheet, batch marks, cancellation sources, focus trapping, audit log) had never been in it since the day they were written. Wiring them in went together with `verify:ci`, which guards the wiring itself — a new script that nobody remembers to connect is a gap no behavioural assertion can find, only counting can.

On first use, set Source to **GitHub Actions** under repository Settings → Pages. On other platforms (Netlify, Vercel, Cloudflare Pages), fill in the build command `npm run build` and the output directory `dist`.

**HTTPS is mandatory**. On an HTTP site (other than localhost) `navigator.usb` is unavailable, and the page shows an explicit message rather than failing silently.

### 7.5 Status of the Single-File Offline Build

Early planning listed `npm run build:aio` (producing a single HTML file with all dependencies inlined, for carrying on a USB stick). That script is **not implemented**; the command does not exist in `package.json`.

For offline use today, the practical route is to install the deployed app as a desktop application through the PWA: the Service Worker caches the interface shell, so the page still opens without network. Because of the `file://` protocol restriction, double-clicking a local HTML file cannot use WebUSB — a limitation that cannot be worked around.

---

### 7.6 Wireless Connection (Optional)

WebUSB requires a physical connection. For wireless debugging you must deploy your own WebSocket relay (this project hosts none):

```bash
# On a computer already connected to the device
adb tcpip 5555
# Expose port 5555 as ws:// with WebSockify or another ADB-over-WebSocket relay
```

A relay exposed to the public internet hands over control of the device. **Use on trusted local networks only.**

---

## 8. Quick Start

### 8.1 On the Device

1. Settings → About phone → tap "Build number" 7 times to enable Developer options;
2. Settings → System → Developer options → enable "USB debugging";
3. Some vendors (Xiaomi, OPPO, vivo) additionally require "USB debugging (Security settings)";
4. Connect to the computer with a cable that **supports data transfer** (many cables are charge-only).

### 8.2 On the Computer

1. Open the deployed address in Chrome or Edge;
2. Click "Connect device";
3. The browser shows a device picker; select your phone;
4. The phone displays "Allow USB debugging?"; tick "Always allow" and confirm;
5. Once connected, the device profile is collected automatically and the main interface appears.

### 8.3 If It Will Not Connect

Check in this order:

| Symptom | Cause | Handling |
|---|---|---|
| Connect button is grey | The browser does not support WebUSB | Switch to Chrome or Edge; confirm HTTPS or localhost |
| Device list is empty | The system does not recognise the device | Try another cable or port; on Windows check the driver |
| Interface is held by another program | A local `adb.exe` is running | End `adb.exe` on Windows; `adb kill-server` on macOS/Linux |
| No authorisation prompt on the phone | Screen locked, previously denied, or a stale authorisation | Unlock the screen; use "Revoke USB debugging authorizations" in Developer options and retry |
| Commands do not respond after connecting | Cable quality | Replace the cable; the default timeout is 8 seconds and raises an error instead of hanging |

---

## 9. Configuration

The application has no configuration file; all settings live in browser storage.

### 9.1 Storage Locations

All data stays in the local browser; there is no server.

| Data | Storage | Exact key or database | Lifetime |
|---|---|---|---|
| ADB RSA private key | IndexedDB | The `Tango` database managed by `@yume-chan/adb-credential-web` | Persistent; manual removal required |
| Interface preferences | localStorage | `webroit:preferences` | Persistent |
| Operation log (audit) | IndexedDB | `webroit` | Persistent, capped at 500 entries, exportable; clearing needs the typed word and leaves a self-describing entry |
| Settings snapshots | IndexedDB | `webroit-snapshots` | Current session only; the previous session's leftovers are cleared on reload |
| Command history | Memory | — | Follows the current connection: survives a partition switch, cleared on disconnect or tab close |
| Service Worker cache | Cache Storage | `webroit-shell-*` / `webroit-assets-*` | Old caches are discarded wholesale on version update |

Audit and snapshots use two separate databases rather than two stores in one: their schemas evolve at different rates, and merging them invites problems such as "upgrading the audit schema wipes the snapshots".

### 9.2 Adjustable Parameters

The **gear button** in the top-right corner of the title bar opens the Preferences panel. Six preferences take effect and persist immediately — there is no Save button, because each one is visible the moment it changes (font size, theme, sidebar width), and an extra confirmation step only makes people doubt whether it stuck. The rest are constants in code.

| Item | Default | Range | Notes |
|---|---|---|---|
| Theme | Follow system | Dark / light / follow system | In `auto`, `prefers-color-scheme` is observed and applied live |
| Terminal font size | 13 px | 10–24 px | Out-of-range values fall back to 13 rather than writing dirty data |
| Show command echo | On | On / off | When off, only results are shown; the `info` channel remains |
| High-risk second confirmation | On | On / off | Turning it off removes the dialog at risk level 2; level 3 is unaffected |
| Low battery warning threshold | 20% | 1–100% | Warned on the overview page when below the threshold and not charging |
| Last used section | Device overview | Any section | Returns to the same place after a reload |
| Sidebar collapsed | No | Yes / no | — |

The following are code constants with no UI toggle: command ring buffer 200 entries (used by the audit to slice windows by sequence number), terminal display cap 2000 lines (`pushOutput` drops the oldest beyond it), audit record cap 500 entries, and command timeouts which must be passed explicitly at each call site (no call site currently sets one, relying on the ADB layer's own connection timeout).

### 9.3 Reset

"Restore defaults" at the bottom of the Preferences panel clears only the six preferences and puts the theme back to "follow system". It does **not** touch settings snapshots, audit records, or the ADB key — those are records of what actually happened, and should not vanish because someone put the interface back the way it was.

There is no "clear all data" button in the interface. For a complete reset, delete the `webroit`, `webroit-snapshots`, and `Tango` databases in the Application panel of the browser developer tools, along with the `webroit:preferences` key in localStorage. Afterwards you must re-authorise the device and reconfigure preferences.

---

## 10. API and Module Reference

This project targets end users and exposes no HTTP API. The internal module contracts follow.

### 10.1 Tool — a Tool Registry Entry

```ts
interface Tool {
  id: string;                       // Globally unique, e.g. "system.fontScale"
  module: ModuleId;                 // device | apps | display | files | system | battery | vendor
  title: string;
  description: string;
  risk: RiskLevel;                  // 0 read-only / 1 reversible / 2 needs confirmation / 3 high risk
  params: ParamSchema[];            // Drives the UI form; the UI knows nothing about specific tools
  vendor?: VendorId;                // Required only for vendor-zone tools
  available(capabilities: DeviceCapabilities): boolean | string;
  run(context: ToolContext): Promise<ToolResult>;
}
```

`available()` returns `true` when the tool is usable, or a **string** when it is not, with that string shown directly to the user as the reason. This is the foundation of the "state why it cannot be used" behaviour.

### 10.2 ToolContext — the Execution Context

```ts
interface ToolContext {
  shell: ShellContext;                 // Command execution facade
  capabilities: DeviceCapabilities;    // Capability profile probed at connection time
  input: Record<string, unknown>;      // Values the user entered in the form
  signal?: AbortSignal;
}
```

A tool **does not hold** a session and does not call `@yume-chan/adb` directly; it only issues commands through `shell`. This constraint lets tool implementations be tested completely in a mock environment.

### 10.3 ShellContext — the Command Execution Facade

```ts
class ShellContext {
  shell(command: string, options?: ShellOptions): Promise<ShellResult>;
  text(command: string, options?: ShellOptions): Promise<string>;   // stdout, trimmed
  mutation(command: string, options?: ShellOptions): Promise<ShellResult>;
  commandMark(): number;                    // Current command sequence watermark
  commandsSince(mark: number): string[];    // Commands beyond the watermark, for the audit
  cancelAll(): void;
}
```

`shell()` reads stdout and stderr in parallel internally. Serial reading deadlocks once the stderr buffer fills — a genuine ADB-over-USB pitfall where the command appears to hang while the CPU is idle.

### 10.4 DeviceSession and the Capability Profile

```ts
interface DeviceCapabilities {
  sdk: number;                  // API level
  release: string;              // Android version, e.g. "14"
  brand: string;                // Vendor, lowercase
  model: string;
  props: Record<string, string>;  // Full getprop

  // Results of the 9 read-only probes
  canWriteSecureSettings: boolean;
  canUseDumpsys: boolean;
  canUseWmSize: boolean;
  canUseWmDensity: boolean;
  canUseSettings: boolean;
  canUsePm: boolean;
  canUseCmdPackage: boolean;
  canUseScreenshot: boolean;
  canUseInput: boolean;
  canUseMonkey: boolean;
  canUseSync: boolean;

  // Not a probe: fastboot is a different USB mode, unreachable from an adb session.
  // The value is a proxy (the device exposes a bootloader property); the uncertainty
  // is documented on the field itself
  canUseFastboot: boolean;

  vendorNote: string | null;     // Extra switch hints for known ROMs
}
```

`canWriteSecureSettings` cannot be verified with read-only commands; its value is inferred from the Android version and known vendor policies. When a real write fails, the tool layer provides a fallback message rather than pretending the probe was accurate.

### 10.5 Layer Boundaries

| Layer | Directory | May | May not |
|---|---|---|---|
| UI | `src/ui/` | Render, interact, validate forms, call tools | Import `@yume-chan/adb` directly |
| Tools | `src/tools/` | Declare parameters, compose service calls, determine availability | Hold sessions, read the DOM |
| Services | `src/services/` | Compose commands, parse output, apply business rules | Touch the DOM |
| Session | `src/core/session/` | Connection lifecycle, capability probing, vendor detection | Business logic |
| Transport | `src/core/transport/` | Handshake, device enumeration, command exchange | Command semantics |

The practical purpose of layering is to make device operations testable: `services` and `tools` depend only on the `ShellContext` interface, so complete logic assertions can run without real hardware.

### 10.6 Minimal Change Surface for a New Tool

1. Add a method in `src/services/` (skip if an existing service covers it).
2. Add a `Tool` object to the array in the matching file under `src/tools/defs/` (for a new section, create a file and spread it into `BUILTIN_TOOLS` in `builtin.ts`).
3. If it belongs to a new section, add an entry to `MODULES` in `registry.ts` and extend `ModuleId`.

`ModuleView`, `ToolCard`, the sidebar, terminal output, and the audit record **all require no changes**. All 26 tools in v0.1 are driven by this one mechanism.

### 10.7 Status of the Plugin System

The plugin interface (`PluginHost`, third-party ES module loading, permission declaration) is **not implemented**; the `src/plugins/` directory does not exist. Extending functionality today requires editing `builtin.ts` and rebuilding.

The reason is not technical difficulty but an unresolved security boundary: a plugin can execute arbitrary ADB commands, and ADB commands can flash partitions. Until there are definite answers to "how does a plugin declare permissions, how does the user confirm, and how is a problem traced", this path stays closed.

---

## 11. Repository Layout

The following is the actual v0.1 structure, matching the repository contents. Items marked "planned" do not exist yet.

```text
Webroit/
├── index.html                      # Application entry HTML with PWA metadata and a noscript notice
├── dev-preview.html                # Interface preview entry for use without a device
├── package.json                    # Dependencies and scripts; build chains tsc → vite → SW injection
├── tsconfig.json                   # strict mode, @/* path alias
├── vite.config.ts                  # base is relative, suitable for subdirectory deployment
├── .github/workflows/deploy.yml    # Build and publish to Pages on push to main (45 steps)
├── bin/                            # build:cli output, not committed (webroit / webroit-mcp)
├── public/                         # Copied into dist verbatim, not bundled
│   ├── manifest.webmanifest        # PWA manifest: standalone window, shortcuts, icons
│   ├── sw.js                       # Service Worker source; version and precache list injected at build time
│   └── icons/                      # 192 / 512 / maskable / apple-touch
├── scripts/                        # 33 verification scripts + 3 build scripts (see 7.3)
│   ├── build-sw.mjs                # Rewrites dist/sw.js from the artifact fingerprint; emits dist/version.json
│   ├── build-cli.mjs               # Bundles the two bin/ entrypoints and regenerates the Skill tool table
│   ├── gen-skill-docs.mjs          # Generates the Skill parameter table from the tool catalog
│   ├── lib/                        # Shared implementations (not counted among the 33)
│   │   ├── contrast.mjs            # Contrast computation and the colour-pair matrix (used by verify-theme)
│   │   └── partition-probe.mjs     # CDP connect section shared by the 11 section probes
│   ├── verify-*.mjs                # 12 gates: doc numbers, layouts, palette, copy, offline, entrypoints,
│   │                               #   bundle budget, CI wiring, temp directories…
│   └── probe-*.mjs                 # 21 browser probes: confirm sheet, batch marks, cancel, focus trap,
│                                   #   terminal, routing, theme toggle, unload, 11 sections…
├── src/
│   ├── main.tsx                    # Entry: theme → register tools → bind services → register PWA → mount
│   ├── dev-preview.tsx             # Mock service implementations for the preview
│   ├── core/                       # UI-independent foundation, testable in isolation
│   │   ├── transport/driver.ts     # WebUSB ↔ ADB session; the only file touching @yume-chan
│   │   ├── session/device-session.ts  # Capability probing, vendor detection, session lifecycle
│   │   ├── shell.ts                # Command execution: timeouts, concurrent streams, channels, ring buffer
│   │   ├── snapshot.ts             # Snapshot storage; monotonic sequence guarantees correct reversal
│   │   ├── snapshot-indexeddb.ts   # IndexedDB persistence for snapshots
│   │   ├── audit.ts                # Operation log in a separate database to avoid version conflicts
│   │   ├── storage.ts              # Preference persistence; invalid values fall back to defaults
│   │   ├── diagnostics.ts          # Diagnostic information collection
│   │   ├── error-copy.ts           # Exception → "cause + next step" copy table
│   │   ├── preview.ts              # Preview profile: the source of availability before connecting
│   │   ├── pwa.ts                  # Service Worker registration, update prompt, install guidance
│   │   └── utils.ts                # Pure helpers: escaping, formatting, byte units
│   ├── services/                   # Domain services, one file per section (index.ts aggregates)
│   ├── tools/
│   │   ├── registry.ts             # Tool types, registry, filtering by capability and vendor
│   │   ├── builtin.ts              # Aggregation entry: 13 sections assembled into BUILTIN_TOOLS (61 tools)
│   │   ├── catalog.ts              # Catalog figures: total / generic / perDevice / vendors
│   │   ├── host.ts                 # Host injection: service resolver and artifact sink
│   │   ├── input.ts                # Input coercion: str / num / bool / packageList
│   │   └── defs/                   # Per-section tool definitions, one file each
│   │       ├── device.ts           # Device overview (3 tools: info / reboot / serial)
│   │       ├── apps.ts             # App management (7 tools)
│   │       ├── display.ts          # Display and input (5 tools)
│   │       ├── files.ts            # Files (4 tools)
│   │       ├── system.ts           # System (7 tools)
│   │       ├── battery.ts          # Battery (2 tools)
│   │       ├── diagnostics.ts      # Diagnostics (3 tools)
│   │       ├── monitor.ts          # Monitoring (2 tools)
│   │       ├── network.ts          # Network (6 tools)
│   │       ├── vendor.ts           # Vendor zone (5 vendors × 2, template-generated)
│   │       ├── fastboot.ts         # Fastboot section (8 tools)
│   │       ├── terminal.ts         # Terminal (2 tools, viewOnly)
│   │       └── audit.ts            # Operation log (2 tools, viewOnly)
│   ├── node/                       # CLI and MCP server, using local adb rather than WebUSB
│   │   ├── cli.ts                  # `webroit` command entry: argument parsing, human-readable output
│   │   ├── runtime.ts              # Tool runtime: parameter coercion, risk gating, artifact saving
│   │   ├── adb-driver.ts           # Driver implementation over local adb
│   │   ├── stdio.ts                # stdout/stderr write guard: EPIPE records a flag, never throws
│   │   ├── mcp.ts                  # MCP server startup and shutdown (stdio JSON-RPC)
│   │   └── mcp/                    # Four role-specific MCP layers
│   └── ui/
│       ├── App.tsx                 # Shell: sidebar + main area + terminal; emergency route dispatch
│       ├── routing/                # Route ownership and emergency exit (single source of URL semantics)
│       ├── state/                  # Signals, global actions, connection path, confirm gate, batch marks
│       ├── hooks/                  # Connect, load-per-device, focus trap, scroll hint, unsaved guard
│       ├── components/             # ToolCard, Terminal, ErrorBoundary, PwaPrompt, ProgressStrip, and others
│       ├── views/                  # Section pages
│       └── theme/                  # Design tokens and five stylesheets
├── docs/                           # 13 design-time documents + the device check ledger + an index
├── skill/webroit/                  # Skill package for external agents: SKILL.md + generated tool table
├── NOTICE                          # Third-party component disclosure
├── LICENSE                         # Apache-2.0 full text (GitHub detects the license from this)
├── LICENSE-MIT                     # MIT full text
├── LICENSING.md                    # Layer routing table (human-readable)
├── README.md
└── README_EN.md
```

Planned but not yet created: `src/plugins/` (plugin host), `src/ui/i18n/` (language packs), `public/scrcpy-server` (screen mirroring not implemented).

Unit tests live next to the code they cover (`src/core/utils.test.ts` and so on) rather than in a separate `tests/` directory: when the code under test changes, its tests are right there, which is easier to maintain than hunting across directories. End-to-end tests do not exist yet.

---

## 12. Performance

### 12.1 Measured Data

Measurement environment: macOS 15 / Apple Silicon, Node.js 22.22.2, Vite 7.3.8, production build via `npm run build`. Sizes are actual file byte counts; gzip figures come from `gzip -c`.

| Artifact | Raw size | gzip | Notes |
|---|---|---|---|
| `index-*.js` | 208.5 KB | 70.2 KB | Required for first paint: Preact, tool registry, all services and views |
| `index-*.css` | 51.2 KB | 9.1 KB | Five stylesheets merged |
| `adb-*.js` | 71.7 KB | 21.7 KB | ADB transport layer, loaded on connect |
| `index.html` | 2.2 KB | 1.1 KB | Includes PWA metadata |
| Icons total | 202.7 KB | — | 192 / 512 / maskable / apple-touch |
| **First paint total** | **about 262 KB** | **about 80 KB** | JS + CSS + HTML, excluding icons |
| **Full artifact** | **547 KB** | **—** | 13 files in `dist/` |

Build time 0.8 seconds, 226 modules. Type checking via `tsc --noEmit` reports zero errors.

### 12.2 Runtime Overhead

| Item | Measured or configured | Basis |
|---|---|---|
| Command ring buffer | Capped at 200 entries | `#recentCommands` in `shell.ts` trims on overflow |
| Audit record reads | Only the current session prefix | Snapshot and audit rows are filtered by `sessionId`; history does not participate in sorting |
| Snapshot restore ordering | 50 same-millisecond records strictly reversed | The sort key is the monotonic `seq`, never a timestamp |
| Terminal output merging | Consecutive same-channel text merged | Prevents line-by-line rendering from stuttering on long commands |
| Service Worker precache | 12 files | Every build artifact precached (`sw.js` excepted), ADB chunk included |

### 12.3 Tool Bundle Splitting — Evaluated, Not Doing It

The 53 tool definitions live in thirteen files under `src/tools/defs/`, all of them in the first paint bundle. "Only the tool you click needs to run" sounds like a reason to split, but splitting carries three fixed costs per tool: a loading state, a failure state, and the chunk's own import overhead. So measure first. `npm run verify:split` bundles twice with esbuild and produces recomputable numbers (the ADB transport is marked external so it never inflates the denominator):

| Item | gzip | Share of first paint |
|---|---|---|
| First paint bundle (whole `src/main.tsx`) | 69.79 KB | 100% |
| `defs/` total share of first paint gzip | 10.00 KB | **about 14.32%** |
| ├ of which deferrable (all 53 `run()` bodies stubbed) | 3.54 KB | **about 5.07%** |
| └ metadata that cannot be removed (`id` / `params` / `available` / `module`) | 6.46 KB | about 9.26% |

Marginal contribution per file (stubbed alone, others intact; 13 files sum to 9.29 KB): `apps` 2.00% / `display` 1.95% / `system` 1.82% / `network` 1.32% / `fastboot` 1.32% / `files` 1.03% / `diagnostics` 0.82% / `battery` 0.69% / `vendor` 0.67% / `terminal` 0.61% / `device` 0.48% / `audit` 0.31% / `monitor` 0.29%.

Conclusion and reasoning:

1. **Only 3.54 KB is deferrable — 5.07% of first paint**, far below the 10% threshold hard-coded in the script. Saving three-odd KB would cost a loading and failure path on every tool. Not worth it.
2. **The remaining 9.26% cannot be removed.** Sidebar grouping reads `module`, forms are generated from `params`, and greying-out reads `available()` — all needed the moment the list renders. Moving them into lazy chunks would push first paint to after the click. Only `run()` can be deferred, and it is a third of the total.
3. **First paint gzip is 69.8 KB — 17.4% of the 400 KB budget**, plenty of headroom. Low value, recorded and moved on.

The threshold is not arbitrary: split only at ≥ 10%. The script's value is not today's green light; it is that if someone later fattens a tool's execution body, this conclusion fails automatically and turns red instead of sitting in the docs quietly lying.

### 12.4 Not Yet Measured

Four items are **unmeasured**: mirroring latency, large-file transfer throughput, logcat throughput at 100,000 lines, and memory usage. The corresponding features (mirroring, live logcat streaming) are not implemented in v0.1. They fall in the v0.2 range on the roadmap, at which point measurements will be added together with device model and connection method.

---

## 13. Security and Privacy

### 13.1 Data Flow

| Data | Location | Leaves the machine |
|---|---|---|
| Device information | Browser memory | No |
| File contents | Browser ↔ USB ↔ device | No |
| Terminal output | Browser memory | No |
| Interface preferences | localStorage | No |
| Operation log and settings snapshots | IndexedDB | No |
| ADB private key | IndexedDB (`Tango` database) | No |
| Usage statistics | **Not collected** | — |

### 13.2 No Telemetry

This project **contains no tracking, analytics, or crash reporting**. No Google Analytics, no Sentry, no self-hosted reporting endpoint, and no third-party CDN resources.

The artifact can be verified with the following commands. Note that the first one matches once: that is the package name `com.miui.analytics` in the Xiaomi component list (a disable-able system statistics component), which is functional data rather than telemetry code:

```bash
grep -rE "gtag|sentry|umami|plausible|google-analytics" dist/   # should be empty
grep -rE "https://cdn\." dist/                                  # should be empty
grep -rhoE "https?://[a-zA-Z0-9._/-]+" dist/ | sort -u          # 5 entries remain, see below
```

The actual purpose of every absolute URL in the artifact:

| URL | Purpose | Triggers a browser request |
|---|---|---|
| `https://connect.rom.miui.com/generate_204` | Written to device settings as a string, to fix the Xiaomi "WiFi shows connected but has no internet" issue | No; the string is sent only to the device |
| `http://connect.rom.miui.com/generate_204` | The same, being the original value written back on restore | No |
| `http://www.w3.org/2000/svg` | SVG namespace identifier | No; not a requestable address |
| `http://www.w3.org/1999/xhtml` | Same | No |
| `http://www.w3.org/1998/Math/MathML` | Same | No |

### 13.3 Permission Model

The only authorisation credential on the device side is the "Allow USB debugging" dialog on the phone. This project **provides no means of bypassing that confirmation**, and does not accept exporting or sharing an already-authorised device session.

Risk grading is the only expression of permissions in the interface; the four levels of `Tool.risk` map directly to interaction:

| Level | Name | Interface behaviour | Recorded |
|---|---|---|---|
| 0 | Read-only | Executes on click | No log entry |
| 1 | Reversible | Executes on click; snapshot taken before the change | Log entry written |
| 2 | Needs confirmation | Dialog (can be disabled in preferences) | Log entry written |
| 3 | High risk | Dialog plus typing the confirmation word; unaffected by preferences | Log entry written |

**The same action gets the same gate no matter which entry point it comes from.** Risk grading is not applied only on tool cards — freeze / enable / stop / batch-freeze / batch-uninstall in the Apps list, and "disable selected" in the Vendor page, all go through one governance path (`runMutation()` in `src/ui/state/actions.ts`: decide the gate with `gateFor()`, then record through `audited()`).

That constraint was not designed up front — it was found by testing. In an early version the list's "batch uninstall" called the service layer directly, so ticking a few apps and clicking once uninstalled them with no dialog and no record, while the same operation on a tool card was risk 3 and required typing the confirmation word. Now the gate is decided in exactly one place (`gateFor()`), service calls live in exactly one table (`src/ui/state/mutations.ts`), and `verify:copy` scans the view layer for any mutating call outside that table.

**Once the user has confirmed, the outcome has to be statable.** Batch operations run item by item, and `batch()` in `app.service.ts` wraps each one in its own try/catch, writing the failure reason into `BatchResult.message`. Reporting only "N succeeded, M failed" throws away the most useful part: the user does not know which ones failed or why. So reporting is delegated to `buildBatchReport()` in `src/ui/state/batch-report.ts`, which takes the full result array — the summary goes to the toast and names the first few failing targets, while each failure goes as `[failed] package: raw text` into the "Command output" panel below. Beyond 20 failures the list collapses to one line that points at "Operation records", where the audit log holds every command and error. `verify:copy` reverse-checks that no `reportBatch()` call site uses `.length` as evidence, and forbids "see below" from appearing without a real region name after it.

The report alone is not enough — it has to be visible in the list. After a batch the user's next act is not reading the toast but finding the few failed rows in a 300-row table; the toast disappears after five seconds and leaves a line of package names in the terminal. So `indexOutcomes()` folds the result array into row-level marks (failed / not-run / unknown), the row gets a left edge, the status column gains a tag whose `title` carries the raw device text, and a "failed only (N)" toggle appears above the table. The three marks use three colours because the three next steps differ: failed gets a tinted background and a red edge (the device refused — check the cause), not-run gets a grey edge only (the command never left — plug the cable back in and re-run), unknown gets amber (the command did go out — check the device before deciding). The labels, style classes and hover hints live in three tables in `batch-report.ts` (`ROW_STATUS_LABEL` / `ROW_STATUS_TAG` / `ROW_STATUS_HINT`) instead of being written out in each view — adding `unknown` promptly missed both views, and typecheck caught it. A later success on the same row clears its old mark, and a re-read drops only marks whose rows are gone, so the `load()` after a batch uninstall does not wipe the marks it just set.

**Pulling the cable has to stop work in flight immediately.** A batch is a for-loop of sequential awaits; each command honours the cancel signal on its own, but **the loop does not**. Once the previous item fails and is caught, the loop moves straight to the next one. Measured behaviour on an unplug: the remaining commands went one after another down a dead USB link, each waiting out its timeout, so the UI kept spinning for two minutes after the cable was gone. That is why `resetConnection()` calls `abort()` before clearing `services` (the order matters — once cleared, that `ShellContext` can never be triggered again), `batch()` checks `aborted` before each item, and the in-flight call is wrapped in `raceAbort()`: with the cable gone, nothing was going to settle the underlying `spawn()` promise, so racing the signal is the only way to get control back. Remaining items are marked `skipped`, not failed. A failure means the command reached the device and the device refused it — go look at permissions or storage. Not-run means the command never left the browser — go look at the cable. Folding the two together points the user in the wrong direction.

**The one in flight is a third outcome and must not be folded into "not-run".** Both look unsuccessful and they are far apart: a remaining item never had its command sent (`skipped`), while this one **was already handed to the driver** and simply lost the race when the connection died. The earlier shape counted it as `skipped`, so the report read "8 remaining were not run" while only 7 had actually stayed unsent — one extra number means the user checks one fewer package. With costly actions that difference is money: `uninstall` is idempotent and safe to re-run, `clearData` is not — re-running wipes whatever was created after the interruption. So it is marked `unknown`, and the summary adds its own sentence: "N more had the command sent but never got a reply; the outcome is unknown — check on the device before deciding whether to retry." The terminal gets its own `[结果未知]` line. Three layers guard it: five unit cases in `batch-report.test.ts` (the "interrupted in flight" group), one in `app.service.test.ts` asserting the third item is `unknown` and not `skipped`, and two in `verify:cancel` asserting the summary says 7 rather than 8 and that the `[结果未知]` line names the target. Reverting that line to `skipped` turns all three red and quotes the wrong number.

The whole mechanism converges in one place: `ShellContext.shell()` races the driver call against the cancel signal instead of awaiting it bare. The services layer has 76 command call sites and most are single-shot (freeze one app, change the resolution, push one file); their cancel semantics depend entirely on that one exit. Wrapping only the two batch paths leaves every single-shot call stuck on a promise that will never settle until the USB timeout fires.

**Pulling the cable is not the only way to stop; the user can also press "Abort".** These two need different mechanisms. Unplugging is connection-level: once `shell.abort()` fires, the whole session is dead and irreversible — which is correct, the cable is gone. Pressing "Abort" only means this one run should stop, and killing the connection would make every subsequent operation fail instantly.

So the card's abort button goes through `ShellContext.runScoped()`: it registers one operation's cancel signal in the context, every command issued during that operation composes it, and the scope unregisters when the operation ends (success, failure or abort). `verify:copy` asserts the card really wraps execution with it and reverse-bans the card from calling `shell.abort()`.

This layer is necessary rather than optional, because "let every tool pass the signal down" does not hold: only 2 of the 26 tools (file install, file transfer) actually hand `ToolContext.signal` to the services layer. The other 24 are written as `run({ input })` and call `requireServices().apps.disable(...)` directly. Every command ends up in `shell()`, and `shell()` only knows its own signals — so pressing abort while freezing an app stopped the card's spinner (the UI said "cancelled"), while the underlying command ran to completion or to the USB timeout and the device was changed anyway.

The unregister point is easier to get wrong than the register point. Hanging it on `runScoped()`'s own `finally` is wrong: when the race is lost (the user pressed abort) the outer call regains control and runs that finally immediately, while the inner code is still executing — every command it issues afterwards falls outside the scope and goes out as usual. The symptom is precisely "the UI has stopped but the log keeps printing new commands". The correct place is the inner task's own `finally`, with the outer layer only handing control back early. A unit test forced this, it was not reasoned out up front.

**No permission declaration field is implemented.** `available()` is based on real capabilities probed at connection time rather than a static `none` / `shell+` / `root` / `bootloader` label. The reason is that static labels go stale: the same command requires different permissions across ROMs, and a declared label is actively misleading.

### 13.4 Status of Sensitive-Data Redaction

**Not implemented.** v0.1 offers no device report export, so there is no redaction logic either. Export is planned for v0.2, at which point redaction ships with it: serial numbers keep the first 4 and last 4 characters, IMEI and MEID are fully masked, and MAC addresses keep the OUI.

The device overview page currently shows the full serial number — this is a local interface that does not leave the machine, but users should mask it themselves when sharing screenshots.

### 13.5 Status of Local Data Cleanup

There is **no** "clear everything" button. The practical cleanup procedure is described in 9.3.

The omission is deliberate: clearing everything would delete both the ADB private key and the operation log, the former forcing re-authorisation and the latter permanently losing "what did I just change". When a device has been broken, the operation log is exactly what the user needs most.

---

## 14. Compatibility

### 14.1 Browsers

| Browser | Support | Notes |
|---|---|---|
| Chrome (desktop) | Full | Preferred |
| Edge (desktop) | Full | Preferred |
| Chromium-based (Brave / Opera / Vivaldi) | Mostly full | Some builds ship without WebUSB |
| Chrome for Android | Usable | Requires C-to-C or OTG; the interface adapts to mobile |
| Safari and all iOS browsers | Unsupported | No WebUSB; engine limitation |
| Firefox | Unsupported | WebUSB explicitly declined |
| Chinese browsers in "speed" mode | Engine-dependent | Most ship without WebUSB and show an explicit notice |

### 14.2 Operating Systems

| System | Status | Notes |
|---|---|---|
| Windows 10 / 11 | Supported | The system must recognise the ADB interface; a driver may be needed the first time |
| macOS (Intel / Apple Silicon) | Supported | Driver-free |
| Linux (x64 / arm64) | Supported | Requires udev rules, see below |
| ChromeOS | Supported | Driver-free |
| Virtual machines | Unstable | USB passthrough commonly fails the handshake; a physical machine is recommended |

Linux udev rules:

```bash
# /etc/udev/rules.d/51-android.rules
SUBSYSTEM=="usb", ATTR{idVendor}=="18d1", MODE="0666", GROUP="plugdev"
# Append each vendor's idVendor as needed
sudo udevadm control --reload-rules && sudo udevadm trigger
```

### 14.3 Android Versions

| Version | SDK | Notes |
|---|---|---|
| Android 8–10 | 26–29 | Basic features work; mirroring audio unavailable |
| Android 11–13 | 30–33 | Full features; wireless pairing available |
| Android 14–16 | 34–36 | Full features; the clipboard API changed and needs a compatibility branch |
| Android 17+ | 37+ | To be verified |

### 14.4 Vendor Differences

Vendor detection is performed by `detectVendor()`, comparing `ro.product.brand`, `ro.product.manufacturer`, `ro.product.vendor.brand`, `ro.build.product`, and the probed `brand` in order, returning on the first match. `brand` is preferred over `manufacturer` because a Redmi device reports manufacturer Xiaomi but brand Redmi.

Six categories are covered today:

| Category | Match rule | System name | Zone content |
|---|---|---|---|
| Xiaomi / Redmi / POCO | `xiaomi\|redmi\|poco` | MIUI · HyperOS | Disable-able component list |
| OPPO / OnePlus / realme | `oppo\|oneplus\|realme` | ColorOS · realme UI | Same |
| vivo / iQOO | `vivo\|iqoo` | OriginOS · Funtouch | Same |
| Huawei / Honor | `huawei\|honor` | EMUI · HarmonyOS · MagicOS | Same |
| Samsung | `samsung` | One UI | Same |
| Other (generic) | No match | — | The vendor zone is not shown |

Vendor hint text (such as Xiaomi requiring "USB debugging (Security settings)") comes from `vendorHint()` in the session layer and is shown next to the connect panel and error messages rather than as a generic error.

### 14.5 PWA and Offline

| Item | Status | Notes |
|---|---|---|
| Service Worker | Supported | Registers on Chromium-based browsers and Safari 16.4+ |
| Offline interface | Supported | 12 files precached (HTML, manifest, 5 icons, entry JS and CSS, ADB chunk) |
| Offline device operation | No network needed | Device communication runs over USB and never touched the network |
| Install as desktop app | Supported | Chrome and Edge show an install button; Safari uses "Add to Home Screen" |
| Update prompt | Supported | A bar appears at the top when a new version is found; the user decides when to refresh |

Outside a secure context (HTTP and not localhost), neither the Service Worker nor WebUSB is available, and the page states this explicitly.

---

## 15. Known Issues and Limitations

### 15.1 Architectural Limitations (Cannot Be Engineered Away)

| # | Limitation | Cause | Handling |
|---|---|---|---|
| 1 | Reloading or closing the page disconnects the device | The WebUSB session is bound to the tab's lifetime | Closing the tab mid-operation triggers the browser's leave prompt; "Reload now" and "Disconnect" both ask first while work is running; transfers can be restarted after an interruption |
| 2 | Long tasks cannot run in the background | Browsers throttle background tabs | Background scheduling precision is not promised |
| 3 | Remote control of another person's device is unsupported | The architecture has no relay and no such design intent | Stated explicitly; not implemented |
| 4 | Safari, Firefox, and iOS are unsupported | The first has no WebUSB; the second declined to implement it | An unsupported-browser notice is shown on open |
| 5 | HTTPS or localhost is mandatory | WebUSB requires a secure context | HTTP sites get an explicit notice rather than a silent failure |
| 6 | Wireless connection needs a self-hosted relay | Zero-backend architecture | None is hosted; the method is documented only |
| 7 | Unusable under `file://` | Not a secure context | The installed PWA works offline, bypassing the restriction |

### 15.2 Features Not Yet Implemented

| # | Item | Status |
|---|---|---|
| 1 | Screen mirroring (scrcpy) | Not implemented; `public/scrcpy-server` does not exist |
| 2 | Live logcat | Not implemented; only manual execution in the terminal |
| 3 | Fastboot and flashing | Not implemented |
| 4 | Script orchestration and scheduling | Not implemented |
| 5 | Plugin system | Not implemented; see 10.7 |
| 6 | Multi-device parallelism | Not implemented; one session at a time |
| 7 | Device report export and redaction | Not implemented; see 13.4 |
| 8 | Single-file offline build | Not implemented; see 7.5 |

### 15.3 Known Defects

| # | Issue | Impact | Status |
|---|---|---|---|
| 1 | `canWriteSecureSettings` is inferred from version and vendor policy | On a few ROMs the verdict differs from reality and the failure appears only at write time | Known; the tool layer provides a fallback message |
| 2 | Some vendor ROMs restrict `pm` / `settings` | The command returns a permission error | The raw error is shown along with the vendor note |
| 3 | GPU load readings are unreliable | sysfs nodes differ across vendors | Labelled as unavailable rather than shown as 0 |
| 4 | Service Worker updates require a manual refresh | Users may stay on an old version for a long time | A top bar prompts; no automatic refresh to avoid interrupting work |
| 5 | End-to-end tests are absent | Real USB handshakes and multi-device behaviour cannot regress in CI | Unit tests cover the pure-function layer in CI; end-to-end pending, see the roadmap |
| 6 | `catalogStats()` under-counts the generic figure | `webroit tools --stats` reports **43 generic / 45 per device**, while the interface actually offers **51 / 53**; the gap of 8 is the Fastboot section | **Fixed** (`T-FIX-01`). It classified by `entry.vendor`, and eight tools in `fastboot.ts` carried `vendor: 'xiaomi'` to mark Xiaomi-only availability — while visibility is decided by `visibleTools()`, which filters by brand only when `module === 'vendor'`, so those eight are shown on every device. `catalogStats()` now counts by `module === 'vendor'`, `toCatalog()` reads the field only for that section, and the eight `vendor` lines are gone; `webroit tools --stats` reports 61 / 51 / 53, matching the interface, with the eleven cases in `src/tools/catalog.test.ts` cross-checking the two counting paths |
| 7 | Eleven probe scripts have never been runnable | `probe-apps` / `probe-battery` / `probe-device` / `probe-diagnostics` / `probe-display` / `probe-fastboot` / `probe-files` / `probe-monitor` / `probe-network` / `probe-system` / `probe-vendor` — eleven files covering ten sections plus the device overview | **Fixed** (`T-FIX-02`). Root cause unchanged: two imports that were never declared, so not one run since `30b90fe` — 1,033 lines of assertions sat there for a dozen commits looking like coverage. The fix: the connect section now lives in `scripts/lib/partition-probe.mjs` (CDP over Node 22's global `WebSocket`: `Target.createTarget` → `attachToTarget{flatten:true}` → `Page.navigate`; `settle()` as two rAFs plus a 500 ms fallback; an idempotent `expand(id)`), and each script keeps only its own section's assertions. Three silent failures were fixed along the way: the URL moved from `?module=x` to `#/x` (`moduleOf()` only reads the hash; the old address quietly stayed on the default section, and a missing card looked exactly like broken rendering), the card anchor moved from the title to `data-tool-id` (copy edits no longer break matching silently), and repeated expansion became idempotent (the generic section is an accordion — clicking three cards in a row leaves only the last one open, so the first two confirmation gates were not in the DOM at all). Measured: 11 scripts green, 112 checks (fastboot's 15 include the three risk:3 confirmation gates and their unlock); `verify:ci` went from "22 wired" to "33 all have a step"; `deploy.yml` steps 34 → 45 |
| 8 | Two regexes in `verify:entrypoints` scrape stale README wording | `npm run verify:entrypoints` reports "per-brand available: doc 61 / actual 45; generic available: doc not found / actual 43" — **two of the three numbers in that message are wrong** (the real pair is 53 vs 45) | **Fixed** (`T-FIX-04b`). In `readmeClaims()` at `scripts/verify-entrypoints.mjs`, `perBrand` used to match `/当前 (\d+) 项功能/` and pick up the **total** count 61; `generic` matched `/原生 Android 设备显示 (\d+) 项/`, a sentence the README no longer contains, and yielded `null`. Same disease `verify-docs.mjs` had before it was fixed (`R-WEB-08`: a gate guards numbers, not phrasing) — `561aff0` only cured the docs half. All three regexes now match the current wording (`/共 (\d+) 个 `Tool` 对象/`, `/品牌设备上可见 (\d+) 项/`, `/其余设备可见 (\d+) 项/`) with the old forms kept for compatibility, and a regex miss is reported as "README does not state …" rather than printed as a doc value of null |
| 9 | The availability predicate for the eight Fastboot tools is `canUseWmSize` | The predicate (a resolution probe) has nothing to do with Fastboot: on a real device where `wm size` is refused all eight disappear, while in the preview profile it is always true so they all appear | **Fixed** (`T-FIX-05`). `DeviceCapabilities` gained `canUseFastboot`, taken from the bootloader property the device exposes (`ro.boot.bootloader`, falling back to `ro.bootloader`), and the eight tools now use `available: (caps) => caps.canUseFastboot`; `probeCapabilities()` no longer borrows the resolution probe and no longer runs a `fastboot getvar` that is bound to fail. Why a proxy: fastboot is a different USB mode unreachable from an adb session — it proves "a bootloader exists", not "you can enter fastboot now". The real predicate is "a Fastboot session exists", which is session state; once the session layer carries that field this becomes a one-line swap. The hardware check stays in §8.4 (`T-FIX-05b`) |
| 10 | A prototype `webroit/` left at the repository root | Five files, 219 lines — a CommonJS `require` search-component demo with no reference from `src/`; newcomers read it as a second application | **Deleted** (`T-ARCH-01`). After `git rm -r webroit`, `git ls-files` went 207 → 202. Three checks before deleting: not covered by `tsconfig.json`'s `include` (`src/**` only), zero hits for `grep webroit/src`, and the `webroit/` in `docs/` means the Skill package under `skill/` (same name, different thing) |
| 11 | An empty `env/` left at the repository root | Just `env/src` — two empty levels, zero files, left over from an early Python venv attempt; git does not track empty directories, so it only existed in the local worktree | **Deleted** (`T-ARCH-02`). `find env -type f` returned 0; `rmdir env/src env`. This kind of residue never turns any check red, which is exactly why nobody ever cleans it up |
| 12 | `verify:entrypoints` always failed on a fresh clone | `bin/` is gitignored, yet the script failed outright when the artifact was missing: "run build:cli first". So every new clone met a red unrelated to the code — "not done" and "done wrong" collapsed into the same red | **Fixed** (`T-GATE-01`). The rule grew from "does the file exist" to "exists and is not older than the sources": `rebuildReason()` compares the mtime of both `bin/` artifacts against the newest mtime under `src/` (`.ts`/`.tsx`) plus `package.json` and `tsconfig*.json`, and rebuilds with `spawnSync('npm', ['run', 'build:cli'])` when missing or stale. Success records "artifact was missing / older than the sources, rebuilt via npm run build:cli"; failure reports the exit code plus the last three stderr lines; after the rebuild `rebuildReason()` must return `null` or the check still fails. Why existence is not enough: a stale artifact still answers `--help` and still reports `tools --stats`, just with the previous version's numbers, so the red lands on "README drifts from artifacts" — nowhere near the real cause. Measured: with `bin/webroit` dated 2026-11-20, the script rebuilt it itself, the mtime moved to today, and 22 of 22 passed |
| 13 | `verify:split-budget`'s partition list missed `defs/device.ts` | Its regex only matched `import { oneName } from '@/tools/defs/x'`, while `builtin.ts` uses a relative path with two names (`import { deviceTools, deviceInfoTools } from './defs/device'`), so 12 of 13 partition files were parsed and sections A/B/C all measured "everything except the device overview" | **Fixed** (`T-GATE-01`). The regex now accepts both `@/tools/defs/` and `./defs/` and splits every name on commas; stubbing blanks out every export of a file (otherwise "removing that file" left half of it behind). After the fix: 13 files, 53 `run()` bodies, `defs/` at 14.32% of first paint (docs said 13.56%), and section 12.3 was recomputed end to end |
| 14 | None of the 13 design-time documents under `docs/` carried a trust label | A reader could not tell which one still holds: `docs/02-技术方案.md` says "34 tools" against 61 today; `docs/06-实机验证清单.md` says 34/35; `docs/07-GitHub推送指引.md` points at `/Users/ntars/Github/Webroit` while the worktree lives under `Documents/` | **Fixed** (`T-DOC-01`). Each of the 13 now opens with four lines (status / last reviewed / trust scope / known staleness), and `docs/README.md` indexes all 13 with the four tiers explained. The method was **label only, never rewrite**: those bodies record why the design looked right at the time, and editing them would erase that |
| 15 | `verify:temp`'s section D read comments as code | The relative import quoted in a `verify-split-budget.mjs` comment was matched as a real one, reporting "a reference points at a missing file" — even though the same script opens by stating every rule runs on comment-stripped source, and `noComment` was already computed; only section D kept using `raw` | **Fixed** (`T-GATE-01`). Section D now iterates `noComment`. A false positive is worse than a missing rule — it teaches people to ignore red |
| 16 | The eight "needs a real device" items of §8.4 were a table and nothing else | Every release discussion got the same answer — "not verified" — and "not verified" looks exactly like "verified and failed" in an evidence chain. Three of the eight (probe truth values, the bootloader property, snapshot replay) are things a script can run, yet they sat in the same column as "a human has to hold the phone" | **Fixed** (`T-GATE-02`). New `scripts/verify-hardware.mjs` (`npm run verify:hardware`, wired as CI step 46): with a device attached it runs all 13 probes and records their exit codes, reads `ro.boot.bootloader` / `ro.bootloader` and tells you how to judge the fastboot correlation, and with `--allow-mutate` it changes density three times and compares the start and end values. The probe list is statically diffed against `PROBES` in `device-session.ts`, so a drifting copy fails without any device. With no device it neither fails nor pretends to pass: everything reads "pending", the exit code is 0, and the last line says this is not a pass — marking "not done" red teaches people to ignore red, marking it green makes the report lie. The three human items (WebUSB, Chrome version, DPI replay) print as executable steps and their results go into [docs/真机核对记录.md](docs/真机核对记录.md) |

---

## 16. Changelog

### v0.1.0-dev — 2026-11-15

First runnable version.

**Features**

13 functional sections and 61 tool cards
- 2 interaction surfaces without cards: the ADB terminal (with 3 persistent shortcuts) and the operation log (filterable by status, exportable as JSON).
- The vendor zone branches across 5 vendor categories, with `visibleTools()` filtering on `ro.product.brand`.
- 9 read-only probes run in parallel at connection time to build `DeviceCapabilities`, from which tools report availability or a reason.

**Reliability**

- Settings snapshots: every `settings put` / `wm` write records the previous value first, and one-click restore replays in reverse. The sort key is a monotonic sequence, so multiple records in the same millisecond still reverse correctly.
- Emergency reset page `#/reset-display`: one button per page, all dimensions in px; at 2.5× root font size the button size and position are unchanged.
- Command ring buffer with sequence watermark: the audit slices windows by `commandMark()` rather than timestamps, preventing same-millisecond bleed between operations.
- When `settings get` returns `null`, the inverse is translated to `settings delete` instead of writing the string "null".

**PWA and deployment**

- Added a Web App Manifest, a Service Worker, and icons in 4 sizes.
- Three cache strategies: network-first for navigation, cache-first for hashed artifacts, incremental update for static resources.
- The version is injected at build time from the artifact fingerprint, so unchanged content yields an unchanged version and users receive no meaningless update prompts.
- GitHub Actions deploys to Pages automatically; live at <https://ntars.github.io/Webroit/>.

**Known gaps**

- Mirroring, live logcat streaming, Fastboot, script orchestration, the plugin system, and multi-device support are not implemented; logcat snapshots, bugreports, and dumpsys export are.
- End-to-end tests are absent. The pure-function layer is covered by unit tests in CI; a real WebUSB handshake still needs manual verification.
- No device report export or redaction.

### Earlier

The project was previously in design and planning. There is no public release before this one. Planning documents (feature inventory, technical design, decision records) are internal material and are not distributed with the repository.

---

## 17. Roadmap

| Version | Codename | Goal | Exit criteria | Status |
|---|---|---|---|---|
| v0.1 | Screwdriver | Connection and minimal loop (26 items) | Plug in to connect, install packages, transfer files, take screenshots, run commands | Done |
| v0.2 | Handle | Live monitoring and mirroring (60 cumulative) | Screen mirroring works; 100k-line logcat stream does not crash; CPU / memory / temperature curves | Not started |
| v0.3 | Wrench | Backup, scripting, multi-device (90 cumulative) | One script runs across three devices and produces a report | Not started |
| v0.4 | Scalpel | Fastboot and high-risk operations (120 cumulative) | Flashing and rollback completed on 5 devices across 3 vendors | Not started |
| v1.0 | Workshop | Plugin ecosystem and release (152 cumulative) | Third parties can write plugins; i18n complete; tests cover core paths | Not started |

**Technical debt list** before v0.2 (prioritised over new features):

1. Add end-to-end tests — the pure-function layer is covered by unit tests in CI, but a real WebUSB handshake still needs manual verification.
2. Device report export with sensitive-data redaction (see 13.4).
3. Single-file offline build (see 7.5), or explicitly retire the plan.

**Explicitly not scheduled**: cloud accounts, iOS / HarmonyOS, one-click root, an APK store, remote assistance.

---

## 18. Contributing

### 18.1 Suitable Contributions

| Area | Description | Difficulty |
|---|---|---|
| Device compatibility | Post your device model, Android version, ROM, and which tools do not work on your machine in an Issue | Low |
| Error-code mapping | Add a rule to the table in `src/core/error-copy.ts`; `npm run verify:copy` checks that the new rule supplies both a cause and a next step | Low |
| Documentation review | Verify factual consistency between `README.md` and `README_EN.md`, and point out mismatches with the code | Low |
| New tools | Implement a feature entry against the `Tool` interface, with screenshots and failure behaviour from a real device | Medium |
| Testing | Add unit tests for the remaining `src/services/` modules; the interfaces already make them testable | Medium |
| Bug reports | Include device model, Android version, ROM, reproduction steps, and console logs | Low |

Plugin examples are not accepted for now — the plugin system is not implemented; see 10.7.

### 18.2 Before Submitting

1. **Do not submit code of unknown origin.** Any snippet copied from another project must state its source and license in the PR, and must not be GPL-2.0-only or an incompatible license.
2. **Do not submit anything from CzJam/gjgjxweb.** That project is GPL-3.0-only, incompatible with this project's Apache-2.0 / MIT (copyleft cannot be absorbed into a permissive license), and this project is written from scratch.
3. **Features that affect device behaviour must state the tested model and result.** If untested, say so in the PR rather than submitting on "it should work".
4. **Discuss before adding a dependency.** This project deliberately keeps dependencies minimal; a new package needs a justification for why existing capabilities cannot do the job.
5. **Redact screenshots and logs.** Mask serial numbers, IMEI, and account information first.

### 18.3 Code Style

- TypeScript strict mode with `noUnusedLocals` / `noUnusedParameters` / `noImplicitOverride` all enabled.
- Comments are in Chinese and explain "why", not "what".
- Commit messages are in Chinese, formatted as `type: action`, for example `应用管理: 修复停用系统包后无法恢复`.
- Files stay under roughly 500 lines; split beyond that, services by section and components by responsibility.

### 18.4 `any` Is Now Zero — What the Old Trade-off Got Wrong

Earlier versions carried 18 `any`s in `src/core/transport/driver.ts`, justified by "`@yume-chan/*` ships a `ReadableStream` that is incompatible with the DOM one, so annotating it produces a dozen errors downstream". That was half true: the errors were real, but the two `ReadableStream`s **are the same class at runtime** — `@yume-chan/stream-extra`'s `esm/stream.js` does `export { ReadableStream }` straight from `globalThis`. The conflict lives only in the `.d.ts` shapes (one declares a zero-argument `getReader()` overload, the other does not), not in the objects.

Once that was clear, all 18 went away without a single `as unknown as`:

| Was `any` | Count | Now |
|---|---|---|
| The five `Libs` fields (`adb` / `stream` / `usb` / `CredentialStore` / `manager`) | 5 | Expression types such as `typeof import('@yume-chan/adb')`, inferred from the dynamic `import()` return value — they stay accurate across package upgrades |
| `as any` on `libs.*` member access (`Consumable`, `MaybeConsumable`, `default`, `AdbDaemonWebUsbDeviceManager.BROWSER`) | 4 | All assertions removed. The namespace types already export these; the casts existed only to paper over the untyped parameters |
| `Driver` fields and parameters (`#adb`, `#sessions`, constructor `adb`, `get raw()`, `#withSync`'s `sync`) | 5 | `Adb` / `Set<AdbSync>` / `(sync: AdbSync) => Promise<T>`; `get raw()` returns `Adb` |
| `authenticate()`'s `connection` and `transport` callback parameter | 2 | `AdbDaemonConnection` / `AdbDaemonTransport`, inferred from `authenticate()`'s return type |
| `connectUsb()`'s `selected` and `(error as any)?.name` | 2 | `AdbDaemonWebUsbDevice` (with `ConnectOptions.device` typed too); the error check became `instanceof libs.usb.AdbDaemonWebUsbDevice.DeviceBusyError`, which survives minification unlike a `name` string |
| **Total** | **18** | Zero `any`, no `as unknown as` |

Exactly one shape difference had to be worked around, and the fix is a narrow structural interface rather than a cast:

```ts
// Only requires: take a reader, read a chunk, release the lock.
// Both the DOM stream and the package's stream satisfy it.
interface ByteSource {
  getReader(): {
    read(): Promise<{ done: boolean; value?: Uint8Array }>;
    releaseLock(): void;
  };
}
```

`collect()` accepts that, so the streams from `exec()` and `read()` pass straight in. The other direction — handing `File.stream()` to `sync.write()` — re-wraps it in the package's own `ReadableStream` constructor, wiring its `pull` to the DOM reader. Since both are the same constructor at runtime, this is zero-copy; it only makes the types line up.

`no-explicit-any` now applies **repo-wide**: the exemption for `driver.ts` in `eslint.config.js` is gone, and `verify:docs` recounts `any` and fails on a single occurrence. 131 `.ts` / `.tsx` files, 0 places of `any` (twenty-five are test files).

The one remaining convention is "the UI layer must not import `@yume-chan/adb`", still held by code review rather than a custom ESLint rule.

---

## 19. Copyright and License

Original code is licensed per directory, using **only Apache License 2.0 and MIT** — both permissive. Full texts live in [LICENSE](LICENSE) (Apache-2.0) and [LICENSE-MIT](LICENSE-MIT) (MIT); the layer map is in [LICENSING.md](LICENSING.md).

| Path | License |
|---|---|
| `src/services/` `src/tools/` `src/core/transport/` | Apache-2.0 |
| `src/core/` (rest), `src/ui/`, `src/node/`, `bin/`, `scripts/` | MIT |
| Brand name, logo and interface design | All rights reserved |

Both licenses allow commercial use, modification, closed-source distribution and sublicensing — **no copyleft**. Your derivative work does not need to be open-sourced. Just keep the copyright notice, the license texts and [NOTICE](NOTICE) when redistributing. Apache-2.0 adds an express patent license (Section 3).

This project is a backend-less static PWA: no server, no database, the build runs directly in the user's browser. There is therefore no "network service" for AGPL's Section 13 to constrain — anyone curious about the implementation can simply open DevTools.

```text
Copyright (c) 2026 星玖工作室 Ntarstudio

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

The "Webroit" name, logo, and interface design belong to Ntarstudio and are not covered by the code license.

Third-party components retain their respective copyrights and licenses; see [NOTICE](NOTICE).

---

## 20. NOTICE and Open-Source Compliance

The complete third-party component disclosure (name, version, copyright holder, license, official URL, purpose, modification status, and license text) is in [NOTICE](NOTICE). That file is maintained separately and cannot be replaced by this section.

### 20.1 Disclosure Scope

| Category | Count | Distributed with the artifact |
|---|---|---|
| Runtime direct dependencies | 6 | Yes |
| Runtime transitive dependencies | 4 | Yes |
| Build-time dependencies | 15 | No, they do not enter `dist/` |
| Platform-specific optional binary entries | 52 | No, only one is installed per platform |
| Binary components distributed with the package | 0 | — |

25 components in total. The previously planned `scrcpy-server` (Apache-2.0) is currently **not** in the repository or the artifact, because screen mirroring is not implemented.

### 20.2 License Distribution

| License | Count | Components |
|---|---|---|
| MIT | 22 | Everything except the three below |
| ISC | 1 | `picocolors` |
| BSD-3-Clause | 1 | `source-map-js` |
| Apache-2.0 | 1 | `typescript` |

All four are permissive and compatible with the project's own Apache-2.0 / MIT. **There are no copyleft components such as GPL / LGPL / AGPL / MPL**, so no upstream license conflict can arise.

### 20.3 Special Notes

1. **The ADB protocol** is published by Google under Apache-2.0. The `@yume-chan/adb` used here is an independent TypeScript reimplementation of that protocol (MIT), not a derivative work of Google's code.
2. **All icons in this project are hand-written SVG paths**, using no vendor logos and no external icon library or icon font.
3. **Fonts use the system font stack** (`-apple-system`, `PingFang SC`, `Microsoft YaHei`, and others); no webfont file is downloaded or distributed.
4. **Brand names appearing in the interface** (Xiaomi, OPPO, vivo, Huawei, Samsung, and others) serve only as a basis for device identification and feature branching. This is descriptive use and involves no trademark licence.
5. **This project uses no code, copy, or images of unknown origin or unlabelled license.** All code is written from scratch.

### 20.4 Maintenance Obligation on Dependency Changes

After any change to `package.json` or `package-lock.json`, [NOTICE](NOTICE) and the counts in this section must be updated together. Verification:

```bash
npm ci
node -e "const d=require('./package-lock.json');const p=d.packages;const s=new Set();for(const k in p){if(!k)continue;const n=k.split('node_modules/').pop();if(n.startsWith('@esbuild/')||n.startsWith('@rollup/'))continue;s.add(n)}console.log(s.size,'组件')"
```

The output should be 25. A different number means something was added or removed and the disclosure needs updating.

---

## Disclaimer

```text
By using this tool you acknowledge and accept the following:

1. This tool operates Android devices directly through the ADB / Fastboot
   protocols and performs low-level operations. Any operation carries a risk
   of data loss, system instability, or a device that fails to boot.

2. This tool works only with your explicit authorisation. The "Allow USB
   debugging" confirmation on the device is the sole credential; this tool
   provides and accepts no means of bypassing it.

3. Flashing partitions, erasing partitions, and modifying system properties
   are at the user's own risk. Back up important data beforehand and confirm
   that the image matches the device model exactly.

4. This tool does not provide bootloader unlocking, activation-lock bypass,
   screen-lock bypass, or the compromise of another person's device, and
   offers no assistance for such purposes.

5. This software is provided "as is" under Apache-2.0 and MIT, without warranty of any
   kind, express or implied. The authors and contributors accept no liability
   for any direct or indirect loss arising from its use.

6. This tool collects and uploads no user data. All device operations happen
   between your browser and the local USB connection.
```

---

## Related Files

Files in the repository that accompany this README:

| File | Content |
|---|---|
| [`README.md`](README.md) | Chinese version, section-for-section with this file |
| [`NOTICE`](NOTICE) | Itemised third-party disclosure with license texts |
| [`LICENSE`](LICENSE) | Apache-2.0 full text (drives GitHub detection) |
| [`LICENSE-MIT`](LICENSE-MIT) | MIT full text |
| [`LICENSING.md`](LICENSING.md) | Layer routing table |
| [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) | Pages deployment workflow |
| [`package.json`](package.json) | Dependencies and build scripts |
| [`public/sw.js`](public/sw.js) | Service Worker source |

A set of internal design documents exists from the planning phase (feature inventory, technical design, decision records, risk and compliance, device validation checklist). They are not distributed with the repository; their substance has been distilled into the corresponding sections of this README according to what is actually implemented.
