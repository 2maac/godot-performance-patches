# WebGPU pipeline warm-up for HTML5 Fast

## Automatic export

Use **WebGPU → Warmup Mode → Background** with **Auto Bake Manifest**
enabled (the default). Blocking mode also supports automatic capture.
No Windows machine or Chromium-specific file is required. Older presets
can retain the obsolete Windows requirement key. The editor ignores it.

After writing the runnable files and before finalizing the export, the editor
opens a temporary loopback preview in the default browser. It records startup
until the loading overlay disappears and pipeline creation has been quiet for
five seconds. The helper packages WebGPU descriptors and WGSL into
`warmup/grit_manifest_portable.json.gz`. Deploy that directory with the game.
The preview uses the build toolchain's Python and a random loopback URL.
The public game has no capture endpoint. Automatic preview runs game code
locally, so use trusted projects and turn off Auto Bake for unattended builds
that must not open a browser.

On macOS, Windows and Linux the loader prefers matching browser/OS overrides,
then platform or browser overrides, then the portable manifest and generic
fallback. The browser compiles supported descriptors for its own GPU.
Device features, scene selection and graphics settings can change coverage.
Pipelines reached only after Play may be absent from the startup capture.
Browsers also record successful pipelines locally after three seconds of
inactivity, keyed by game URL, build, browser target and enabled features.
A new export invalidates local recordings. Storage is best effort. If the
preview fails, times out or is cancelled, the export continues with a warning.
Disabled mode skips capture and replay.

## Optional additional coverage

To include scenes that require interaction, use **Record for Distribution**
or open the exported game with `?warmup=record`. Play through the scenes,
exit fullscreen, and click **Save WebGPU manifest**. Place the original
tagged JSON in `res://warmup/` and re-export in Background mode. This is
optional. An explicit `grit_manifest_portable.json` or its gzip equivalent
in the source directory replaces automatic capture. Remove outdated overrides
after changing rendering features. Use `?warmup=0` as a baseline.

The loader creates shader modules on demand and submits up to 16 background
jobs in first-request order. Legacy bakes alternate render and compute.
Blocking mode waits for completion. Compare page-to-playable and Play-to-level
timings. Run `node --test test_shell_warmup.js` and
`python3 test_export_bake.py` in this directory for simulated tests.

## Standalone recording and benchmarking tools


1. `record.js` is injected **before any page script** (CDP
   `Page.addScriptToEvaluateOnNewDocument`, or a `<script>` in the export shell).
   It wraps `GPUDevice.prototype.createShaderModule`, `createBindGroupLayout`,
   `createPipelineLayout`, `createRenderPipeline[Async]` and
   `createComputePipeline[Async]`, recording every descriptor the engine issues
   (shader WGSL source, layouts and full pipeline state) into
   `window.__grit_manifest`.
2. Bake that manifest on each **target platform** (descriptors are
   device-feature dependent; a macOS-baked manifest does not hit the Windows
   pipeline cache and vice versa - see results below).
3. `replay.js` is injected before the engine starts. On device creation it
   fetches the manifest and:
   - creates all shader modules (deduplicated by WGSL source) and
     bind-group/pipeline layouts,
   - pre-creates **all render and compute pipelines concurrently** with
     `createRenderPipelineAsync` / `createComputePipelineAsync` (no fixed batch
     size: all requests are submitted at once and the browser's GPU-process
     thread pool decides parallelism; measured ~6-7x parallel speedup on a
     16-thread Ryzen),
   - stores every created pipeline in a map keyed by a canonical, object-free
     descriptor hash, and wraps the engine's later `createRenderPipeline[Async]`
     / compute calls to serve them out of that map. This matters because Dawn's
     own pipeline cache is not consistently keyed by descriptor content on
     D3D12 - the map guarantees reuse on both Windows and macOS.
   - In `warmup_block=1` mode device creation is delayed until the warm-up
     completes (simplest way to guarantee the engine never compiles a
     manifest pipeline); otherwise the warm-up runs in the background while the
     engine boots.

## Files

