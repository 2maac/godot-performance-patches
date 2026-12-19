# 0004-webgpu-driver — WebGPU RenderingDevice / RenderingContext driver

**Layer paths:** `patches/0004-webgpu-driver/` (this directory)
**Files covered:** 37 listed paths — 36 currently change the tree (33 added, 3 modified) and 1 is listed but byte-identical to upstream (`platform/web/api/api.cpp`); authoritative list: [`0004-webgpu-driver.layer`](0004-webgpu-driver.layer)
**Order:** 4 of 10 — applied after `../0003-web-html5-fast-export/README.md` and before `../0005-engine-renderer-patches/README.md`
**Upstream base:** Godot 4.8-stable (`6b1d9928daae3867beddb1110a99468b4b09cf34`), pinned in [`../upstream.lock`](../upstream.lock).
**Related layers:**
- `../0003-web-html5-fast-export/README.md` — the web platform/export that builds and ships this driver.
- `../0005-engine-renderer-patches/README.md` — engine-side renderer seams this driver plugs into (traits, async hooks, SDFGI/VoxelGI consumption, MABA effect, PCK decode); several `rendering_device*` / `main.cpp` files touched by this driver's feature work live there.
- `../0006-thirdparty-vendored/README.md` — the vendored Tint/SPIRV-Tools trees this driver links.
- `../0007-tools-fixtures-docs/README.md` — `tools/grit_build.py` web template build flags, WebGPU driver notes/tests under `webgpu/tests/`, `drivers/webgpu/wgsl_precompile.py` usage.

This is the layer that makes **Forward+ run in the browser**: a `RenderingDeviceDriver` /
`RenderingContextDriver` pair targeting WebGPU through Emscripten's **emdawnwebgpu** (Dawn)
port, plus the SPIR-V→WGSL translation path, the WebGPU project-settings section, and the
asynchronous pipeline-compilation machinery. It is a rebase of the komm64 WebGPU driver to
Godot 4.8-stable with local correctness/perf fixes.

The web build is **WebGPU-only**: there is no WebGL 2 / Forward Mobile web backend (`0003`'s
`detect.py` rejects it). Native builds keep Godot's normal Metal/Vulkan/D3D12 drivers; this
layer only additionally touches the Vulkan/Metal interface points required by the shared
`RenderingDevice` API changes (see §9).

---

## 1. What this layer adds

| area | files | what |
|---|---|---|
| Driver core | `drivers/webgpu/rendering_device_driver_webgpu.{h,cpp}` (~5k lines) | buffers, textures, samplers, pipelines, render/compute passes, draw/dispatch, push-constant ring, readback, resource traits |
| Context/swap chain | `drivers/webgpu/rendering_context_driver_webgpu.{h,cpp}` | import the page-provided `GPUDevice`, create the surface from `#canvas`, present via `WGPUSurfaceTexture` |
| Shader container | `drivers/webgpu/rendering_shader_container_webgpu.{h,cpp}`, `drivers/webgpu/wgsl_cache_blob.h` | stores SPIR-V in the shader container; converts to WGSL with Tint; persistent WGSL cache blob |
| SPIR-V preprocessing | `drivers/webgpu/spirv_preprocess.{h,cpp}` (~1.7k lines), `drivers/webgpu/spirv_to_wgsl.{h,cpp}` | split combined image samplers, rewrite push constants to storage-buffer binding 120, depth/position-Y/point-size fixups, descriptor-array flattening, then Tint |
| Tint integration | `drivers/webgpu/tint_wrapper.{h,cpp}`, `drivers/webgpu/tint_cli/*` | C++20 isolation wrapper around Tint; standalone/fuzz CLI for offline translation and regression fixtures |
| Format/webgpu objects | `drivers/webgpu/pixel_formats_webgpu.h`, `drivers/webgpu/webgpu_objects.h` | Godot `DataFormat` → `WGPUTextureFormat` table; GPU object wrappers |
| Project settings | `drivers/webgpu/webgpu_project_settings.{h,cpp}` | registers the `webgpu/*` settings section (see §6) |
| Async pipelines | `drivers/webgpu/rendering_device_driver_webgpu.cpp` (async path) | `wgpuDeviceCreateRenderPipelineAsync` + per-frame completion queue (see §5) |
| Build glue | `drivers/webgpu/SCsub`, `drivers/webgpu/README.md`, `drivers/SCsub`, `drivers/webgpu/wgsl_precompile.py`, `drivers/webgpu/tint_cli/*` | compile Wiring `webgpu=yes`, `--use-port=emdawnwebgpu`; WGSL precompile helper |
| Shared RD interface | `platform/web/api/api.cpp` (listed; may be unmodified) | web `RenderingDevice` surface API |
| Vulkan compatibility | `drivers/vulkan/rendering_device_driver_vulkan.{h,cpp}` | `buffer_flush(BufferID, uint32_t used_size)` signature with unused size (dynamic upload trimming) |

The layer does **not** contain the engine-side consumers. In particular the `RenderingDevice`
async API + per-frame poll (`servers/rendering/rendering_device.{h,cpp}`), the
`RenderingDeviceDriver` trait declarations (`servers/rendering/rendering_device_driver.{h,cpp}`),
`main.cpp`'s settings/frame-profile/warm-up hooks and the Forward+ specialized-pipeline request
(`render_forward_clustered`, `pipeline_hash_map_rd.h`) are in layer `0005`; this README documents
them where they define the driver contract (§5, §6).

---

## 2. Architecture

