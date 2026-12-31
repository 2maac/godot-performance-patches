# 0005-engine-renderer-patches — engine, renderer, editor and PCK patches

**Layer paths:** `patches/0005-engine-renderer-patches/` (this directory)
**Files covered:** 173 listed paths, of which 166 currently differ from upstream (20 added,
137 modified, 9 deleted) and 7 are listed but are byte-identical to upstream (see §3):
`editor/export/shader_baker/shader_baker_export_plugin.cpp`,
`...plugin.h`, `editor/shader/shader_baker/SCsub`, `effects/tone_mapper.cpp`,
`forward_mobile/scene_forward_mobile{,_inc}.glsl`,
`servers/rendering/storage/render_scene_buffers.cpp`. Authoritative list:
[`0005-engine-renderer-patches.layer`](0005-engine-renderer-patches.layer).
**Order:** 5 of 10 — applied after `../0004-webgpu-driver/README.md` and before
`../0006-thirdparty-vendored/README.md`. This is the largest "real code" layer (9,574 added /
2,838 removed lines) and the one most future engine work will touch.
**Upstream base:** Godot 4.8-stable (`6b1d9928daae3867beddb1110a99468b4b09cf34`), pinned in [`../upstream.lock`](../upstream.lock).
**Related layers:**
- `../0001-modules-grit/README.md` — per-project template builds, export plugin that drives them.
- `../0003-web-html5-fast-export/README.md` — web platform, threading, memory and hosting rules.
- `../0004-webgpu-driver/README.md` — the WebGPU driver whose traits/RD API this layer declares
  and whose GI audit this layer's fixes answer; the driver-side half of several bugs is there.
- `../0006-thirdparty-vendored/README.md` — Tint/SPIRV-Tools/MABA license sources.
- `../0007-tools-fixtures-docs/README.md` — build scripts, tests (the V2 PCK/GHASH suites,
  preset test) and fixtures that verify this layer.
- `../0008-webrtc-native/README.md` — native WebRTC module; owns the build-profile editor
  files this layer used to list (the WebRTC compilation-configuration entry).
- `../0099-misc/README.md` — version identity and native export-plugin cleanups.

This layer contains everything the WebGPU work needed **outside the driver**: the
RenderingDevice/driver traits and async API, the Forward+ renderer seams, SDFGI/VoxelGI parity
fixes, the MABA 3 temporal upscaler, FSR/TAA/shadow fixes, the **V2 white-box PCK encryption**
(reader/writer, GHASH/GMAC, pack loader, key-table generator), the WebGPU project-settings and
frame-profile hooks in `main.cpp`, editor/export changes, and a set of engine/platform fixes and
build-source changes. It is the layer to read first when modifying engine code.

---

## 1. Cluster map — what is in this layer

| cluster | key files | detailed in |
|---|---|---|
| Renderer/RD seams & async pipelines | `servers/rendering/rendering_device*`, `rendering_device_driver*`, `rendering_server*`, `renderer_viewport*`, `renderer_rd/pipeline_hash_map_rd.h`, `forward_clustered/*`, `shader_rd.*`, `renderer_compositor_rd.*` | §2, §4 |
| SDFGI / VoxelGI WebGPU parity | `renderer_rd/environment/gi.{cpp,h}`, `shaders/environment/{gi,sdfgi_*}.glsl`, `shaders/scene_forward_gi_inc.glsl`, `forward_clustered/scene_*_inc.glsl`, `volumetric_fog_process.glsl` | §6 |
| MABA 3 temporal upscaler | `renderer_rd/effects/maba.{cpp,h}`, `shaders/effects/maba_tsr_{resolve,present}.glsl`, `forward_clustered/render_forward_clustered.*`, `renderer_viewport.*`, enums/Viewport/RenderingServer | §5 |
| FSR / TAA / shadows / textures | `renderer_rd/effects/{fsr,fsr2,taa,copy_effects}.*`, `storage_rd/{light,material,mesh,texture}_storage.*`, `cluster_builder_rd.*`, `shaders/cluster_render.glsl`, `compressed_texture.cpp`, `shaders/effects/*` | §8.1 |
| White-box PCK encryption V2 | `core/io/file_access_encrypted.{cpp,h}`, `core/io/file_access_pack.{cpp,h}`, `core/crypto/ghash.{cpp,h}`, `core/os/secure_memory.{cpp,h}`, `core/core_builders.py`, `core/SCsub`, `core/object/script_language.h`, `editor/export/editor_export_preset.cpp`, `editor/export/project_export.cpp` | §7 |
| WebGPU settings / frame profile / warm-up hooks | `main/main.cpp`, `core/debugger/frame_profile.h`, `servers/rendering/rendering_server_default.{cpp,h}`, `core/config/project_settings.*` | `../0004-webgpu-driver/README.md` §5 |
| Engine/platform/editor fixes | project settings, logger, secure memory, worker pool, Object/Variant, editor node/dialogs/inspector/project manager, html shells, mono GodotTools build output, Linux/Windows platform exports | §8 |
| Build-source changes | `SConstruct`, `methods.py`, `modules/glslang/config.py`, `core/SCsub`, `platform/{linuxbsd,windows}/SCsub`, `platform/*/grit_glibc_compat.c`, shader-container sources | §8 |

---

## 2. Renderer / RenderingDevice seams

The driver (layer `0004`) implements interfaces declared here. The additions (all `servers/rendering/`):

- **`rendering_device_driver.h/.cpp`** — new optional driver traits and virtuals:
  `API_TRAIT_ASYNC_PIPELINE_COMPILATION` (+ `render_pipeline_create_async()` and
  `poll_async_pipeline_creations()`), `API_TRAIT_TEXTURE_BINDING_ARRAYS_UNSUPPORTED`,
  `API_TRAIT_BUFFER_GET_DATA_VIA_DRIVER`, `API_TRAIT_TEXTURE_GET_DATA_VIA_DRIVER`, the
  `buffer_flush(buffer, used_size)` signature change, WebGPU-safe defaults so other drivers
  inherit no-op/false (the "optional trait table" is the model to copy).
- **`rendering_device.{h,cpp}`** — `render_pipeline_create_async()` (same validation and
  bookkeeping as the synchronous call, returns an empty RID and delivers the pipeline to a
  callback later), the once-per-frame `poll_async_pipeline_creations()` in `_begin_frame()`,
  the driver-routed readback paths used by the instrumentation and by web (buffer/texture
  `get_data` via driver, avoiding blocking map/copy), `get_last_frame_gpu_time_usec()`
  pass-through for the Wall-clock GPU time measured by the WebGPU driver.
- **`rendering_device_graph.*`**, `rendering_device_commons.*`, `rendering_server*` — the
  usage-tracking/graph plumbing the above needs, plus the settings-only `webgpu_warmup()` path in
  `rendering_server_default.cpp`.
- **`shader_rd.*` / `rendering_shader_container.*` / `rendering_shader_container.{cpp,h}`** —
  shader container hooks (SPIR-V storage/WGSL cache integration) and the "compile all enabled
  shader variants" internal path behind `webgpu/warmup/shader_variants`.
- **Forward+ seams** — `renderer_rd/forward_clustered/render_forward_clustered.*`,
  `scene_shader_forward_clustered.cpp` (specialized pipelines requested through the async path;
  ubershader stays the draw fallback), `pipeline_hash_map_rd.h` (failed-async caching so a driver
  rejection is not retried every frame), `renderer_rd/storage_rd/material_storage*`,
  `renderer_scene_render_rd.*`, `renderer_compositor_rd.*`, `renderer_viewport.*`.
- **Vulkan compatibility** in `drivers/` is layer `0004` (the `buffer_flush` signature).

Design rule: every trait is optional with a safe default; only the WebGPU driver overrides it, so
native behaviour is unchanged unless the feature is explicitly used.

## 3. File map (grouped; 173 paths)

**Top-level build files**
`SConstruct`, `methods.py`, `core/SCsub` (generated-encryption-key target), `editor/shader/shader_baker/SCsub` (listed, unmodified), `platform/linuxbsd/SCsub`, `platform/windows/SCsub`, `platform/linuxbsd/grit_glibc_compat.c`, `main/main_builders.py`.

