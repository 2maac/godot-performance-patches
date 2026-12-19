# 0003-web-html5-fast-export — HTML5 Fast export platform and web hooks (Forward+ on WebGPU only)

**Layer paths:** `patches/0003-web-html5-fast-export/` (this directory)
**Files covered:** 25 paths (authoritative list: [`0003-web-html5-fast-export.layer`](0003-web-html5-fast-export.layer); the diff is [`0003-web-html5-fast-export.patch`](0003-web-html5-fast-export.patch))
**Order:** 3 of 10 — applied after `../0002-modules-cffi/README.md` and before `../0004-webgpu-driver/README.md`
**Upstream base:** Godot 4.8-stable (`6b1d9928daae3867beddb1110a99468b4b09cf34`), pinned in [`../upstream.lock`](../upstream.lock).
**Related layers:**
- [`../0001-modules-grit/README.md`](../0001-modules-grit/README.md) — creates the `HTML5 Fast` preset, drives the per-project template build, supplies its PCK key. [`../0004-webgpu-driver/README.md`](../0004-webgpu-driver/README.md) — the WebGPU driver, the only renderer an HTML5 build can run.
- [`../0005-engine-renderer-patches/README.md`](../0005-engine-renderer-patches/README.md) — `rendering_method.web`, renderer/main.cpp options, 44-texture cluster gate, PCK decode, WebGPU settings. [`../0007-tools-fixtures-docs/README.md`](../0007-tools-fixtures-docs/README.md) — `tools/grit_build.py`: build flags, zip assembly, memory-ceiling sizing, `GRIT_JOBS`.

This layer is the **web platform half** of "Godot Engine": the `HTML5 Fast` export platform, the web
display-server hooks for the RenderingDevice path, the JS engine-wrapper/library changes the exported
page needs, and the build flags that make the wasm template **Forward+ on WebGPU only**. The WebGPU
driver, renderer seams, project settings and PCK decoder are other layers and are only referenced
here; the layer file is authoritative and matches the patch headers (verify the 25 paths in §7).

---

## 1. Purpose and invariants

1. **Web builds are Forward+ on WebGPU only** — no WebGL 2 / compatibility web path and no Forward
   Mobile web path. `platform/web/detect.py` `get_flags()` sets `"supported": ["webgpu"]` and
   `"forward_mobile_renderer": False`; `configure()` fails with `"WebGPU supports the Forward+ renderer
   only; build with forward_mobile_renderer=no."` if both are enabled. The template builds with
   `opengl3=no`, so `GLES3_ENABLED` is undefined and the WebGL path does not exist; the display server
   advertises only the `webgpu` driver under `WEBGPU_ENABLED`.
2. **One web renderer selector:** `rendering/renderer/rendering_method.web`, enum hint
   `webgpu(forward_plus):forward_plus`, default `forward_plus`. It is registered in `main/main.cpp`
   and legacy values are normalized by `ProjectSettings::normalize_web_rendering_method()` — **both
   owned by layer 0005**. This layer only consumes it: `export_plugin.cpp` refuses a preset whose web
   rendering method is not `forward_plus`; layer 0001 refuses to build the template in that case.
3. **"HTML5 Fast" is the only web export platform, and there is no shared/stock template zip.**
   `export.cpp` registers only `EditorExportPlatformWebFast` (a subclass of the stock
   `EditorExportPlatformWeb`, `get_name()` = `HTML5 Fast`); the `custom_template/debug|release`
   options are removed and `find_export_template()`/`exists_export_template()` look only at
   `<project>/exports/web_fast.zip` (`TEMPLATE_DIR = "res://exports"`, `TEMPLATE_FILE =
"web_fast.zip"`). Grit builds it per project, per export (0001/0007).
4. **Web templates contain the CFFI runtime.** Layer 0002 supplies an API-compatible web runtime
   (`modules/cffi/web/`; providers for native calls, callbacks via `CFFI.create_function`) and
   layer 0007 no longer disables the module for web. This layer's `javascript_bridge_singleton.cpp`
   change propagates GDScript callback return values back to JavaScript, which web CFFI callbacks
   need; the old HTML5 CFFI refusal was removed from the exporter and Grit pre-flight.
5. **No shader bake, no `WebGPU` GDScript singleton.** The HTML5 preset has no `shader_baker/enabled`
   option (removed 2026-12-05; confirmed by `get_export_options()` and `EditorExportPlatformWeb.xml`),
   and no `WebGPU` singleton exists in the applied tree; WebGPU diagnostics are project settings
   (layer 0004).

## 2. What the 25 files do, by area

### 2.1 Export platform — `export/export.cpp`, `export/export_plugin.{h,cpp}`, `export/export_plugin_fast.h`, `doc_classes/EditorExportPlatformWeb.xml`

- `export.cpp` registers only `EditorExportPlatformWebFast`; stock "Web" is no longer offered.
- `export_plugin_fast.h` (new): `get_name() -> "HTML5 Fast"`; template fixed to
  `res://exports/web_fast.zip` via overridden `find_export_template()`/`exists_export_template()`.
  `has_valid_export_configuration()` inherits the base check (which first rejects a non-`forward_plus`
  renderer) but drops the "*No export template found*" lines, so the Export button works in a fresh
  project before the first template exists; any other configuration error still disables export.