```
┌─────────────────────────────────────────────────────────┐
│  Godot RenderingDevice (servers/rendering/)             │
│    ↕ RenderingDeviceDriver interface                     │
├─────────────────────────────────────────────────────────┤
│  RenderingDeviceDriverWebGPU   (this driver)             │
│    • Buffers, Textures, Samplers, Pipelines, Draw calls  │
│    • Push constant ring buffer emulation (group 3)       │
│    • Subpass flattening (each subpass → render pass)     │
│    • SPIR-V → WGSL translation (Tint, linked in)         │
├─────────────────────────────────────────────────────────┤
│  RenderingContextDriverWebGPU                            │
│    • Device import from JS pre-initialized GPUDevice     │
│    • Surface creation from HTML canvas (#canvas)         │
│    • Swap chain management via WGPUSurfaceTexture        │
├─────────────────────────────────────────────────────────┤
│  emdawnwebgpu (Emscripten port)                          │
│    • Dawn WebGPU C API → browser WebGPU JS API           │
└─────────────────────────────────────────────────────────┘
```

Key design decisions inherited from the upstream komm64 driver (and maintained here):

- **Push constants are emulated.** WebGPU has no push constants. A **256 KB ring buffer**
  (read-only storage, binding **120** in group **3**) with 256-byte-aligned slots and dynamic
  offsets; each draw advances the ring offset; dirty-state tracking skips unchanged data; the
  bind group is created once and reused with dynamic offsets.
- **Subpasses are flattened.** WebGPU has no subpasses; each Godot subpass becomes a separate
  `WGPURenderPassEncoder`, with load/store ops derived from Godot's subpass configuration.
- **Shaders are translated at runtime.** GLSL → SPIR-V at build time (glslang) → WGSL at
  runtime by Tint, linked in as C++. `spirv_preprocess.cpp` runs before Tint: combined
  image-samplers split into separate texture + sampler bindings, push-constant blocks rewritten
  to the binding-120 storage buffer, plus depth-image flags, position-Y negation and point-size
  fixups; `spirv_to_wgsl.cpp`/`tint_wrapper.cpp` isolate the C++20 Tint headers from the engine
  build. Engine built-in variants are precompiled offline by `wgsl_precompile.py` into a
  hash-indexed WGSL table, and specialization constants use WGSL `override` pipeline constants
  (avoiding per-specialization Tint); project material scene shaders still run Tint on a cold
  load. There is **no PCK shader bake** (see §7).
- **Barriers are no-ops.** WebGPU tracks resource hazards automatically; all barrier/sync
  commands do nothing. The compute-pass splitter still tracks usage to split passes where the
  driver needs explicit scopes (see the audit in §8).
- **Buffer mapping is async.** The driver keeps a CPU-side shadow buffer and flushes to the GPU
  with `wgpuQueueWriteBuffer()` on unmap; reads use `wgpuBufferMapAsync` callbacks, with a
  frame-deferred `texture_get_data`/`buffer_get_data` readback path.
- **Bind groups are adapted at draw time.** When a shader's expected layout does not match the
  uniform set's layout (specialization-constant variants, merged push-constant layouts), the
  driver creates adapted bind groups on the fly from the shader's layout, with a cache.
- **Descriptor arrays of textures/images degrade to element 0** (`spirv_preprocess.cpp`
  `flatten_binding_arrays`, plus the WGSL text fallback in the driver) — WebGPU has no
  `sized_binding_array` in the target browser. The engine works around this with per-cascade
  bindings and the `API_TRAIT_TEXTURE_BINDING_ARRAYS_UNSUPPORTED` trait (see `0005`).

Known limitations (as recorded in the driver README and the audit):

- **Max 4 bind groups** (WebGPU spec) — Godot uses sets 0–3; set 3 is shared between material
  uniforms and the push-constant ring.
- **No 3-component texture formats** — RGB8/RGB16F/RGB32F map to RGBA equivalents.
- **No multi-draw-indirect** — each indirect draw is dispatched individually.
- **No subgroup operations** — `LIMIT_SUBGROUP_IN_SHADERS` reports 0.
- **No timestamp writes on normal pages** — GPU frame time is measured wall-clock around
  `wgpuQueueOnSubmittedWorkDone` instead (`get_last_frame_gpu_time_usec()` in `0005`).
- **No synchronous readback** — readbacks are async and frame-deferred.

Browser compatibility recorded by the driver README: Chrome 113+, Safari 18+ and Firefox
(desktop macOS) at "all demos/benchmarks pass"; Android Chrome ~99 %; iOS Safari "mostly".
The HTML export shell detects WebGPU availability and shows a clear error if unsupported.

---

## 3. File map

| file | role |
|---|---|
| `drivers/webgpu/README.md` | upstream driver architecture write-up (kept in-tree) |
| `drivers/webgpu/SCsub` | builds the driver when `webgpu=yes`; links Tint/SPIRV-Tools; wasm flags |
| `drivers/webgpu/rendering_device_driver_webgpu.{h,cpp}` | main driver: buffer/texture/sampler/pipeline objects, command encoding, render/compute passes, push-constant ring, readback conversions, `[PERF]`/`[FRAME]` instrumentation gates, async pipeline completions, format promotion, WGSL post-processing/scanners |
| `drivers/webgpu/rendering_context_driver_webgpu.{h,cpp}` | device import, surface/swap-chain management, adapter/device limits reported |
| `drivers/webgpu/rendering_shader_container_webgpu.{h,cpp}` | shader container (SPIR-V storage + WGSL conversion/caching) |
| `drivers/webgpu/spirv_preprocess.{h,cpp}` | SPIR-V pass pipeline before Tint (sampler splitting, push constants, binding-array flattening, depth/Y/point fixes) |
| `drivers/webgpu/spirv_to_wgsl.{h,cpp}` | Tint entry points and post-translation fixups |
| `drivers/webgpu/tint_wrapper.{h,cpp}` | narrow C++20 isolation layer for Tint |
| `drivers/webgpu/tint_cli/` | standalone Tint CLI + fuzzers (`main.cpp`, `fuzz/`) plus minimal Godot-ish headers so it builds outside the engine |
| `drivers/webgpu/webgpu_project_settings.{h,cpp}` | `webgpu/*` project settings registration + typed getters |
| `drivers/webgpu/webgpu_objects.h` | WGPU object wrappers (`WGBuffer`, `WGTexture`, `WGShader`, …) |
| `drivers/webgpu/pixel_formats_webgpu.h` | `DataFormat` → `WGPUTextureFormat` table and promotion rules |
| `drivers/webgpu/wgsl_cache_blob.h` | persistent WGSL cache blob layout |
| `drivers/webgpu/wgsl_precompile.py` | offline WGSL precompile helper for the persistent cache |
| `drivers/SCsub` | driver-selection/build glue |
| `drivers/vulkan/rendering_device_driver_vulkan.{h,cpp}` | `buffer_flush(buffer, used_size)` compatibility signature (Vulkan ignores the size) |
| `platform/web/api/api.cpp` | web `RenderingDevice` surface API (listed in the layer; check `git diff` for whether it is currently modified) |