**core/**
`core/config/project_settings.{cpp,h}` (settings registration plumbing), `core/register_core_types.cpp` (`threading/worker_pool/web_pthread_headroom` default), `core/core_bind.{cpp,h}` (`OS.get_thread_count()` binding), `core/core_builders.py` (white-box AES-256 T-table generator + split-share key form + anti-debug prelude), `core/crypto/ghash.{cpp,h}` (GMAC GF(2^128), portable table + PMULL/PCLMULQDQ paths), `core/debugger/frame_profile.h` (marks/counters), `core/io/file_access_encrypted.{cpp,h}` (V2 writer/streaming decoder), `core/io/file_access_pack.{cpp,h}` (pack directory/entry authentication, short-read/`ERR_FILE_CORRUPT` propagation), `core/io/logger.cpp`, `core/io/resource_loader.cpp` (loader-task decode context; **do not modify `ResourceLoader::_run_load_task()`**), `core/object/object.h`, `core/object/script_language.h` (three generated key symbols), `core/object/worker_thread_pool.cpp` (threaded loader-task decode behaviour), `core/os/secure_memory.{cpp,h}` (zeroing helpers), `core/os/thread.{cpp,h}` (live engine thread counter), `core/variant/variant.h`, `core/variant/variant_internal.h`.

**doc/classes**
`ProjectSettings.xml`, `RenderingServer.xml`, `Viewport.xml` (documentation for the settings/enums added by this layer; the former dynamic-resolution entries are gone), `OS.xml`, `WorkerThreadPool.xml` (the `get_thread_count()` methods, §4.2/§4.3).

**drivers/apple/**
`drivers/apple/thread_apple.{cpp,h}` (Apple `Thread` override of the live-thread counter, §4.3).

**editor/**
`editor/editor_node.cpp`, `editor/export/editor_export.{cpp,h}`, `editor_export_platform.h`,
`editor_export_platform_pc.cpp`, `editor_export_plugin.h`, `editor_export_preset.cpp`
(re-reads the encryption-key env override on every call so repeated exports in one session work),
`editor/export/project_export.{cpp,h}` (encryption filter defaults, UI), `editor/export/shader_baker/*`
(listed; unmodified after the 2026-12-05 bake removal),
`editor/inspector/editor_properties.cpp`, `editor/project_manager/project_dialog.cpp`
(the build-profile editor header moved to layer `0008-webrtc-native`, see §8.4).

**main/**
`main/main.cpp` (WebGPU settings init, frame profile enable/report, one-shot warm-up hook,
renderer options).

**modules/**
`modules/glslang/config.py` (SPIR-V/glslang build wiring),
`modules/mono/editor/GodotTools/GodotTools/Build/*.cs` (build-output/progress plumbing for the
editor's C# build system: `BuildDiagnostic`, `BuildInfo`, `BuildManager`, `BuildOutputView`,
`BuildProblemsFilter`, `BuildProblemsView`, `BuildResult`, `BuildSystem`, `DotNetFinder`).

**platform/**
`platform/linuxbsd/export/export.cpp`, `export_plugin_fast.h`, `platform/linuxbsd/grit_glibc_compat.c`;
`platform/windows/SCsub`, `display_server_windows.cpp`, `export/export.cpp`, `export_plugin_fast.h`,
`godot.ico`.

**scene/**
`scene/3d/physics/soft_body_3d.cpp`, `scene/gui/color_picker.{cpp,h}`,
`scene/gui/file_dialog.{cpp,h}`, `scene/main/canvas_item.{cpp,h}` (oversampling with parent scale),
`scene/main/viewport.{cpp,h}` (MABA mode + render-scale switch),
`scene/resources/compressed_texture.cpp`.

**servers/**
`servers/display/display_server.cpp` (accurate refresh rate),
`servers/rendering/rendering_device.{cpp,h}`, `rendering_device_commons.{cpp,h}`,
`rendering_device_driver.{cpp,h}`, `rendering_device_graph.{cpp,h}`,
`rendering_server.{cpp,h}`, `rendering_server_default.{cpp,h}`, `rendering_server_enums.h`,
`rendering_shader_container.{cpp,h}`,
`servers/rendering/renderer_scene_render.h`, `servers/rendering/renderer_viewport.{cpp,h}`,
`servers/rendering/storage/{material_storage.h,render_scene_buffers.cpp}`,
`servers/rendering/renderer_rd/`: `environment/{gi.{cpp,h},fog.cpp}`,
`effects/{copy_effects.{cpp,h},fsr.{cpp,h},fsr2.{cpp,h},maba.{cpp,h},taa.cpp,tone_mapper.cpp}`,
`forward_clustered/{render_forward_clustered.{cpp,h},scene_shader_forward_clustered.cpp}`,
`forward_mobile/render_forward_mobile.{cpp,h}`,
`pipeline_deferred_rd.h`, `pipeline_hash_map_rd.h`,
`renderer_canvas_render_rd.cpp`, `renderer_compositor_rd.{cpp,h}`,
`renderer_scene_render_rd.{cpp,h}`, `shader_rd.{cpp,h}`,
`storage_rd/{light_storage.{cpp,h},material_storage.cpp,mesh_storage.{cpp,h},texture_storage.cpp}`,
`cluster_builder_rd.{cpp,h}`.

**shaders** (`servers/rendering/renderer_rd/shaders/`)
`blit.glsl`, `canvas.glsl`, `canvas_occlusion.glsl`, `canvas_sdf.glsl`, `canvas_uniforms_inc.glsl`,
`cluster_render.glsl`, `skeleton.glsl`, `scene_forward_gi_inc.glsl`,
`effects/{copy.glsl,copy_depth_to_fb.glsl,copy_to_fb.glsl,maba_tsr_resolve.glsl,maba_tsr_present.glsl,motion_vectors.glsl,resolve.glsl,smaa_edge_detection.glsl,smaa_weight_calculation.glsl,taa_resolve.glsl}`,
`environment/{gi.glsl,sdfgi_direct_light.glsl,sdfgi_integrate.glsl,sdfgi_preprocess.glsl,volumetric_fog_process.glsl}`,
`forward_clustered/{scene_forward_clustered.glsl,scene_forward_clustered_inc.glsl}`,
`forward_mobile/{scene_forward_mobile.glsl,scene_forward_mobile_inc.glsl}` (both listed,
unmodified).

**thirdparty/spirv-headers boundary**
`thirdparty/spirv-headers/LICENSE`, `.../include/spirv/1.2/GLSL.std.450.h`,
`.../include/spirv/unified1/{DebugInfo.h,GLSL.std.450.h,NonSemanticClspvReflection.h,NonSemanticShaderDebugInfo.h,OpenCL.std.h,OpenCLDebugInfo100.h,spirv.hpp11}` are in this layer (SPIR-V headers the preprocessor needs), while the vendored Tint/SPIRV-Tools trees are layer `0006`.

---

## 4. GDScript-visible API added here

This layer is the only engine layer with a GDScript surface: the MABA 3 scaling mode (enum
constants, §4.1), `WorkerThreadPool.get_thread_count()` (§4.2) and `OS.get_thread_count()`
(§4.3). No other GDScript methods, properties or classes are added by this layer; the CFFI
classes are layer `0002`.

### 4.1 MABA 3 scaling mode (enum constants)

The MABA 3 temporal upscaler (see §5 below) adds **enum constants only** — no new engine methods
or properties. It is selected through the existing built-in `Viewport.scaling_3d_mode` and
consumes the normal `Viewport.scaling_3d_scale`.

| constant | value | status |
|---|---|---|
| `Viewport.SCALING_3D_MODE_MABA` | `6` | **new** (appended after `SCALING_3D_MODE_NEAREST`, so old saved values keep their meaning) |
| `RenderingServer.VIEWPORT_SCALING_3D_MODE_MABA` | `6` | **new** |
| `Viewport.SCALING_3D_MODE_MAX` | `7` | **changed** (was `6`) |
| `RenderingServer.VIEWPORT_SCALING_3D_MODE_MAX` | `7` | **changed** (was `6`) |

Related, not a method: the `Viewport.scaling_3d_mode` property hint lists
`MABA 3 (Temporal - Fast):6`.

```gdscript
# Select the MABA 3 temporal upscaler and its normal render scale.
var vp := get_viewport()
vp.scaling_3d_mode = Viewport.SCALING_3D_MODE_MABA
vp.scaling_3d_scale = 0.59
```

**Dynamic resolution is not engine API** (removed 2026-12-03; git history has it): there is no
`Viewport.dynamic_resolution_*` / `RenderingServer.viewport_*dynamic_resolution*` surface and no
`rendering/scaling_3d/dynamic_resolution/*` project settings. A project that wants adaptive
resolution implements the controller itself and only writes `Viewport.scaling_3d_scale`. The
accurate display-refresh-rate detection is kept (`DisplayServer.screen_get_refresh_rate()`;
on web measured from the rAF cadence by `platform/web/js/engine/engine.js`, layer `0003`).

### 4.2 `WorkerThreadPool.get_thread_count()` (new method)

`core/object/worker_thread_pool.cpp` binds the existing internal pool-size accessor:

| method | signature | description |
|---|---|---|
| `get_thread_count` | `get_thread_count() -> int` | Number of worker threads in the pool. It equals a positive project setting `threading/worker_pool/max_threads`; for `-1` (automatic) it is `max(2, OS.get_processor_count() - 3)` on game runs (main + 2 engine threads reserved; web uses `navigator.hardwareConcurrency` as the core count). It is a configured pool size, not a measurement of CPU cores currently busy; a threadless build reports `1` (main-thread fallback). |

```gdscript
print(WorkerThreadPool.get_thread_count(), " pool threads / ", OS.get_processor_count(), " reported cores")
```

Files: `core/object/worker_thread_pool.cpp` (binding), `doc/classes/WorkerThreadPool.xml` (class
reference). The demo/game-side use is to size task splits from the real pool size instead of
assuming `OS.get_processor_count()`.

### 4.3 `OS.get_thread_count()` (new method)

Returns the **current number of CPU threads used by the engine**: the main thread plus every
running `Thread` — the worker pool, the audio driver thread, engine helper threads and any
`Thread` created by scripts. This is what makes the engine's real thread overhead visible next to
`OS.get_processor_count()` and `WorkerThreadPool.get_thread_count()`.

| method | signature | description |
|---|---|---|
| `get_thread_count` | `get_thread_count() -> int` | Live engine CPU thread count (main + all running `Thread`s). A threadless build reports `1`. |

```gdscript
print("engine threads=", OS.get_thread_count(),
	" pool=", WorkerThreadPool.get_thread_count(),
	" reported cores=", OS.get_processor_count())
```

Implementation: a `SafeNumeric<int32_t>` live counter incremented in `Thread::start()` and
decremented at thread exit, in **both** Thread implementations — the generic one
(`core/os/thread.{h,cpp}`, used by web/Windows/Linux) and the Apple override
(`drivers/apple/thread_apple.{h,cpp}`, used by macOS/iOS/visionOS) — exposed through the script
`OS` wrapper (`core/core_bind.{h,cpp}`) and documented in `doc/classes/OS.xml`.

Measured composition (2026-12-05): native macOS and threaded web builds both report
`OS.get_thread_count() = 13` with a 10-thread pool on a 10-core machine, i.e. **main + 2 engine
threads + 10 pool threads**; the browser-owned threads (audio worklet, GPU/compositor) are not
included. Automatic (`-1`) game-run sizing therefore reserves those 3 non-pool threads
(`Main::setup()`: `max(2, cores - 3)` → pool 7 on a 10-core machine), and the preallocated
Emscripten pool uses the same 3-thread reserve (layer `0003`), so `OS.get_thread_count()` reports
**10** on both native and web. Explicit `threading/worker_pool/max_threads` values are still used
as-is.

The full CFFI GDScript surface lives in `../0002-modules-cffi/README.md`; no other layer adds
GDScript-visible API.

## 5. MABA 3 temporal upscaler (native + WebGPU)

Status: added 2026-12-02, verified 2026-12-03 natively (Metal) and on WebGPU (Chrome/Dawn); the
two outputs are numerically identical, not bit-exact (74.8 dB PSNR at scale 0.59, 0.000 % of
pixels differing by more than 2/255; 74.4 dB at scale 1.0). Only the upscaler is engine-side; the
engine dynamic-resolution port was removed on 2026-12-03 (see "Dynamic resolution" below; git
history has it).

A temporal super-resolution upscaler ported from
[MABA Upscaler 3](https://github.com/MABA-Studios321/MABA-Upscaler-3) (Apache-2.0, Copyright 2026
MABA Studios). It is **part of the engine**, not an addon: a `Viewport.scaling_3d_mode` value that
runs in the same pre-tonemap slot as FSR 2 and uses the engine's jitter, motion-vector and
render-buffer plumbing.

| mode | value | notes |
|---|---:|---|
| Bilinear | 0 | |
| FSR 1.0 | 1 | |
| FSR 2.2 | 2 | |
| MetalFX Spatial / Temporal | 3 / 4 | native Metal only |
| Nearest | 5 | |
| **MABA 3 (Temporal - Fast)** | **6** | new, append-only (old saved values keep their meaning) |
| `SCALING_3D_MODE_MAX` | 7 | |

Select it like any other upscaler: project setting `rendering/scaling_3d/mode = 6` plus
`rendering/scaling_3d/scale` (0.5 / 0.59 / 0.67 / 0.77 are the reference presets; 1.0 is "native
AA" temporal anti-aliasing), or per viewport with
`Viewport.scaling_3d_mode = Viewport.SCALING_3D_MODE_MABA`.

### 5.1 What was ported, and what was not

Ported (the whole "temporal super-resolution" path):

- the **resolve pass**: per output pixel, a 2×2 gather of the jittered internal texels with a
  narrow and a wide distance kernel, local YCoCg mean/σ min/max clamp, history reprojection,
  disocclusion rejection and a weighted running average;
- the **present pass**: colour decompression plus the clamped 5-tap sharpen;
- the **jitter contract**: Halton(2,3) sub-texel jitter, content moved by +jitter, reset rules.
  Godot already generates this jitter for temporal scaling modes
  (`RendererSceneCull::render_camera`, `8 * (target/render)^2` phases) and applies it to the
  scene projection, so the engine's jitter is reused as-is.

Not ported, on purpose:

- **Frame Generation** (2x/3x). The reference implementation reprojects *camera motion only*
  (objects that move by themselves step at the rendered rate), and a correct version needs a
  present-loop that inserts generated frames plus per-pixel motion vectors. Separate feature.
- the **spatial EASU/RCAS upscaler**: EASU is FSR 1.0-derived and this engine already ships real
  FSR 1.
- the upstream addon's *dynamic-resolution controller and its GDScript UI plumbing* (the engine
  port was removed 2026-12-03).
- the **colour-adjust/glow/DoF/auto-exposure workarounds**: the addon had to reimplement
  tonemapping because it displays its own texture; an engine mode runs before the normal
  tonemapper, so glow, DoF, colour adjustments and auto-exposure keep working unchanged.

### 5.2 How it runs in Godot

Same shape as the FSR 2 path (`RenderForwardClustered`):

1. The scene renders at `internal_size = target_size * scaling_3d_scale` with the engine jitter
   (mode classified as `VIEWPORT_SCALING_3D_TYPE_TEMPORAL`). TAA is disabled automatically for
   temporal modes.
2. Motion vectors: the dedicated motion pass renders moving objects; `MotionVectorsStore` fills
   the rest of the velocity buffer with camera motion derived from depth (the same helper MetalFX
   temporal uses), so the resolve sees a valid `prev_uv - cur_uv` velocity for every pixel — not
   the addon's camera-only reprojection.
3. `MABAEffect::process()` runs at target resolution in the pre-tonemap slot
   (`render_forward_clustered.cpp`, `SCALE_MABA` branch):
   - **resolve pass** (`maba_tsr_resolve.glsl`), three render targets: history RGBA16F
     (rgb = colour compressed as `c/(1+luma)`, a = accumulated weight/12), shown RGBA16F, and
     previous-frame linear depth R16F;
   - **present pass** (`maba_tsr_present.glsl`): decompress the shown image, apply the 5-tap
     clamped sharpen and write it into the engine's `upscaled_texture` (RGBA16F).
4. Normal tonemapping/post-processing continues on the upscaled texture (glow, DoF,
   auto-exposure, colour adjustments, FXAA/SMAA all apply at output resolution).

The history lives at output resolution and survives render-scale changes (dynamic resolution); it
is dropped when the render buffers are re-created (viewport resize, mode change) and on the
camera-cut heuristic below.

### 5.3 Fixed reference constants

Nothing is exposed as a project setting except the mode, the scale factor and the existing
`rendering/scaling_3d/fsr_sharpness`:

| parameter | value | where |
|---|---:|---|
| narrow kernel `R` | 3.0 | shader (Godot-tuned reference value) |
| wide kernel `RW` | 0.5 | shader |
| weight cap `WMAX` | 12 | shader |
| history/wide mix `PRIOR` | 0.5 | shader |
| motion distrust `MOTION_K` | 8.0 | shader |
| depth test gating | 0.15 render texels | shader |
| taps | 2×2 (4 reads) | shader |
| depth tolerance | 0.01 (relative) | `MABA_DEPTH_TOLERANCE` |
| clip gamma | 1.25 | `MABA_CLIP_GAMMA` |
| present sharpness | `clamp(fsr_sharpness * 0.3, 0, 0.4)` | `render_forward_clustered.cpp` |

With the default `rendering/scaling_3d/fsr_sharpness = 0.2` the sharpen is **0.06** (the
reference project's measured default: their UI 0.5 × 0.12). Raising sharpness to 1.0 gives 0.3,
the top of the useful range.

### 5.4 Dynamic resolution (not an engine feature)

Dynamic resolution is **not** an engine feature. The engine's MABA dynamic-resolution controller
— the `Viewport.dynamic_resolution_*` / `RenderingServer.viewport_*dynamic_resolution*` API, the
`rendering/scaling_3d/dynamic_resolution/*` project settings and the C++ controller (a port of
`MabaUpdateDynamic()` from the reference `src/maba_upscaler.h`) — was removed on 2026-12-03 (git
history has it). The MABA 3 temporal upscaler itself is unchanged.

A project that wants adaptive resolution implements the controller itself and only writes the
normal 3D render scale (`Viewport.scaling_3d_scale`) — the scale this upscaler consumes — so it
works with any Resolution Scale Filter.

Engine-side support that remains: the display refresh rate is reported accurately by
`DisplayServer.screen_get_refresh_rate()` — native platforms query the display, and the web
display server reports the requestAnimationFrame cadence measured at startup (60 Hz fallback).

### 5.5 History reset

There is no engine API for resetting temporal history (FSR 2 has the same problem: its
`reset_accumulation` is hardcoded false). `MABAEffect` resets on:

- the first frame after the context is created (mode change, resize, render-buffer
  reconfiguration);
- a camera discontinuity: translation > 20 m, rotation > 60°, vertical-FOV change > 30 %, or an
  orthographic/perspective switch between frames.

Orthographic cameras are supported (the depth linearisation switches mode); the reference addon
only jittered perspective cameras.

### 5.6 Files (engine-tree paths)

| file | what |
|---|---|
| `servers/rendering/renderer_rd/effects/maba.{h,cpp}` | effect, per-render-buffer context, history textures, resolve/present pipelines, reset logic, context reclaim across scale-only render-buffer reconfiguration (history preserved) |
| `servers/rendering/renderer_rd/shaders/effects/maba_tsr_resolve.glsl` | resolve pass (3 MRT) |
| `servers/rendering/renderer_rd/shaders/effects/maba_tsr_present.glsl` | decompress + clamped 5-tap sharpen |
| `servers/rendering/renderer_rd/forward_clustered/render_forward_clustered.{h,cpp}` | `SCALE_MABA` seam, lazy effect/motion-store creation, `ensure_maba()` context lifecycle |
| `servers/rendering/renderer_rd/renderer_scene_render_rd.cpp` | `use_upscaled_texture` includes MABA |
| `servers/rendering/renderer_viewport.cpp` | availability/fallbacks, render-size switch, Forward+ gate |
| `servers/rendering/rendering_server_enums.h`, `scene/main/viewport.{h,cpp}`, `servers/rendering/rendering_server.cpp` | enum value 6, temporal classification, property/project-setting hints |
| `doc/classes/{Viewport,RenderingServer,ProjectSettings}.xml` | API docs |
| `thirdparty/maba_upscaler/{LICENSE,NOTICE,README.md}` | Apache-2.0 license + notice (vendored by layer `0006`) |

Related engine work kept from the removed 2026-12-03 engine dynamic-resolution controller (the
upscaler itself does not consume it):

| file | what |
|---|---|
| `platform/web/js/engine/engine.js`, `platform/web/js/libs/library_godot_display.js`, `platform/web/display_server_web.cpp` | web refresh-rate probe: one-second-window rAF-cadence measurement (highest window output, coalesced frames corrected to whole intervals); `DisplayServerWeb::screen_get_refresh_rate()` returns it (files in layer `0003`) |
| `drivers/webgpu/rendering_device_driver_webgpu.{h,cpp}` | wall-clock GPU frame time: submit → `wgpuQueueOnSubmittedWorkDone` measurement (normal web pages have no usable timestamp writes) (layer `0004`) |
| `servers/rendering/rendering_device{,_driver}.{h,cpp}` | `get_last_frame_gpu_time_usec()` pass-through exposing the driver's measured GPU time. The renderer no longer reads it (the controller that consumed it was removed), so it is diagnostic-only today (this layer) |

The upscaler needed **no WebGPU driver changes**: the effect is plain fragment passes with three
render targets, sampler2D reads and a 48-byte push constant — all already translated by the
existing SPIR-V→WGSL path.

### 5.7 Verification (2026-12-02, Apple M5, Chrome 158/Dawn-Metal)

The deterministic A/B scene that produced these numbers lived in the now-removed `demos/maba_parity/`
(1280×720, procedural high-frequency checker/grid chart, static and fixed per-frame camera-orbit
phases; ground truth a native 2× supersampled 2560×1440 render box-downsampled to 1280×720). The
chart is deliberately pathological (near-Nyquist detail at grazing angles), so absolute PSNR is
low and only the relative deltas are meaningful.

Image quality (scale 0.59 vs 2× SSAA ground truth):

| run | static PSNR | motion PSNR |
|---|---:|---:|
| bilinear | 21.63 dB | 21.74 dB |
| FSR 1.0 | 21.81 dB | 22.00 dB |
| FSR 2.2 (native Metal) | 26.79 dB | 23.10 dB |
| **MABA 3 (native Metal)** | **23.99 dB** | **22.74 dB** |
| MABA 3 at scale 1.0 (native AA) | 26.87 dB | — |
| native-resolution render (no upscaler) | 25.19 dB | — |

WebGPU (Chrome/Dawn) gives the same numbers: MABA 23.99 dB static, 22.74 dB motion (FSR 2 on
WebGPU: 23.68 / 22.79 dB; FSR 1: 21.82 / —; bilinear 21.63 / 21.74 dB). MABA beats bilinear and
FSR 1 by ~2.2 dB static / ~1.0-1.7 dB in motion, and is roughly level with the WebGPU FSR 2 path;
native FSR 2 remains stronger in the static case. MABA's native-vs-WebGPU output is essentially
identical:

| mode | native vs WebGPU PSNR | pixels differing > 2/255 |
|---|---:|---:|
| bilinear | 79.5 dB | 0.000 % |
| FSR 1.0 | 43.7 dB | 5.4 % |
| FSR 2.2 | 27.3 dB | 27.0 % |
| **MABA 3** | **74.8 dB** (0.59) / **74.4 dB** (1.0) | **0.000 %** |

Temporal stability on this chart (consecutive static frames): MABA 27.8 dB vs FSR 2 42 dB
(native) — the reference algorithm deliberately mixes a 4 % current wide-kernel estimate into
every shown pixel, so thin high-contrast edges shimmer slightly more than FSR 2's fully
accumulated history. On normal content the reference measured ~46 dB.

Real level (1920×1080 viewport, 0.375 render scale, 1280×720 window, shadows on, vsync off, Apple
M5):

| scale filter | fps (uncapped) | mean frame |
|---|---:|---:|
| bilinear (filter 0) | 134.5 | 7.44 ms |
| **MABA 3 (filter 6)** | **114.8** | **8.71 ms** |

So the two added output-resolution passes cost ~1.3 ms/frame on the real level at this scale —
well inside the 16.6 ms VSync budget.

Runtime: native Metal full scene at 60 fps-class with 0 errors/warnings from the effect; WebGPU
(headless Chrome 158 / Dawn-Metal, `threads=no` export) had 0 `GPUValidationError`, 0
SPIR-V→WGSL/Tint errors, `[MABA] done` in every run, 59-60 fps at 1280×720 in both phases. FSR 1,
FSR 2 and bilinear remain selectable and render unchanged.

### 5.8 Limits / known behaviour

- **Multiview/XR is not supported** by the resolve (one history per view is not implemented);
  selecting the mode on a multi-view viewport falls back to no 3D upscaling with a one-shot
  warning.
- **No explicit history-reset API** (same as FSR 2); the heuristics above cover camera
  cuts/teleports, but a game that reuses one camera for a hard cut should toggle the mode or the
  scaling mode off/on for one frame to force a reset.
- **MSAA is allowed** (the engine resolves colour/depth/velocity before the upscaler) but costs
  memory and does not improve the temporal result.
- **WebGPU**: works through the existing SPIR-V→WGSL translation (fragment stages only, three
  render targets, RGBA16F + R16F attachments, 48-byte push constants). HTML5 builds translate
  the two shaders at first use like every other engine shader.
- **Frame Generation is not ported**: a correct per-pixel version could be built later on the
  same velocity buffer, but it needs render-loop scheduling at the Viewport/rendering-server
  level and is out of scope of this mode.

### 5.9 Licensing / attribution

The temporal resolve port is covered by **Apache License 2.0**, Copyright 2026 MABA Studios
(owner: Muhammad Affan Bin Adnan); the license text and NOTICE are vendored in
`thirdparty/maba_upscaler/` (layer `0006`), and the source files carry the attribution. The
temporal path contains no FSR 2 code (the YCoCg variance-clamp idea is credited as inspiration
only). The spatial EASU/FSR 1.0-derived path of the upstream project is **not** included, so the
AMD MIT notice in the upstream NOTICE only documents that upstream's spatial path — this engine
mode does not ship it.

## 6. SDFGI / VoxelGI native-vs-WebGPU parity

Status: **2026-12-02, parity rounds 1-9 — SDFGI and VoxelGI are ported faithfully; no SDFGI
feature is disabled on WebGPU.**

- **SDFGI**: SDF production is bit-identical (voxelisation/JFA/distance store); the direct-light
  volume, light anisotropy, octahedral lightprobe atlas and occlusion volume match native
  numerically; the rendered comparison frame is pixel-equivalent. A deterministic fixed-camera A/B
  on a full real level agrees on cascade origins and solid cells, with light/aniso/probe values
  within 1 %.
- **VoxelGI**: single-instance, multi-instance and the high-quality (45-degree cone trace) paths
  are verified with identical baked-texture hashes and pixel-equivalent frames.
- **WebGPU `LightmapGI` fallback removed** (it existed only because of the SDFGI divergence;
  deleted in round 9). The one documented limitation left is runtime `VoxelGI.bake()` on WebGPU,
  which needs synchronous mesh-surface readback that WebGPU cannot provide; pre-baked
  `VoxelGIData` resources are the supported workflow.
- The driver-side root causes and their fixes are documented in
  [`../0004-webgpu-driver/README.md`](../0004-webgpu-driver/README.md) §6 (3D clears, descriptor
  arrays, readback depth, occlusion arrays, compute-pass guard, geometry-facing atomics).

### 6.1 Why this work exists

The 2026-12-01 handoff fallback ("WebGPU SDFGI does not match native — the web build uses the
baked LightmapGI instead") was based on screenshot luminance and a single SDF-volume mean. That
measurement could not say *which* stage diverged, and (see bug 1 in §6.5) it was not even
measuring the same data on both sides. The parity harness compares the actual GPU buffers the
SDFGI pipeline produces, on both drivers, with the same engine code.

### 6.2 Minimal comparison scene (historical; not part of this repo)

The self-contained Godot 4.8 project `demos/gi_parity/` was all-procedural (no imports): a
16×6×16 room, 14 meshes, 3 lights (shadowed directional "sun" through a doorway, two omnis),
emissive ceiling panel, three albedo-diverse boxes; a hidden `VoxelGI` with a runtime
`VoxelGI.bake()` path; fixed camera; SDFGI `cascades=4`, `min_cell_size=0.25`,
`bounce_feedback=0.33`, occlusion on, `y_scale=100%`. Deterministic run: fixed frame count (240),
no animation, 1280×720, `[PARITY]` markers (`init/ready/frame/final/quit`), scene digest for
cross-platform asset identity. Native runs used `run_native.sh sdfgi` (also `voxelgi`, `lightmap`,
`none`, and `key=value` overrides). Web runs used the "HTML5 Fast" Grit preset exporting to
`exports/web/`, served with `/tmp/fg-verify/serve_coop.py` (COOP/COEP) and driven through headless
Chrome by `/tmp/fg-verify/cdp.mjs`, e.g.:

```
cdp.mjs --url 'http://127.0.0.1:8396/index.html?gi=sdfgi&frames=240&quit=1&tag=web' \
        --tag gipar-web --wait-region 'GIPAR\] done tag=light' --quiet-console
```

The scene's `project.godot` set the two engine-side debug settings below. The scene was removed
with the `demos/` directory; recreate it if a future regression needs re-measuring, or use the
`[GIPAR]` path on any scene with the settings enabled.

### 6.3 Engine-side `[GIPAR]` dump (deep debug instrumentation kept in this layer)

Opt-in via project settings (there is no other way to enable it):

```ini
rendering/gi/parity_debug=true        ; also env FAST_GI_PARITY_DEBUG=1
rendering/gi/parity_light_frame=180   ; frame for the converged-light dump
```

When enabled, `GI::SDFGI` snapshots the shared voxelization/ping-pong buffers with GPU 3D copies
after cascade 0's first full (`DIRTY_ALL`) update — they are overwritten by later cascades and
WebGPU readback is frame-deferred, so snapshots are the only way to read cascade 0's intermediate
state. The dump then polls `RD::texture_get_data` at frame boundaries and prints one line per
buffer:

```
[GIPAR] tag=first_update frame=3 tex=sdf_c0 size=128x128x128 bytes=2097152 \
        hash=00f6e9fd0accd34e mean=35.587 nz=0.9909 solid=0.0091 slices=47.619,42.177,...
```

- `hash` = FNV-1a 64 over the raw volume (bit-exact comparison).
- `slices` = 16 sampled per-z means; jump-flood position volumes report `used`, mean position and
  per-slice used fractions; light volumes report decoded luminance (native packed RGBE8985 and
  WebGPU RGBA16F are decoded to the same unit).
- Buffers dumped: `render_albedo` (r16ui), `render_geom_facing`, `render_emission` (r32ui),
  `jfa_half0/1` (64³), `jfa_full0/1` (rgba8ui), `sdf_c0`, `sdf_c1` (r8unorm), `occlusion0_c0`,
  and at `parity_light_frame`: `light_c0`, `light_aniso0/1_c0`; later rounds added lightprobe
  layers, the indirect dispatch buffer, the packed `ProcessVoxel` list, CPU-filled uniform buffers
  and every VoxelGI instance texture (`voxelgi_texture_<i>`), plus `occlusion_data_c0`.
- The dump polls `texture_get_data` at frame boundaries; the WebGPU readback is frame-deferred,
  so instrumentation must poll until non-empty and must not assume freshness.
- Compare logs mechanically with `tools/gi_parity_cmp.py` (the tool lived at the repo root and
  was removed with the demo harness; the comparison is a parsing/numeric diff of `[GIPAR]` lines).
  The same dump works on any RenderingDevice backend and prints to the engine log on native and
  to the browser console on WebGPU.

Snapshots are **creation-relative** (round 8): timing counts from `gipar_creation_frame`
(recorded in `SDFGI::create`), firing at `creation+5` and `creation+parity_light_frame`. This
matters because a test level loads at wildly different absolute frame numbers natively (~2300)
versus web (~70, wasm shader compilation blocks the first frames); on the frozen runs native
dumped at frames 2290/2465 (creation ~2285) and web at 78/253 (creation ~73) — same SDFGI ages.

Debug-only, opt-in additions kept in the layer: `FAST_GI_FORCE_LIGHT_FLOAT=1` runs the native
RGBA16F light path; `FAST_GI_FORCE_NO_IMAGE_ATOMICS=1` reproduces the WebGPU racy path natively;
the comparison scene gained `lights=all|sun|omni|emissive`, `voxelgi_probes=2`, and a
`frozen=<secs>` bench mode.

### 6.4 Round 1 (2026-12-01, Apple M5, Chrome 158 / Dawn-Metal): first honest buffer diff

First honest native-vs-WebGPU buffer diff (fixed readback, no per-frame SDFGI re-creation, fixed
3D clears):

| buffer | result |
|---|---|
| `jfa_half0`, `jfa_half1` | **bit-identical** |
| `jfa_full0`, `jfa_full1` | **bit-identical** |
| `sdf_c0` | **bit-identical** (`hash=00f6e9fd0accd34e` both) |
| `sdf_c1` | **bit-identical** (after the encoded-zero-clear fix) |
| `render_emission` | bit-identical |
| `render_albedo` | stats within 0.17 %, hash differs — known benign race: plain `imageStore` last-writer-wins on floor/wall seams that share a voxel; draw order differs per run (also varies run-to-run on native) |
| `render_geom_facing` | stats within ~4 %, hash differs — WebGPU used the `NO_IMAGE_ATOMICS` read-modify-write fallback instead of `imageAtomicOr`; only affects facing bits (0.009 of voxels) |
| `occlusion0_c0` | differs — occlusion image arrays were flattened to element 0 on WebGPU (occlusion was disabled for rendering there) |
| `light_c0`, `light_aniso0_c0` | differ — WebGPU much dimmer at the same lit-voxel count (resolved in round 3, §6.5) |
| `light_aniso1_c0` | means agree within 1.5 %, hash differs |

So the SDF distance volume that ray-marching consumes became identical between the drivers:
voxelisation, jump flood (half-size + full-size) and the distance store all match bit-for-bit. The
remaining GI divergence was in consumption and light.

### 6.5 Bugs found and fixed by this work

**Driver side** (fuller account in `../0004-webgpu-driver/README.md` §6):

1. **`texture_get_data` ignored 3D depth** — copied only slice 0 while native copies the whole
   volume; every full-volume readback comparing "WebGPU's SDF volume" was comparing slice 0 with
   native's volume. Fixed: whole-volume copy + per-slice conversion (and a proper R16Uint→u16
   readback conversion).
2. **3D texture clears only wrote slice 0** — the `wgpuQueueWriteTexture` fallback looped
   mip/array-layer only; SDFGI's shared voxelization volumes and per-cascade light volumes are
   cleared between cascades, so stale voxels from the previous cascade remained in z≥1 (shorter
   SDF distances → light leaks). Fixed: render-attachment clears use a 3D view + `depthSlice` per
   slice; the fallback loops z.
3. **Zero clears were not ordered against the frame's command stream** — the fallback executes
   immediately while the graph-recorded command buffer is submitted at frame end, so the clear ran
   *before* work it must follow. Cascade 0 was fine (zero-initialised volume) but cascade 1 was
   built over cascade 0's voxels (`sdf_c1` 23 % shorter). Fixed: zero clears encoded as
   `copyBufferToTexture` from a persistent zero-filled buffer.

**Engine side** (this layer):

4. **SDFGI was re-created every frame on WebGPU** — `SDFGI::create()` lowered
   `uses_occlusion=false` for the WebGPU fallback, but `sdfgi_update()` compares
   `sdfgi->uses_occlusion` against the Environment setting and re-creates SDFGI on mismatch; with
   occlusion enabled that was every frame, so cascades could never converge (a better explanation
   of the "keeps brightening / never matches" symptom than the SDF itself). Fixed with a separate
   `uses_occlusion_config` value used only for the re-creation check.

**Round-3 root cause: geometry-facing atomics (and what they broke downstream).** The round-2 diff
left one real divergence: for the same SDF volumes and process-voxel inputs, the WebGPU light
volume was ~2× dimmer and the light-anisotropy volumes had very different per-direction ratios
(`light_aniso0` mean0 0.09 vs 0.55). The decisive experiment was to force the same racy path on
native (`FAST_GI_FORCE_NO_IMAGE_ATOMICS=1`): it reproduced the WebGPU values exactly
(`light_aniso0` mean0 0.093 / mean3 0.512 on both, vs 0.552 / 0.055 with atomics).

- `scene_forward_clustered.glsl` `MODE_RENDER_SDF` ORs a 6-bit geometry-facing mask per voxel.
  Native uses `imageAtomicOr`; WebGPU has no image atomics (Tint rejects `OpImageTexelPointer`),
  so the fallback did `imageLoad(...) | bits` + `imageStore`, which races: colliding fragments
  lose bits (`valid_aniso` mean 1.20 vs native 1.44). The SDFGI direct-light and integrate passes
  weight their 6 directional accumulators by these bits, so lost bits drop light energy and change
  anisotropy.
- **Fix (faithful, same OR semantics):** on drivers without image atomics the raster pass writes
  the mask into a 128³ u32 **storage buffer with `atomicOr`** (WebGPU supports SSBO atomics in the
  fragment stage). `sdfgi_preprocess.glsl` `MODE_STORE` ORs the atomic-buffer value with the
  scrolled texture bits, so both the DIRTY_ALL and the scroll/update paths stay correct.
  `GEOM_FACING_ATOMIC_BUFFER` / `SDFGI_FACING_BUFFER` defines; native untouched. Two supporting
  driver fixes are in `0004`: `_create_module_with_spec_constants` must demote `read_write`
  storage buffers to `read` for the **vertex** stage only (not fragment), and uniform buffers need
  `CopySrc` for readback (`CopySrc` cannot combine with `MapRead`). Buffer readback also got
  `API_TRAIT_BUFFER_GET_DATA_VIA_DRIVER`.

Verification after the fix (same scene, `sdfgi_bounce_feedback=0.33`, native forced to the RGBA16F
`SDFGI_LIGHT_FLOAT` path so both sides store the same format):

| dumped object | numeric parity after the fix |
|---|---|
| `light_c0`, `light_c1` (volume) | mean/max/nz/samples/per-slice all equal (hashes differ: float atomic accumulation order) |
| `light_aniso0_c0`, `light_aniso1_c0` | per-channel means/slices equal |
| `lightprobe_irr/rad_c0`, `irr_c1` | mean/max/nz equal |
| `process_voxels_c0` | records/positions/albedo/light/aniso/valid-aniso-bits equal (hash = bitmask order) |
| `dispatch_c0`, `cascades_ubo` meaningful fields | equal |
| `sdf_c0`, `sdf_c1`, JFA buffers | still bit-identical |

### 6.6 Round 4: VoxelGI parity and the whole-image check

**(a) VoxelGI compared with deep data.** `[GIPAR]` dumps the VoxelGI instance 3D texture (RGBA8,
mip 0) plus the octree/data buffers and the bake write buffer (`tag=voxelgi`). Runtime
`VoxelGI.bake()` cannot run on WebGPU: `MeshStorage::mesh_get_surface()` reads vertex/index
buffers back through `RD::buffer_get_data()`, which is asynchronous on WebGPU, so the bake sees
empty CPU mesh data (`mesh_create_arrays_from_surface_data` error, then a hard abort). That is the
editor/tool path, not the runtime GI path, so the comparison scene baked once natively
(`save_bake=1`) and shipped `voxelgi_baked.res`; both drivers then load identical bytes and only
run the GPU fill/mipmap/cone-trace path.

Result (same resource, native Metal vs WebGPU):

| object | result |
|---|---|
| `voxelgi_texture` (128×64×128 RGBA8 mip 0) | hash identical (`6ce648a315f499e4`), per-channel means/slices identical |
| `voxelgi_octree_buffer` | hash + prefix hash identical |
| `voxelgi_data_buffer` | hash + prefix hash identical |
| `voxelgi_write_buffer` | differs (scratch buffer; final texture hash identical) |
| rendered frame (1280×720) | mean linear luminance ratio 1.0000, max \|lum diff\| 0.00058 |

**(b) Whole-image confirmation for SDFGI.** With occlusion disabled on both sides (the one
remaining intentional WebGPU fallback at that point; see §6.7):

| metric | value |
|---|---:|
| mean linear luminance | native 0.096161 / web 0.096159 (ratio 1.0000) |
| mean \|linear luminance diff\| | 0.000008 |
| p99 \|lum diff\| | 0.000117 |
| pixels with \|lum diff\| > 0.01 | 0.000 % |
| max \|lum diff\| | 0.005 |

The `[GIPAR]` dump at the same run shows `light_c0`/`light_c1`/aniso/probe *numeric* equality
(only order-sensitive hashes differ), so the image agreement is explained by the internal data.

**(c) Descriptor-layout invariant fix (native VoxelGI + WebGPU SDFGI regression).** When the
per-cascade SDFGI bindings were introduced, they were wrapped in `#ifdef USE_SDFGI`. That changed
the descriptor set layout *between variants of the same shader*, while `GI::process_gi` builds its
uniform set from one fixed variant (`variant_base`) but binds it to whichever variant runs. Result:
WebGPU rejected the bind group ("entries 13 vs 29") and the whole SDFGI pass silently did nothing;
native Metal meanwhile crashed inside its SPIR-V→MSL converter for the VoxelGI variant. Fix: all
`gi.glsl` variants keep the identical descriptor layout (the per-cascade texture declarations and
the two sampling helpers are unconditional), and `RenderBuffersGI` remembers which `Mode` its
cached uniform set was built for (`uniform_set_mode[]`) and rebuilds it when the mode changes.

### 6.7 Round 5: SDFGI occlusion is now faithful on WebGPU too

SDFGI occlusion was the last disabled feature. Native implements it with eight per-octant
**storage-image arrays** (`dst_occlusion[8]` / `src_occlusion[8]`) and a packed
`R4G4B4A4_UNORM` occlusion volume; WebGPU has neither storage-image arrays nor the `R4G4B4A4`
format, and its storage-texture read/write modes are restricted
(`readonly_and_readwrite_storage_textures` was not available in the test browser). The port uses
two equivalent representations, selected at shader-compile time:

- **Volumes**: on WebGPU the eight occlusion volumes live in one **storage buffer**
  (`SDFGI_OCCLUSION_SSBO`, one u8 per voxel, four voxels per uint, bounds-checked because WebGPU
  clamps OOB buffer indices instead of discarding them); native keeps the eight read-write `r8`
  images.
- **Packed volume**: native keeps `R16_UINT` + `R4G4B4A4_UNORM` view; WebGPU stores
  `R8G8B8A8_UNORM` with `byte = nibble * 17` (because `byte/255 == nibble/15` this is
  *bit-exactly* the same float value the nibble decodes to, so the consumer shader is unchanged
  and linear filtering interpolates the same numbers). `rgba8unorm` is a core WebGPU *write-only
  storage* format yet still sampleable/filterable, unlike a uint format.
- The occlusion compute pass also had to OR the WebGPU geometry-facing atomic buffer: it previously
  read only the facing *texture*, which on WebGPU only holds scrolled bits, so every voxel looked
  unoccluded (occlusion came out as 1.0 everywhere).

Verification (occlusion enabled on both sides, `sdfgi_use_occlusion=1`, same scene):

| object | native | WebGPU |
|---|---|---|
| `occlusion_data_c0` (decoded 4-bit packed volume) | pooled 0.96274, means 0.940/0.949/0.955/0.964/0.961/0.969/0.978/0.985 | pooled 0.96272, means 0.940/0.949/0.955/0.963/0.961/0.969/0.978/0.985 |
| `light_c0`/`c1`, `light_aniso0/1`, `lightprobe_irr/rad` | — | all printed means/max/nz/slices equal (only order-sensitive hashes differ) |
| rendered frame 1280×720 | mean linear lum 0.097912 | 0.097911 (ratio 1.0000), mean \|lum diff\| 8e-6, p99 1.1e-4, max 0.005, 0.000 % pixels > 0.01 |

This removes the only intentional SDFGI difference; WebGPU now runs the complete SDFGI pipeline
with the same features as native. **The `uses_occlusion=false` fallback, the 1×1 dummy occlusion
texture and the `R4G4B4A4` view on WebGPU are gone.**

### 6.8 Round 6: real-scene validation (WebGPU SDFGI)

With the full pipeline ported, a full third-person level was exported to WebGPU with
`rendering/gi/parity_debug=true` and run headless (SDFGI, 0.375 render scale) with `[GIPAR]` dumps:

- Runs clean at 60 fps, 0 GPU validation/shader errors, 0 frames over 20 ms
  (`[BENCH] SUMMARY fps=60.0 mean=16.66ms p95=17.36ms`, 241 measured frames). This is the level
  that previously showed the "SDFGI keeps brightening / light leaks" fallback symptom.
- SDF production is bit-identical on the real level: the creation-time `[GIPAR] tag=first_update`
  dump matches native exactly for `jfa_half0/1`, `jfa_full0/1`, `sdf_c0`, `sdf_c1` (all hashes
  equal).
- Occlusion matches to the packing quantization: decoded `occlusion_data_c0` per-octant means
  native `0.838,0.846,0.852,0.864,0.850,0.841,0.865,0.860` vs web
  `0.837,0.845,0.851,0.863,0.849,0.841,0.864,0.859` (≤0.2 %), and the 16 depth slices agree.
- Remaining creation-time differences are the known, platform-neutral raster-write races
  (`render_albedo` mean 378 vs 363 here; last-writer race on voxel writes, varies run to run), so
  light/aniso/probe values downstream of it are not expected to be bit-equal on this level; the
  comparison scene (single-writer geometry) is what establishes numeric light/probe parity.

Consequence: the WebGPU `LightmapGI` fallback (which hid SDFGI/VoxelGI because SDFGI "converged to
a different, time-dependent result") was obsolete on engine grounds; it was removed in round 9
after the deterministic fixed-camera A/B went green (§6.10).

### 6.9 Round 7: VoxelGI multi-instance on WebGPU

VoxelGI's `scene_forward_gi_inc.glsl` / `gi.glsl` / `volumetric_fog_process.glsl` index
`texture3D voxel_gi_textures[8]` with a runtime instance index. WebGPU lowers shader descriptor
arrays to a single binding (no `sized_binding_array` in this Chrome), so **every instance silently
sampled element 0** — single-instance was fine, but two or more probes rendered with the wrong
probe data.

Fix (only active on backends without descriptor arrays):

- New driver API trait `API_TRAIT_TEXTURE_BINDING_ARRAYS_UNSUPPORTED` (WebGPU returns 1; other
  drivers inherit 0 from the base optional-trait table) and
  `RenderingDevice::texture_binding_arrays_supported()` (declared in §2, implemented in `0004`).
- When unsupported, the three shaders compile with `VOXEL_GI_PER_INSTANCE_BINDINGS`: eight single
  `texture3D` bindings per array site (scene set 1 bindings 40–47, GI compute set 0 bindings
  60–67, volumetric fog set 0 bindings 40–47) and small switch helpers
  (`voxel_gi_cone_trace[_45]`, `voxel_gi_texture_sample`) that pick the instance texture. Native
  keeps the arrays.
- The four CPU uniform-set sites (Forward+ scene sets with/without instances, GI `process_gi`,
  volumetric fog) bind either the array or the eight per-instance textures.

Results (native Metal vs WebGPU, same baked resources, comparison scene `voxelgi_probes=2`: a
second `VoxelGI` node 7×5×7 m, subdiv 64, mean luminance 0.003 vs 0.396 for the main probe so the
two probes cannot be confused):

| object / metric | result |
|---|---|
| `voxelgi_texture_0` (64³ probe) hash | **identical** (`79486ec9ac01557b`) |
| `voxelgi_texture_1` (128×64×128 probe) hash | **identical** (`6ce648a315f499e4`) |
| single-probe rendered frame | max \|lum diff\| **0.000581** (no regression) |
| dual-probe rendered frame | max \|lum diff\| **0.000581**, mean \|lum diff\| 0.000000, 0.000 % pixels > 0.01 |

With the old flattened bindings the 128³ probe would have sampled the 64³ probe's near-black
texture, so the pixel-identical dual-probe image is direct evidence that runtime instance
selection works on WebGPU. SDFGI was re-checked after the binding change: light/aniso/probe values
stay numerically equal to native and the frame differs by mean |lum diff| 6.5e-4 (<1 % of pixels
above 0.01; probe-history timing at the capture point, not a binding difference).

### 6.10 Round 8/9: deterministic A/B goes green, LightmapGI fallback removed

**Deterministic A/B harness.** A `frozen=<secs>` bench mode pauses the tree, removes randomly
spawned actors, freezes the level animators, places one player at a fixed spawn with a frozen idle
pose and renders through a fixed camera. Three harness fixes made it usable for a native-vs-web
comparison:

1. **Web viewport capture.** `get_viewport().get_texture().get_image()` returns an empty image on
   the first calls on WebGPU (async readback is frame-deferred); the frozen capture now polls it
   across frames (the tree is paused, so content is stable) — e.g. `shot main -> ... size=(1280,720) OK` on
   both platforms.
2. **UI hiding.** Every visible `CanvasItem` under the level (and in `CanvasLayer`s) is hidden after
   the pause, otherwise the mouse-capture hint and FPS/memory overlay end up in the capture.
3. **SDFGI recreation after the camera is frozen.** SDFGI cascade origins only re-centre when the
   camera moves, so a probe created during the moving pre-pause phase keeps a different cascade
   origin per run/platform — that alone changes voxel sets and lighting. The frozen capture now
   toggles `environment.sdfgi_enabled` off/on after placing the camera, so the SDFGI instance (and
   its creation-relative `[GIPAR]` snapshots) starts from the frozen camera, then waits 240 frames
   before the capture.

With that, native and WebGPU runs agree on the deterministic setup (`spawn=Marker3D1`,
`player_pos=(64.8183,-1.0765,78.7639)`, `camera_pos=(62.20206,0.8235,76.92126)`, camera rotation
`(-15.70865,-125.1575,0)`), and the converged (`creation+600`, post-recreate) dumps line up:

| object / metric | native | WebGPU |
|---|---|---|
| `cascades_ubo` cascade origins | `35.2,-22.4,51.2` / `12.8,-51.2,25.6` | **identical** |
| `dispatch_c0` (solid cells) | — | **MATCH** |
| `lights_buffer` light list (head) | `1,1,1,1,0,-1,0,0,40.519,7.608,75.715,2,0,0.707,1,25` | **identical** |
| `process_voxels` mean_lightlum | 0.00161 | 0.00160 (-0.6 %) |
| `light_c0` nz / `light_c1` nz | 0.1162 / 0.1059 | 0.1166 / 0.1069 (≤1 %) |
| `light_aniso0/1` channel means | — | within 0.7 % |
| `lightprobe_irr/rad` means | — | within 0.4 % |
| `process_voxels` mean_albedo555 | 4123.7 | 3944.8 (-4.3 %, the known platform-neutral raster last-writer race) |

Rendered frozen frame (1280×720, bloom off, FXAA on):

| metric | value |
|---|---:|
| mean linear luminance | native 0.004230 / web 0.004203 (ratio 0.9937) |
| mean \|lum diff\| | 0.000196 |
| p99 \|lum diff\| | 0.00244 (99 % of pixels within 0.25 %) |
| pixels \|lum diff\| > 0.01 | 0.159 % |
| pixels \|lum diff\| > 0.1 | 0.027 % (max 0.449) |

The residual is localized to the emissive light strips and is **not SDFGI**: the same capture with
global illumination disabled (`giq=0`) shows the same residual (0.232 % pixels > 0.01, max 0.456),
while native-vs-native frozen captures are near-identical (mean |lum diff| 8e-6, max 0.0066, 0 %
pixels > 0.01). So it is a non-GI emissive/tonemap difference on that level, outside the GI
pipeline.

Consequence: the WebGPU `LightmapGI` fallback — whose entire justification was the WebGPU SDFGI
divergence — is **removed**. The repro recipe needs only the two project settings
`rendering/gi/parity_debug=true` and `rendering/gi/parity_light_frame=600`.

### 6.11 Remaining divergences / next work items

All SDFGI/VoxelGI rendering divergences are closed (occlusion included). What remains:

1. **Runtime `VoxelGI.bake()` on WebGPU** cannot work until `mesh_get_surface()` gets a
   synchronous (or deferred) CPU path for async-readback backends; pre-baked `VoxelGIData`
   resources are the supported workflow. Rendering is verified for single *and* multi-instance
   probes, including the high-quality 45-degree cone trace.
2. **Compute-pass usage guard** does not classify read-only storage textures as reads
   (`_note_compute_set_usage`, driver layer `0004`); benign on Dawn (per-dispatch synchronization
   scopes required by the spec) but latent.
3. **SDFGI occlusion memory (optional polish)**: WebGPU renders a 64 MB packed volume (32 MB
   natively); a packed `rgba8` layout with two 4-bit values per channel plus a manual decode would
   halve it, at the cost of exact parity with native's nibble interpolation.
4. **Non-GI residual on the real-scene level** (outside the GI pipeline): the deterministic
   frozen-camera A/B leaves a small localized emissive-strip/tonemap difference present with GI
   disabled too, so it does not affect GI parity.

### 6.12 Reproduce (what is still reproducible)

```sh
# Applied engine tree (patched stack), native instrumented build:
cd /tmp/godot48-clean && STAGE_EDITOR=0 ./tools/build-editor.sh
# Enable rendering/gi/parity_debug=true and parity_light_frame in the project, then run the scene
# natively and as an HTML5 Fast export; parse the [GIPAR] lines from both logs and compare.
# Web capture needs COOP/COEP hosting (threads=yes) and headless Chrome/WebGPU.
```

The comparison scene and its `.spz`-style run scripts were removed with `demos/`; the engine-side
instrumentation (`rendering/gi/parity_debug`, `[GIPAR]` dumps, `FAST_GI_*` debug env vars) is
kept in this layer so the measurement can be recreated. The 2026-12-02 parity work is landed in
the regenerated, round-trip-verified patch bundle.

## 7. White-box PCK encryption (V2 authenticated streaming)

Status: **the authenticated streaming (V2) design is implemented in this patch stack** (the root
README names the build identity of the artifacts this source produces). The container is no
longer stock Godot's AES-256-CFB + MD5 form: the stack writes and reads its own **V2** layout —
`GDE2` signature, 64 KiB ciphertext chunks, one keyed GMAC tag per chunk, on-demand chunk decode
instead of whole-file buffering — for **both native and web Fast templates**. The V1/MD5 form is
refused, so **templates and packs from older builds must be re-exported**. The **per-export pack
key is still baked into a white-box AES-256 table network** compiled into the project's Fast
template, so the exported game never holds the pack key; the same tables now also key the GMAC
tags and the streaming CFB keystream.

Verified 2026-12-03 on this port: a `tests=yes` editor build passes the 13-case / 492-assertion
`FileAccessEncrypted` + `GHASH` + `EditorExportPreset` suite, and two encrypted exports built from
this stack — HTML5 Fast (`threads=no`) and macOS Fast — each boot with a **V2 pack**, 0 plaintext
resource paths, 0 occurrences of the pack key in the shipped files, an O(1) encrypted-file open,
and a whole 256 MiB encrypted asset read back correctly (native ≈685 MiB/s through the worker
pool, web ≈111 MiB/s synchronously). Update 2026-12-05: threaded web builds no longer decode
loader-task reads serially — a dedicated decode pool runs the parallel windows (§7.7) — measured
on the TPS demo as Play→level 3.87 s → 2.94 s (warm browser profile, threads=yes, encrypted V2
pack).

### 7.1 What it is for, and what it does not do

HTML5 exports ship their resources as a `.pck` next to the wasm. Stock Godot encrypts a PCK with a
256-bit key compiled into the export template, which normally means one template build per key.
The Fast export pipeline already builds a template per project (Grit compiles the project's
GDScript into it), so this stack uses a **fresh random pack key for every export** and bakes that
key into white-box lookup tables inside that one template. The pack is encrypted with the same
key. The container is the stack's own **V2 authenticated-chunk format** (§7.7), which broke away
from stock Godot's MD5 form on 2026-12-03; it streams chunk by chunk at runtime and carries a keyed
GMAC tag on every 64 KiB of ciphertext, on **native and web Fast templates alike**.

| threat | effect |
|---|---|
| static extraction from the shipped wasm/binary | no pack key exists as bytes or instruction immediates; only a masked, shuffled table network |
| process memory dump / breakpoint at the decode loop | the process holds the tables and, transiently, one 16-byte CFB keystream block plus the 64 KiB chunk being decoded (and, for a large read, the bounded decode windows); `script_encryption_key_get()` returns zeros in a white-box template |
| copying the PCK to another template / another export | fails — the tables are keyed to that export's pack key and the pack directory's GMAC tags do not verify |
| `strings`/`grep` over the pack | resource paths and scripts are not plaintext (`Encrypt Index` also encrypts the directory) |

Not protected (by design):

- a determined analyst can reverse or emulate the table network — this is hardened obfuscation,
  not DRM;
- decrypted resources live in process memory **per chunk** while they are read, not as a
  whole-file plaintext copy; editor/plain engine builds with an explicit key keep the stock
  buffered whole-file form for dev tooling;
- integrity is a **keyed per-chunk GMAC**, verified over the ciphertext before decryption — it
  catches corruption, template/pack mismatch, and tampering, reordering, dropping, splicing or
  truncating chunks, but it is not a signature/DRM and there is no whole-file hash inside the
  encrypted container any more (the MD5 V1 form was removed);
- the build machine sees the plaintext pack key during the export (§7.8);
- web builds have no debugger-detection hook, so anti-debug does nothing there.

### 7.2 The keys

| key | source | role | present at runtime? |
|---|---|---|---|
| **user / script encryption key** (32 bytes, 64 hex) | preset *Encryption → Encryption Key*, or the `GODOT_SCRIPT_ENCRYPTION_KEY` environment variable (env wins) | seeds the table *encoding* and identifies the isolated build tree; **not** the key the pack is encrypted with | no — it is not compiled into a white-box template at all |
| **pack key** (32 random bytes) | generated per export by `CryptoCore::generate_random()` (OS CSPRNG) | encrypts the PCK; the same key is baked into the template's tables | no — only table-encoded |
| **white-box seed** (16 random bytes) | `GRIT_WB_SEED`, `secrets.token_hex(16)` per export | randomises table encodings/slot order so every export differs | n/a (not secret; affects table bytes only) |

**Format break — re-export templates *and* packs.** The on-disk container changed on 2026-12-03
from the stock MD5 (V1) form to the V2 authenticated-chunk form (§7.3). The template and the pack
it decrypts are a matched pair in either format, but V1 and V2 do not interoperate: a V2 template
refuses a pack written before the port, and a V1 template cannot read a V2 pack. After updating
the stack, **re-export**: do not pair a warm `<project>/exports/*_fast.zip` (or an old staged
editor) with a newly written pack, and do not pair a new template with an old pack. The first
export after the update rebuilds both anyway.

The user key is still required and validated (64 hexadecimal characters) because the stock
exporter resolves it for the same env var the plugin repurposes, and because it is part of the
build identity; it is what the export dialog's header calls the "Encryption Key". The export
dialog keeps the stock **Generate Random Encryption Key** button, which fills the field from
`CryptoCore::generate_random()` (OS CSPRNG; not reproducible — store the key if you need it again).
The preset key itself is saved in `.godot/export_credentials.cfg`, not in `export_presets.cfg`.

### 7.3 End-to-end export flow

```
preset (Encrypt Exported PCK, filters, user key)
  → GritExportPlugin::prepare_export / _generate_and_build       (layer 0001)
  → GritExportPlugin::_build_template
        generate random pack key, write key files, inject env
  → tools/grit_build.py <engine> <generated> ... <keys> keystream (layer 0007)
        profile tree keyed by build profile + engine id + user key
        child env: SCRIPT_AES256_ENCRYPTION_KEY (user), GRIT_PACK_KEY (pack), GRIT_WB_SEED
  → core/SCsub → core_builders.encryption_key_builder          (this layer)
        emits core/script_encryption_key.gen.cpp into the profile tree
  → SCons template build (Grit-generated code + engine)
  → template staged into the project (<project>/exports)
  → stock packer encrypts filtered files / directory with the pack key
  → GritExportPlugin::_export_end restores GODOT_SCRIPT_ENCRYPTION_KEY
```

Step by step, with the code that does each:

1. **Preset options.** The stock *Encryption* section is used as-is: `encrypt_pck` (*Encrypt
   Exported PCK*), `encrypt_directory` (*Encrypt Index (File Names and Info)*), include/exclude
   filters, key, IV seed. The stack adds two safety defaults: the export dialog fills an empty
   include filter with `*` when encryption is on (`ProjectExportDialog::_update_current_preset`,
   this layer), and the plugin does the same for paths that never open the dialog — CLI exports
   and Export All (`GritExportPlugin::_ensure_pck_encryption_filters`, layer 0001). Without a
   filter, stock Godot encrypts *nothing* and would silently ship a plaintext pack.
2. **Key resolution in the plugin** (`_build_template`): the user key is read from
   `GODOT_SCRIPT_ENCRYPTION_KEY` unless the plugin itself injected the export's pack key earlier in
   this export (`script_key_env_injected` / `previous_script_key_env`), then from the preset. It is
   stripped, lower-cased and validated as 64 hex characters; `encrypt_pck` with no key is an export
   error.
3. **Helper compatibility gate.** Before anything is built the helper source is scanned: it must
   contain `SCRIPT_AES256_ENCRYPTION_KEY` and `GRIT_WB_KEYSTREAM` (the marker that this helper
   knows the white-box form). An older toolchain is refused with an explicit "re-download the build
   tools" error instead of building a template that cannot decrypt its own pack. The retired
   "wrapped key" form is refused by the helper itself.
4. **Pack key generation.** If `encrypt_pck` is on, 32 bytes come from
   `CryptoCore::generate_random()`; the bytes are hex-encoded and the stack comment notes why
   there is no wrapping: *the template bakes this key into its tables and the pack is encrypted
   with the very same key, so there is nothing to unwrap*. The plugin sets
   `GODOT_SCRIPT_ENCRYPTION_KEY` to this pack key so the **stock** packer
   (`EditorExportPreset::resolve_script_encryption_key()` — env beats preset) encrypts with it,
   remembering the previous value. `data_key` is zeroed immediately after hex encoding.
5. **Key files.** `_build_template` writes, next to the generated sources:
   - `script_encryption_key.txt` — the user key (the helper passes it to SCons and uses it in the
     table seed);
   - `script_pack_key.txt` — the per-export pack key (`""` when encryption is off);
   - a leftover `script_wrapped_key.txt` from the retired form is deleted.
   These two files are how the keys reach the helper: `OS::execute()` does not inherit the editor
   environment, and the template build is a child process.
6. **Stale generated keys.** Before spawning the build, the plugin deletes
   `core/script_encryption_key.gen.cpp` in every `out/grit-profiles/*` tree
   (`_invalidate_generated_encryption_keys`). Belt-and-braces for older build scripts that did not
   track the key values in the SCons command; it guarantees the template is relinked against *this*
   export's key. (A tree outside that directory, e.g. under a custom `GRIT_PROFILE_WORKDIR`, is
   still rebuilt correctly through the SCons value dependencies in step 8.)
7. **The build helper** (`tools/grit_build.py`, layer 0007) parses the key files, validates lengths
   and hex, refuses a wrapped-form caller, then picks the isolated profile tree. The tree hash is
   `sha256(build profile file ‖ engine_id)` plus:
   - `enc:<user key>` — a different user key gets a fresh tree (full rebuild);
   - `vm-only` when Grit is disabled.
   The pack key and seed deliberately do **not** enter the tree hash: they only change the
   generated key file, which SCons regenerates and relinks. The helper runs SCons with this child
   environment: `SCRIPT_AES256_ENCRYPTION_KEY=<user key>`, `GRIT_PACK_KEY=<pack key>`,
   `GRIT_WB_SEED=<32 hex chars>`; it announces "template will embed the project's script
   encryption key" / "template will decode the pack through its white-box keystream".
8. **Generated key file** (`core/SCsub` + `core/core_builders.py`, this layer). The SCons target is
   a `CommandNoCache` whose sources include `env.Value(encryption_key)`, `env.Value(wb_seed)` and
   `env.Value(pack_key)` — values, so SCons rebuilds the file when any of them changes, even though
   the file name does not. The generator emits the white-box form when a pack key is present, the
   split-share form otherwise (§7.5).
9. **Template install and packing.** The built template becomes the project's Fast template
   (`<project>/exports/web_fast.zip`, `macos_fast.zip`, …). The stock packer then writes the PCK
   through the stack's V2 writer (§7.7): files matching the include/exclude filters are encrypted
   individually, and the directory is encrypted if *Encrypt Index* is on; both use the pack key
   through the injected env var. Every encrypted body gets the authenticated-chunk header and its
   per-chunk GMAC tags, so a pack written here is unreadable by a pre-V2 template.
10. **Cleanup.** `GritExportPlugin::_export_end()` restores `GODOT_SCRIPT_ENCRYPTION_KEY` to its
    previous value (or unsets it) so the pack key cannot leak into the next export.

**Warning — this flow re-exports the pack in the new format.** The template build and the pack
write happen in the same export, so exporting once after the V2 port is enough to get a matched V2
pair. Do not reuse a PCK from an earlier build with the new template, or an older template with
the new PCK: the format change is a hard break and the pack either fails at the directory
authentication check or its files fail at the first read.

**Re-exporting in the same editor session.** Every export has a new pack key, so the editor must
resolve the override again for the second export. Stock 4.8 caches the first resolution of
`EditorExportPreset::resolve_script_encryption_key()`, which would leave the second pack encrypted
with the first export's key while its template carries the second key. The stack therefore re-reads
an environment override on **every** call and only caches the preset's own key (which
`set_script_encryption_key()` already invalidates when the preset changes). With that, exporting
twice from one editor session is just two normal exports: the second template is rebuilt for its
own pack key and the second pack is encrypted with it. Regression test:
`tests/editor/test_editor_export_preset_key.cpp` (layer 0007).

### 7.4 Scope: which exports get it

The white-box path lives in the **PCK reader/writer** and in the **per-project template build**, so
it is not tied to one platform. Any Fast preset whose template is built by Grit can be encrypted:
on macOS that is **HTML5 Fast** and **macOS Fast**, and on Linux or Windows it is **HTML5 Fast**
plus that host's **Linux Fast** / **Windows Fast** preset. The V2 streaming decoder is the same
C++ code in **web and native** Fast templates: `threads=yes` web templates and native templates
decode large reads on the worker pool, and a `threads=no` web build decodes the same windows
synchronously on the calling thread. The 4.8 white-box port and its recorded verification were
done on HTML5 Fast (the case the root README calls out), and the generated anti-debug prelude has
hooks for macOS, Windows and Linux, which is what a native Fast template needs. Stock (non-Fast)
platforms are untouched: they keep upstream Godot's compiled-in-key scheme.

Grit being disabled does not disable encryption: a VM-only preset builds its template through the
same helper with the same key files (`_prepare_vm` → `_build_template`), so an encrypted VM export
gets the same table network.

**Editor and plain engine builds** do not get the table network: they have no pack key and receive
the split-share form (§7.5), which keeps the stock editor behaviour (built-in key, or an explicit
decryption key supplied by tooling).

### 7.5 The generated key file (`core/core_builders.py`)

`core/object/script_language.h` declares the three symbols every build of the generated file must
supply:

```cpp
void script_encryption_key_get(uint8_t p_key[32]);      // fills the key; zeroed in a white-box build
bool script_encryption_key_keystream_available();       // true in a white-box build
bool script_encryption_key_encrypt_block(const uint8_t in[16], uint8_t out[16]);
```

**White-box form (pack key present).** The file contains
`static const uint64_t grit_wb_t[272][256]` and `static const uint16_t grit_wb_f[32][256]` plus the
two slot maps, the block function, and:

- `script_encryption_key_keystream_available()` returns `grit_tracing_allowed()`;
- `script_encryption_key_encrypt_block()` returns AES-256 block encryption of `p_in` under the pack
  key, computed only through the tables, and zeroes/returns false when a debugger is attached;
- `script_encryption_key_get()` **memsets zeros** — there is nothing to recover.

**Split-share form (no pack key).** Used by editor builds, keyless templates and plain engine
builds. The key is rebuilt at pack-open time from three random XOR shares, written byte by byte in
a build-shuffled order through a `volatile uint8_t *`, so no contiguous key array exists in the
data section. `script_encryption_key_keystream_available()` returns false and the block provider
zeroes its output, so the pack loader takes the key path.

**Anti-debug prelude.** Emitted only in the white-box form (the split-share form has no keystream
provider to protect) and compiled into the template:

| platform | hook |
|---|---|
| macOS | `ptrace(PT_DENY_ATTACH)` against future attaches, plus `sysctl(KERN_PROC_PID)` → `P_TRACED` for an already-traced process |
| Windows | `IsDebuggerPresent()` |
| Linux/BSD (not web) | `/proc/self/status` → `TracerPid` |
| anything else (including web) | no hook — tracing is "allowed" |

`grit_tracing_allowed()` caches the answer in a function-local `static` (the ptrace call only takes
effect once), so it is a one-time check rather than per-block work. When tracing is detected the
provider reports unavailable and the block function zeroes/refuses its output; the pack loader
then takes the zero-key fallback and the V2 tag check fails, so **an encrypted pack does not open
under a debugger** — the intended outcome, not a bug.

**Why the file is rebuilt for every export.** The per-export pack key and seed are SCons command
values (`env.Value`), and the target is `CommandNoCache`, so each export regenerates the file; the
helper also deletes any earlier generated key file in the profile trees before building, for
toolchains whose script predates the `env.Value` dependencies. Without this, a warm tree would keep
the previous export's tables, the pack would be encrypted with the new key, and the template would
fail the pack directory's GMAC check — the pack does not load.

### 7.6 Table-network construction

**Seed.**

```python
seed = sha256(b"grit-wb-keystream:" + (wb_seed + user_key_hex + pack_key_hex).encode())
rng  = random.Random(seed)
```

Derived from all three inputs, so the layout depends on the user key and the per-export seed as
well as the pack key — two exports never share tables.

**Shape.** AES-256 encryption expressed as a Chow-style T-table network. Each **full round**'s
`ShiftRows + SubBytes + MixColumns` is folded into **four 32-bit tables per output column**
(16 tables per round); the four tables of a column are XORed into one encoded output word, with the
encoded round key riding on exactly one of the four. A round costs **16 lookups instead of 64 byte
lookups**.

| parameter | value |
|---|---:|
| AES rounds covered by T-tables (full rounds) | 13 |
| real T-tables (`13 × 16`) | 208 |
| decoy 32-bit tables | 64 |
| T slots in the blob | 272 × 256 entries (each 32-bit value + 32-bit mask) |
| real final-round byte tables | 16 |
| decoy byte tables | 16 |
| F slots in the blob | 32 × 256 entries (each 8-bit value + 8-bit mask) |
| lookups per 16-byte block | 224 (initial T round 16, 12 T rounds × 16, final 16) |
| generated C++ file | ≈1.35 MiB |
| Python table generation | ≈0.6 s on the build machine |

Hardening folded into the blob:

- **round encodings**: each table's output byte goes through a random *invertible* GF(2) 8×8
  linear map (`_wb_rand_linear` rejects dependent rows); the next round un-does it, so encoded
  values on the wire between rounds carry no AES state in the clear;
- **whitening**: round 1 indexes the real plaintext byte with `round_keys[0]` XORed into the table
  input, so the first round needs no separate AddRoundKey;
- **masks**: every stored entry is XOR-masked with its own 32-bit (T) / 8-bit (F) mask, and the
  emitted lookup XORs value and mask back together — a cached dump of the blob does not show a
  table network of recognizable AES words;
- **decoys and shuffling**: 64 unused 32-bit tables and 16 unused byte tables are mixed among the
  real ones, and the real tables are permuted through a random slot order array;
- **one load per lookup**: T entries are packed as one 64-bit pair (mask high, value low) and F
  entries as one 16-bit pair, so each lookup is a single load plus one XOR
  (`grit_wb_t_lookup` / `grit_wb_f_lookup`). The source comment records this as ~1.75× faster than
  separate value/mask arrays, and notes that the lookup tables are ~40 % of an encrypted pack
  read's time.

**The generated block function.** `grit_wb_encrypt_block()` mirrors AES-256's structure exactly:
(1) round 1: for each of 4 columns, XOR four T lookups indexed by the plaintext byte; (2) rounds
2…13: each column XORs four T lookups indexed by bytes of the previous round's encoded words (the
`ShiftRows` column mapping lives in the slot indexing); (3) final round: 16 F lookups (`SubBytes` +
`ShiftRows` + final `AddRoundKey`), no `MixColumns`. No key material appears in the function: its
constants are only slot indices, and the key exists solely in the masked tables' contents.

### 7.7 Runtime decode path (V2)

The runtime only ever needs AES **block encryption** (CFB decryption is `P XOR E(prev_cipher_block)`
and the GMAC tag mask is `E(K, nonce)`), which is why a network that encrypts is enough and no
inverse tables are needed. The V2 decoder is the same code on native and web; the difference is
only whether a large read fans out on the worker pool.

**On-disk layout (V2).** An encrypted body is the header, then the chunk-tag table, then the CFB
ciphertext:

| field | size | value |
|---|---:|---|
| magic (only when opened with the outer magic) | 4 | `GDE2` = `0x32454447` |
| format signature | 16 | `GDE2GMAC` followed by the 8 trailer bytes `00 00 00 00 00 00 00 01`, written where V1 kept the plaintext MD5 |
| plaintext length | 8 | `u64` |
| chunk count | 8 | `u64` |
| chunk geometry | 4 | `4096` (`ENCRYPTED_CHUNK_BLOCKS`, i.e. 64 KiB of ciphertext) |
| reserved | 4 | 0 |
| IV | 16 | per file |
| chunk tags | 16 × chunk count | one 128-bit GMAC tag per 64 KiB ciphertext chunk |
| ciphertext | `ceil(length/16) × 16` | AES-256-CFB, zero-padded to the block size |

One chunk is 64 KiB = 4096 AES blocks, so the tag table costs 16 bytes per 64 KiB (**0.024 %**
overhead); the last chunk of a file may be short and is authenticated as-is. The reader refuses any
file whose geometry does not match its length (`chunk_blocks != 4096`, a chunk count inconsistent
with the ciphertext length, a ciphertext shorter than the header says), so a corrupt header cannot
make it allocate or read unbounded amounts. The V1/MD5 form is not accepted at all:
`ERR_FILE_UNRECOGNIZED` when the outer magic is present, `ERR_FILE_CORRUPT` when the signature is
checked directly.

**Per-chunk GMAC.** Each tag authenticates the **ciphertext** of one chunk and is bound to that
chunk's position and to the file's shape:

```
H       = E(K, 0^16)                                  # GMAC hash key
nonce_i = IV XOR (i + 1)  (in the low 8 bytes)        # unique per file and chunk
tag_i   = GHASH_H(index || chunk_count || plaintext_length || C_i) XOR E(K, nonce_i)
```

Because the tag covers only ciphertext it is checked **before** decryption (encrypt-then-MAC), and
because it binds index, chunk count and plaintext length, a flipped byte, a reordered/dropped/
spliced chunk, a changed length or a truncated file is detected. Each chunk has its own mask (the
GCM nonce), so tags of different chunks leak nothing about each other or about `H`.

`GHASH` is `core/crypto/ghash.h`: the GF(2^128) multiply in GCM bit order with two implementations
behind one API — a portable 8-bit table path and a hardware carry-less-multiply path (PMULL on
ARMv8 crypto, PCLMULQDQ on x86-64), chosen once per process; wasm and cores without the crypto
extension use the table path. The table is 64 KiB per hash key, built once and cached
**thread-locally** (the hash key is `E(K, 0)`, the same for every file of a pack, so a thread only
compares the 16-byte key after the first chunk). Measured 1.7 GiB/s on the build machine with the
table path versus 0.7 GiB/s for the earlier 4-bit form. In a white-box template `H` and the nonce
masks come from the compiled table network; a key build computes them with
`CryptoCore::AESContext`.

**Open: header and tag table only.** `open_and_parse_keystream()`
(`core/io/file_access_encrypted.{h,cpp}`) is the read entry point for both the pack directory and
pack files:

```cpp
typedef bool (*BlockEncryptFunc)(const uint8_t in[16], uint8_t out[16]);
Error open_and_parse_keystream(Ref<FileAccess> p_base, BlockEncryptFunc p_block_encrypt,
                               bool p_with_magic = true, bool p_verify_at_open = false);
```

It reads the header, validates the signature and geometry, reads the tag table, and keeps only the
header values + tags for the lifetime of the open file; the base file stays open for on-demand
chunk reads. The pack key never exists: `key` is empty and the CFB keystream and tag masks are
asked from the provider one block at a time. It computes `H = provider(0^16)` immediately; if the
provider refuses a block (a debugger is attached, or the tables are stale) the open fails with
`ERR_FILE_CORRUPT` and a message saying so.

With `p_verify_at_open = true` every chunk tag is checked during the open — the encrypted **pack
directory** uses this, because it is small and a template/pack mismatch has to stop the pack from
loading rather than surface as corrupt resources later. Pack files are opened with
`p_verify_at_open = false` and authenticate lazily.

The key path (`open_and_parse(p_base, key, MODE_READ)`) stays for editor/plain engine builds and
trusted dev tooling: it reads the buffered ciphertext, verifies **all** V2 tags first, then
CFB-decrypts the whole body. The MD5 check is gone; the tag check replaces it.

**Reading: on-demand chunks, one-chunk cache.**

- a read that covers **part** of a chunk still decodes and authenticates the **whole** chunk before
  returning any of its bytes, so a seek pattern cannot dodge the check;
- CFB-128 needs only the previous *ciphertext* block, so the chunk is read from one AES block
  (16 bytes) in front of it (the first chunk starts from the IV). Random access therefore needs no
  replay from the file start;
- one decoded 64 KiB chunk is cached (`auth_plain` / `auth_plain_index`), so a reader that asks for
  4 KiB at a time decodes and authenticates each chunk once, not sixteen times;
- a failed tag is sticky (`verify_failed`): every later read returns 0, `get_error()` reports
  `ERR_FILE_CORRUPT`, and nothing unauthenticated is returned. The cache and the keystream scratch
  are wiped with `SecureMemory::zero()` on close.

**Parallel decode: independent 64 KiB windows.** A single read of **at least 1 MiB**
(`STREAM_PARALLEL_MIN_BYTES`) is decoded as independent CFB windows on Godot's
`WorkerThreadPool`:

- a task handles **256 KiB of ciphertext = 4 chunks**; every task authenticates the chunks it
  decoded in the **same task**, so verification needs no second pass and no in-file-order digest;
- up to **8 tasks** by default (capped by the pool's thread count); the running game can cap it
  with `GRIT_DECODE_THREADS=1…8`, where **1 decodes on the calling thread**;
- a bounded **ciphertext slab pipeline** (one 256 KiB + 16-byte slot per in-flight task, at most 8)
  is reused as tasks complete, so memory stays bounded and no whole file is read before decoding;
- the head and tail of the read, and a file's short last chunk, go through the single-chunk path,
  which authenticates them too;
- submitted tasks are joined before `get_buffer()` returns — on the success and the failure paths —
  so a failed window fails the read (it returns 0, `ERR_FILE_CORRUPT`) instead of being reported as
  a successful short read.

The decode work is identical to the serial path (same table lookups, same keystream order); only
the concurrency changes.

**Web: identical code; threaded builds use the pool, `threads=no` decodes synchronously.** The V2
loader and tag checks are compiled for wasm exactly as for native, so the on-disk format and its
verification are the same:

- **`threads=yes`** web templates: reads from the main thread (the pack directory verification at
  open, and any other main-thread read) use the worker pool exactly like native. A read that is
  already running inside a threaded `ResourceLoader` task is the case that cannot fan decode tasks
  out of the worker pool (a nested decode-task graph deadlocked the browser pthread pool), so those
  reads submit their 256 KiB windows to a **dedicated decode pool**: plain threads owned by the
  decoder (not `WorkerThreadPool` tasks), started once from the main thread when the encrypted pack
  is opened, that only ever run decode windows and never wait on another task. The bounded slab
  pipeline (one in-flight slab per worker, joined in submission order) is the same as the native
  path, and the format/authentication are identical. The pool uses `min(4, cores / 2)` workers by
  default; `GRIT_DECODE_THREADS` capping is still honoured where an environment can be set (a
  stocked browser export cannot), and if the threads cannot start the reader falls back to the
  serial path (the pre-2026-12-05 behaviour);
- **`threads=no`** web templates decode the same chunk windows **synchronously on the calling
  thread** with the same bounded slab memory and the same per-chunk authentication.
  `THREADS_ENABLED` is false there, so no thread is spawned; the parallel branch compiles out.
  Behaviour, format and authentication are identical; only the concurrency differs.

A `threads=yes` TPS demo export (encrypted V2) was measured with this path: the verbose log reports
"Grit: started 4 parallel encrypted-pack decode workers", Play→level loaded 2.94 s (3.87 s before
the dedicated pool) and no authentication or script errors.

**Which builds stream.**

- **White-box templates (all Fast exports, native and web):** the compiled-in table network is the
  block provider and `script_encryption_key_keystream_available()` is true, so the file is **fully
  streaming**: only header+tags are held, chunks are decoded on demand, and `E()` for both the CFB
  keystream and the GMAC tags comes from the same tables. The pack key never exists in the process.
- **Editor and plain engine builds** (explicit key, split-share key file): no keystream provider,
  so the loader copies the key and uses the buffered whole-file key path. These are trusted
  development tools; the same V2 format and tags are still verified, just before the buffered
  decryption.
- A template under a **debugger** (or a keyless split-share template) makes the loader take the
  zero-key fallback; that key is all zeros in a white-box template, so the fallback cannot
  accidentally work — it fails the tag check.

**Pack loader** (`core/io/file_access_pack.{h,cpp}`). Both load paths were rerouted:

1. **Encrypted pack directory** (`PackedSourcePCK::try_open_pack`): when `PACK_DIR_ENCRYPTED` is set
   and the build has a keystream provider, the directory blob is opened with
   `open_and_parse_keystream(..., /*p_verify_at_open=*/true)`. The tags are checked **eagerly at
   load**, so a wrong or stale template fails the pack load immediately with a clear message
   instead of surfacing as corrupted files later.
2. **Encrypted entries** (the `FileAccessPack` constructor, entries flagged `PACK_FILE_ENCRYPTED`):
   `open_and_parse_keystream(..., /*p_verify_at_open=*/false)`; each chunk authenticates as it is
   read. On a failed open the underlying handle is unref'd before the error is raised, so the raw
   ciphertext cannot be read through a failed entry, and a failed entry **reads as nothing**.

`FileAccessPack` now reports a short read as a short read and propagates `ERR_FILE_CORRUPT` from
the layer below instead of pretending the requested length was returned — a failed authentication
can no longer look like a successful read of zero/uninitialised bytes. In both paths the loader
first calls `script_encryption_key_keystream_available()`; if the build has no provider
(editor/split-share build, or a debugger is attached) it falls back to copying
`script_encryption_key_get()`'s 32 bytes into a `Vector` and using the buffered `open_and_parse()`.
The stack's `TOOLS_ENABLED` branch (explicit `p_decryption_key` when the built-in key is zero) is
unchanged from upstream, so editors can still open encryptions they have the key for.

**Writer.** `FileAccessEncrypted::_close()` in write mode emits V2: it zero-pads the buffered
plaintext to the AES block size, CFB-encrypts it, computes one GMAC tag per 64 KiB of the resulting
ciphertext (after encryption, because the tags cover ciphertext), then writes
magic/signature/length/chunk count/geometry/IV/tags/ciphertext. It wipes the plaintext, the key
(unlock + zero) and the hash key afterwards. The exporter's pack writer still buffers one plaintext
file at a time before writing it — that is the trusted build machine, not the shipped runtime.

### 7.8 Key lifecycle and where secrets live

| artifact | path | contents | lifetime |
|---|---|---|---|
| user key | `project.godot` preset data → `.godot/export_credentials.cfg` (`script_encryption_key`) | user key hex | persistent, editor-owned |
| user key (build input) | `<project>/.godot/grit/generated/script_encryption_key.txt`, `<...>/grit/vm/...` | user key hex | rewritten per export |
| pack key (build input) | `<project>/.godot/grit/generated/script_pack_key.txt`, `<...>/grit/vm/...` | per-export pack key hex | **left behind after the export**; rotate by exporting again |
| pack key (in flight) | `GRIT_PACK_KEY` env of the helper → SCons; `GODOT_SCRIPT_ENCRYPTION_KEY` in the editor process during packing | pack key hex | export duration; env restored in `_export_end()` |
| pack key (compiled) | `<engine>/out/grit-profiles/<hash>-.../core/script_encryption_key.gen.cpp`, compiled into the template | masked tables only | until the plugin deletes it before the next build |
| white-box seed | `GRIT_WB_SEED` env only | 16 random bytes | export duration |

The generated directory is `res://.godot/grit/generated` (project setting
`grit/export/generated_directory`); `.godot` is the editor's project-data folder and is not part of
the resource set the exporter scans, but the **plaintext pack key file does live inside the project
folder on the build machine** — treat that folder (or at least `.godot/grit`) as build-secret
material when archiving or sharing a project.