- `export_plugin.{h,cpp}` keeps the stock web implementation the Fast platform inherits:
  - **Preset options**: `variant/extensions_support`, `variant/thread_support` (threads opt-in),
    `vram_texture_compression/for_desktop|for_mobile`, `html/*`, `progressive_web_app/*`;
    the old `custom_template/debug|release` options and `get_export_option_visibility()` are removed.
  - **Renderer gate** `_get_web_rendering_method_error()` (new): reads the preset's
    `rendering/renderer/rendering_method.web` (falling back to the base `rendering_method`),
    normalizes through layer 0005's `normalize_web_rendering_method()`, and errors unless the result
    is `forward_plus`; called from `has_valid_export_configuration()` and `export_project()`.
  - **CFFI web support**: the former HTML5 CFFI gate (`get_gdscript_cffi_usage_error()` and its
    `cffi_gdscript_names[]` scan) was removed once layer 0002 began compiling CFFI into web
    templates. This platform now only keeps the WebGPU renderer gate; shared CFFI scripts export
    normally and run against the web CFFI runtime.
  - **HTML config** `_fix_html()`: writes the `$GODOT_CONFIG` JSON for the exported page; the
    Fast-specific change is `config["renderingDriver"] = "webgpu"` (old
    `godotPoolSize`/`emscriptenPoolSize` entries are gone). It keeps
    `ensureCrossOriginIsolationHeaders`, `serviceWorker` and the PWA manifest link when enabled, and
    substitutes `$GODOT_THREADS_ENABLED` from `variant/thread_support`.
  - **Template extraction / PWA**: `_extract_template()` unpacks the per-project zip, renames
    `godot.*` to the export name, and skips `godot.service.worker.js` / `godot.offline.html` when the
    PWA option is off. `_build_pwa()` fills in the extracted service worker and writes
    `<name>.manifest.json`; the worker and offline page must therefore be in the per-project template
    zip (layer 0007 packs them — this is why PWA HTML5 exports work without a stock template).
  - **Stale service worker self-heal** (`misc/dist/html/full-size.html`, the HTML shell packaged as
    the template's `godot.html`): when `serviceWorker` is empty (PWA disabled), the page
    unregisters any `*.service.worker.js` registration left on the origin by an earlier PWA export,
    deletes its `<name>-sw-cache-*` caches (warm-up recordings and other site storage are left
    alone) and reloads once into a clean load before the engine starts. Without it an old PWA
    worker keeps controlling the page, intercepts fetches (`The FetchEvent for ... resulted in a
    network error response`) and can serve outdated cached files. PWA-enabled exports keep using
    the normal `engine.installServiceWorker()` path.
  - **Encryption** is not web-specific: the stock preset Encryption section (`enc_pck`,
    `enc_directory`, 64-hex key) is applied by the generic `save_pack()` in `export_project()`; the
    template side (keys baked into a white-box template, fresh per export) is layer 0001/0007 plus
    layer 0005's V2 decoder.
- `EditorExportPlatformWeb.xml` drops the two `custom_template/*` members. It still documents
  `threads/emscripten_pool_size` and `threads/godot_pool_size` although those options are removed —
  stale docs, see §8.

### 2.2 Display server — `display_server_web.cpp`, `display_server_web.h`

- New WebGPU branch in the constructor (under `WEBGPU_ENABLED`): initialize
  `RenderingContextDriverWebGPU`, create the canvas surface, set size/VSync, initialize a
  `RenderingDevice`, `screen_create()` (non-fatal — the swapchain is set up on the first frame), then
  `RendererCompositorRD::make_current()`; each failure path cleans up and reports an explicit error
  (e.g. "Ensure `navigator.gpu` is available and the device was pre-initialized in the HTML shell.").
  The destructor frees device and context. `check_size_force_redraw()` also calls
  `rendering_context->window_set_size(...)` so a resized canvas resizes the swapchain.
- `screen_get_refresh_rate()` returns `godot_js_display_refresh_rate_get()` when the rAF probe has a
  value, else `SCREEN_REFRESH_RATE_FALLBACK` (`-1.0`).
- The rest is stock web display-server code the Fast export relies on: `screen_get_size()` (browser
  `window.screen`), window size, DPI, `devicePixelRatio` scale, fullscreen via `window_set_mode()` →
  `godot_js_display_fullscreen_request()/_exit()` (only from an input callback), pointer lock via
  `MOUSE_MODE_CAPTURED` → `requestPointerLock()`/`exitPointerLock()` (CONFINED is rejected).
  Editor-only code is under `#ifdef TOOLS_ENABLED`; exported templates are template builds.

### 2.3 JS engine wrapper and config — `js/engine/config.js`, `js/engine/engine.js`

- `config.js`: new `renderingDriver` (default `''`) and `preinitializedWebGPUDevice` (default `null`)
  fields; `Module` construction passes the device to Emscripten when set (the C++ reader is layer
  0004). `update()` copies an explicit key list with defaults (Closure-Compiler renaming made the old
  "iterate `cfg`" loop unsafe). **The preallocated pthread pool follows the project's
  `threading/worker_pool/max_threads` setting.** The web export plugin (`_fix_html`) copies that
  value into the HTML shell config as `pthreadPoolSize` (the Emscripten pool is preallocated before
  the engine and its project settings exist); `Config.update()` parses it and
  `resolveEmscriptenPoolSize(pthreadPoolSize)` feeds `Module['emscriptenPoolSize']`:
  `-1`/unset = automatic → `defaultEmscriptenPoolSize()` = `Math.max(2, navigator.hardwareConcurrency - 3)`
  — the reported core count with room for the main thread and the two engine threads that run
  outside the pool (see below), floor 2; a positive value is preallocated exactly as configured;
  `0` is treated as automatic because Emscripten reads a falsy `Module['emscriptenPoolSize']` as
  "use the fallback". This is the same setting `Main::setup()` passes to
  `WorkerThreadPool::init()` (`main/main.cpp`), and its automatic (-1) game-run size is now
  `max(2, cores - 3)` on every platform, so the pool matches the engine's thread count and no
  worker has to be spawned lazily at startup. The link expression is
  `-sPTHREAD_POOL_SIZE="Module['emscriptenPoolSize']||Math.max(2,navigator.hardwareConcurrency||4)"`,
  replacing the removed `threads/emscripten_pool_size` and `godotPoolSize` plumbing. Emscripten
  documents `navigator.hardwareConcurrency` as the expression that provides "exactly enough workers
  for a threadpool equal to the number of cores": any `pthread_create` beyond the pool needs the main
  thread to yield to the JS event loop for the new Worker to start, which an engine creating its
  threads inside the wasm entry point does not do — exhausting the pool prints
  `PTHREAD_POOL_SIZE_STRICT`'s "thread pool is exhausted" warning and risks a deadlock. (A custom
  HTML shell can also pass `pthreadPoolSize` directly.)