---

### Runtime bookkeeping

- Each destination buffer tracks the union of pending shadow writes. It enters the upload queue once per flush, in first-write order. The queued range is separate from the active mapping's dirty range.
- Material sets with dynamic buffers can skip a render bind only when the group, offset count and every offset match the recorded state. Push-constant groups still use the ring offset. Starting a new subpass invalidates the render bind cache.
- Compute dispatches compare pending texture uses directly with prior reads and writes. The pass retains unique texture, mip and layer ranges in reusable vectors. Internal pass restarts clear the history and retain the current sets. A pipeline switch resets the pending sets. The soft limit of 128 ranges per access type bounds search costs between dispatches.

## 4. Async pipeline compilation (on by default)

Source of truth: the engine-side trait + RD API are in `0005`; the driver implementation and the
`webgpu/async_pipeline_compilation` setting are here.

**Why.** On the Web build the engine has no background-thread pipeline compilation: the
browser's `GPUDevice` is owned by the page's main thread, so a `createRenderPipeline()` call
blocks the engine frame while the browser's GPU process translates WGSL to the backend language
and compiles the pipeline. On Windows that is Dawn's D3D12 path (Tint WGSL→HLSL + DXC → DXIL +
the driver's PSO compile), and a heavy Forward+ scene pays it once per specialized material
pipeline — seconds to tens of seconds per level load, frozen on the loading/first-level frame.
`GPUDevice.createRenderPipelineAsync()` exists for exactly this: the pipeline object is returned
later by a Promise and the compiler runs in the browser's GPU process while the page keeps
rendering.

**What the stack does.**

1. Driver trait `API_TRAIT_ASYNC_PIPELINE_COMPILATION` plus
   `RenderingDeviceDriver::render_pipeline_create_async()` and
   `poll_async_pipeline_creations()` (declared in `0005`'s
   `servers/rendering/rendering_device_driver.{h,cpp}`).
2. `RenderingDevice::render_pipeline_create_async()` (in `0005`) shares the full synchronous
   validation and `RenderPipeline` bookkeeping with `render_pipeline_create()`, but hands the
   driver a heap context and returns an empty RID. `RenderingDevice::_begin_frame()` calls
   `poll_async_pipeline_creations()` once per frame (after the frame-fence stall); finished
   driver pipelines become RIDs and are delivered to the per-pipeline callback.
3. This driver builds the same `WGPURenderPipelineDescriptor` as the synchronous path and calls
   `wgpuDeviceCreateRenderPipelineAsync(..., WGPUCallbackMode_AllowSpontaneous)`. The
   completion callback fires from the JS microtask queue between engine frames and only queues
   `{job, pipeline}`; it performs no GPU work. `poll_async_pipeline_creations()` drains that
   queue and wraps the finished `WGPURenderPipeline` (specialized shader modules, stencil
   reference, depth-write flag). Strip topologies need a second Uint16 pipeline, so they stay
   synchronous but still report through the same completion queue.
4. The Forward+ scene shader requests **specialized** (non-ubershader) pipelines through the
   async path. The draw loop keeps using the ubershader variant until the specialized pipeline
   arrives (the `PipelineHashMapRD` compiled-queue mechanism that native background compilation
   also uses). Ubershader variants stay synchronous: the loader waits for them and they are the
   fallback every draw needs immediately.

**Measured effect** (TPS demo, forward_plus/WebGPU, `threads=no`, unbaked shaders; headless
Chrome 158 on macOS (M5) and headless Edge 158 on Windows 11 (RTX 5060 Ti); cold = fresh browser
profile, warm = second load in the same session; "Total" = Play pressed → level running):

| | macOS sync | macOS async | Windows sync | Windows async |
|---|---:|---:|---:|---:|
| sync `createRenderPipeline` total, cold | 0.01 s | 0.004 s | **7.25 s** | **0.006 s** |
| level compile/render phase, cold | 22.9 s | 20.7 s | 93.6 s | **71.0 s** |
| Play→level running, cold | 43.6 s | 41.5 s | 200.7 s | **159.2 s** |
| Play→level running, warm session | 10.0 s | 10.9 s | 134.7 s | **117.8 s** |

Those A/B runs used a `threads=no` export. The later published TPS site used an HTML5 Fast
`threads=yes` + encrypted V2 export where the async path is also active (2026-12-04 headless
Chrome/WebGPU check: 229 sync `createRenderPipeline` calls / 3.3 ms; Play→level 21.4 s, level
running 49.4 s). Measuring no longer needs a game-side API: the periodic
`[WebGPU] stats {…}` line from `webgpu/debug/stats_interval_ms` includes
`async_pipelines_pending` and the async-pipeline counters. The setting is read at driver
creation, so changing it needs an editor restart/re-export.