A crashed export can leave `GODOT_SCRIPT_ENCRYPTION_KEY` set to the pack key in that editor
process: restarting the editor is the safe recovery. The value is only ever restored on the normal
`_export_end()` path.

The isolated profile tree is keyed by the **user** key, not the pack key, so changing the user key
forces a full template rebuild; changing the per-export pack key only regenerates
`script_encryption_key.gen.cpp` and relinks. The plugin always goes through the build ("a warm tree
does that in a few seconds"), which is required because every export has a fresh pack key.

### 7.9 Tests and verification

Verified 2026-12-03 on the build machine: a `tests=yes` editor build of this stack (a scratch
worktree), the unit suites below, fresh Fast templates for an HTML5 Fast and a macOS Fast preset,
and encrypted exports of a 256 MiB-asset project booted both natively and in headless
Chrome/WebGPU. Recorded results:

- **web parallel decode (2026-12-05):** the TPS demo HTML5 Fast export (`threads=yes`, encrypted
  V2, cold and warm Chrome 158/WebGPU profiles) loads with the dedicated decode pool ("Grit:
  started 4 parallel encrypted-pack decode workers"), 0 authentication/script/GPU errors, Play→level
  2.94 s warm (3.87 s with the previous loader-task serial decode); cold/warm full-run timings are
  in the build record `out/editor-staging/Godot_4.8_BUILD.txt` (gitignored build-machine
  state, not part of the repo).
- **unit suites:** 13 test cases / 492 assertions passed, 0 failed — `FileAccessEncrypted` 8 cases
  / 154 assertions (seven V2 cases plus the `GRIT_FAE_BENCH` case, whose body only runs when that
  env var is set), `GHASH` 4 / 330, `EditorExportPreset` 1 / 8; the negative-path ERROR lines are
  expected. The suites live in layer `0007`.
- **bench** (plain-AES stand-in provider, 256 MiB payload): open `0.000 s` (the O(1) header parse
  only); one full read 0.263-0.286 s at the default 8 decode tasks (≈893-975 MiB/s) versus
  1.363-1.382 s at `GRIT_DECODE_THREADS=1` (≈185-188 MiB/s); 512 MiB at 8 tasks 0.744-0.753 s
  (≈680-688 MiB/s); on-disk 268,501,052 B for a 268,435,456 B payload (header + 64 KiB-chunk tags
  = 0.024 % overhead, plus padding of a non-block-aligned last chunk);
- **native export** (macOS Fast, encrypted directory and files): pck 268,581,404 B, 9 `GDE2GMAC`
  bodies, 0 `res://` strings, pack key 0 occurrences in both the template binary and the pck; boot:
  `BIG-PART open_us=140 read64k_us=537`, `BIG-FULL open_us=23 read_us=373706` (268,435,456 B
  ≈685 MiB/s through the native worker pool), and a seeked 4,194,309 B read in 7,315 µs;
- **web export** (HTML5 Fast, `threads=no`, same project and preset): pck 268,581,404 B,
  `index.wasm` 50,614,585 B, same pack/key checks pass; headless Chrome/WebGPU boot prints
  `WebGPU 1.0 - Forward+` and `BIG-PART open_us=65 read64k_us=615`,
  `BIG-FULL open_us=20 read_us=2301435` (268,435,456 B ≈111 MiB/s, synchronous chunk windows
  because the template has no threads), seeked 4,194,309 B read 35,560 µs; no pack, authentication
  or script errors. That run predates the loader-task serial-decode fix.

**Unit suites (`tests=yes`, layer 0007).** `tests/core/io/test_file_access_encrypted.cpp` drives the
shipping V2 API with a stand-in AES-256 block provider and checks:

- the writer emits the V2 header — magic, `GDE2GMAC` signature, plaintext length, chunk count and
  chunk geometry;
- keystream decoding matches the key path byte for byte (a 1000-byte payload that is not a
  multiple of the AES block size, with and without the outer `GDEC` magic), including seeked and
  whole-file reads and an empty payload;
- a partial read inside a damaged chunk still fails (the whole chunk is decoded and authenticated
  first), while an untouched chunk of the same file still reads — the tags are independent per
  chunk — and restoring the byte makes the file verify again;
- tag tampering, tag reordering, a changed plaintext length, a chunk count that does not match the
  length, and a truncated payload are all refused; the eager form (`p_verify_at_open`) fails at
  open;
- the no-magic form authenticates with the same tags;
- an MD5-era (V1) file is refused — `ERR_FILE_UNRECOGNIZED` with the outer magic,
  `ERR_FILE_CORRUPT` when the signature is checked directly;
- a 3 MiB + 7 read (above the 1 MiB threshold) exercises the parallel windows: an aligned
  whole-file read, a read starting and ending inside chunks, odd-size sequential reads, a wrong
  provider key, and a damaged chunk in the middle of the read.

`tests/core/crypto/test_ghash.cpp` has the known answers: an independent bitwise GCM multiply, the
NIST GCM test vectors, and that the hardware and portable table paths agree.
`tests/editor/test_editor_export_preset_key.cpp` keeps covering the repeated-export fix.

Benchmark the reader path with:

```sh
GRIT_FAE_BENCH=1 GRIT_FAE_BENCH_MB=256 <tests-enabled engine> --test --test-case="*FileAccessEncrypted*"
```

(The bench's provider is plain AES, not the table network, so it measures the `FileAccessEncrypted`
plumbing; run it with `GRIT_DECODE_THREADS=1` and `=8` to see the serial and parallel window paths.
Measured 2026-12-03: 0.263-0.286 s for 256 MiB at 8 tasks (≈893-975 MiB/s) vs 1.363-1.382 s at
`GRIT_DECODE_THREADS=1` (≈185-188 MiB/s). The generated network alone was recorded at ~168 MiB/s of
block encryption per thread for the earlier white-box port — indicative of the *white-box* block
rate, not a PCK throughput promise; the exports above are faster because they decode chunks
concurrently.)

**Table-network check.** `core_builders.encryption_key_builder` can be driven outside SCons (stub
the `methods` module), the emitted `script_encryption_key.gen.cpp` for a known key/seed compiled
with `clang++ -std=c++17`, and the provider called directly. Against the FIPS-197 C.3 AES-256 ECB
vector (key `000102…1f`, plaintext `00112233…eeff`) the generated provider returns
`8ea2b7ca516745bfeafc49904b496089`; `script_encryption_key_keystream_available()` is true;
`script_encryption_key_get()` writes 32 zero bytes; two seeds produce different blobs that both
emit the same vector. The V2 port consumes the same block function for the keystream **and** the
GMAC tags, and the table generator is unchanged. The two encrypted end-to-end exports above decode
and authenticate 256 MiB through those generated tables, so the table network is exercised end to
end; the standalone FIPS known-answer check was not re-run in that pass.

**Export-level recipe.**

```sh
# Headless encrypted export (the preset's Encryption section must have a 64-hex key)
~/Applications/Godot_4.8_unofficial.app/Contents/MacOS/Godot --headless \
  --path /path/to/project --export-release "HTML5 Fast" /tmp/enc/index.html

# 1. the pack uses the V2 authenticated format (the signature is inside each body)
python3 - <<'PY'
d = open('/tmp/enc/index.pck', 'rb').read()
print(d.count(b'GDE2GMAC'))                                    # expect > 0
PY
# 2. no plaintext resource paths in the pack (encrypt_directory on)
strings -a /tmp/enc/index.pck | grep -c 'res://'                 # expect 0
# 3. the pack key is never stored in the shipped files, as text or as raw bytes
python3 - <<'PY'
key = bytes.fromhex(open('/path/to/project/.godot/grit/generated/script_pack_key.txt').read().strip())
for name in ('/tmp/enc/index.wasm', '/tmp/enc/index.pck'):
    print(name, open(name, 'rb').read().count(key))             # expect 0 0
PY
# 4. boot as usual: serve with COOP/COEP and drive headless Chrome; expect
#    "Godot Engine v4.8.stable.custom_build [<stack hash>]" and 0 script/validation errors
# 5. in the export dialog, export the same preset a second time without closing the
#    editor: the second pack must boot too (each export gets its own pack key)
# 6. the same encrypted export as a native Fast preset (macOS Fast): the exported app
#    must boot with its V2 pack, through the native template/loader (a read of a large
#    encrypted asset uses the native worker-pool path)
# 7. tamper check: flip one byte in a copy of the pack inside an encrypted file's
#    payload (a location the directory check does not cover); reading that file must
#    fail with ERR_FILE_CORRUPT, not return garbage, while unrelated files still read
```

Steps 1-4 and 6 were run 2026-12-03 for both presets on a V2 pack (9 `GDE2GMAC` bodies, 0
`res://`, 0 key occurrences, clean boots with the timing lines quoted above). Step 5 was covered by
the `EditorExportPreset` unit regression test and should be repeated in the export dialog when
validating a release. Step 7 was covered by the unit suites (per-chunk tampering, reordering,
length/geometry changes, truncation). The unencrypted-export byte-identity comparison was not
repeated either; it remains the cheapest regression check whenever the plain path is touched.

### 7.10 Limits of the obfuscation

- **Hardened obfuscation, not DRM.** The tables defeat automated key recovery and make a breakpoint
  yield one 16-byte keystream block instead of a key, but a determined analyst can disassemble the
  tables, emulate the network, or dump decrypted assets from a running game. The user-key/table-
  layout split does not change that.
- **Web is the weakest target**: no debugger hook, and the wasm/JS environment makes
  instrumentation easier. Native builds get the platform hooks, but a root-level debugger can
  still disable them.
- **Integrity is a keyed per-chunk GMAC.** A 128-bit tag over every 64 KiB ciphertext chunk, bound
  to the chunk index, the chunk count and the plaintext length, and verified **before** decryption.
  It detects corruption, wrong-template/wrong-key mismatches, and any tampering, reordering,
  dropping, splicing or truncation of chunks. It replaces the old unkeyed MD5 (and there is no
  whole-file integrity hash inside the container any more). It is not a signature: the
  template+pack pair is not bound to a user or machine, so anyone holding both can still run the
  game and dump the assets it reads; forging a chunk would require reproducing GCM authentication
  under the pack key, not just recomputing a checksum.
- **Plaintext is per chunk, not whole-file.** A streaming template holds the header and the tag
  table (16 bytes per 64 KiB), the currently decoded chunk(s), the caller's read buffer, and — for
  a large read — the bounded ciphertext slab (at most eight 256 KiB + 16-byte slots by default). A
  memory dump of a running game exposes the resources it has read, not the key; the cached chunk
  and keystream scratch are wiped on close. Editor/plain engine builds with an explicit key still
  buffer the whole file (trusted dev tools), and the exporter buffers one plaintext file while
  packing (the trusted build machine).
- **The pack key is visible during the build** (env vars, `script_pack_key.txt`, the generated
  source in the profile tree before/after compilation). Protect the build machine, not only the
  shipped artifacts.
- **Templates are single-use, and the format is a break.** A template only decodes the pack it was
  built for; an old template paired with a new pack (or vice versa) fails at pack load on the
  directory's GMAC check, with the "template does not match the pack" message instead of surfacing
  corrupt files. The V2 format also refuses V1/MD5 packs outright, so even a matching pre-port pair
  cannot be reused: re-export rather than reusing artifacts.

### 7.11 Files involved

| file | layer | role |
|---|---|---|
| `core/core_builders.py` | 0005 (this) | table-network generator, split-share form, anti-debug prelude, `encryption_key_builder` |
| `core/SCsub` | 0005 | `CommandNoCache` key source (`env.Value` for user key, seed, pack key) |
| `core/crypto/ghash.{h,cpp}` | 0005 | GHASH/GMAC GF(2^128) multiply: 8-bit table path + PMULL/PCLMULQDQ hardware path, per-key 64 KiB table, `GHASHState` accumulator |
| `core/io/file_access_encrypted.{h,cpp}` | 0005 | V2 header/tag writer, `BlockEncryptFunc`, `open_and_parse_keystream()` (eager/lazy), on-demand chunk decode + one-chunk cache, parallel 64 KiB windows (WorkerThreadPool, plus the web loader-task dedicated decode pool), GMAC verification, wiping |
| `core/io/file_access_pack.{h,cpp}` | 0005 | eager authentication of the encrypted pack directory, lazy per-chunk authentication of entries, keystream/key fallback, short-read and `ERR_FILE_CORRUPT` propagation, unreadable-on-failure |
| `core/object/script_language.h` | 0005 | declarations of the three generated symbols |
| `core/os/secure_memory.{h,cpp}` | 0005 | secure zeroing helpers used by the decoder/writer |
| `core/object/worker_thread_pool.cpp` | 0005 | worker-pool behaviour used by the native parallel windows and the web loader-task decode |
| `modules/grit/editor/grit_export_plugin.{h,cpp}` | 0001 | export wiring: pack-key generation, env injection/restore, key files, stale-key invalidation, helper gates, filter defaulting |
| `editor/export/editor_export_preset.cpp` | 0005 | key resolution: an environment override is re-read on every call (repeated exports), the preset key is cached |
| `tools/grit_build.py` | 0007 | key-file parsing/validation, keystream marker, profile-tree keying, child env (`SCRIPT_AES256_ENCRYPTION_KEY`, `GRIT_PACK_KEY`, `GRIT_WB_SEED`) |
| `tests/core/io/test_file_access_encrypted.cpp` | 0007 | V2 format/signature, keystream-vs-key, empty payload, partial-read authentication, tag tamper/reorder/length/geometry/truncation, no-magic, V1 rejection, >= 1 MiB parallel-window tests |
| `tests/core/crypto/test_ghash.cpp` | 0007 | GHASH known answers: independent bitwise multiply, NIST GCM vectors, hardware vs table paths, reset/independent states |
| `tests/core/io/test_fae_bench.cpp` | 0007 | reader benchmark over serial and parallel window paths (`GRIT_FAE_BENCH`, `GRIT_FAE_BENCH_MB`) |
| `tests/editor/test_editor_export_preset_key.cpp` | 0007 | repeated-export regression test (environment override is not cached) |

Git history carries the original 4.8 white-box port write-up (`d0bcf08cea3`, and
`docs/WEBGPU_HANDOFF.md` before `a60b4830a31`); the pre-4.8 V2 files are the reference for the
streaming re-port.

## 8. Other renderer, engine, editor and platform changes in this layer

### 8.1 Shadows, lights, GI storage and the cluster builder

- **Realtime shadows on WebGPU**: the multi-light positional shadow atlas + forced
  dual-paraboloid omni path were fixed (2026-12-02); the earlier shadow-atlas scissor fix and the
  LightmapGI comparison-sampler fix are in the stack too. Files: `storage_rd/light_storage.*`,
  `cluster_builder_rd.*`, `shaders/cluster_render.glsl`, `shaders/skeleton.glsl`,
  `renderer_rd/storage_rd/{mesh,texture}_storage.*`.
- **LightmapGI comparison sampler**: sampling fixes so lightmap comparison matches native.
- **WebGPU texture/format handling**: `compressed_texture.cpp`, `storage_rd/texture_storage.cpp`
  (format promotion, readback-format conversions), `renderer_canvas_render_rd.cpp`,
  `renderer_compositor_rd.*`, `effects/copy_effects.*` and the copy/resolve/smaa/taa shaders —
  the 2D/canvas and post-process paths that needed explicit formats and render-pass handling on
  WebGPU.
- **Upscalers**: bilinear, nearest, FSR 1.0, FSR 2.2 and MABA 3 (mode 6) work on native and
  WebGPU; MetalFX (spatial/temporal) is native Metal only. FSR/FSR2 (`effects/fsr.*`,
  `effects/fsr2.*`) and `renderer_scene_render_rd.*` carry the WebGPU paths; TAA
  (`effects/taa.cpp`, `shaders/effects/taa_resolve.glsl`, `motion_vectors.glsl`) and MSAA
  (`resolve.glsl`) were adjusted for the pre-tonemap upscaler slot.

### 8.2 RenderingDevice / rendering-server additions not covered in §2

- `rendering_server_default.{cpp,h}` — `webgpu_warmup()` for the settings-only warm-up
  (`webgpu/warmup/ubershader_pipelines`, `webgpu/warmup/shader_variants`).
- `rendering_shader_container.{cpp,h}` — the container hooks that let shaders store SPIR-V and
  carry the persistent WGSL-cache blob (driver side in `0004`).
- `rendering_device_graph.*` / `rendering_device_commons.*` — graph/usage plumbing for the new
  traits and readback paths.
- `servers/display/display_server.cpp` — accurate refresh-rate reporting used by
  `DisplayServer.screen_get_refresh_rate()` (web measurement in `0003`).

### 8.3 `main.cpp`, project settings and diagnostics

`main/main.cpp` gains: `initialize_webgpu_project_settings()` in `Main::setup()`, the frame-profile
enable/report and one-shot warm-up hook in `Main::iteration()`, the single
`rendering/renderer/rendering_method.web` option `webgpu(forward_plus)`, and the removal of the
former WebGPU singleton/frame-profile triggers. `core/config/project_settings.*` and
`core/debugger/frame_profile.h` carry the settings/registration and hitch-counter plumbing. The
full settings list and the removed-API mapping are documented in
[`../0004-webgpu-driver/README.md`](../0004-webgpu-driver/README.md) §5.

`doc/classes/{ProjectSettings,RenderingServer,Viewport}.xml` document the new settings/enums; the
former dynamic-resolution entries were removed from the shipped class reference together with the
feature.

### 8.4 Editor and export changes

- `editor/export/project_export.{cpp,h}`, `editor_export*.{cpp,h}` — encryption filter defaulting
  (`*` when encryption is on), the export dialog's encryption section, Save-&-Restart removal
  after the shader-bake removal, and preset/key plumbing.
- `editor/export/editor_export_preset.cpp` — re-reads the env key override on every call (see
  §7.3). `editor/export/shader_baker/*` and `editor/shader/shader_baker/SCsub` are listed but
  unmodified: the 2026-12-05 shader-bake removal left them at their upstream state.
- `editor/editor_node.cpp`, `editor/inspector/editor_properties.cpp`,
  `editor/project_manager/project_dialog.cpp` — editor
  UI/build-profile changes. The build-profile editor files
  `editor/settings/editor_build_profile.{h,cpp}` moved to
  [`../0008-webrtc-native/README.md`](../0008-webrtc-native/README.md), which adds the **WebRTC**
  compilation-profile entry; this layer no longer lists them.
- `modules/mono/editor/GodotTools/GodotTools/Build/*.cs` — build-output/progress plumbing for the
  editor's C# build system.
- Build-source changes: `SConstruct`, `methods.py`, `core/SCsub` (generated key target),
  `modules/glslang/config.py` (SPIR-V/glslang), `platform/{linuxbsd,windows}/SCsub`,
  `platform/linuxbsd/grit_glibc_compat.c`.
- Platform export cleanups: `platform/linuxbsd/export/{export.cpp,export_plugin_fast.h}`,
  `platform/windows/{SCsub,display_server_windows.cpp,export/*,godot.ico}`.
- **StyleBoxFlat AA for sharp-cornered boxes**: `scene/resources/style_box_flat.cpp` now enables
  StyleBoxFlat antialiasing whenever `anti_aliasing` is true, even without rounded corners or
  skew; `doc/classes/StyleBoxFlat.xml` updates the property description to match.
- Misc engine fixes: `core/io/logger.cpp`, `core/os/secure_memory.*`,
  `core/object/{object.h,worker_thread_pool.cpp}`, `core/variant/variant*.h`,
  `scene/{3d/physics/soft_body_3d.cpp,gui/color_picker.*,gui/file_dialog.*,main/viewport.*,
  resources/compressed_texture.cpp}`, `platform/windows/display_server_windows.cpp`.

### 8.5 Interaction with the web loader

`core/io/worker_thread_pool.cpp` carries the web-specific worker-pool behaviour that lets the
V2 decoder's dedicated decode pool avoid nesting worker tasks (§7.7), and
`core/io/resource_loader.cpp` carries loader-task context hooks. **Invariant: never modify
`ResourceLoader::_run_load_task()`** — nested decode tasks inside it deadlocked the browser pthread
pool; the dedicated decode pool exists precisely to avoid touching that function.

### 8.7 Windows/MinGW build fixes (from the 2026-12-08 cross-platform validation)

The Windows build path had never actually been compiled from this stack (only macOS was), and two
Windows-only defects surfaced:

- **Stale call site after the `RenderingSource` change.** The ANGLE→native fallback in the
  `DisplayServerWindows` constructor still called the pre-change API
  (`set_current_rendering_driver_name(rendering_driver)`); it now passes
  `OS::RENDERING_SOURCE_FALLBACK`, like the other fallback sites. The one-argument form no longer
  exists after this layer's rendering-source change (§2). File:
  `platform/windows/display_server_windows.cpp`.
- **Console-wrapper resources leaked into the GUI program.** `platform/windows/SCsub` appended
  `common_win_wrap + res_wrap_obj` to the GUI program's source list after `add_program()`; with
  SCons 4.11.1 those objects still end up in the GUI link, so the executable carried both the GUI
  and the console wrapper's `RT_MANIFEST` resource, and MinGW ld aborted with
  `multiple non-default manifests`. The console wrapper is still built separately; the GUI program
  no longer receives those objects.

With those two fixes the Windows MinGW editor builds and a `Windows Fast` export produces a
runnable `Game.exe` (evidence in [`../0007-tools-fixtures-docs/README.md`](../0007-tools-fixtures-docs/README.md) §2.8).

### 8.8 CanvasItem oversampling with parent scale

`CanvasItem.oversampling_with_scale` previously refreshed only when the item's own local transform
changed. `GraphEdit` zooms by scaling each `GraphElement`; the `GraphNode`/`GraphFrame` title and
slot controls are descendants and kept their old oversampling, so their fonts and `DPITexture`s
stayed at the initial scale until something moved them. This is the upstream issue
[godotengine/godot#120235](https://github.com/godotengine/godot/issues/120235); the fix is adapted
from upstream PR [godotengine/godot#122503](https://github.com/godotengine/godot/pull/122503):

- Replace the cached numeric `oversampling_override` / `_update_oversampling()` path with an
  inherited `is_oversampling_with_scale_cache` and `_invalidate_oversampling()`.
- Compute the effective oversampling from the current global transform when the item draws.
- Give oversampling-enabled items `NOTIFICATION_TRANSFORM_CHANGED` and queue a redraw when their
  effective scale changes; release the old TextServer/DPITexture reference when it is disabled.

Files: `scene/main/canvas_item.{cpp,h}`. The regression cases in `tests/scene/test_control.cpp`
(layer `0007`) check parent-scale propagation for a child Control and for a real
`GraphEdit` → `GraphNode` zoom. With a `tests=yes` macOS build, both cases fail before the fix
(`1 != 2`, `1 != 0.5`) and the `*Oversampling*` run passes after it (2 cases, 5 assertions).

## 9. Build, regenerate and modify

```sh
# Apply to a pristine checkout and build the editor (tooling documented in layer 0007):
git worktree add --detach /tmp/godot48-clean 6b1d9928daae3867beddb1110a99468b4b09cf34
./tools/apply.sh /tmp/godot48-clean
cd /tmp/godot48-clean && STAGE_EDITOR=0 ./tools/build-editor.sh

# Regenerate this layer after editing /tmp/godot48-clean:
./tools/make-patches.sh /tmp/godot48-clean     # rewrites every patches/*/*.patch
# then re-apply to a fresh checkout and re-diff to prove byte identity.
```

Editor build flags recorded by the stack (keep them; a different flag set changes the build
signature and forces a full rebuild): `scons platform=macos target=editor -j10 production=yes
lto=none vulkan=yes vulkan_sdk_path=$HOME/patch_stack_toolchain/moltenvk
ccflags=-fmodules-cache-path=$PWD/out/clangmods`.

Invariants and rules:

- **Patch order is fixed; never renumber.** 0005 always applies after 0004 and before 0006.
  `0005-engine-renderer-patches.layer` is the authoritative path list — a new or changed file only
  enters the bundle when listed there (and the layer union must cover every changed file).
- **Do not modify `ResourceLoader::_run_load_task()`** (§8.5).
- The WebGPU project settings are **settings-only**; do not add GDScript APIs for diagnostics,
  warm-up or async-pipeline control.
- Shader-bake support is **gone**; do not reintroduce `shader_baker/*` code or preset features.
- The driver trait pattern is optional-trait + safe default (`0004` overrides); native paths must
  behave exactly as before when a trait is absent.
- V2 PCK is a **hard format break**: any change to the layout/geometry/tags requires re-exporting
  templates and packs together and re-running the `tests=yes` suites in layer 0007.
- Server/rendering code assumes WebGPU's constraints (no push constants/subpasses/image atomics/
  synchronous readback/descriptor arrays); any new path needs a native equivalent and a WebGPU
  fallback selected by a trait.
- Build/export discipline (from the old repo README, still valid): heavy builds serialise on the
  shared build lock (`/tmp/godot-performance-patches-build.lock` with the flock shim at `/tmp/fg-verify/bin/flock`
  if available), Grit web builds compile from `~/patch_stack_toolchain/engine/source` (re-sync it
  when the engine changes, delete the profile tree), and never run two exports concurrently.

## 10. Verification

```sh
# 1. Bundle round-trip (must reproduce all ten .patch files byte-for-byte)
./tools/apply.sh /tmp/godot48-clean
./tools/make-patches.sh /tmp/fg-harness-tree   # against the applied tree, then diff

# 2. Clean editor build from a pristine checkout (see §9; the strongest test that the bundle applies)

# 3. tests=yes suite (different build signature: use a scratch worktree, not the release tree)
git worktree add --detach /tmp/godot48-tests 6b1d9928daae3867beddb1110a99468b4b09cf34
./tools/apply.sh /tmp/godot48-tests
STAGE_EDITOR=0 bash /tmp/godot48-tests/tools/build-editor.sh -Engine /tmp/godot48-tests tests=yes
/tmp/godot48-tests/bin/godot.macos.editor.arm64 --headless --test \
  --test-case="*FileAccessEncrypted*,*GHASH*,*EditorExportPreset*"
# expect: 13 test cases / 492 assertions passed, 0 failed (negative-path ERROR lines expected)

# 4. Encrypted export checks and the export-level recipe: see §7.9
```

Historical evidence (2026-12-02/03/05) is recorded in the section for each feature: MABA image
quality/runtime numbers (§5.7), GI parity tables (§6), V2 PCK numbers (§7.9). Those measurements
were made with the demo projects and parity harness that used to live in `demos/` (removed in the
as the demo projects are not part of this repo); the engine-side instrumentation/settings needed
to reproduce them are kept in this
layer.

## 11. Gotchas

- The layer is large; when in doubt, read the `.layer` file and the specific patch hunk rather than
  the whole 6 MB diff.
- `[GIPAR]` output is enabled by `rendering/gi/parity_debug` + `FAST_GI_PARITY_DEBUG`; the
  `FAST_GI_FORCE_*` env vars only exist for native debugging.
- WebGPU renderer constraints (no push constants, subpasses, image atomics, synchronous readback,
  descriptor arrays; max 4 bind groups; no 3-component texture formats) are enforced throughout —
  see `../0004-webgpu-driver/README.md` §2.
- The V2 PCK decoder and the pack loader are coupled: a change to `FileAccessEncrypted` usually
  needs a matching change in `file_access_pack.cpp` (eager directory authentication vs lazy
  entries) and the tests.
- The generated key file (`core/script_encryption_key.gen.cpp`) is produced at build time and is
  not in the patch bundle; do not add it to the layer.
- Files listed in the layer but byte-identical to upstream are intentional (see the header); they
  are mostly shader-bake leftovers.
- The `thirdparty/spirv-headers` files here are the headers the SPIR-V preprocessor compiles
  against; the vendored Tint/SPIRV-Tools trees are layer `0006` — keep that boundary.

## 12. Related layers

- `../0001-modules-grit/README.md` — template builds and the export plugin that generates the
  white-box keys and drives Grit compilation.
- `../0003-web-html5-fast-export/README.md` — web platform: threads, COOP/COEP, memory ceiling,
  Safari limits, export refusal rules.
- `../0004-webgpu-driver/README.md` — the driver, async pipelines, WebGPU settings, and the
  driver-side half of the GI fixes.
- `../0006-thirdparty-vendored/README.md` — Tint/SPIRV-Tools/MABA license trees.
- `../0007-tools-fixtures-docs/README.md` — build tools, tests/fixtures, driver notes.
- `../0099-misc/README.md` — version identity and native export-plugin cleanups.