- `engine.js`:
  - **rAF refresh-rate probe** (new): a `requestAnimationFrame` loop samples the display cadence
    while the wasm is still loading. One-second windows, at most 6 windows / 8 s; deltas above 250 ms
    start a new window (hidden/throttled tab); the window's base interval is the median delta and
    each delta is divided by its nearest whole multiple (coalesced frames), so `rate = intervals /
    span`; the highest valid window output wins and is published as
    `globalThis['__unofficialDisplayRefreshMs']` (not snapped to a table of known rates).
  - **`Engine.requestWebGPUDevice()`** (new; also exported on the closure-safe `SafeEngine`) rejects
    with `"WebGPU is not supported in this browser..."` without `navigator.gpu`, requests a
    high-performance adapter and every optional adapter feature (timestamp-query, texture-format
    tiers, float32 filter/blend, texture compression BC/ETC2/ASTC incl. sliced-3D,
    `depth32float-stencil8`, …) and adapter-max limits (storage buffers per stage **and the per-stage
    vertex/fragment variants Safari validates**, binding sizes, sampled textures/samplers, color
    attachments, bind groups/bindings, inter-stage variables, compute workgroup limits, dynamic
    offsets). It installs `device.lost`/`uncapturederror` handlers that `console.error` as
    `[Godot] WebGPU device lost …` / `[Godot] WebGPU uncaptured error …`.
  - **`startGame()`**: when `renderingDriver === 'webgpu'` and no device was supplied, await
    `Engine.requestWebGPUDevice()` before `init`/`start`; a custom shell calling `load()`/`start()`
    directly must pre-initialize the device. The comment there (and in `emscripten_helpers.py`)
    records that SPIR-V→WGSL is done by Tint in the wasm — no translator module is loaded/shipped.

### 2.4 JS libraries — `js/libs/library_godot_display.js`, `library_godot_os.js`, `library_godot_audio.js`, `audio.worklet.js`

- `library_godot_display.js`: adds `godot_js_display_refresh_rate_get` (rounds `1000/ms` to whole Hz,
  `0` until the probe has a value). Fullscreen/pointer-lock code is stock and unchanged.
- `library_godot_os.js`: `godot_js_os_hw_concurrency_get` returns the real
  `navigator.hardwareConcurrency` (old clamp-to-2 and the `godot_js_os_thread_pool_size_get`/`PThread`
  query removed), so `OS_Web::get_processor_count()` and the `WorkerThreadPool` default follow the
  machine; `persistentDrops` is read from the shell config.
- `library_godot_audio.js` + `audio.worklet.js` (audio-input robustness, any web build):
  `window.GodotAudioInputBridge` (v1: `prepareMediaElement`, `resume`, `getState`, `setBypass`) feeds
  an `<audio>`/`<video>` element in as the game microphone input through Web Audio; `create_input()`
  prefers it and `connect_input()` defers connecting until the async AudioWorklet node exists.
  Worklet→main input chunks are bounded (`MAX_PENDING_INPUT_CHUNKS = 32`, `input_ack` per chunk) and
  timestamped; chunks older than `0.1 s` are dropped. Also fixes the receive path's
  `subarray(high, to_write)` → `subarray(high, high + to_write)`.

### 2.5 OS and main loop — `os_web.cpp`, `os_web.h`, `web_main.cpp`

