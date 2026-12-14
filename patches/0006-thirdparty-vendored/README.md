# 0006-thirdparty-vendored — vendored Tint, SPIRV-Tools and third-party licenses

| | |
|---|---|
| Layer paths | `patches/0006-thirdparty-vendored/` (`0006-thirdparty-vendored.patch` + `0006-thirdparty-vendored.layer`) |
| Files covered | **1,221 listed paths** — 1,217 added files + 4 modified files (`thirdparty/README.md`, three `thirdparty/amd-fsr2/shaders/*`); the authoritative path list is [`0006-thirdparty-vendored.layer`](0006-thirdparty-vendored.layer) |
| Patch size | 15,160,385 B / 365,086 diff lines — large only because it is verbatim vendored source, not because of hand-written changes |
| Order | Layer **6 of 10**, applied after [`0005-engine-renderer-patches`](../0005-engine-renderer-patches/README.md), before [`0007-tools-fixtures-docs`](../0007-tools-fixtures-docs/README.md) (no renumbering, ever) |
| Upstream base | Godot 4.8-stable (`6b1d9928daae3867beddb1110a99468b4b09cf34`), pinned in [`../upstream.lock`](../upstream.lock) |
| Consumed by | [`0004-webgpu-driver`](../0004-webgpu-driver/README.md) — its `drivers/webgpu/SCsub` is the build wiring for these trees |
| Related layers | `0004` (WebGPU driver + `SCsub`), `0005` (SPIRV-Headers files, MABA 3T port, FSR 2.2), `0007` (WGSL fixtures + `webgpu/notes/*` and `webgpu/tests/*`), `0099` (tree hygiene) |