Rendering output is identical with and without the async path (A/B screenshots), and no run
logged `asynchronous render pipeline creation failed`. On macOS the win is small because
Dawn/Metal already defers pipeline creation; the change matters on backends where pipeline
creation blocks. It does not remove the other Web costs: shader-module creation (SPIR-V→WGSL in
wasm and the browser's WGSL→HLSL compile), ubershader precompiles waited on by the loader, and
the level asset load stay synchronous.

**Compute pipelines.** With the same setting enabled, `compute_pipeline_create` starts
`wgpuDeviceCreateComputePipelineAsync`. The driver retains the module, layout and specialization
data until the pipeline wrapper and the callback have each released the job. At first bind,
the driver consumes the completed handle or creates the exact pipeline synchronously. An early
bind can therefore pay for both requests. Late results are released, including when a pipeline
is freed before its first bind. Compute jobs use their own completion state and do not appear in
the render completion queue. Disabling the setting restores synchronous driver creation.

**Demo-side integration pattern (game-side, not tracked in this repo).** The engine-side async
path hides pipeline compile time behind the ubershader fallback, but the loading screen still
has to keep painting: after the level scene has loaded, instantiate it once behind the loading
UI, hide its drawables (plus spawned actors), add it to the tree with gameplay processing
disabled, reveal drawables in batches with one frame between batches, then hand the already
warmed node to the main scene instead of instantiating it again. Each batch compiles the
shaders/pipelines it newly needs while the loading UI is visible.

**Files:** `drivers/webgpu/rendering_device_driver_webgpu.{h,cpp}` (async implementation,
completion queue, reads `webgpu/async_pipeline_compilation`);
`servers/rendering/rendering_device_driver.{h,cpp}` (trait + virtuals, in `0005`);
`servers/rendering/rendering_device.{h,cpp}` (async API, per-frame poll, pending bookkeeping, in
`0005`); `servers/rendering/renderer_rd/pipeline_hash_map_rd.h` (failed-async caching, in
`0005`); `servers/rendering/renderer_rd/forward_clustered/scene_shader_forward_clustered.cpp`
(async request for specialized pipelines, in `0005`).

---

## 5. The "WebGPU" project-settings section

All WebGPU diagnostics, console output, async-compilation control and warm-up are **project
settings**. There is no GDScript API for them (the former `WebGPU` singleton was removed): the
frame profiler and the driver's debug/console output only ever run when a project opts in, so a
shipped game's browser console carries nothing but real errors/warnings.

The settings are registered here (`drivers/webgpu/webgpu_project_settings.{h,cpp}`) from
`Main::setup()` (`initialize_webgpu_project_settings()`, in `0005`'s `main/main.cpp`) so they
exist before the renderer and driver are created. Editor builds and HTML5 Fast templates compile
the settings file; native templates do not register or read them.

| setting | default | what it does |
|---|---|---|
| `webgpu/debug/console` | `false` | WebGPU diagnostic console output: adapter/device/limits line at startup, per-shader translation/cache diagnostics, resource-format/validation instrumentation, heavy JS pipeline/shader-module diagnostic patches. Off = silent. |
| `webgpu/debug/frame_profile` | `false` | The engine's built-in hitch/frame profiler: one `[FRAME n] <ms> \| phys … viewports … end_frame …` line per frame slower than `webgpu/debug/frame_profile_slow_ms`, with per-phase breakdown and WebGPU object-churn counters. |
| `webgpu/debug/frame_profile_slow_ms` | `40` | Slow-frame threshold for the line above (ms). |
| `webgpu/debug/frame_counters` | `false` | `[DBGFRAME]` line per frame with ring-buffer/pass/flush counters (used to be `rendering/webgpu/debug_frames`). |
| `webgpu/debug/hitch_log_ms` | `0` | `[HITCH]` line for frames at/over this many ms (0 = off; used to be `rendering/webgpu/hitch_log_ms`). |
| `webgpu/debug/perf_1hz` | `false` | 1 Hz `[PERF]`/`[PERF] create:` summary lines (frame stats plus cumulative shader/pipeline/Tint costs). |
| `webgpu/debug/stats_interval_ms` | `0` | When > 0, prints a `[WebGPU] stats {…}` dump (shader/pipeline counts and timings, WGSL cache hits/misses, pending async pipelines) at this interval. |
| `webgpu/async_pipeline_compilation` | `true` | Asynchronous render and compute pipeline compilation (see §4). Used to be `rendering/webgpu/async_pipeline_compilation`. |
| `webgpu/warmup/ubershader_pipelines` | `false` | One-shot warm-up after the first drawn frame: precompile the renderer's ubershader pipeline set for the surfaces the renderer knows about. |
| `webgpu/warmup/shader_variants` | `false` | One-shot warm-up after the first drawn frame: compile all enabled variants of the renderer's embedded shaders from source to SPIR-V. |

All debug/console settings are **off by default**. Only `rendering/gi/parity_debug` remains
outside that section; `rendering/webgpu/disable_batching` was removed with the batching traits
(in `0005`).

### What was removed, and where it went

The earlier stack exposed a `WebGPU` GDScript singleton (16 methods) plus two backing
`RenderingServer` warm-up methods. Both are gone completely — no `WebGPU` singleton, no
`RenderingServer.shader_compile_all_variants()`/`prewarm_ubershader_pipelines()` bindings:

| removed API | replacement |
|---|---|
| `WebGPU.log/warn/error/time/time_end` | regular GDScript `print()`, `push_warning()`, `push_error()`; engine output controlled by `webgpu/debug/console` |
| `WebGPU.get_device_info()` | `webgpu/debug/console=true` prints the adapter/device/limits line once at device creation |
| `WebGPU.get_stats()` | `webgpu/debug/stats_interval_ms=<ms>` prints the same counters periodically |
| `get/set_async_pipelines_enabled`, `clear_async_pipelines_override` | `webgpu/async_pipeline_compilation` project setting only (read at driver creation; no runtime override) |
| `WebGPU.compile_shader_variants(shader)` | `webgpu/warmup/shader_variants=true` (all enabled variants of the embedded shaders, after the first frame) |
| `WebGPU.prewarm_ubershader_pipelines()` | `webgpu/warmup/ubershader_pipelines=true` |
| `WebGPU.prewarm_view(camera, resolution)` | removed (self-test helper; the demo's own loading-screen warm-up covers the real view) |
| `WebGPU.get_pending_viewports()` | removed with `prewarm_view()` |
| `WebGPU.flush_async_pipelines()` | removed; `RenderingDevice::_begin_frame()` polls finished async pipelines every frame |
| `RenderingServer.shader_compile_all_variants(RID)` | internal renderer path used by `webgpu/warmup/shader_variants`; no GDScript binding |
| `RenderingServer.prewarm_ubershader_pipelines()` | internal renderer path used by `webgpu/warmup/ubershader_pipelines`; no GDScript binding |

The engine frame profiler got the same treatment: `--frame-profile`, the `GODOT_FRAME_PROFILE`
environment variable, the `debug/settings/frame_profile` project setting and the automatic
"> 2 s frame always prints" behaviour are all gone. Only `webgpu/debug/frame_profile`
(+ `..._slow_ms`) enables it, for editor and web builds alike.

### Measuring a load without the removed APIs

```
webgpu/debug/frame_profile=true
webgpu/debug/frame_profile_slow_ms=40
webgpu/debug/perf_1hz=true
webgpu/debug/stats_interval_ms=1000
```

The `[FRAME]`/`[PERF]`/`[WebGPU] stats` lines give the same phase/counter information the
`WebGPU` singleton used to return; no game-side code is required. The frame-profiler counters
are bumped by this driver, so they are meaningful in HTML5 Fast builds only.

**Files:** `drivers/webgpu/webgpu_project_settings.{h,cpp}` (registration + typed getters),
`main/main.cpp` (`initialize_webgpu_project_settings()` in `Main::setup()`, frame-profile
enable/report and one-shot warm-up hook in `Main::iteration()` — in `0005`),
`core/debugger/frame_profile.h` (marks/counters, `0005`),
`servers/rendering/rendering_server_default.cpp` (`webgpu_warmup()`, `0005`),
`drivers/webgpu/rendering_device_driver_webgpu.{h,cpp}` (gates every diagnostic line).

## 6. Driver audit: the SDFGI/VoxelGI divergence (historical record, resolved)

This is the condensed but complete record of the read-only driver audit that started the
2026-12-01/02 GI parity work (the engine-side result is in
[`../0005-engine-renderer-patches/README.md`](../0005-engine-renderer-patches/README.md) §"SDFGI /
VoxelGI parity"). It exists here because most root causes were in this driver. **File:line
numbers below are from the audit-time tree** (an instrumented checkout) and
will drift; the file names and mechanisms are the durable part. Confidence tags from the audit:
**[CODE]** read in source, **[SPEC]** required by the WebGPU spec, **[HYP]** inferred.

### 6.1 Pipeline map (what the audit traced)

- `GI::SDFGI::create` creates 3D storage textures; on WebGPU `R16_UINT` is promoted to
  **R32Uint** (16-bit storage is not a WebGPU storage format), `R8_UNORM`/`R8G8B8A8_UNORM`
  survive (storage `texture-formats-tier1` in Chrome/Metal). `render_albedo` is R32Uint,
  `render_emission`/`render_emission_aniso` R32Uint, `render_geom_facing` R32Uint with the
  **read_write** fallback (no image atomics on WebGPU), SDF/JFA volumes RGBA8Uint/r8unorm.
- Voxelization runs `RenderForwardClustered::_render_sdfgi` as three orthographic passes; since
  `SUPPORTS_FRAGMENT_SHADER_WITH_ONLY_SIDE_EFFECTS=false` on WebGPU it needs a throwaway
  `RGBA8_UNORM` colour attachment and the `USE_ATTACHMENT` shader variant.
- Compute preprocess (`GI::SDFGI::render_region`): scroll → JFA half → upscale → full pass →
  occlusion → store, with `compute_list_add_barrier` between stages. A "barrier" is just an RD
  list boundary: the driver begins a WebGPU compute pass lazily and only splits it via
  `_compute_pass_usage_guard` when the next dispatch overlaps the current usage scope.
- The SDF volume is consumed by `GI::process_gi` (per-cascade bindings) and the scene shader's
  per-pixel VoxelGI sampling; the instrumentation readback goes through
  `RD::texture_get_data` → driver `API_TRAIT_TEXTURE_GET_DATA_VIA_DRIVER` path.

### 6.2 Root causes found (all fixed unless noted)

**H1 — 3D texture clears only wrote slice 0 [CODE, fixed].** `command_clear_color_texture`'s
`wgpuQueueWriteTexture` fallback looped over mips and **array layers** only; a 3D texture has
`array_layers == 1`, so z=1..127 were never cleared. Native clears the whole 3D volume
(Vulkan `vkCmdClearColorImage` per spec; Metal attaches the 3D texture with load-op clear).
SDFGI reuses one shared voxelization volume across cascades and clears the per-cascade light
volumes, so from the second cascade update the SDF saw the previous cascade's geometry (shorter
distances to false solids) and stale light survived in 127 slices. **Fix:** the fallback encodes
zero clears as `copyBufferToTexture` from a persistent zero-filled buffer, ordered against the
frame's command stream (the old `wgpuQueueWriteTexture` also ran immediately, *before* the
graph-recorded work it had to follow — cascade 1 was built over cascade 0's voxels, `sdf_c1`
23 % shorter). 3D render-attachment clears use a 3D view + `depthSlice` per slice.

**H2 — descriptor arrays of textures were flattened to element 0 [CODE, fixed].** SPIR-V
preprocess `flatten_binding_arrays` strips `OpTypeArray` of handle types and drops the
`OpAccessChain` index; the WGSL text pass rewrites `binding_array<T,N> → T` and `var[expr] →
var`; bind-group creation binds only `uniform.ids[0]`, with no warning. So every SDFGI cascade
sampled cascade 0's SDF/light volume and every VoxelGI instance sampled instance 0. **Fix:**
SDFGI now uses per-cascade single bindings (bindings 20–51) with explicit sampling helpers
(`_sdfgi_append_cascade_textures` on the CPU side) in `gi.glsl`, `sdfgi_integrate.glsl`,
`sdfgi_direct_light.glsl`; VoxelGI uses the driver trait
`API_TRAIT_TEXTURE_BINDING_ARRAYS_UNSUPPORTED` + the `VOXEL_GI_PER_INSTANCE_BINDINGS` shader
variant (eight single `texture3D` bindings per array site + switch helpers). Engine half in
`0005`.

**H3 — the "SDF is shorter on WebGPU" datum was invalid [CODE, fixed].** The shipped
`texture_get_data` copied **one slice** (`extent.z = 1` at `origin.z = p_layer`) while native
returned the full-volume `w*h*depth` buffer; any instrumentation treating the result as a volume
read slice 0 only (and out of bounds on WebGPU). **Fix:** whole-volume copy + per-slice
conversion in the driver, plus a proper R16Uint→u16 readback conversion (the generic path
byte-clamped it).

**H4 — occlusion storage-image arrays also collapsed to element 0 [CODE, fixed].** Eight
`image3D dst_occlusion[8]`/`src_occlusion[8]` bindings all wrote element 0. **Fix:** eight
per-octant volumes in one storage buffer (`SDFGI_OCCLUSION_SSBO`, one u8 per voxel, four voxels
per uint, bounds-checked because WebGPU clamps OOB indices), packed occlusion volume stored as
`R8G8B8A8_UNORM` with `byte = nibble * 17` (`byte/255 == nibble/15` exactly, so the consumer
shader and filtering are unchanged); the occlusion compute pass also ORs the geometry-facing
atomic buffer. Engine half in `0005`.

**H5 — read-only storage textures were not classified as reads by the compute-pass splitter
[CODE/SPEC, latent].** `_note_compute_set_usage` marks `written` only for WriteOnly/ReadWrite
storage textures and `read` only for real sample types; a `texture_storage_*<F, read>` binding
is invisible, so the JFA ping-pong stayed in one WebGPU compute pass. Dawn implements
per-dispatch synchronization scopes (required by the WebGPU spec: "in a compute pass, each
dispatch command is one usage scope"), so this was benign on Chrome/Dawn-Metal, but
`compute_list_add_barrier` remains meaningless as far as WebGPU pass boundaries go and
write-write conflicts are not checked. Latent bug — fix by classifying ReadOnly storage
textures as reads.

**H6 — readback is frame-deferred and stateful [CODE, fixed/known].** The driver cache keeps one
entry per texture (`texture ^ layer<<48`); the first call returns empty and a second call in the
same frame returns the previous snapshot; 3D reads start at slice 0 and ignore mip/layer.
Instrumentation must poll until non-empty and must not assume the data is from the current frame.

**H7 — `rw`-split shadow path only matters without `texture-formats-tier2` [CODE, low].** When
`readonly_and_readwrite_storage_textures`/tier2 are missing, read_write storage images are
approximated by a sampled shadow copy synced after each dispatch; the copy is
`texture_3d<f32>` sampled, which fails for R32Float without `float32-filterable` and is
substituted with a blank fallback — silently zeroing data (Safari/Firefox risk).

**H8 — textual WGSL scanners are fragile but verified benign [CODE].** BGL format/dimension
picking scans the WGSL text with a whitelist; an unknown storage format name silently falls back
to `RGBA8Unorm`. For the SDFGI shaders the emitted text matched, so not a cause — but it is the
likeliest place for a silent future regression when baked WGSL and runtime Tint text differ.

### 6.3 Driver bugs/limitations independent of the GI root cause

1. **3D texture clear wrote only one z-slice** (top fix candidate; fixed as H1).
2. **Descriptor arrays of handles silently degraded to element 0** (fixed per-case as H2/H4;
   `_get_compatible_bind_group` can additionally drop entries missing from the target BGL).
3. **Versioned `read_write` storage-image support:** r16uint is always promoted to R32Uint
   (value-preserving for SDFGI's packed albedo, not a cause); r8unorm/rgba8uint read_write needs
   tier2; read-only storage without tier1 is converted to sampled textures. With neither tier,
   the read_write path falls back to write+shadow (H7).
4. **Read-only storage textures not tracked as reads** (H5, latent).
5. **3D readback ignored depth until the fix** (H3); array-layer readback for 3D still reads
   slice 0/mip 0 and is one frame deferred.
6. **No 2D views of 3D textures** — the driver substitutes fallback textures, a silent data-loss
   path if some renderer path relies on a view (e.g. a format-override view).
7. `texture_get_copyable_layout` for 3D uses the format pixel size and `rows_for_size =
   mip_height` only — fine for its one 2D-readback use, a trap for anyone extending it.

### 6.4 Instrumentation points that proved useful

- Warn once when the non-attachment clear path sees a 3D texture (proof of H1), and dump
  `render_albedo` right after the cascade clear to compare per-slice means.
- Dump cascade 0 **and** cascades 1..N (the old dump only added cascade 0).
- Warn when `uniform_set_create` binds only `ids[0]` of a TEXTURE/IMAGE array (lists every
  degraded descriptor array at once).
- Count WebGPU compute passes begun per `render_region` (expect ~1 with read-only storage reads
  untracked).
- Log the derived BGL storage format/access/dimension for the SDFGI preprocess pipelines.
- Compare `render_albedo` solid fraction per cascade-slice on both platforms.

### 6.5 WebGPU/Dawn facts used above

- Usage/synchronization scopes: "In a compute pass, each dispatch command is one usage scope";
  implementations must synchronize at scope boundaries — Dawn does, via per-dispatch
  synchronization scopes (`dawn` commit 76732abf, plus D3D12/Vulkan storage-buffer barriers
  between compute dispatches). `https://www.w3.org/TR/webgpu/#programming-model-synchronization`
- WebGPU has no 2D views of 3D textures and 3D textures cannot be colour attachments
  (`colorAttachment.depthSlice` is 2D-array only); the driver already encodes that fallback.
- Base WebGPU storage texel formats are r32*/rgba8*/rgba16*/rgba32*; `texture-formats-tier1`
  adds r8unorm/rg8unorm/r16float etc.; `texture-formats-tier2` adds r8uint/r16uint etc.; the
  `readonly_and_readwrite_storage_textures` WGSL feature enables `read`/`read_write` access.
  Chrome/Dawn-Metal provides tier1 + tier2 + rw storage, which is what the driver assumes when
  it keeps r8unorm physical.
- WebGPU zero-initialises freshly created resources, which is why the one-slice clear at
  *creation* time was benign and only the runtime clears (H1) mattered.

### 6.6 Resolution mapping (state after the parity work)

- **H2** — SDFGI per-cascade bindings + VoxelGI per-instance bindings: fixed (engine half in
  `0005`).
- **H4** — occlusion SSBO + RGBA8 packing + geom-facing atomic buffer: fixed (engine half in
  `0005`).
- **H1/H3/H5** — depth-aware whole-volume readback, ordered zero-clear copies, SDFGI
  recreation check: fixed (engine recreation fix in `0005`).
- **Geometry-facing atomics** — the racy `imageLoad|bits` + `imageStore` fallback (no image
  atomics) was replaced by a 128³ u32 **storage buffer with `atomicOr`** in the raster pass,
  with `sdfgi_preprocess.glsl` `MODE_STORE` ORing the atomic-buffer value with the scrolled
  texture bits (`GEOM_FACING_ATOMIC_BUFFER` / `SDFGI_FACING_BUFFER` defines; native untouched).
  Two supporting driver fixes were required: `_create_module_with_spec_constants` must demote
  `read_write` storage buffers to `read` for the **vertex** stage only (demoting fragment too is
  a WGSL error the moment a fragment shader writes the SSBO), and uniform buffers need
  `CopySrc` for readback (`CopySrc` cannot combine with `MapRead`, so the CPU-readback staging
  exception is preserved).
- Buffer readback got a proper `API_TRAIT_BUFFER_GET_DATA_VIA_DRIVER` path in
  `RenderingDevice::buffer_get_data` (the blocking map/copy fallback cannot work on an async
  backend and crashed with a wasm divide-by-zero).

The parity end state is documented in
[`../0005-engine-renderer-patches/README.md`](../0005-engine-renderer-patches/README.md):
SDF production bit-identical, occlusion included, VoxelGI single- and multi-instance verified,
whole-image A/B within 0.000 % of pixels above the 0.01 luminance-difference threshold on the
comparison scene.

---

## 7. Runtime shader translation, WGSL cache and the optional project WGSL bake

HTML5 Fast exports translate shaders at runtime: GLSL → SPIR-V at build time (glslang) and
SPIR-V → WGSL in the browser (this driver + Tint compiled into the wasm). Engine built-in
variants are precompiled into a hash-indexed WGSL table in the template, and specialization
constants use WGSL `override` pipeline constants; only project-specific scene/material shader
variants need Tint on a cold load. The old bake was a different mechanism: opt-in per-preset
`shader_baker/enabled` baked full shader containers into the PCK, required editor feature-set
emulation and a Save-&-Restart flow, and was removed on 2026-12-05 because it roughly doubled the
PCK (~597 → ~998 MB on the TPS demo) for little startup gain.

The current optional mechanism is **export-time per-project WGSL baking**, enabled from the
HTML5 Fast preset as `webgpu/bake_wgsl` (default `false`). During export the existing temporary
WebGPU preview records only the stages that actually needed Tint or the persistent cache
(built-in precompiled entries are not duplicated), encodes them into a sorted `GWSL` binary
table, gzips it in the browser and writes a small sidecar `grit_wgsl_bake.bin` next to the HTML.
The warm-up loader fetches and inflates that sidecar before WebGPU device creation; the driver
then serves those WGSL strings synchronously from `window.__GRIT_WGSL_BAKE` instead of running
Tint. The PCK and wasm are unchanged, there is no editor renderer emulation or restart
requirement, and missing/corrupt bake files fall back to the normal runtime path.

Measured on a minimal Forward+ cube+sphere project (Chrome macOS headless): the bake captured
21 runtime WGSL modules (877 KB raw → 156 KB gzip sidecar); cold time-to-ready dropped from
~2.37 s to ~1.60 s with Tint at 0 ms (21 baked hits) and zero GPU/page errors. Like the warm-up
manifest, coverage is limited to shaders reached during the startup preview; later scenes still
use runtime Tint and the persistent cache.

To keep a returning browser from reusing translations produced by an older writer, the driver's
persistent WGSL cache is keyed by the stack build (see `drivers/webgpu/wgsl_cache_blob.h` and
`wgsl_precompile.py`). The runtime SPIR-V→WGSL path and its precompiled ubershader table contain
**no unreachable code** (a vendored-Tint writer patch skips the redundant zero-value `return`;
the table regenerates whenever the Tint patches change).

There is no `WebGPU` GDScript singleton; all diagnostics are the project settings in §5. The
`webgpu/debug/perf_1hz` `[PERF]` telemetry and the engine's `[FRAME]` hitch report likewise only
exist when a project opts in.

---

## 8. Build, regenerate and modify

```sh
# 1. Apply the whole stack to a pristine upstream checkout (repo tools):
git worktree add --detach /tmp/godot48-clean 6b1d9928daae3867beddb1110a99468b4b09cf34
./tools/apply.sh /tmp/godot48-clean

# 2. Build the editor (this layer's driver is not compiled into editors any more,
#    but the engine/RD interfaces it needs are; see ../0007-tools-fixtures-docs/README.md):
cd /tmp/godot48-clean && STAGE_EDITOR=0 ./tools/build-editor.sh

# 3. Build an HTML5 Fast template: export an HTML5 Fast project; grit_build.py compiles
#    platform=web target=template_release webgpu=yes opengl3=no optimize=speed \
#    forward_mobile_renderer=no
```

To change this layer: edit the applied tree → run repo `tools/make-patches.sh /tmp/godot48-clean`
(regenerates every `patches/*/*.patch` from its `.layer`) → re-apply to a fresh checkout and
re-diff for byte identity → rebuild. Add any new driver source to
`0004-webgpu-driver.layer`; keep patch order fixed and never renumber. The same tree must stay
consistent with the engine-side trait/API changes in `0005`: a new driver virtual or trait needs
its declaration there and (where native drivers are affected) in
`drivers/{vulkan,metal,d3d12}`.

Invariants:

- The web backend is **Forward+ on WebGPU only**. Do not reintroduce a WebGL 2/mobile path in
  this layer; the web platform rejects `forward_mobile_renderer`.
- WebGPU has no push constants, no subpasses, no image atomics, no synchronous readback, no
  descriptor arrays — every optimisation must fit those constraints.
- Diagnostics are project settings and default off; do not add always-on console output.
- Async pipeline compilation is the default; the synchronous path must stay correct as the
  fallback (`webgpu/async_pipeline_compilation=false`).
- The WGSL cache is keyed by the stack build; any change to Tint patches/spirv_preprocess must
  invalidate it.

## 9. Verification

The historical evidence for the driver work (2026-12-02/03/04) lived in the now-removed demo
projects and parity harness; the reproducible checks that remain are:

```sh
# Bundle round-trip: appending the committed bundle to a pristine checkout must regenerate
# the same ten patches byte-for-byte.
./tools/apply.sh /tmp/godot48-clean   # then make-patches into a temp copy and diff

# Driver diagnostics on a real page (project settings enabled):
#   webgpu/debug/console=true, webgpu/debug/frame_profile=true, webgpu/debug/perf_1hz=true,
#   webgpu/debug/stats_interval_ms=1000
# Expect the adapter/device/limits line once, [FRAME]/[PERF] lines only for slow frames, and
# no GPUValidationError / "SPIR-V to WGSL failed" / script errors in the console.

# Shader-compile sanity (headless Chrome/WebGPU, COOP/COEP hosting, e.g. via
# /tmp/fg-verify/serve_coop.py + cdp.mjs if the external harness is available):
# expect "Godot Engine v4.8.stable.custom_build [<stack hash>] (base 6b1d9928d)" and
# "WebGPU 1.0 - Forward+".
```

Recorded historical numbers worth keeping for regression judgements: async pipeline A/B in §4;
SDFGI/VoxelGI parity numbers in `0005`; Windows cold Play→level 200.7 → 159.2 s with async
pipelines; editor binary ~4 MB smaller after the shader-bake removal.

## 10. Gotchas

- The driver README in-tree still says "Godot 4.6"; it is inherited upstream text — the stack
  targets 4.8-stable.
- WebGPU clamps out-of-bounds buffer/texture indices instead of discarding them; storage-buffer
  code needs explicit bounds checks (SDFGI occlusion SSBO does).
- `texture_get_data`/`buffer_get_data` on WebGPU are frame-deferred and may return the previous
  frame's snapshot; never assume freshness.
- Format promotion (R16→R32 etc.) changes physical formats; any new 3D storage texture must
  respect the promoted format and the WGSL scanners' whitelist.
- Tint is C++20; it is isolated behind `tint_wrapper.cpp` so the rest of the engine build flags
  are unchanged.
- Do not add dependencies on `WebGPU` GDScript APIs; they no longer exist.

## 11. Related layers

- `../0001-modules-grit/README.md` — per-project template build that compiles this driver.
- `../0003-web-html5-fast-export/README.md` — the web export platform; COOP/COEP, threads and
  memory knobs live there.
- `../0005-engine-renderer-patches/README.md` — RD/driver traits, async pipeline API and poll,
  main.cpp settings hook, GI consumers, MABA, PCK decode.
- `../0006-thirdparty-vendored/README.md` — Tint/SPIRV-Tools sources linked here.
- `../0007-tools-fixtures-docs/README.md` — web template build flags, driver notes/tests,
  fixtures.