- `OS_Web::get_default_thread_pool_size()` (and its `godot_js_os_thread_pool_size_get` C export) is
  removed; the base implementation returns the processor count, and automatic (`-1`) game runs
  expand it to `max(2, cores - 3)` in `Main::setup()` (main + 2 engine threads reserved, see the
  thread/pool table below). `add_frame_delay()` is deliberately
  empty: frames are paced by `requestAnimationFrame` and `max_fps` is applied by skipping callbacks
  (sleeping would not yield; no-thread `nanosleep()` spins). `web_main.cpp` `main_loop_callback()`
  gives `max_fps` a **quarter-frame jitter allowance** (`250000 / max_fps` µs) before skipping a
  frame, so a cap equal to the display rate does not skip every other frame; the lost-focus delay
  reset stays (the jitter block is compiled out under `PROXY_TO_PTHREAD`).

### 2.6 Build glue — `detect.py`, `emscripten_helpers.py`, `godot_js.h`

- `detect.py`: new `maximum_memory` option (MiB, default 2048) replaces the hardcoded
  `-sMAXIMUM_MEMORY=2048MB`, used for threaded builds only. `module_raycast_enabled: True` compiles
  Embree/`raycast` in so `rendering/occlusion_culling/use_occlusion_culling` works on web (Embree is
  upstream-vendored in `thirdparty/embree`; ~1.2 MB wasm plus memory). `get_flags()`:
  `supported: ["webgpu"]`, `forward_mobile_renderer: False`. `webgpu` branch: rejects
  `forward_mobile_renderer`, appends `CPPDEFINES=["WEBGPU_ENABLED","RD_ENABLED"]` and
  `--use-port=emdawnwebgpu` to `CCFLAGS`/`LINKFLAGS` (Emscripten 4.0.10+; `-sUSE_WEBGPU=1` was
  removed in 5.0). Threads branch rewritten (comment dated 2026-11-28): `PTHREAD_NO_RENAME`,
  `-pthread` in `CCFLAGS`/`LINKFLAGS`, `-sDEFAULT_PTHREAD_STACK_SIZE={default_pthread_stack_size}KB`,
  `-sPTHREAD_POOL_SIZE="Module['emscriptenPoolSize']||Math.max(2,navigator.hardwareConcurrency||4)"`,
  `-sMAXIMUM_MEMORY={maximum_memory}MB`. (The old `-sUSE_PTHREADS` + `PTHREAD_POOL_SIZE=0` scheme
  compiled without `__EMSCRIPTEN_PTHREADS__` and started pthreads lazily inside the wasm entry point,
  wedging the page — the historical TPS-demo observation.) `-sABORTING_MALLOC=0` is explicit (malloc
  returns NULL); `-sINITIAL_MEMORY`, `-sSTACK_SIZE`, `-sALLOW_MEMORY_GROWTH=1` are as upstream.
