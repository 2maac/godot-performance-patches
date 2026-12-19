# Godot 4.8 performance patch stack — unofficial builds

An independent, ordered patch stack for [Godot Engine](https://godotengine.org) 4.8-stable, plus
**unofficial prebuilt binaries** distributed as a convenience. The patches are free and published
in full; every binary can be rebuilt from them with the instructions below.

> **Unofficial — not affiliated with or endorsed by the Godot Foundation.** "Godot" and
> "Godot Engine" are trademarks of the Godot Foundation. Builds identify themselves as
> `custom_build`.

## Features

- **Godot 4.8 Engine Patches** — the stack carries our changes as ordered patches on upstream Godot 4.8-stable (`6b1d9928daa`, [`patches/upstream.lock`](patches/upstream.lock)); each layer is a folder with its diff, path list and technical README in [`patches/`](patches/).
- **CFFI Module** — FFI from GDScript (14 classes, one engine singleton) for the editor and native templates, plus an API-compatible web runtime in HTML5 templates: the same classes/singleton are present, memory operations run on wasm linear memory, and native functions are provided through a JavaScript provider bridge ([0002-modules-cffi](patches/0002-modules-cffi/README.md)).
- **Grit GDScript Compiler** — AOT GDScript→C++ compiler, editor plugin and export wiring used by every Fast export template ([0001-modules-grit](patches/0001-modules-grit/README.md)).
- **WebGPU Forward+** — the web backend runs Godot's Forward+ renderer on WebGPU only, with no WebGL 2 / Forward Mobile web path ([0003-web-html5-fast-export](patches/0003-web-html5-fast-export/README.md), [0004-webgpu-driver](patches/0004-webgpu-driver/README.md)).
- **Precompiled WGSL + WGSL Overrides + optional project WGSL bake** — built-in shader variants are precompiled to WGSL in the web template and Forward+ specialization constants use WGSL `override` pipeline constants instead of per-pipeline Tint; the opt-in `WebGPU → Bake WGSL` export setting captures the remaining project scene/material WGSL into a small compressed sidecar, with a persistent runtime cache as fallback ([0004-webgpu-driver](patches/0004-webgpu-driver/README.md)).
- **Async Pipelines** — WebGPU compiles render and compute pipelines asynchronously by default. Rendering uses the ubershader while a specialized pipeline compiles. Compute falls back to synchronous creation if the pipeline is needed immediately ([0004-webgpu-driver](patches/0004-webgpu-driver/README.md)).
- **SDFGI + VoxelGI** — full WebGPU parity: bit-identical SDF production, occlusion, multi-instance VoxelGI and the 45° cone trace; only runtime `VoxelGI.bake()` is unsupported on web ([0005-engine-renderer-patches](patches/0005-engine-renderer-patches/README.md)).
- **Realtime Shadows** — multi-light positional shadow atlas and the dual-paraboloid omni path work on WebGPU, plus the LightmapGI comparison fix ([0005-engine-renderer-patches](patches/0005-engine-renderer-patches/README.md)).
- **FSR 1/2 + TAA/MSAA** — bilinear, nearest, FSR 1.0, FSR 2.2 and MetalFX (native Metal) upscalers with WebGPU TAA/MSAA paths ([0005-engine-renderer-patches](patches/0005-engine-renderer-patches/README.md)).
- **MABA 3 Upscaler** — MABA 3 temporal upscaler as a first-class `Viewport.scaling_3d_mode` value (mode 6, native + WebGPU) ([0005-engine-renderer-patches](patches/0005-engine-renderer-patches/README.md)).
- **WebGPU Diagnostics** — a settings-only `webgpu/*` project section: browser-console diagnostics, frame/hitch profiler, perf counters, async-compilation control and warm-up. Debug logging and profiling are off by default ([0004-webgpu-driver](patches/0004-webgpu-driver/README.md)).
- **White-Box Export Encryption** — V2 authenticated streaming PCK: per-64 KiB GMAC tags, on-demand chunk decode and a fresh per-export pack key baked into a white-box AES-256 table network, native + web ([0005-engine-renderer-patches](patches/0005-engine-renderer-patches/README.md)).
- **Brotli Compression** — `PackedByteArray.compress(FileAccess.COMPRESSION_BROTLI)` and `FileAccess.open_compressed()` brotli writing on native and HTML5; the encoder is an optional module exposed as the "Brotli Compression" build-profile entry, so exports that never compress with Brotli can strip it while decompression stays in core ([0009-modules-brotli](patches/0009-modules-brotli/README.md)).
- **Built in Tree Shaker** — editor build profiles and Grit script stripping drop unused engine content and scripts from Fast builds ([0005-engine-renderer-patches](patches/0005-engine-renderer-patches/README.md), [0001-modules-grit](patches/0001-modules-grit/README.md)).
- **Threaded Web Builds** — `threads=yes` HTML5 templates (COOP/COEP) with a dedicated encrypted-pack decode pool for loader-task reads ([0003-web-html5-fast-export](patches/0003-web-html5-fast-export/README.md)).
- **Per-Project Fast Templates** — every Fast export compiles its own template into `<project>/exports/`; no shared or stock template zips ([0001-modules-grit](patches/0001-modules-grit/README.md), [0007-tools-fixtures-docs](patches/0007-tools-fixtures-docs/README.md)).
- **Native Exports** — macOS/Linux/Windows Fast presets alongside HTML5, each built per project from the same stack ([0005-engine-renderer-patches](patches/0005-engine-renderer-patches/README.md), [0099-misc](patches/0099-misc/README.md)).
- **Built-in Native WebRTC** — `WebRTCPeerConnection`, `WebRTCDataChannel` and `WebRTCMultiplayerPeer` work in native exports from libdatachannel compiled into the template; no separate `webrtc-native` GDExtension download/library, the old addon is rejected with an explicit error, and a "WebRTC" entry in the compilation-configuration profile can exclude the module per export. HTML5 keeps the browser implementation ([0008-webrtc-native](patches/0008-webrtc-native/README.md)).

Additional details not in the title list: version identity `[<stack commit>]` ([0099-misc](patches/0099-misc/README.md)), WebGPU settings/console and the persistent WGSL cache ([0004-webgpu-driver](patches/0004-webgpu-driver/README.md)), vendored Tint/SPIRV-Tools ([0006-thirdparty-vendored](patches/0006-thirdparty-vendored/README.md)), occlusion culling, PWA output, wasm memory ceiling and refresh-rate probe ([0003-web-html5-fast-export](patches/0003-web-html5-fast-export/README.md)), and the build/test tooling ([0007-tools-fixtures-docs](patches/0007-tools-fixtures-docs/README.md)).

## Apply the stack

```sh
git clone https://github.com/godotengine/godot ../godot
git -C ../godot checkout $(sed -n 's/^godot_commit *= *"\(.*\)"/\1/p' patches/upstream.lock)
./tools/apply.sh ../godot
```

Regenerate the bundle after editing the patched tree (add new paths to the owning `.layer` file
first; binary files are handled with `git diff --binary`):

```sh
./tools/make-patches.sh /tmp/godot48-clean
```

Then re-apply the regenerated bundle to a pristine checkout and confirm it still applies and
regenerates byte-identically. Build the editor with `tools/build-editor.sh` from the applied tree
(flags and toolchain requirements are in
[[0007]](patches/0007-tools-fixtures-docs/README.md)).

## License

The patch stack is MIT-licensed — see [`LICENSE`](LICENSE). It patches Godot Engine, which is also
MIT-licensed. Third-party components and the notices required when redistributing binaries are
listed in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). Ship both files with any binary
distribution.