- `record.js` - recorder injected before the page runs.
- `replay.js` - replayer injected before the page runs; `?warmup_block=1` to
  block engine start until done, otherwise background.
- `serve.py` - serves an export directory with COOP/COEP, gzip manifest and a
  `POST /manifest` bake endpoint.
- `bake_manifest.py` - CDP harness: inject `record.js`, load the export, wait a
  fixed time for the menu, press Play/Enter, wait for a completion marker,
  then `POST` the manifest to `serve.py`.
- `measure.py` - CDP harness: inject `record.js`/`replay.js`, load the export,
  press Play and log the `[TPS-WARMUP]` phase timings plus replay logs.
  `CDP_BASE` selects the browser (`http://127.0.0.1:9222` etc.).

## Bake workflow (per platform)

```bash
# 1. serve an export (this repo's diag build used /tmp/tps-diag-site)
python3 tools/webgpu_pipeline_warmup/serve.py --dir /path/to/export --port 8125

# 2. start a browser with remote debugging
#    Windows: msedge --headless=new --remote-debugging-port=9222 --remote-allow-origins=*
#    macOS:   Google Chrome --headless=new --remote-debugging-port=9333 --remote-allow-origins=*

# 3. bake (per platform; completes the menu + one full level load, then dumps)
CDP_BASE=http://127.0.0.1:9222 python3 tools/webgpu_pipeline_warmup/bake_manifest.py \
  http://<host>:8125/index.html tools/webgpu_pipeline_warmup/record.js 660 \
  http://<host>:8125/manifest
cp /tmp/grit_manifest.json warmup/windows.json   # serve.py writes here
# repeat on macOS -> warmup/macos.json
```

## Measure

```bash
# baseline
CDP_BASE=http://127.0.0.1:9333 python3 tools/webgpu_pipeline_warmup/measure.py \
  http://127.0.0.1:8125/index.html baseline 650
# with warm-up (blocking)
CDP_BASE=http://127.0.0.1:9333 python3 tools/webgpu_pipeline_warmup/measure.py \
  'http://127.0.0.1:8125/index.html?warmup_block=1' warm 650 \
  tools/webgpu_pipeline_warmup/replay.js
```

## Measured results (Godot TPS demo web build, Dec 2026)

Same build (`772af0bebb8`, threaded, encrypted 597 MB PCK), diagnostic
`webgpu/debug/*` build with phase counters, headless Chromium 158, cold profile,
fresh page per run. Windows: Edge 158 / RTX 5060 Ti. macOS: Chrome 158 / M5.

| metric | Windows baseline | Windows warm-up | macOS baseline | macOS warm-up |
|---|---:|---:|---:|---:|
| page -> menu ready | 44.1 s | 74.2 s* | 11.4 s | 8.8 s |
| Play -> level resources loaded | 124.2 s | 25.3 s | 19.4 s | 3.5 s |
| level add -> next frame | 89.1 s | 12.2 s | 9.8 s | 0.6 s |
| 16-step visual warm-up | 113.8 s | 31.0 s | 23.8 s | 1.7 s |
| **Play -> playable** | **235.1 s** | **56.5 s (4.2x)** | **43.3 s** | **5.25 s (8.2x)** |
| page -> playable (incl. bake pass) | 285.2 s | 138.5 s (2.1x) | 63.4 s | 22.7 s (2.8x) |

`*` includes ~54 s of blocking manifest replay on Windows (650 pipelines,
async-concurrent). With a progress UI or background replay this moves behind the
loading screen instead of disappearing.

Remaining Windows gap: ~160 render pipelines created during the 16-step warm-up
still miss the manifest (device-feature-dependent descriptors not captured in
that run), plus ~22 s of engine-side shader-module compilation that the manifest
cannot pre-empt. A second bake pass that plays through the warm-up phase with
longer settle time should close most of that.

## Integration notes

- The replay must run before the engine creates its pipelines; inject the
  script in the export shell before `engine.startGame()` and deliver the
  per-platform manifest next to the export (`<export>/warmup/<platform>.json`).
- v1 can block device creation (`warmup_block=1`) and show a shell progress
  indicator; v2 should run in the background with priority ordering (menu
  pipelines first) and gate only on pipelines not yet cached.