This layer is a **source drop**: it carries no Godot C++ logic beyond one bookkeeping file
(`thirdparty/README.md`) and three small WebGPU fixes to the pre-existing `amd-fsr2` shaders.
Everything else is upstream Tint and SPIRV-Tools source vendored into the engine tree, plus the
MABA Upscaler 3 license/NOTICE pair. The code that *compiles* these trees lives in layer 0004;
do not edit it from this layer unless you also change the 0004 patch (see
[How to modify / re-vendor](#how-to-modify--re-vendor)).

## Purpose

Godot upstream has **no Tint and no SPIRV-Tools**. This fork's WebGPU backend translates Godot's
SPIR-V to WGSL *at runtime in the browser*, so both libraries must be linked into the HTML5
template's `godot.wasm`:

- **Tint** (Google Dawn's shader compiler) is the SPIR-V → WGSL translator, reached through
  `drivers/webgpu/tint_wrapper.{h,cpp}` (a C interface that keeps Tint's C++20 headers out of
  Godot's C++17 build — layer 0004).
- **SPIRV-Tools** is not optional: Tint's SPIR-V reader parses/validates through it
  (`source/opt/build_module`, libspirv), and layer 0004's pre-processing pass
  `inline_opaque_functions` in `drivers/webgpu/spirv_preprocess.cpp` uses `spvtools::Optimizer` +
  `CreateInlineOpaquePass()` directly. The version is pinned by Dawn's `DEPS` to match Tint.
- **No runtime sidecar, no WASM blob, no Rust.** The predecessor (naga) shipped a 1.1 MB prebuilt
  WASM binary with a Rust build dependency and 42 patched Rust files, which blocked upstreaming;
  Tint is C++, BSD-3-Clause, built by the normal SCons tree, like Godot's other vendored deps.
- **Hermetic, offline, per-project builds.** This fork rebuilds a template *per export* and never
  uses prebuilt template zips, so the sources must be in-tree: no git submodules (the applied tree
  has no `.gitmodules`), no `depot_tools`, no `DEPS` sync, no network at build time, no Abseil, no
  protobuf. SPIRV-Tools' grammar tables are shipped **pre-generated** under
  `thirdparty/spirv-tools/generated/` so build machines need no Python generator run.
- **License bookkeeping** for MABA Upscaler 3 (temporal upscaler, Apache-2.0), whose source is not a
  vendored tree: its `LICENSE`/`NOTICE`/`README.md` travel here so attribution ships with it.

`thirdparty/spirv-headers/` itself is **not** in this layer — see the boundary note in
[Inventory](#inventory).

Layer [`../0008-webrtc-native/README.md`](../0008-webrtc-native/README.md) adds a separate
vendored source drop: `thirdparty/libdatachannel/` with `deps/libjuice`, `deps/usrsctp` and
`deps/plog` (compiled into native templates by that layer's module). It is deliberately not
indexed by this layer's `thirdparty/README.md`; its provenance, pins, licenses and in-tree
modifications are recorded in `thirdparty/libdatachannel/VENDORING.md` and in that layer's
README.

## Inventory

### `thirdparty/tint/` — 825 listed paths

Google Tint, extracted from [Dawn](https://dawn.googlesource.com/dawn)'s `src/tint/` tree.

- **Provenance:** upstream `https://dawn.googlesource.com/dawn`, commit
  `db49a5496374b1f7284e0b9c8f2964c01d4bb20a` (2026), as maintained in `thirdparty/README.md` and
  in `webgpu/notes/naga_to_tint.md`. The vendored sources contain **no version macro or git
  metadata** — provenance is *not* recoverable from the tree itself; the README entry is the record.
- **License:** BSD-3-Clause (`thirdparty/tint/LICENSE`, Copyright 2017-2023 The Dawn & Tint
  Authors; every source file carries the same header).
- **Scale:** 9.1 MB, 825 files, ~201,500 lines; 381 `.cc`, 432 `.h`, 2 `.inc` generator templates,
  7 Tint patches + `patches/README.md`, `extract_tint.sh`, `LICENSE`.
- **What is vendored** (extracted by `extract_tint.sh`; tests/fuzzers/benchmarks stripped):
  `src/tint/api/` (14: `tint.cc`, `tint.h`, helpers), `src/tint/lang/core/` (345: IR, types,
  constants, intrinsic tables), `src/tint/lang/wgsl/` (282: AST, resolver/sem, writer),
  `src/tint/lang/spirv/` (45: reader, validate, IR nodes), `src/tint/utils/` (117: containers,
  diagnostic, strconv, symbol, text, platform shims), plus the disabled writers' `common/` helpers
  pulled in as transitive dependencies (`lang/hlsl/writer/common/` 6 files, `lang/null/writer/common/`
  4 files) and the two Dawn utility headers `src/utils/{compiler.h,numeric.h}` that live outside
  `src/tint/` — those must be copied by hand after an extraction (the script does not do it).
- **What is deliberately absent:** GLSL/HLSL/MSL writers, WGSL reader, SPIR-V writer, syntax-tree
  writer, IR binary (protobuf), tests, fuzzers, benchmarks. Only
  `TINT_BUILD_SPV_READER=1` + `TINT_BUILD_WGSL_WRITER=1` are compiled (full define list under
  [Build wiring](#build-wiring)).
- **Godot-added files here:** `extract_tint.sh`, `patches/*` (below), `patches/README.md`.
- **Patches carried in-tree** (`thirdparty/tint/patches/`, applied to the vendored snapshot; the
  README there has the rationale): UBO layout (`0001`, `SetSkipBlockLayout(true)` for Godot's
  C-struct layout); specialization-constant sizes (`0002` `kAllowStructMemberSizeMismatch`, `0003`
  no padding when stride < element size, `0005` `@size` only when it exceeds the type size);
  point size (`0004`, accept non-constant `gl_PointSize` stores); vendoring (`0006`,
  `absl::from_chars` → `std::from_chars`); generated-WGSL quality (`0007`, drop the zero-value
  `return` appended after all-paths-terminating bodies so no `code is unreachable` reaches the
  browser compiler). **The precompiled WGSL table regenerates whenever these files change** —
  `drivers/webgpu/SCsub` adds `Glob("#thirdparty/tint/patches/*.patch")` as a dependency of
  `drivers/webgpu/wgsl_precompiled.gen.h`.
- **Bookkeeping defect (verified):** the `thirdparty/README.md` tint entry lists **nine** patches:
  `0001`–`0006`, the absent `0007-support-spirv-1-4-…`, `0008-handle-phony-…`, `0009-allow-phony-…`,
  and omits the real `0007-omit-redundant-unreachable-return`; `patches/README.md` lists the
  actual seven — the directory is authoritative.
- **Consumed by:** layer 0004 runtime (`_spv_to_wgsl_cached` in `rendering_device_driver_webgpu.cpp`,
  `spirv_to_wgsl.cpp`).

### `thirdparty/spirv-tools/` — 389 listed paths

Khronos SPIRV-Tools, needed by Tint's SPIR-V reader and by the driver's inline pass.

- **Provenance (in-tree, verifiable):** `thirdparty/spirv-tools/generated/build-version.inc`
  reads `"v2026.2", "SPIRV-Tools v2026.2 3605cce5b11f6a085107fd400f1721cd2a59c49e"` — so the
  version *is* discoverable from the tree. `thirdparty/README.md` pins the same commit
  (`3605cce5b11f6a085107fd400f1721cd2a59c49e`, tag v2026.2, 2026), added as the Dawn-`DEPS`-pinned
  commit for the Tint snapshot above.
- **License:** Apache-2.0 (`thirdparty/spirv-tools/LICENSE`).
- **Scale:** 6.8 MB, 389 files, ~143,200 lines; 199 `.cpp`, 185 `.h`/`.hpp`, 4 generated `.inc`
  tables, 5 public headers.
- **Layout:**
  - `include/spirv-tools/` — public headers `libspirv.h`, `libspirv.hpp`, `optimizer.hpp`,
    `linker.hpp`, `linter.hpp` (only `libspirv`/`optimizer` surface is used);
  - `source/` root (52 files) — assembly/binary/opcode/table/diagnostic/disassemble core;
  - `source/opt/` (248 files, **121 optimizer pass TUs built**) — the full optimizer: inliner,
    dead-code/SSA/mem passes, loop passes, `split_combined_image_sampler_pass`,
    `build_module`, `optimizer.cpp`, `pass_manager.cpp`, analysis;
  - `source/val/` (61 files, 52 validator TUs built) — validator required by the optimizer;
  - `source/util/` (18 files) — bit vectors, parsing, timers;
  - `generated/` (4 files) — pre-generated `core_tables_body.inc`,
    `core_tables_header.inc`, `generators.inc`, `build-version.inc`. Generated from the upstream
    snapshot; never hand-edit.
- **Build scope:** 198 of 199 `.cpp` are compiled; only `source/opt/pch_source_opt.cpp` (the
  precompiled-header TU) is excluded. The upstream CMake/`BUILD.gn` and Python generators are not
  vendored.
- **Consumed by:** Tint's SPIR-V reader (via `source/opt/build_module.h` etc.) and layer 0004's
  `spirv_preprocess.cpp` inliner.

### `thirdparty/spirv-headers/` — **not in this layer**

This is the sharpest boundary in the stack. The **files** (9 paths) are added/modified by layer
**0005**, not 0006: `thirdparty/spirv-headers/LICENSE` (modified), plus new
`include/spirv/1.2/GLSL.std.450.h`, `include/spirv/unified1/{DebugInfo.h,GLSL.std.450.h,
NonSemanticClspvReflection.h,NonSemanticShaderDebugInfo.h,OpenCL.std.h,OpenCLDebugInfo100.h}` and
modified `include/spirv/unified1/spirv.hpp11`. They arrive from the Dawn-pinned
SPIRV-Headers `ad9184e76a66b1001c29db9b0a3e87f646c64de0` and are required because SPIRV-Tools
sources use bare `#include "DebugInfo.h"` style includes.

Layer 0006 only **edits the README text** for that directory. If you re-vendor SPIRV-Headers,
update both layers: the files belong to 0005, the bookkeeping line belongs to 0006. Never move the
files into this layer just to keep the story tidy.

### `thirdparty/maba_upscaler/` — 3 listed paths

License/notice payload for the **MABA Upscaler 3** temporal upscaler that layer 0005 ports into
the RD renderer.

- `LICENSE` — Apache License 2.0 (Copyright 2026 MABA Studios);
- `NOTICE` — MABA Studios is owned by Muhammad Affan Bin Adnan; also documents that the upstream
  project *includes* software derived from AMD FidelityFX Super Resolution 1.0, Copyright (c) 2021
  Advanced Micro Devices, Inc., under the MIT License, and that MABA is not affiliated with AMD;
- `README.md` — Godot-authored (not upstream) note: upstream
  `https://github.com/MABA-Studios321/MABA-Upscaler-3` commit `2e4b7c4`; only the temporal resolve
  is ported (`servers/rendering/renderer_rd/effects/maba.{h,cpp}` and
  `servers/rendering/renderer_rd/shaders/effects/maba_tsr_{resolve,present}.glsl`, owned by
  0005); **the spatial EASU/FSR1-derived path is not shipped**, so the AMD MIT notice describes
  upstream-only code. `thirdparty/README.md` says to preserve this README on updates.
- No C++/shader source is vendored in this directory — the port lives in layer 0005 with its
  attribution headers in `maba.h` and both GLSL files (Apache-2.0, MABA Studios).
- **Gotcha:** `NOTICE` refers to a `THIRD_PARTY_NOTICES.md` that is **not present** in the applied
  tree (Godot ships `COPYRIGHT.txt`/`LICENSE.txt` instead). Whoever redistributes a binary must
  supply the AMD MIT text themselves; do not treat the NOTICE reference as satisfied.

### `thirdparty/amd-fsr2/shaders/` — 3 modified files

These are edits to *existing* AMD FSR 2.2 vendored shaders so FSR 2.2 also runs on WebGPU; they are
in this layer because they are `thirdparty/` files:

- `ffx_fsr2_callbacks_glsl.h` — the upscaled-output storage image is declared `rgba16f` instead of
  format-less (WebGPU storage textures require an explicit format; Godot's target is always
  RGBA16F); `StoreReconstructedDepth()` gets an `FFX_FSR2_NO_IMAGE_ATOMICS` load/min/max fallback
  (WebGPU has no image atomics; a lost update only leaves a more conservative depth hint);
- `ffx_fsr2_compute_luminance_pyramid_pass.glsl` — `SPD_IncreaseAtomicCounter()` is compiled out
  behind `SPD_NO_IMAGE_ATOMICS` so no atomic opcode reaches Tint;
- `ffx_spd.h` — `SpdExitWorkgroup()` returns `false` under `SPD_NO_IMAGE_ATOMICS` (every workgroup
  computes the final global mips; redundant identical writes are benign) instead of electing a
  "last" workgroup with a global atomic.

Consumer: the RD FSR 2.2 effect (`servers/rendering/renderer_rd/effects/fsr2.cpp`, layer 0005)
defines `FFX_FSR2_NO_IMAGE_ATOMICS`/`SPD_NO_IMAGE_ATOMICS` without 32-bit image atomics and
`SPD_NO_WAVE_OPERATIONS` without subgroups; this layer only patches the shaders.

### `thirdparty/README.md` — 1 modified file

The only non-vendored-source file changed by this layer. The patch has 4 hunks:

1. adds the `## maba_upscaler` entry (after `linuxbsd_headers`, alphabetical);
2. rewrites the `## spirv-headers` entry (version → git `ad9184e…`, new file list, note that the
   three generated headers are the union of two snapshots: native `spirv-cross` needs the newer
   Vulkan-SDK enum members while the vendored Tint/SPIRV-Tools need newer opcodes) and appends a
   **first** `## spirv-tools` section before `## spirv-reflect`;
3. appends a **second** `## spirv-tools` section after `## spirv-reflect`;
4. adds the `## tint` entry (version, files, the nine-patch list described above).

**Verified defects in the applied tree** (record them, don't "fix" them from this layer):
the file ends up with *two* `## spirv-tools` sections (same commit, different wording: `v2026.2
(3605cce5…)` vs `git (3605cce5…)`); the tint patch list is stale (9 names vs 7 files); and the
second spirv-tools section points at `webgpu_notes/TASKS.md`, while the real path is
`webgpu/notes/TASKS.md` (layer 0007). The first section mentions `bin/tint_convert_cli`, matching
the host-tool output of `drivers/webgpu/tint_cli/build.sh`.

## Build wiring

There is **no `thirdparty/tint/SCsub`, no `thirdparty/spirv-tools/SCsub` and no `modules/` config**
involved. These trees are compiled by `drivers/webgpu/SCsub` (764 lines, layer **0004**), which is
the place to look for any build change:

- **`env_spirv_tools`** — one source list of **198** `.cpp` paths appended via
  `add_source_files()` (SPIRV-Tools has its own layout and is not a Godot module; paths are passed
  relative to `#thirdparty/spirv-tools/`). `disable_warnings()`. `CPPPATH`: the tree root,
  `source/`, `include/`, `generated/`, and SPIRV-Headers `include/` +
  `include/spirv/unified1/` (for bare `DebugInfo.h`/`OpenCLDebugInfo100.h` includes).
- **`env_tint`** — one source list (359 platform-independent TUs + 5–6 platform shims + 2 CLI
  utils; **366 TUs on web**), `disable_warnings()`, `CPPPATH`: `thirdparty/tint/`,
  `thirdparty/tint/src/` (for `src/...` internal includes), plus the SPIRV-Tools/Headers include
  paths Tint's SPIR-V reader needs. Flags: C++20 (`/std:c++20 /Zc:preprocessor /bigobj` on MSVC,
  `-std=c++20` otherwise) and the defines
  `TINT_BUILD_SPV_READER=1`, `TINT_BUILD_WGSL_WRITER=1`, and
  `TINT_BUILD_{WGSL_READER,SPV_WRITER,GLSL_WRITER,HLSL_WRITER,MSL_WRITER,NULL_WRITER,SYNTAX_TREE_WRITER,IR_BINARY}=0`.
  A macOS `-mmacosx-version-min=13.3` branch exists (Tint uses floating-point
  `std::from_chars`), but it is currently unreachable: `webgpu` is only in the `supported` list of
  `platform/web/detect.py`, so no native build reaches it — and its comment still says the object
  is "only used for offline shader baking", which the 2026-12-05 removal deleted.
- **C++17 isolation:** `tint_wrapper.cpp` is compiled inside the Tint C++20 environment
  (`env_tint_wrapper`, added to `env.drivers_sources`), so driver code only ever includes
  `tint_wrapper.h` (two C functions: `tint_wrapper_initialize()`,
  `tint_wrapper_spirv_to_wgsl()`), never a Tint header.
- **SPIR-V preprocessing:** `spirv_preprocess.cpp` compiles against SPIRV-Tools/Headers only; the
  driver sources `Glob("#drivers/webgpu/*.cpp")` minus `tint_wrapper.cpp`, then the thirdparty
  object lists are appended to `env.drivers_sources`. `rendering_shader_container_webgpu.cpp` and
  `wgsl_precompiled.gen.h` travel with this group.
- **Editor builds vs HTML5 template builds after 2026-12-05.** `drivers/SCsub` enters
  `drivers/webgpu/SCsub` for both `webgpu=yes` and editors
  (`elif env.editor_build: SConscript("webgpu/SCsub")`), but the first branch of
  `drivers/webgpu/SCsub` is:

  ```python
  if not env["webgpu"]:
      # Editor without the WebGPU driver: only the "WebGPU" project-settings
      # registration is needed (Project Settings UI; the HTML5 Fast templates compile
      # the driver itself). No Tint/SPIRV-Tools/container code is built into editors.
      env_webgpu.add_source_files(env.drivers_sources, "#drivers/webgpu/webgpu_project_settings.cpp")
      Return()
  ```

  So an editor build compiles exactly one file from this layer's consumers
  (`webgpu_project_settings.cpp`, so the Project Settings UI shows the `webgpu/*` section) and
  **never compiles Tint, SPIRV-Tools, the shader container, or generates
  `wgsl_precompiled.gen.h`**. An HTML5 Fast template (`webgpu=yes`) compiles the full driver,
  container, 198 SPIRV-Tools TUs and 366 Tint TUs into `godot.wasm`.
  The comment `# Editors bake WebGPU shaders for web exports (SPIR-V to WGSL only, no driver).`
  in `drivers/SCsub` is **stale** — it survived the removal, while the guard above makes it
  false. Historically that editor path is exactly what built Tint/SPIRV-Tools/the container for
  the web shader bake; removing the bake shrank the macOS editor from 111,924,152 B to
  107,962,008 B (~4.0 MB, build record 2026-12-05).
- **Build-time WGSL precompilation (still present, and different from the removed export bake):**
  for `webgpu=yes` builds only, `drivers/webgpu/SCsub` runs
  `env.CommandNoCache("#drivers/webgpu/wgsl_precompiled.gen.h", ...)` whose action is
  `wgsl_precompile.build_wgsl_precompiled` in `drivers/webgpu/wgsl_precompile.py`. That function
  first builds the **native host tool** `bin/tint_convert_cli` via
  `drivers/webgpu/tint_cli/build.sh` (which compiles the same Tint + SPIRV-Tools snapshot with the
  host compiler, cached under `~/.cache/godot-performance-patches/tint-cli` keyed by source hashes; knobs
  `GRIT_TINT_CLI_CACHE`, `GRIT_TINT_CLI_JOBS`, `GRIT_TINT_CLI_OPT`), then compiles the ubershader
  GLSL corpus with `glslangValidator` (`GLSLANG` env var or PATH — Godot's `modules/glslang` is not
  used for this), converts each variant through the CLI, hashes the SPIR-V with MurmurHash3
  (matching the engine's C++ hash) and emits a hash→WGSL table. The table is not committed
  (`*.gen.*` is gitignored) and is regenerated whenever the three dependency inputs change —
  including `thirdparty/tint/patches/*.patch`, so a Tint change can never silently reuse an older
  writer's output. Runtime first checks this table, then falls back to the linked Tint.
- **MinGW portability (2026-12-08):** `thirdparty/tint/src/tint/utils/file/tmpfile_windows.cc`
  uses `_SH_DENYNO`, `_S_IREAD` and `_S_IWRITE` but only included `<fcntl.h>`/`<io.h>`/`<stdio.h>`;
  MSVC gets those CRT names through transitive includes, MinGW does not. The file now includes
  `<share.h>` and `<sys/stat.h>`, which is what the Windows MinGW editor/template builds need.
- **Unused vendored sources (compiled by nobody):** `src/tint/lang/core/ir/binary/{decode,encode}.cc`
  (need protobuf; excluded per the SCsub comment), `src/tint/utils/text/styled_text_printer_ansi.cc`
  (the platform `_other`/`_posix`/`_windows` variants are used instead), and
  `thirdparty/spirv-tools/source/opt/pch_source_opt.cpp` (precompiled-header TU). The two `.tmpl.inc`
  files under `src/tint/utils/templates/` are generator inputs, not TUs. There are no `#if 0`-style
  stubs in this layer; the disabled Tint backends are simply not vendored.

## File map

Exhaustive counts; the `.layer` file is authoritative for individual paths ("mod." = edits an
upstream file; everything else is created by the patch).

| Path in engine tree | paths | What it is | License | Built? | Consumed by |
|---|---:|---|---|---|---|
| `thirdparty/README.md` | 1 (mod.) | third-party index/bookkeeping; 4 hunks (maba, spirv-headers rewrite, 2× spirv-tools, tint) | — | no | humans / re-vendoring |
| `thirdparty/tint/LICENSE` | 1 | BSD-3-Clause notice for Tint | BSD-3 | no | redistribution |
| `thirdparty/tint/extract_tint.sh` | 1 | Godot script: extract minimal `src/tint` from a Dawn checkout | Godot MIT | no | re-vendoring |
| `thirdparty/tint/patches/` | 8 | 7 Tint patches + `README.md` (grouping/rationale) | Godot | no (applied to snapshot) | regen dependency of `wgsl_precompiled.gen.h` |
| `thirdparty/tint/src/tint/api/` | 14 | public Tint API: `Initialize`, `SpirvToWgsl`, bindings helpers | BSD-3 | 3 `.cc` | `tint_wrapper.cpp` |
| `thirdparty/tint/src/tint/lang/core/` | 345 | IR, types, constants, intrinsic tables | BSD-3 | most `.cc` | Tint reader/writer |
| `thirdparty/tint/src/tint/lang/wgsl/` | 282 | WGSL AST, resolver/sem, writer, inspector | BSD-3 | most `.cc` | WGSL generation |
| `thirdparty/tint/src/tint/lang/spirv/` | 45 | SPIR-V reader/parser/lower/validate types | BSD-3 | most `.cc` | SPIR-V → IR |
| `thirdparty/tint/src/tint/lang/{hlsl,null}/` | 6+4 | disabled writers' `common/` helpers, transitive deps | BSD-3 | 5 `.cc` | Tint API link |
| `thirdparty/tint/src/tint/utils/` | 117 | containers, diagnostics, strconv, symbols, text, platform shims | BSD-3 | 48 `.cc` | all of Tint |
| `thirdparty/tint/src/utils/` | 2 | Dawn `compiler.h`, `numeric.h` (outside `src/tint`) | BSD-3 | headers | Tint build |
| `thirdparty/spirv-tools/LICENSE` | 1 | Apache-2.0 notice | Apache-2.0 | no | redistribution |
| `thirdparty/spirv-tools/generated/` | 4 | pre-generated grammar/version tables (`.inc`) | Apache-2.0 | 1 `.inc` included by `software_version.cpp` | SPIRV-Tools |
| `thirdparty/spirv-tools/include/spirv-tools/` | 5 | public headers (`libspirv*`, `optimizer`, `linker`, `linter`) | Apache-2.0 | headers | Tint reader, `spirv_preprocess.cpp` |
| `thirdparty/spirv-tools/source/` | 52 | SPIR-V parser/printer/opcode/table core | Apache-2.0 | 22 `.cpp` | Tint/optimizer |
| `thirdparty/spirv-tools/source/opt/` | 248 | optimizer passes, IR context, `build_module`, inline passes | Apache-2.0 | 121 `.cpp` | inliner + Tint reader |
| `thirdparty/spirv-tools/source/util/` | 18 | bit_vector, parse_number, string_utils, timer | Apache-2.0 | 4 `.cpp` | optimizer/validator |
| `thirdparty/spirv-tools/source/val/` | 61 | validator implementation | Apache-2.0 | 52 `.cpp` | optimizer |
| `thirdparty/maba_upscaler/` | 3 | `LICENSE`, `NOTICE`, Godot `README.md` for the MABA 3T port | Apache-2.0 (+ AMD MIT notice) | no | license only (code in 0005) |
| `thirdparty/amd-fsr2/shaders/` | 3 (mod.) | FSR 2.2 shader fixes for WebGPU (format, no image atomics, no wave ops) | MIT (upstream) | GLSL → shader header | FSR 2.2 effect (0005) |

Totals: 825 (tint) + 389 (spirv-tools) + 3 (maba) + 3 (fsr2) + 1 (README) = **1,221**.

## How to modify / re-vendor

1. **Plan the boundary first.** Layer 0005 owns `thirdparty/spirv-headers/*`; layer 0004 owns
   `drivers/webgpu/SCsub` (source lists/flags) and the driver/container/host-tool code; layer 0006
   owns only `thirdparty/{tint,spirv-tools,maba_upscaler}/` and the 3 amd-fsr2 shader edits. A
   Tint/SPIRV-Tools update that adds or removes `.cc` files therefore touches **two layers** (0006
   for the source drop, 0004 for the SCsub list).
2. **Tint snapshot:** check out Dawn at the wanted commit, then run
   `thirdparty/tint/extract_tint.sh /path/to/dawn` (it rewrites `thirdparty/tint/src/` and
   `thirdparty/tint/LICENSE`). Manually copy the Dawn utility headers that live outside
   `src/tint/`: `$DAWN/src/utils/compiler.h` and `$DAWN/src/utils/numeric.h` →
   `thirdparty/tint/src/utils/`. Then apply `thirdparty/tint/patches/*.patch` in order (`patch -p1`
   from the repo root), fixing/folding conflicts; update `thirdparty/tint/patches/README.md` and
   regenerate the patch files if Tint moved. Also add/refresh the precompiled-table dependency only
   if the glob semantics change (it already covers `*.patch`).
3. **Be aware of the known patch drift:** `git apply -R --check` passes for 6 of the 7 Tint
   patches against the vendored snapshot; `0006-remove-abseil-dependency.patch` does **not**
   reverse-apply, because the vendored `utils/strconv/parse_num.cc` also adds `<cerrno>`,
   `<cstdlib>` and `<string>` (needed once Abseil's transitive includes go away) and the patch file
   does not record that hunk. Regenerate that patch from the snapshot (or add the include hunk)
   before trusting it on an extraction.
4. **SPIRV-Tools snapshot:** take `source/`, `include/`, `generated/`, `LICENSE` from the commit
   Dawn's `DEPS` pins for the chosen Tint (tag `v2026.2`/`3605cce5…` at the time of this stack).
   `generated/` must come from an **upstream build** of that exact snapshot — the generated tables
   and `build-version.inc` are what the build uses and there is no generator step in the stack.
   Keep the tree layout (`source/opt/…`) intact; the SCsub paths are written against it.
5. **Update bookkeeping:** rewrite the `maba_upscaler`, `spirv-tools`, `tint` and (text-only)
   `spirv-headers` entries in `thirdparty/README.md` with the new version commit. While there,
   consider fixing the duplicate `spirv-tools` section, the 9-vs-7 tint patch list and the
   `webgpu_notes/` path typo — but do it deliberately, in the same patch regeneration round.
   Preserve `thirdparty/maba_upscaler/README.md` (it is Godot text, not upstream). If MABA itself
   is updated, update its `LICENSE`/`NOTICE` and the `2e4b7c4` mention in that README; keep the AMD
   MIT notice question resolved (see gotchas).
6. **Update the layer list.** Add the new paths to
   [`0006-thirdparty-vendored.layer`](0006-thirdparty-vendored.layer) (new files otherwise vanish
   from `git diff`; `tools/make-patches.sh` marks untracked paths intent-to-add, so a missing entry
   silently drops the file). Remove deleted paths, keep entries sorted/one per line.
7. **Regenerate and round-trip.** In the patched tree:
   `./tools/make-patches.sh /tmp/godot48-patched`, then apply the bundle from scratch with
   [`../../tools/apply.sh`](../../tools/apply.sh) on a pristine checkout at the pinned base and
   confirm the regenerated `.patch` files are byte-identical and the applied tree matches the build
   tree for this layer's paths (`git status`/`git diff` clean there). Do not bump the upstream pin
   as part of a re-vendor.
8. **Rebuild both artefacts:** the web template (`platform=web target=template_release webgpu=yes
   opengl3=no optimize=speed module_cffi_enabled=no forward_mobile_renderer=no`) so the target Tint
   + host `tint_convert_cli` + `wgsl_precompiled.gen.h` regenerate, and the editor (macOS flags in
   the root `README.md`) so the editor still builds **without** Tint/SPIRV-Tools. Then run the
   verification below.
9. **Never renumber or reorder layers.** Patches apply in name order (`0001…0099`); the layer
   boundary, `upstream.lock` pin and 0005/0006 split are part of the contract. A re-vendor is a
   content update inside the existing directories.

## Verification

```sh
# 0. Stack applies cleanly to the pinned base.
./tools/apply.sh /tmp/verify-clean          # all 10 patches report ok
git -C /tmp/verify-clean status --short     # clean apart from build outputs

# 1. The vendored files are the ones the layer claims (layer completeness).
find /tmp/verify-clean/thirdparty/tint /tmp/verify-clean/thirdparty/spirv-tools \
  /tmp/verify-clean/thirdparty/maba_upscaler -type f | wc -l
#    -> 1217 = 825 tint + 389 spirv-tools + 3 maba (all listed in the .layer file)

# 2. Editor: no Tint / SPIRV-Tools linked after the 2026-12-05 removal.
scons platform=macos target=editor -j10 production=yes lto=none vulkan=yes \
  vulkan_sdk_path=$HOME/patch_stack_toolchain/moltenvk \
  ccflags=-fmodules-cache-path=$PWD/out/clangmods
nm bin/godot.macos.editor.arm64 | grep -cE '_ZN4tint|_ZN8spvtools'      # -> 0

# 3. HTML5 template: Tint + SPIRV-Tools are compiled in.
scons platform=web target=template_release webgpu=yes opengl3=no optimize=speed \
  module_cffi_enabled=no forward_mobile_renderer=no
strings bin/godot.web.template_release.wasm32.nothreads.wasm | grep -m1 'tint::'
strings bin/godot.web.template_release.wasm32.nothreads.wasm | grep -m1 'spvtools::'
find bin/obj/thirdparty -name '*.o' | grep -c 'tint\|spirv-tools'         # per-TU objects exist
# historical: TPS HTML5 Fast wasm 51,135,995 B, per-project template zip 14,822,234 B

# 4. Host converter used by the WGSL precompile table.
./drivers/webgpu/tint_cli/build.sh                 # -> bin/tint_convert_cli
bin/tint_convert_cli webgpu/tests/shader_corpus/fixtures/basic_fragment.spv > /tmp/basic.wgsl
head -3 /tmp/basic.wgsl                              # -> WGSL text, not an error

# 5. Precompile table generation and its unit tests.
python3 drivers/webgpu/wgsl_precompile.py . /tmp/wgsl_precompiled.gen.h   # needs glslangValidator
python3 webgpu/tests/wgsl_cache/test_wgsl_precompile.py                  # MurmurHash3/format tests

# 6. Shader-corpus conversion (fixtures live in layer 0007).
cd webgpu/tests/shader_corpus && ./compile_fixtures.sh && node run_tests.mjs

# 7. Tint patches are really applied to the snapshot (6/7 expected; see re-vendor note).
for p in thirdparty/tint/patches/*.patch; do git apply -R --check "$p" || echo "DRIFT: $p"; done
```

## Limits and gotchas

- **Size.** 15.16 MB / 365k diff lines / 1,221 file diffs is the biggest layer by far. Never open
  the `.patch` whole (inspect selected SCsubs via the applied tree); it is text-only, applied with
  `git apply --3way` via `tools/apply.sh`.
- **Licenses must travel.** Tint is BSD-3-Clause (keep the per-file header and `LICENSE`),
  SPIRV-Tools and MABA are Apache-2.0 (keep `LICENSE` and, for MABA, `NOTICE`), upstream FSR 2.2 is
  MIT and the MABA `NOTICE` additionally reproduces the AMD MIT attribution for the *upstream-only*
  spatial path. The missing `THIRD_PARTY_NOTICES.md` referenced by the MABA NOTICE must be supplied
  by the distributor. Do not strip headers when re-vendoring, and do not drop
  `thirdparty/maba_upscaler/README.md`.
- **Generated code is checked in** (`thirdparty/spirv-tools/generated/*.inc`, Tint's
  `lang/*/intrinsic/data.cc` tables, the two `.tmpl.inc` generator inputs). Regenerate them with the
  upstream generators at snapshot time; never hand-edit them, and never let them lag the source
  snapshot (version tables are read at runtime).
- **No submodules, no DEPS, no network.** The applied tree has no `.gitmodules`; the patch bundle is
  the only delivery vehicle, hence the "unused" writer-common trees and pre-generated tables.
- **C++20 boundary.** Tint must never leak into the C++17 build: all driver code goes through
  `tint_wrapper.h`; including a Tint header in a driver `.cpp` breaks the build (Godot's `Span` vs
  `std::span`, concepts, `std::from_chars`).
- **Build cost.** Every HTML5 Fast export compiles ~366 Tint + 198 SPIRV-Tools TUs for wasm plus a
  native `tint_convert_cli` (~14 MB, cached by source hash) and the ubershader precompile pass;
  editor builds pay none of this since 2026-12-05.
- **What the shader-bake removal changed here.** Export-time shader baking (baked WGSL containers
  in the PCK, per-preset `shader_baker/enabled`) is gone; HTML5 shaders translate at runtime as in
  stock Godot and the PCK carries no shader cache (TPS PCK ~998 MB → ~597 MB). The *build-time*
  precompiled ubershader table above is unrelated and still exists. Consequence: a vendored-Tint
  regression now shows at page runtime, not at export time — always run the shader corpus plus a
  browser smoke test after a re-vendor.
- **Stale in-tree bookkeeping** (fix deliberately, not accidentally): duplicate `spirv-tools`
  section and 9-vs-7 tint patch list in `thirdparty/README.md`; the `webgpu_notes/` path;
  `drivers/SCsub`'s "Editors bake WebGPU shaders" comment; `env_tint`'s macOS 13.3 comment about
  "offline shader baking"; `webgpu/notes/naga_to_tint.md` (Mobile-only coverage, 6-patch/811-file
  Tint — historical, 2026-05).
- **Version provenance has two strengths.** SPIRV-Tools is self-describing
  (`generated/build-version.inc`); Tint is not — its commit lives only in `thirdparty/README.md`
  (+ `webgpu/notes/naga_to_tint.md`). To prove a Tint snapshot, diff it against the Dawn commit;
  do not claim in-tree version macros that do not exist.
- **Layer completeness is verifiable:** every file under `thirdparty/tint`, `thirdparty/spirv-tools`
  and `thirdparty/maba_upscaler` in the applied tree is listed in `0006-thirdparty-vendored.layer`.

## Related layers

- [`0004-webgpu-driver`](../0004-webgpu-driver/README.md) — **consumer**: the runtime SPIR-V → WGSL
  path (`tint_wrapper`, `spirv_to_wgsl.cpp`, `spirv_preprocess.cpp`),
  `rendering_shader_container_webgpu.cpp`, `wgsl_precompile.py`, the host `tint_cli/`, and the
  `drivers/webgpu/SCsub` + `drivers/SCsub` that compile this layer's trees. All build wiring edits
  belong there.
- [`0005-engine-renderer-patches`](../0005-engine-renderer-patches/README.md) — owns the
  `thirdparty/spirv-headers/` files this layer's README text describes, the MABA 3 temporal
  upscaler port (`renderer_rd/effects/maba.*`, `shaders/effects/maba_tsr_*.glsl`) that the
  vendored MABA license covers, the RD FSR 2.2 effect (`effects/fsr2.cpp`) whose defines activate
  the three patched amd-fsr2 shaders, and the renderer/device code that consumes WGSL output.
- [`0007-tools-fixtures-docs`](../0007-tools-fixtures-docs/README.md) — `webgpu/tests/shader_corpus/`
  SPIR-V fixtures + harness (used in verification), `webgpu/tests/wgsl_cache/` precompile tests, and
  `webgpu/notes/*` (the migration/upgrade notes this layer references).
- `0099-misc` — tree hygiene (version identity); no interaction with the vendored
  sources, but keep its files out of this layer's path list.