- `emscripten_helpers.py` `create_template_zip()`: a comment records there is no separate
  SPIR-V→WGSL translator module; editor-vs-template naming is unchanged (`godot.editor.*` when
  `env.editor_build`, else `godot.*`) and the template branch packs the audio worklets plus
  `godot.service.worker.js` / `godot.offline.html` (for §2.1's PWA emission). Grit's per-project zip
  is assembled by `tools/grit_build.py` (0007) instead.
- `godot_js.h`: removes `godot_js_os_thread_pool_size_get()`, adds
  `godot_js_display_refresh_rate_get()`.

## 3. Behavioural contracts and ownership

| contract | where implemented | owner |
|---|---|---|
| Web = Forward+ / WebGPU only (build flags, driver list, export validation) | `detect.py`, `display_server_web.cpp`, `export_plugin.cpp` | **0003** |
| Single `rendering/renderer/rendering_method.web = forward_plus` + legacy normalization; `webgpu`/`opengl3` SCons options and web `rendering_device = webgpu` | `main/main.cpp`, `core/config/project_settings.*`, `SConstruct` | 0005 |
| Per-project `res://exports/web_fast.zip`, no `custom_template` | `export_plugin_fast.h`, `export.cpp` | **0003** |
| Template orchestration, preset creation (`HTML5 Fast`, threads off by default), PCK key → template | `modules/grit/editor/grit_export_plugin.cpp` | 0001 |
| Template build flags (`webgpu=yes opengl3=no forward_mobile_renderer=no`, `threads=…`, `maximum_memory=…`) and zip assembly | applied-tree `tools/grit_build.py` | 0007 |
| `threads=yes` opt-in (`variant/thread_support`) + COOP/COEP requirement; threads fix (`-pthread` + preallocated pool, real `hardwareConcurrency`, no lazy starts) | preset option in `export_plugin.cpp`; `detect.py`, `config.js`, `library_godot_os.js`, `os_web.cpp`; `crossOriginIsolated` gate in `js/engine/features.js` | **0003** (option/fix); feature gate base/0005 |
| Embree/`raycast` occlusion culling compiled for web | `detect.py` (`module_raycast_enabled: True`) | **0003** (sources upstream-vendored) |
| Safari per-stage storage-buffer limits requested from the adapter; 44-sampled-texture Forward+ cluster gate (Safari 44, Chrome/Dawn 48) | `Engine.requestWebGPUDevice()` required limits; `render_forward_clustered.cpp` `get_device_requirements()`, `renderer_compositor_rd.cpp` limit check | **0003** (request); 0005 (gate) |
| Runtime SPIR-V→WGSL (Tint in wasm); no translator module in the page | driver + vendored Tint; `engine.js` only requests/passes the `GPUDevice` | 0004 (0006 vendored) |
| Web CFFI runtime present in HTML5 templates (the former export refusal is gone) | `modules/cffi/web/` + module enabled by `tools/grit_build.py` | **0002** (runtime); 0007 (flags) |
| JavaScriptBridge callback returns propagate GDScript results to JavaScript (needed by synchronous `CFFI.create_function` callbacks) | `platform/web/javascript_bridge_singleton.cpp` `_callback()` | **0003** |
| No shader-bake option in the HTML5 preset; no `WebGPU` GDScript singleton (diagnostics are project settings) | `get_export_options()` has no `shader_baker/*`; singleton absent from the applied tree; `drivers/webgpu/webgpu_project_settings.cpp` | **0003** (option absent); 0004 (settings/translation) |
| White-box PCK V2 templates (fresh per-export key baked into the template) | `core/io/file_access_encrypted.*`, `file_access_pack.*`; template build | 0005 (format); 0001/0007 (wiring) |
| Editor-only vs template compilation (`#ifdef TOOLS_ENABLED`; `godot.editor.*` vs `godot.*`) | `web_main.cpp`, `os_web.cpp`, `emscripten_helpers.py` | **0003** |

Easy-to-miss contracts: **COOP/COEP** — `threads=yes` needs a secure, cross-origin-isolated page
(`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`,
`crossOriginIsolated === true`), else the shell reports "Cross-Origin Isolation - Check that the web
server configuration sends the correct headers."; a PWA can inject the headers via its service
worker, which only helps a served PWA, while `threads=no` (the Fast default) runs from any static
host. **Refresh rate** is a measurement (a backgrounded startup leaves it at `-1.0`). **CFFI web
support** is built into the template; no export gate remains (layer 0002 owns the runtime, and the
JavaScriptBridge fix here makes callbacks synchronous). **Encryption** is the
generic preset feature plus the per-project white-box template; template and pack are a pair —
re-export both (V1/MD5 is refused).

## 4. File map (25 paths)

| file | what it does here |
|---|---|
| `platform/web/detect.py` | Web build flags: `maximum_memory`, `webgpu` defines/port, Forward+-only rejection, raycast/Embree on, threads fix, `ABORTING_MALLOC=0`. |
| `platform/web/display_server_web.cpp` and `platform/web/display_server_web.h` | WebGPU context/device/compositor init/teardown, swapchain resize, measured refresh rate; header holds the WebGPU `RenderingContextDriver`/`RenderingDevice` members; stock web display server otherwise. |
| `platform/web/emscripten_helpers.py` | Template-zip comment (no translator module); editor-vs-template naming; PWA files in the template branch. |
| `platform/web/export/export.cpp` | Registers only the `HTML5 Fast` export platform. |
| `platform/web/export/export_plugin.cpp` | Inherited stock web export (options, HTML config, extraction, PWA, encryption via `save_pack()`); new renderer validation (CFFI gate removed); writes `pthreadPoolSize` (from `threading/worker_pool/max_threads`) into the HTML shell config. |
| `platform/web/export/export_plugin.h` and `platform/web/export/export_plugin_fast.h` | Renderer check declarations; `EditorExportPlatformWebFast` (name, `res://exports/web_fast.zip` resolution, template-missing error filtering). |
| `platform/web/godot_js.h` | Drops the thread-pool-size query; adds the refresh-rate getter. |
| `platform/web/javascript_bridge_singleton.cpp` | Propagates the GDScript `Callable` return value from `JavaScriptObjectImpl::_callback()` to JS (`Variant ret = obj->_callable.call(arg)`), so web `CFFI.create_function` callbacks return synchronously. |
| `platform/web/js/engine/config.js` | `renderingDriver`, `preinitializedWebGPUDevice`, explicit option parsing, pthread-pool default (`max(2,hardwareConcurrency)`, no 8 cap). |
| `platform/web/js/engine/engine.js` | rAF refresh-rate probe; `Engine.requestWebGPUDevice()` (features/limits/device-loss handlers); device pre-init in `startGame()`. |
| `platform/web/js/libs/audio.worklet.js` | Bounded pending input chunks with acks and timestamps. |
| `platform/web/js/libs/library_godot_audio.js` | `GodotAudioInputBridge` external media input, deferred connect, stale-input drop, subarray fix, safer stop. |
| `platform/web/js/libs/library_godot_display.js` | `godot_js_display_refresh_rate_get()` reading the probe value. |
| `platform/web/js/libs/library_godot_os.js` | Real `hardwareConcurrency`; removes the thread-pool-size query; `persistentDrops`. |
| `platform/web/os_web.cpp` and `platform/web/os_web.h` | Removes `get_default_thread_pool_size()` (and its declaration); `add_frame_delay()` no-op (rAF pacing). |
| `platform/web/web_main.cpp` | `max_fps` quarter-frame jitter in `main_loop_callback()`. |
| `platform/web/doc_classes/EditorExportPlatformWeb.xml` | Drops the `custom_template/*` members. |
| `misc/dist/html/full-size.html` and `misc/dist/html/webgpu-full-size.html` | Fast HTML shells: WebGPU-aware startup/feature checks, and `full-size.html` (packaged as the template's `godot.html`) removes a stale PWA service worker when PWA is disabled. |

## 5. Configuration and build

The HTML5 export embeds `platform/web/export/grit_warmup.js` in `grit_warmup.js.gen.h`.
Keep the two raw strings in that header in sync with
[shell_warmup.js](../../tools/webgpu_pipeline_warmup/shell_warmup.js) and
[export_bake.py](../../tools/webgpu_pipeline_warmup/export_bake.py).
Rebuild the editor after changes. Background and Blocking exports use
`webgpu/auto_bake_manifest` by default. A local preview captures a portable
manifest for WebGPU browsers on macOS, Windows and Linux. Missing captures
fall back to browser-side learning. See the [warm-up guide](../../tools/webgpu_pipeline_warmup/README.md)
for additional scenes and optional target overrides.

The same preview can bake the project's remaining runtime-translated WGSL via
the opt-in `webgpu/bake_wgsl` preset option. Only stages that needed Tint or
the persistent cache are captured; they are encoded as a sorted binary `GWSL`
table, gzip-compressed in the browser and written to `grit_wgsl_bake.bin` next
to the HTML (not into the PCK). The warm-up loader loads it before device
creation, so the driver can serve WGSL synchronously without Tint. It works
with warm-up disabled and reuses the manifest preview when both options are
enabled; capture failure or a missing/corrupt sidecar falls back to the
normal runtime path. See the warm-up guide for the format and measurements.

**HTML5 Fast template build** — what `tools/grit_build.py` runs per project (release shown; the
helper also appends `threads=yes|no` and any `GRIT_*` extras):

```sh
scons platform=web target=template_release webgpu=yes opengl3=no optimize=speed \
  forward_mobile_renderer=no threads=no
```

- `webgpu=yes` is a global SCons option (layer 0005's `SConstruct`); on web it turns
  `rendering_device` on, and `detect.py` adds `WEBGPU_ENABLED`/`RD_ENABLED` plus the emdawnwebgpu
  port. `opengl3=no` removes the GLES3/WebGL2 backend.
- `threads=no` is the Fast default; `threads=yes` is per-preset (`variant/thread_support`) and needs
  COOP/COEP hosting. **A manual `scons` build without a `threads=` flag inherits SCons' default
  `threads=yes`** — pass it explicitly. `optimize=speed` is the preset default (`grit/optimize`, layer
  0001); a debug template builds `optimize=speed_trace`, and `optimize=size` maps to web `-Os`.
- `maximum_memory=<MiB>` (this layer's `detect.py`): threaded-template wasm ceiling, default 2048.
  `tools/grit_build.py` (0007) sizes it per project: `GRIT_WEB_MAX_MEMORY` env override, else
  `[grit] export/web_max_memory_mb=<MiB>` in `project.godot` (read textually, not a registered
  ProjectSettings entry; 0/absent = automatic), else automatic: pack size + 1536 MiB headroom,
  rounded up to 256 MiB, clamped to 2048–3072 MiB. An explicit `maximum_memory=` in the build args
  wins.
- `GRIT_JOBS` sets `scons -j` for template builds (default: CPU count).

**Per-project template caching.** `<project>/exports/web_fast.zip` is overwritten by every export;
Grit's build tree is reused from `<engine>/out/grit-profiles/<profile-hash>-web-wasm32-<target>/`,
keyed by build-profile hash + engine id + encryption key + VM/compiled mode, and its `bin/` may hold
both `threads=yes` and `threads=no` spellings (the helper picks the matching set). Delete the profile
trees after changing the engine source if generated files/objects look stale.

**HTML5 export** (the editor builds the template as part of the export):

```sh
GRIT_JOBS=6 ~/Applications/Godot_4.8_unofficial.app/Contents/MacOS/Godot --path /path/to/project \
  --export-release "HTML5 Fast" /path/to/site/index.html
```

**Memory / threads knobs, exact names and sources:**

| knob | exact name / source | note |
|---|---|---|
| WASM memory ceiling | `maximum_memory` scons option → `-sMAXIMUM_MEMORY=<n>MB` (`platform/web/detect.py`) | threaded templates only; default 2048 MiB |
| ceiling override (env) | `GRIT_WEB_MAX_MEMORY` (`tools/grit_build.py`, 0007) | integer MiB |
| ceiling override (project) | `[grit] export/web_max_memory_mb` in `project.godot` (0007) | 0/absent = automatic |
| pthread pool | project setting `threading/worker_pool/max_threads` (default `-1`) → `pthreadPoolSize` in the HTML shell config (`_fix_html`, `export_plugin.cpp`) → `resolveEmscriptenPoolSize()` (`config.js`) → `Module['emscriptenPoolSize']`; `-1` = reported cores **minus 3** (main + 2 engine threads, `max(2, hardwareConcurrency - 3)`), positive = exact. Link expr in `detect.py`. Matches the `WorkerThreadPool` size, so no lazy worker spawns at startup | |
| auto pool reserve (all game runs) | `Main::setup()` game path expands `-1` to `max(2, cores - 3)` (`main/main.cpp`), and `config.js`'s prealloc default uses the same 3-thread reserve | measured with `OS.get_thread_count()`: the engine runs main + 2 threads outside the pool, so a 10-thread pool gave 13 engine threads on a 10-core machine; `-1` now gives pool 7 and 10 total, on native and web alike |
| pthread prealloc headroom | project setting `threading/worker_pool/web_pthread_headroom` (default `8`) → `pthreadPoolHeadroom` in the HTML shell config (`_fix_html`) → `EmscriptenPoolSize = pool + 2 engine threads + headroom` (`config.js`) | GDScript `Thread`s need **preallocated** workers: a lazily spawned Worker cannot serve a blocking `wait_to_finish()` from the main thread (the main thread must yield to the JS event loop for the new Worker to start, so the join deadlocks). With 5 GDScript threads started and joined immediately, prealloc `pool+2+5` works (≈250 ms), prealloc without headroom hangs. Raise the setting if a project creates more script threads; `0` restores the pre-headroom behaviour (lazy spawn, join can hang) |
| pthread pool (shell pin) | `pthreadPoolSize` in the HTML/`EngineConfig` overrides the project setting (`config.js`) | |
| processor/worker count | `navigator.hardwareConcurrency` (`library_godot_os.js`) → `OS_Web::get_processor_count()` → `WorkerThreadPool` | |
| cross-origin isolation | `window.crossOriginIsolated` (`js/engine/features.js`) | required only for `threads=yes` |

Verify these names by grepping an applied tree:
`GRIT_WEB_MAX_MEMORY`/`export/web_max_memory_mb` in `tools/grit_build.py`, `maximum_memory` in
`platform/web/detect.py`, `hardwareConcurrency` in `platform/web`, `crossOriginIsolated` in
`platform/web/js/engine/features.js`.

## 6. How to modify / regenerate

1. Edit the applied tree. New files under `platform/web/` must be added to
   [`0003-web-html5-fast-export.layer`](0003-web-html5-fast-export.layer); files omitted from the
   layer are silently dropped by `tools/make-patches.sh`.
2. Regenerate and re-apply, then round-trip:
   ```sh
   ./tools/make-patches.sh /tmp/godot48-clean   # regenerate all layers from a patched tree
   ./tools/apply.sh /tmp/godot48-fresh          # apply the bundle to a pristine checkout
   ```
   Confirm all patches are byte-identical afterwards (`/tmp/fg-verify/roundtrip.sh --from-scratch`
   if available).
3. Any change to `platform/web/` ships inside the HTML5 template (compiled into wasm/js), so
   **rebuild the template**: one HTML5 Fast export rebuilds `res://exports/web_fast.zip` (delete the
   Grit profile trees when the engine source changed). Serialise heavy work: one export at a time
   (all exports share the Grit toolchain engine source).
4. Keep the invariants: Forward+ on WebGPU only; no WebGL 2 / Forward Mobile web path;
   `webgpu=yes opengl3=no forward_mobile_renderer=no`; no shader-bake option; no `WebGPU` singleton;
   web templates include the CFFI runtime (layer 0002) and no exporter/Grit CFFI refusal remains;
   `JavaScriptObjectImpl::_callback()` keeps returning the GDScript callable result to JS;
   `rendering/renderer/rendering_method.web` stays the only web renderer selector.

## 7. Verification and evidence

Run against a pristine checkout with the stack applied (verified against `/tmp/applytest-new`):

```sh
# 1. Layer is exactly its 25 files; the Fast platform, WebGPU config and CFFI callback fix are present
diff <(grep '^+++ b/' patches/0003-web-html5-fast-export/0003-web-html5-fast-export.patch \
        | sed 's|^+++ b/||' | sort) \
     <(sort patches/0003-web-html5-fast-export/0003-web-html5-fast-export.layer)
grep -n 'class EditorExportPlatformWebFast\|web_fast.zip' <tree>/platform/web/export/export_plugin_fast.h
grep -n 'renderingDriver.*webgpu' <tree>/platform/web/export/export_plugin.cpp
grep -n 'Variant ret = obj->_callable.call' <tree>/platform/web/javascript_bridge_singleton.cpp
grep -rn 'get_gdscript_cffi_usage_error\|CFFI is not available in HTML5' <tree>/platform/web/export <tree>/modules/grit/editor && echo 'stale CFFI gate' || true
grep -n 'forward_mobile_renderer\|WEBGPU_ENABLED\|maximum_memory' <tree>/platform/web/detect.py

# 2. Bundle round-trip (apply to a fresh checkout, regenerate, byte-compare)
./tools/apply.sh /tmp/godot48-clean
/tmp/fg-verify/roundtrip.sh --from-scratch        # external harness, optional

# 3. Export an HTML5 Fast preset (the editor builds the per-project template)
GRIT_JOBS=6 ~/Applications/Godot_4.8_unofficial.app/Contents/MacOS/Godot --headless \
  --path /path/to/project --export-release "HTML5 Fast" /tmp/site/index.html

# 4. Serve with COOP/COEP for threads=yes exports, then drive a real WebGPU browser
python3 /tmp/fg-verify/serve_coop.py /tmp/site 8325 &
node /tmp/fg-verify/cdp.mjs --url 'http://127.0.0.1:8325/index.html' \
  --tag web-check --timeout 300 --quiet-console
```

Expected on a clean run (only the banner shape is stable; renderer wording is from the recorded
2026-12-04/05 checks):

- banner `Godot Engine v4.8.stable.custom_build [<stack commit>] (base 6b1d9928d, <date> UTC) - https://godotengine.org`,
  a rendering line naming WebGPU + Forward+ (recorded as `WebGPU 1.0 - Forward+`), and
  `Build configuration: Emscripten <ver>, multi-threaded|single-threaded, no GDExtension support`;
- `0` console errors: no `WebGPU is not supported in this browser`, no
  `[Godot] WebGPU uncaptured error`, no `SPIR-V to WGSL failed`, no script-load errors; for
  `threads=yes`, the host sends COOP/COEP and `crossOriginIsolated === true`.

Other checks: **CFFI web support** — exporting a project that names CFFI classes must no longer be
refused by the exporter or Grit; an exported project can use the web runtime (provider bridge and
callbacks) as covered in [0002 README §7.4](../0002-modules-cffi/README.md#74-web-cffi-runtime-layers-0002--0003--0007).
**WebGPU-only template** — a release template contains
`RenderForwardClustered` and no `SceneForwardMobileShaderRD` (recorded `strings` check). **No shader
bake** — no `shader_baker/enabled` option on the HTML5 preset and a web PCK has no shader container.
**Build identity** — builds carry the stack commit, not the upstream base: compute it with
`git log -1 --format=%h -- patches` (a trailing `+` means the bundle was uncommitted at build time);
the editor and its templates report the same tag, recorded as `[c5b656dd06e]` when this page was
written. The canonical artifact record is the build machine's
`out/editor-staging/Godot_4.8_BUILD.txt` (gitignored). **Historical** — earlier numbers (TPS
demo HTML5 sizes, Play→level times, published-site hashes, async-pipeline A/B) came from demo
projects that are not part of this patch stack; treat them as historical, not repeatable checks.

## 8. Limits and gotchas

- **Safari/WebKit** validates per-stage storage-buffer limits and exposes fewer sampled textures; this
  layer requests the adapter maxima (`engine.js`) and layer 0005 gates the Forward+ cluster
  requirements (44 sampled textures). Below those limits the pipeline layout is rejected; without
  `navigator.gpu`/a WebGPU adapter the page stops with an explicit message — no fallback renderer.
- **`threads=yes` hosting**: HTTPS (or localhost), COOP/COEP and `SharedArrayBuffer` are required; a
  plain static host shows the cross-origin-isolation feature error (PWA service-worker header
  injection works only in the PWA scope and leaves a service worker behind).
- **Browser caching**: `index.wasm`/`index.pck` are cached aggressively; hard-reload or use a fresh
  profile (and `Cache-Control: no-store` when serving) before judging an export. An older PWA-enabled
  export can keep serving stale files through its service worker — unregister it once in DevTools.
- **No web shader bake**: shaders translate/compile on first use (first-use pipeline frames can stall);
  the PCK carries no shader cache (diagnostics: `webgpu/debug/*` project settings, 0004).
- **Template/PCK pairing**: white-box V2 templates and packs are a pair; mismatched exports (or an old
  V1/MD5 template) fail at pack load — re-export both.
- **Per-project template staleness**: after changing `platform/web/`, engine code or the stack, re-export
  (delete `out/grit-profiles/*-web-wasm32-*` if a tree predates an engine revision). Never run two
  HTML5 Fast exports concurrently.
- **Doc inconsistency**: `EditorExportPlatformWeb.xml` still documents `threads/emscripten_pool_size`
  and `threads/godot_pool_size`, which this layer removed from `get_export_options()` — stale docs,
  not options.

## 9. Related layers

- [`../0001-modules-grit/README.md`](../0001-modules-grit/README.md) — creates the `HTML5 Fast`
  preset, drives the template build, supplies the encryption key, validates `rendering_method.web`;
  [`../0002-modules-cffi/README.md`](../0002-modules-cffi/README.md) — the CFFI module web templates
  exclude and this layer's exporter refuses to ship.
- [`../0004-webgpu-driver/README.md`](../0004-webgpu-driver/README.md) — the only web renderer:
  WebGPU context/RD driver, runtime SPIR-V→WGSL (Tint), WebGPU settings, async pipelines.
- [`../0005-engine-renderer-patches/README.md`](../0005-engine-renderer-patches/README.md) —
  `rendering_method.web`, renderer options, 44-texture cluster gate, PCK V2 decode, `main.cpp` seams.
- [`../0006-thirdparty-vendored/README.md`](../0006-thirdparty-vendored/README.md) — vendored Tint
  for the web templates' runtime WGSL translation;
  [`../0007-tools-fixtures-docs/README.md`](../0007-tools-fixtures-docs/README.md) —
  `tools/grit_build.py` (template flags, zip assembly, memory sizing, `GRIT_JOBS`, build record);
  [`../0099-misc/README.md`](../0099-misc/README.md) — stack version identity (`[<stack commit>]`)
  that the exported template and its banner report.