- Manifests are large (44 MB JSON, ~7 MB gzip for the TPS demo); serve with
  gzip/brotli and long cache headers and bake per platform in CI.
- "Use all physical cores": WebGPU gives no control over the GPU-process
  compile thread pool, and browsers expose only `navigator.hardwareConcurrency`
  (logical). The replay submits every pipeline at once (no fixed batch/limit);
  observed parallelism saturates at ~6-7x, which is the browser's pool, not a
  constant in this code. Engine-side worker pools already size themselves from
  `navigator.hardwareConcurrency` via the pthread settings.

## Persistence across page loads / browser restarts

WebGPU has no persistent pipeline-cache API: compiled pipelines live only in
the GPU process's per-device caches, so **every page load (reload, new tab, or
browser restart) recompiles them**. Measured on the deployed TPS site: a repeat
load in the *same* fresh browser process with `?warmup=0` took the same
Play->playable time as a cold load (~232 s on Windows), even though a
second `GPUDevice` inside one page can reuse the GPU-process pipeline cache
(a microbenchmark shows 0 ms re-creation). The cache does not survive a new
page/device context.

`shell_warmup.js` (the drop-in loader deployed next to the export) therefore
defaults to **background** warm-up: the page loads and the menu appears
immediately, while the manifest compiles behind it; `?warmup=block` blocks
device creation (fastest Play, slowest page load), `?warmup=0` disables the
warm-up. Real persistence would need either fewer/smaller pipelines (web
variant stripping, a lean manifest), a future browser pipeline-cache API, or a
native build whose Vulkan pipeline cache can be written to disk.

## Final deployed variant (TPS demo, Dec 2026)

Two further changes were applied for the deployed test build:

1. **Variant stripping (web only)** in `menu/settings.gd`: GI -> LightmapGI,
   SSAO/SSIL/volumetric fog/TAA/MSAA/FXAA off, bilinear upscaling instead of
   FSR2 (no FSR2 compute pipelines). Pipeline count fell from 669 shaders /
   650 pipelines (menu+level+in-game prewarm) to 478 shaders / 465 pipelines,
   and the manifest shrank 44 MB -> 23 MB (3.5 MB gzip).
2. **Removed the in-game GDScript pre-warm loop** (`menu/menu.gd`
   `_prewarm_level`, the 16 visual-reveal step loop). Pipeline warm-up is now
   purely the shell manifest pass; the level is instantiated and handed to
   `main` directly.

Because the in-game reveal loop is gone, the deployed manifest is the **full**
set of menu + level pipelines (baked without trimming; `window.__GRIT_TRIM_MARKER`
defaults to a TPS milestone string that no longer exists, so recording runs to
the dump point).

Deployed cold-run measurements through the webserver (fresh browser profiles,
blocking warm-up):

| metric | Windows (Edge/RTX 5060 Ti) | macOS (Chrome/M5) |
|---|---:|---:|
| warm-up replay | 30.2 s (465 pipelines) | 4.1 s (467 pipelines) |
| page -> playable | 60.9 s | 29.5 s |
| Play -> playable | 12.7 s | 10.7 s |
| previous deploy (no stripping, in-game prewarm) | 145 s page / 61 s Play | 74.9 s page / 46 s Play |
| cold baseline (no warm-up, old unstripped build) | 232-254 s Play | 183-233 s Play |

The default loader mode is `background` (page/menu load normally, compilation
continues behind the menu; `?warmup=block` blocks for the fastest Play,
`?warmup=0` disables). Note the compile is still paid once per page load: WebGPU
provides no persistent pipeline cache.

## Export panel integration (any WebGPU web project)

The warm-up is now driven by the **HTML5 export preset**, not by project scripts
or by hand-editing `index.html`. The Web export panel gains a "WebGPU" section:

| preset option | values | meaning |
|---|---|---|
| `webgpu/warmup_mode` | `Disabled` / `Background` / `Blocking` (default `Background`) | background = engine boots while pipelines compile; blocking = delay engine start until all manifest pipelines are compiled; disabled = baseline |
| `webgpu/warmup_manifest` | directory path, default `res://warmup` | files in it (e.g. `grit_manifest_win.json.gz`, `grit_manifest_mac.json.gz`) are copied to `<export>/warmup/`; the loader picks one by platform |
| `webgpu/auto_bake_manifest` | bool, default `true` | capture a startup pipeline manifest from a temporary local browser preview during export |
| `webgpu/bake_wgsl` | bool, default `false` | capture this project's runtime-translated WGSL shader stages during the same export preview and ship them as a compact compressed sidecar |
| `webgpu/quality_lean_profile` | bool | for exports using project settings for quality: overrides MSAA/TAA/FXAA/scaling-mode/directional+positional soft-shadow quality to lean values while packing the PCK (restored immediately after) |

On export the plugin writes `<export>/grit_warmup.js`,
`<export>/grit_warmup_config.js`, copies the manifest directory, and injects
both scripts into the HTML `<head>` before the engine starts. URL switches still
win over the preset: `?warmup=block`, `?warmup=background`, `?warmup=0`,
`?warmup_manifest=<file>`.

### Export-time project WGSL bake

`webgpu/bake_wgsl` removes the remaining cold-start Tint work for project
material/scene shader variants. It works even with warm-up disabled, and
reuses the warm-up preview when both options are on (one browser run).

During the preview the driver exposes only stages that actually needed Tint or
the persistent cache — built-in entries already in the template's precompile
table are not duplicated. The capture page encodes them as a sorted binary
`GWSL` table (`uint64` SPIR-V hash, length-prefixed WGSL), gzip-compresses it
with `CompressionStream`, and POSTs it to the loopback helper, which writes
`<export>/grit_wgsl_bake.bin`. On game load the existing warm-up loader fetches
that file (build-stamped cache-buster), inflates it and fills a JS hash map
before WebGPU device creation, so the driver can serve WGSL synchronously
without Tint. A missing, empty or corrupt bake is silently ignored and the
normal Tint/persistent-cache path runs; export never fails because capture was
unavailable. Like the manifest bake, coverage is startup shaders reached during
the preview; shaders loaded only after Play still use Tint.

The sidecar is deliberately outside the PCK and ~5-6x smaller than its raw
WGSL on typical tests: a minimal Forward+ scene's 21 remaining modules
(877 KB raw) compress to 156 KB, with the template's PCK and wasm unchanged.

Bake per platform into the project's `res://warmup/` folder with the CDP tooling
above (or add a `warmup/` step to CI). The engine changes live in the web export
plugin (`platform/web/export/export_plugin.cpp`) plus the generated loader header.

Note that game-runtime feature toggles (e.g. a demo's Settings screen choosing
GI type / SSAO) cannot be forced generically by the exporter - `lean_profile`
covers engine project settings; games that own their quality settings should
apply a web preset in their own settings code (TPS demo does this, see
`menu/settings.gd`).

### Export loader scheduling and cache

The export uses `shell_warmup.js`. The earlier `replay.js` is a standalone measurement
prototype. The loader keeps independent caches per GPU device and assigns a numeric ID
to each distinct WGSL module. Pipeline keys include the stage IDs, pipeline type, layout,
constants and remaining descriptor state. The on-disk manifest format is unchanged.

Background mode alternates render and compute requests, limits replay to 16 outstanding
jobs and yields after roughly 6 ms of setup work where possible. Blocking mode starts all
jobs before waiting for completion. An async engine request can join a pending replay job.
A rejected job can be retried. Synchronous requests can use completed pipelines immediately,
but must create a pipeline if compilation is still pending. Disabled mode leaves GPU methods
untouched.

Run `node --test tools/webgpu_pipeline_warmup/test_shell_warmup.js` from the repository root.
These tests use simulated devices. For browser comparisons, use the same scene, settings and
manifest in each run, then compare cold startup, time to gameplay and frame-time percentiles.

## One-command baking (CI)

`bake.py` packages the whole bake flow: it starts a COOP/COEP server for the
export, launches (or connects to) the browser, injects the recorder, plays
through the menu, records until the configured marker, and writes a gzipped
manifest whose metadata (browser/platform tag, engine build string) is validated
by the loader at runtime.

```bash
# Chromium, launches a headless browser and serves the export:
python3 tools/webgpu_pipeline_warmup/bake.py --browser chromium \
  --serve-dir build/web --out res://warmup/grit_manifest_chromium-mac.json.gz \
  --done-marker '[TPS-LOAD] level added'

# Firefox (macOS needs dom.webgpu.enabled=true; bake.py writes a temp profile):
python3 tools/webgpu_pipeline_warmup/bake.py --browser firefox \
  --serve-dir build/web --out res://warmup/grit_manifest_firefox-mac.json.gz \
  --done-marker '[TPS-LOAD] level added'

# Remote browser already running with --remote-debugging-port (e.g. Windows CI):
python3 tools/webgpu_pipeline_warmup/bake.py --browser chromium --no-launch \
  --browser-port 9222 --port 8126 --url http://ci-host:8126/index.html \
  --serve-dir build/web --out res://warmup/grit_manifest_chromium-win.json.gz \
  --done-marker '[TPS-LOAD] level added'
```

`--done-marker` is the project's "first level frame is on screen" console line;
without it the tool records `--settle` seconds after the play key. Manifests are
tagged `chromium|firefox|safari` + `win|mac|linux`; the loader refuses a manifest
baked for a different tag and logs the engine build it was baked with.

## Firefox status (M2, Dec 2026)

The WebGPU spec has no RGB10_A2 storage-texture format. Chromium/Dawn accepts it;
conformant backends (Firefox) reject the bind group layouts, which made Firefox log
"WriteOnly access to storage textures with format Rgb10a2Unorm is not supported"
and drop the sky-radiance octmap compute pipelines. Fixed at the source:

- the WebGPU driver now reports RGB10_A2 storage images as unsupported on
  browsers that follow the spec (Firefox), and
- `RendererSceneRenderRD` checks octmap storage support for both the preferred
  color format and the eagerly-compiled RGB10_A2 variants, selecting the existing
  raster octmap path when either cannot be a storage image. Chromium keeps the
  compute path.

Result on macOS Firefox (WebGPU enabled via `dom.webgpu.enabled=true`):
**0 WebGPU validation errors**, 455-pipeline Firefox manifest replay in ~1.5 s,
page->level ~22 s, Play->playable ~11 s. Windows Firefox gets past the WebGL2
gate now; WebGPU support itself still depends on Firefox's D3D12 availability.
Manifests remain per browser+platform (`bake.py` records with warm-up disabled so
a bake never records its own replay).

### Windows Firefox: "WebGPU adapter not found"

On Windows, Firefox's gfx blocklist can disable WebGPU even on WebGPU-capable
hardware. One machine that hits this runs Sunshine/Moonlight with a virtual
display adapter: Firefox's graphics sanity test reports that adapter as the
primary GPU (`sanity-test.device-id` `0x000e`, next to the real iGPU `0x164e`),
the `WEBGPU` feature ends up `Blocklisted`, and `navigator.gpu.requestAdapter()`
resolves `null` instantly for every option (default, high-performance,
low-power, forceFallbackAdapter). `navigator.gpu` is present, so the shell gets
all the way to the device request and aborts with **WebGPU adapter not found.
Your GPU may not support WebGPU.** — the generic message is misleading here.

Fix: force WebGPU past the blocklist in the Firefox profile, e.g. a `user.js`
next to `prefs.js` in the profile directory:

```js
user_pref("gfx.webgpu.ignore-blocklist", true);
```

`dom.webgpu.enabled` is already `true` on Windows release builds; only the
blocklist override was required. Restart Firefox. Verified on Firefox 162 /
Windows 11 26300 / RTX 5060 Ti: the deployed TPS demo boots
`WebGPU 1.0 - Forward+` and loads the level.

For the deployed site the warm-up manifests now cover all four combinations:
`chromium-mac`, `chromium-win`, `firefox-mac` and (since Dec 2026)
`firefox-win`. The Windows Firefox manifest was baked on the Windows 11 /
Firefox 162 box with the browser driven over BiDi:

```bash
# Windows Firefox already running with --remote-debugging-port 9364; its profile
# has gfx.webgpu.ignore-blocklist=true and dom.securecontext.allowlist=192.168.2.1
python3 tools/webgpu_pipeline_warmup/bake.py --browser firefox --no-launch \
  --browser-port 9364 --serve-dir build/web --port 8125 \
  --url http://192.168.2.1:8125/index.html \
  --out res://warmup/grit_manifest_firefox-win.json.gz \
  --done-marker '[TPS-LOAD] level added'
# -> 462 shaders, 1182 bgls, 328 layouts, 279 render + 166 compute pipelines,
#    tag firefox-win, engine '[cfe220f7000]' (3.36 MB gz, 22.2 MB raw)
```

The bake host serves the export over plain HTTP, so the profile needs
`dom.securecontext.allowlist` on top of the blocklist pref. Close other Firefox
windows during the bake so the recorded window is not occlusion-suspended —
Firefox can otherwise kill its GPU process (`Killing GPU process due to IPC
reply timeout`) and the bake loses its device mid-play-through.

### Known Windows Firefox pipeline failures (D3D12; Vulkan backend avoids them)

With WebGPU forced on, Windows Firefox 162 still logs 9 WebGPU `GPUInternalError`
failures during a play-through, on both the old `9ff6fe7b9af` build and the
latest `cfe220f7000` build: `Device::create_render_pipeline` returns D3D12
`0x80070057` ("The parameter is incorrect") for `SceneForwardClusteredShaderRD`
variants 9, 10 (ubershader depth passes) and 19 (separate-specular colour pass).
Firefox's WGSL→HLSL path (naga + DXC) is the suspect: Chromium/Dawn creates the
same pipelines with zero errors. The demo still boots and loads the level;
impact on shadows/specular is unverified. Warm-up manifests are unaffected —
they only replay the descriptors the engine successfully issued.

#### Vulkan backend: fast on paper, but it crashes the GPU process

Firefox's shipped wgpu on Windows also includes the Vulkan backend, selectable
per profile with a second pref:

```js
user_pref("gfx.webgpu.ignore-blocklist", true);
user_pref("dom.webgpu.wgpu-backend", "vulkan"); // "vulkan" or "vk"
```

An adapter does appear (it exposes the Vulkan-only `clip-distances` feature),
and the numbers look like a huge win on a LAN export: 445 warm-up pipelines are
submitted in ~0.4 s (vs 112.5 s on D3D12) and none hit the D3D12 shader errors.
**But it is not usable in Firefox 162 on this setup.** On the deployed site
(HTTPS, `cfe220f7000`, `firefox-win` manifest) the Vulkan GPU process aborts
during startup:

```
[GFX1-]: CompositorBridgeChild receives IPC close with reason=AbnormalShutdown
[Godot] WebGPU device lost (reason: unknown): WebGPUChild destroyed
[Godot-WebGPU] DEVICE LOST: reason=unknown | WebGPUChild destroyed
```

The device is lost at ~1 s and the WebGPU child is destroyed again later
(~19-30 s). This reproduced **with and without** the warm-up replay
(`?warmup=0`), so it is the backend, not the manifest. On the same site/build,
D3D12 ran a 150 s menu + Play-through monitor with **zero** device-loss events.
The blocklist override is also still required: Vulkan without
`gfx.webgpu.ignore-blocklist` still resolves `requestAdapter()` to `null` (the
gfx blocklist disables WebGPU before the backend is chosen).

So keep D3D12 as the supported Windows Firefox configuration. Vulkan is an
untested, unsupported wgpu backend there (Mozilla only ships/tests D3D12 on
Windows and their bug tracker discusses removing `dom.webgpu.wgpu-backend`).
If you see `WebGPU device lost` in Firefox on Windows, check `about:config` for
a stray `dom.webgpu.wgpu-backend=vulkan` and remove it; if the GPU process is
killed with `Killing GPU process due to IPC reply timeout` instead, the page
window was probably occluded/backgrounded during heavy shader compilation.

