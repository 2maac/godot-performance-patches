# 0007-tools-fixtures-docs — build/export tooling, tests, fixtures and driver notes

| field | value |
|---|---|
| Layer paths | engine-tree `tools/` (14 files), `tests/` (9), `test_project/` (16), `docs/` (13), `webgpu/` (198), engine-tree `.gitignore` + `.gitattributes` |
| Files covered | **252 listed paths**; the authoritative list is [`0007-tools-fixtures-docs.layer`](0007-tools-fixtures-docs.layer) (sorted, engine-root-relative; the diff is [`0007-tools-fixtures-docs.patch`](0007-tools-fixtures-docs.patch)) |
| Order | **7 of 10** — applied after `0006-thirdparty-vendored`, before `0099-misc` |
| Upstream base | Godot 4.8-stable (`6b1d9928daae3867beddb1110a99468b4b09cf34`), pinned in [`../upstream.lock`](../upstream.lock) |
| Related layers | [`0001-modules-grit`](../0001-modules-grit/README.md) (Grit export plugin: the consumer of `grit_build.py`), [`0003-web-html5-fast-export`](../0003-web-html5-fast-export/README.md), [`0004-webgpu-driver`](../0004-webgpu-driver/README.md), [`0005-engine-renderer-patches`](../0005-engine-renderer-patches/README.md) (PCK-encryption implementation), [root README](../../README.md) |

**Not to be confused with repo tooling or the repo's old `docs/`.** The repo-root
`tools/apply.sh`/`tools/make-patches.sh` are godot-performance-patches repo tooling (documented in the
[root README](../../README.md)), not part of this layer; this layer adds the **engine tree's**
`tools/` (`<engine>/tools/grit_build.py`, wrappers, toolchain provisioning). The `docs/` here is a
CFFI site **inside the engine tree**, unrelated to any repo-level reference documents — every
recipe this layer needs is inlined below. (The demo projects that used to live in `demos/` are not
part of this repo.)

## 1. What this layer adds

1. **One build helper** — `tools/grit_build.py` (1,162 lines): builds the editor and the per-project
   Fast export templates (native + HTML5) in isolated profile trees, computes the Godot Engine version
   hash, and wires PCK-encryption keys into the SCons build. There are **no shared/stock template
   zips**: every Fast export compiles its own template into `<project>/exports/` (`web_fast.zip`,
   `macos_fast.zip`, …).
2. **Wrapper scripts** — `build-editor.sh/.cmd`, `build.sh`, `stage_editor.sh`,
   `grit_stage_editor.sh`, `export_webgpu_grit.sh`, `smoke_webgpu.js`.
3. **Toolchain provisioning** — `tools/toolchain/`: portable Python/SCons downloaders, pinned Linux
   GCC 11 + glibc 2.35 sysroot builder, deterministic bundle zipper, package pin list.
4. **Engine unit tests and fixtures** — eight test files under `tests/` plus a `tests/SCsub` tweak:
   V2 PCK encryption, GHASH/GMAC known answers, the encryption reader benchmark, the repeated-export
   preset regression, the CanvasItem oversampling-with-parent-scale regression, and three test-suite
   fixes (logger rotation, TCP server, secure memory).
5. **`test_project/`** — a small 3D/2D SceneTree test project with an `HTML5 Fast` preset, used by
   the export/smoke path above.
6. **An inherited WebGPU test suite** — `webgpu/tests/` (137 files): shader corpus with `.spv`
   fixtures, driver unit tests, preprocessing tests, WGSL-cache tests, benchmark scenes, scene
   smoke tests, screenshot comparison, resource-lifecycle stress.
7. **WebGPU driver provenance/documentation** — `webgpu/DRIVER_README.md`,
   `webgpu/UPSTREAM_README.md`, `webgpu/notes/` (54 files), `webgpu/site/` (5 files).
8. **A shipped CFFI documentation site** — engine-tree `docs/` (11 Markdown pages + `_config.yml`
   and two PNG assets), a Jekyll site for the CFFI module from layer 0002; and the engine
   `.gitignore` additions that keep build output, per-project templates, profile trees and test
   output out of the bundle.

## 2. Build tooling (`<engine>/tools/`)

### 2.1 `grit_build.py` — CLI

The script is invoked by the editor's Grit export plugin (layer 0001) for exports, and by the
wrappers for editor builds. Its own docstring is the contract (the positional form is deliberately
kept stable so the editor never needs to know the CLI):

```
grit_build.py editor [--platform P] [--jobs N] [--toolchain DIR]
                     [--engine DIR] [--no-deps]
grit_build.py native_export <engine> <generated> <target> <out> <platform>
                            <profile> <arch> [optimized|size]
grit_build.py html5_export  <engine> <generated> <target> <out> <profile>
                            [optimized|size]
grit_build.py <engine> <generated> <target> <out> <platform> <profile> <arch>
              [optimized|size] [key_file] [pack_key_file] [lto] [optimize]
              [keystream] [vm] [threads]
```

The last form is what an export uses. Exact positional slots (all verified against
`modules/grit/editor/grit_export_plugin.cpp`):

| # | argument | values / meaning |
|---:|---|---|
| 1 | engine root | the Godot Engine checkout; exports are compiled in a profile copy of it |
| 2 | generated dir | `<project>/.godot/grit/<target>`-style dir with the Grit-generated C++ (skipped for `vm`) |
| 3 | target | `debug` \| `release` |
| 4 | out template | `<project>/exports/web_fast.zip`, `macos_fast.zip`, `windows_fast_release_x86_64.exe`, … |
| 5 | platform | `macos` \| `windows` \| `linuxbsd` \| `web` |
| 6 | build profile | JSON `{"type": "build_profile", …}` written by the editor (module set) |
| 7 | arch | `arm64` \| `x86_64` \| `wasm32` |
| 8 | legacy optimize token | `optimized` (web `-O3`) \| `size` \| empty (web `-Os`); natively ignored |
| 9 | script-encryption key file | 64 hex chars or empty: the **user** key, compiled into the template |
| 10 | pack-key file | 64 hex chars or empty: the per-export **pack** key (baked into white-box tables) |
| 11 | LTO / optimize | LTO `auto` \| `none` \| `thin` \| `full`; optimize `none` \| `speed` \| `size` (`speed` is `speed_trace` on debug templates) |
| 13 | `keystream` | present means argument 10 is the pack key itself (the only encrypted form; the retired wrapped form is refused with exit 8) |
| 14 | `vm` | build without `grit_generated` (GDScript VM fallback registry) |
| 15 | `threads` | build the HTML5 template with `-pthread` (needs COOP/COEP hosting); native ignores it |

Exit codes: `2` usage/bad tree, `3` no generated code or cancelled, `4` bad profile,
`5` missing dependency / SCons failed, `6` expected build output missing, `7` invalid script key,
`8` invalid/wrapped pack key, `9` LTO combination impossible, `10` invalid optimize mode.

`html5_export` is a thin wrapper that forces `web`/`wasm32` and defaults the optimization token to
`optimized`; `native_export` forwards its first eight arguments only, so the **CLI forms cannot pass
encryption keys** — encrypted exports must go through the editor path.

### 2.2 What an export run does (`export_main`)

1. Reads and validates the two key files (lower-cased 64-hex; a wrapped-key caller is refused), the
   LTO/optimize modes (unknown values are errors, not fallbacks), and the platform's build inputs
   early (web: toolchain emsdk; Linux: bundled/system compiler; Windows: libffi). LTO `auto` →
   `full` when the Linux toolchain has the bundled GCC, else `none`; `thin` is refused on
   `linuxbsd`/`windows` (GCC, not LLVM) and `full` on a Zig-based Linux toolchain.
2. Applies platform flags from `bin/grit/build_env.json` (`scons_args`, `path_add`, `engine_id`).
   **web** strips host flags (`vulkan`, `use_mingw`, `cffi_libffi_path`, `accesskit`, `d3d12`,
   `winrt`, `angle`) and adds `threads=yes|no`, `webgpu=yes opengl3=no`
   (unless the preset overrides), `forward_mobile_renderer=no` and, when threaded,
   `maximum_memory=<MiB>`. **linuxbsd** uses the bundled GCC 11 (`CC=`, `CXX=`, `gcc/bin` on
   `PATH`) or bundled clang/Zig (`use_static_cpp=no`), plus `cffi_libffi_path=`, `use_volk=yes`.
   **windows** adds `use_mingw=yes use_volk=yes vulkan=yes accesskit=no`, WinRT flags when the
   bundle ships `winrt/`, `cffi_libffi_path=` (libffi 3.8.0), `angle_libs=`, and bundled Mesa +
   Agility SDK (`mesa_libs=`, `agility_sdk_path=`); **macos** adds only `vulkan=yes` /
   `vulkan_sdk_path=<toolchain>/moltenvk` when the provisioner recorded it.
3. **Isolated profile tree**: key = `sha256(build-profile bytes) + engine_id + "enc:" + user key`
   (plus `vm-only` for a VM build), 16 hex chars; directory `GRIT_PROFILE_WORKDIR` (default
   `<engine>/out/grit-profiles`)/`<key>-<platform>-<arch>-<target>`. Re-seeded every build, skipping
   `SKIP_DIRS = {.git, bin, out, .godot}`, `*.app` directories, files containing `.gen.`, SCons
   state/`compile_commands.json` and the current `generated` directory (a stale foreign `*.gen.h` is
   what used to cause "undefined symbol" link failures). The **pack key and seed do not enter the
   tree hash** — they only force regeneration of `core/script_encryption_key.gen.cpp` and a relink
   (seconds on a warm tree); the **user key** or the profile forces a full rebuild, and the editor
   deletes stale generated key files in every profile tree before an encrypted export.
4. **SCons invocation** with the toolchain interpreter: `<toolchain>/python/bin/python3 -m SCons …
   cache_path=<toolchain>/scons-cache cache_debug=no platform=… target=template_<target> arch=…
   build_profile=… grit_generated=… -j<jobs>` plus the flags above (`PYTHONPATH` = bundled SCons).
   There is **no `SCONS_CACHE` env** — object caching is `cache_path`/`scons_cache` from
   `build_env.json` (else `<toolchain>/scons-cache`); `GRIT_TINT_CLI_CACHE` (default
   `<toolchain>/tint-cli-cache`) caches the host Tint converter across profile trees.
5. **Child environment** (the build must not depend on the editor's env): `SCRIPT_AES256_ENCRYPTION_KEY`
   (user key), `GRIT_PACK_KEY` + `GRIT_WB_SEED` (16 random bytes per export, only with both keys),
   `GODOT_VERSION_HASH_OVERRIDE=<engine_id>` (shader-cache agreement with the editor),
   `PATCH_STACK_HASH` (env, else `<generated>/stack_version.txt`), Windows `MINGW_PREFIX`, and for web
   `EMSDK`/`EM_CONFIG`/`EMSDK_PYTHON` + emsdk/node `PATH`; `GRIT_WRAPPED_KEY` is popped.
6. **Staging/logs**: `<engine>/bin/grit/<target>/build.log` (the editor tails it; Esc writes
   `cancel_build` and the helper kills the whole SCons process group), `helper_argv.txt`,
   `scons.pid`, `helper_error.txt`. **web**: the arch-suffixed
   `godot.web.template_<target>.wasm32[.nothreads].*` files are renamed to canonical zip entries —
   `godot.wasm`, `godot.js` (the wrapped bundle the shell's `new Engine(...)` loads),
   `godot.loader.js`, `godot.engine.js` — plus `godot.html`, `godot.offline.html`,
   `godot.service.worker.js` and two audio worklets; the `nothreads` spelling stays separate and a
   missing `.wasm`/`.wrapped.js` is a hard error. **macOS**: zipped `macos_template.app`.
7. **Threaded web memory ceiling**: for `threads=yes` the wasm maximum is auto-sized from the
   previous pack (next to the preset's `export_path`) or `.godot/imported` + project files:
   `pack_mb + 1536`, rounded to 256 MiB, clamped to `[2048, 3072]` MiB; overrides are
   `GRIT_WEB_MAX_MEMORY` > project `[grit] export/web_max_memory_mb` > automatic.

### 2.3 `grit_build.py editor`

Resolves the tree from `--engine`/`GRIT_ENGINE`, else the toolchain's own copy
(`<toolchain>/engine/source`, or one level down for downloaded archives), else walks up from the
script/cwd. The **toolchain is authoritative**: it ships the engine tree it was built from, used
unless `--engine` names another checkout. Python/SCons come from the toolchain; dependencies are
checked before SCons (Linux: gcc/clang and optional libffi; Windows: MinGW, libffi, and a one-time
D3D12 Agility SDK/ANGLE install from `misc/scripts/`; macOS: `xcrun`). Fixed flags are
`production=yes lto=none`; macOS adds `vulkan=yes vulkan_sdk_path=<toolchain>/moltenvk` when
available and `ccflags=-fmodules-cache-path=<engine>/out/clangmods` unless the caller passed
`ccflags=`. `PATCH_STACK_HASH` = `stack_version_hash(engine)` goes into the build env (see 2.5); anything
after the recognised options is appended verbatim to SCons (e.g. `tests=yes`).

### 2.4 Wrapper scripts

| file | what it does |
|---|---|
| `tools/build-editor.sh` / `.cmd` | Find the engine (`-Engine`/`--engine`, `GRIT_ENGINE`, `GRIT_SRC`, cwd, toolchain parents, common dirs) and the toolchain (`-Toolchain`/`--toolchain`, `GRIT_TOOLCHAIN`, `PATCH_STACK_TOOLCHAIN`, `$HOME/patch_stack_toolchain`), run `grit_build.py editor --engine … --toolchain …`, and stage the result on macOS unless `STAGE_EDITOR=0`; the `.cmd` is the Windows equivalent (validates the bundle, sets `PATH`/`PYTHONPATH`/`MINGW_PREFIX`, installs D3D12/ANGLE once if needed, `GRIT_JOBS` default 16). Extra args pass through. |
| `tools/build.sh` | Upstream-style convenience loop (`PLATFORM` default `macos`, `JOBS` default 10): `target=editor`, `template_debug`, `template_release` with plain `scons`; it does **not** use the toolchain or the stack flags, so it is not the supported editor path — use `build-editor.sh`. |
| `tools/stage_editor.sh` | Copies `bin/godot.macos.editor.arm64` into `out/editor-staging/Godot_4.8_unofficial.app` (`STAGE_DIR` overrides), strips Dropbox/Finder xattrs (`xattr -cr`), ad-hoc signs and verifies the bundle, prints the staged binary's `--version`, and writes `DISCLAIMER.txt` into the staging dir so every archive built from it carries the unofficial-build notice. Recreates the bundle from `misc/dist/macos_tools.app` if it was moved away. |
| `tools/grit_stage_editor.sh` | Harder staging contract: wipes `GRIT_EDITOR_STAGE` (default `<engine>/out/editor-staging`), rebuilds the app bundle around the built binary, ad-hoc signs, then verifies the **copy** (class list ≈1078; warns below 1000 and exits 2) and warns about stray files in the staging dir. `GRIT_EDITOR_APP_NAME` renames the app; the second argument/`GRIT_TEMPLATES_SRC` is accepted but unused (templates are per project). |
| `tools/export_webgpu_grit.sh` | Exports `test_project/` through the Grit `HTML5 Fast` path into `test_project/build-fast/` (writes `.gdignore` there first). Rejects a project whose `rendering_method.web` is not `forward_plus` or whose `driver.web` is not `webgpu`/unset, since the template only contains the WebGPU Forward+ renderer. `GODOT_EDITOR` overrides the editor; `release` (default) or `debug`. |
| `tools/smoke_webgpu.js` | Headless-browser smoke test for a served export (`PORT` 8125, `CHROME` Chrome-for-Testing path, `WAIT_MS` 20000, `TIMEOUT_MS` 150000, `SHOT`). Needs `playwright-core` on `NODE_PATH`; waits for `window.__webgpu_test_ready` (set by `test_project/main.gd`), then reads `__webgpu_fps`/`__webgpu_draws`; **pass** = ready, FPS ≥ 50, 0 `GPUValidationError`/`WebGPU uncaptured error`, and no other console/page errors. |
| `tools/toolchain/*` | Provisioning, below. |

### 2.5 Version identity (`PATCH_STACK_HASH`)

`stack_version_hash(engine)` follows the engine worktree's `git rev-parse --git-common-dir` to the
**patch repo** (the directory that contains `patches/`), takes
`git log -1 --format=%h -- patches` and appends **`+` when `git status --porcelain -- patches` is
non-empty** — i.e. the bundle had uncommitted changes at build time. Trees without the patch repo
(the toolchain's engine copy, branch archives) return `""` and the engine falls back to its manual
revision. The editor bakes the hash into `GODOT_VERSION_STACK_HASH` (version identity is layer 0099), and
the same hash reaches template builds through `stack_version.txt` next to the generated sources or
`PATCH_STACK_HASH` in the environment, so an exported HTML5 template reports the editor's stack commit.

### 2.6 Toolchain provisioning (`tools/toolchain/`)

| file | what it does |
|---|---|
| `download_toolchain.sh` | Bare `sh`/`curl`/`tar` downloader of a complete bundle (default `~/patch_stack_toolchain`, ~11 GB): standalone CPython 3.12.16 + `zstandard==0.25.0`, SCons 4.11.1, Linux libffi 3.3 + jammy GCC 11/glibc 2.35 sysroot (`make_linux_gcc.sh`), macOS MoltenVK 1.4.2, Emscripten 6.0.12 via emsdk, and the engine source copied to `<toolchain>/engine/source` (skipping `.git`, `bin`, `out`, `.godot`, SCons state). Every URL is SHA-256 pinned; progress protocol `GRIT_PROGRESS <pct> <label>` / `GRIT_ERROR` / `GRIT_DONE <path>` (the editor reads those lines). Writes `toolchain.json`. |
| `download_toolchain.cmd` | The same for Windows with `curl.exe`/`tar.exe`/`certutil.exe`: portable Python + `zstandard==0.25.0`, SCons, winlibs MinGW-w64 GCC 16.2.0, libffi 3.8.0 (its `dl*` symbols are renamed to `ffi_dl*` with `nm`/`objcopy` to avoid a clash with SDL dlmalloc), emsdk, engine copy. |
| `fetch_linux_toolchain.sh` | Fills an existing Linux bundle directory with portable Python + SCons + `toolchain.json` + the engine-source copy (used to build a bundle around a pre-built Linux compiler tree). |
| `make_linux_gcc.sh` | Builds `gcc/` from pinned Ubuntu jammy packages, fixes absolute symlinks so the sysroot resolves, and writes wrappers (`gcc`, `g++`, `gcc-ar`, `gcc-ranlib`, `wayland-scanner`) that add `--sysroot`/`-B` paths. GCC 11 can do LTO (the Zig wrapper it replaced cannot); 4.8 refuses anything older than GCC 11. |
| `linux_gcc_packages.txt` | 30 pinned package URLs + SHA-256 (gcc-11/g++-11/cpp-11, libstdc++-11-dev, glibc 2.35 dev/linux-libc-dev, binutils 2.38 with LTO plugin, libmpc/isl/gmp/mpfr/zlib/zstd, wayland-bin, and libxml2/libexpat1/ICU/liblzma for wayland-scanner). |
| `make_bundle_zip.py` | Deterministic toolchain zip: sorted entries, fixed 2020-01-01 timestamps, exec bits preserved, and an embedded `DISCLAIMER.txt` at the archive root; prints entry count and size. Manual helper (nothing calls it) for publishing `Patch_Stack_Toolchain_*.zip`. |

### 2.7 Exact commands

Editor (what `tools/build-editor.sh` runs on macOS/arm64; the old README's recorded form is the
same command with `-j10` and the same flags — keep the flag set, because adding/removing
`lto=none`, `arch=`, `tests=` changes the build signature and forces a full engine rebuild):

```sh
"$HOME/patch_stack_toolchain/python/bin/python3" -m SCons \
  platform=macos target=editor -j10 production=yes lto=none \
  vulkan=yes vulkan_sdk_path="$HOME/patch_stack_toolchain/moltenvk" \
  ccflags=-fmodules-cache-path="$PWD/out/clangmods"
```

Simplest form (finds tree and toolchain itself):

```sh
./tools/build-editor.sh                       # editor + macOS staging
STAGE_EDITOR=0 ./tools/build-editor.sh        # editor only
./tools/build-editor.sh -Engine /tmp/godot48-tests -Toolchain "$HOME/patch_stack_toolchain"
```

HTML5 Fast template build (the flags `grit_build.py` passes for a web export; `threads=no` unless the
preset opts in, `optimize=speed` for `test_project`'s `grit/optimize="Speed"`, LTO from policy):

```sh
"$TOOLCHAIN/python/bin/python3" -m SCons cache_path="$TOOLCHAIN/scons-cache" cache_debug=no \
  platform=web target=template_release arch=wasm32 \
  build_profile="<generated>/build_profile.json" grit_generated="<generated>" -j10 \
  webgpu=yes opengl3=no forward_mobile_renderer=no \
  threads=no lto=none optimize=speed
```

Export commands (the editor builds/refreshes the template itself, then packs the PCK; use the
executable `stage_editor.sh` prints):

```sh
GRIT_JOBS=6 out/editor-staging/Godot_4.8_unofficial.app/Contents/MacOS/Godot --headless \
  --path /path/to/project --export-release "HTML5 Fast" /path/to/site/index.html

./tools/export_webgpu_grit.sh release      # test_project -> test_project/build-fast/index.html
(cd test_project/build-fast && python3 -m http.server 8125 --bind 127.0.0.1) &
NODE_PATH=/tmp/node-test/node_modules node tools/smoke_webgpu.js   # needs playwright-core
```

A threaded preset swaps `threads=no` for `threads=yes maximum_memory=<auto MiB>` (COOP/COEP host
required); a native Fast export is the same editor invocation with e.g. the "macOS Fast" preset, and
`GRIT_JOBS` sets export SCons jobs (default CPU count).

### 2.8 Cross-platform validation (2026-12-08, Windows 11 + WSL2 Ubuntu 24.04)

The stack is validated on the LAN Windows box (`orangetek@192.168.2.2`, Windows 11, Ryzen 7
7800X3D, 32 GB) and its WSL2 Ubuntu 24.04, using the same patched tree that builds on macOS.
Three of this layer's scripts had to be fixed for that to work:

- **`.cmd` line endings** — the engine `.gitattributes` only declared `*.bat eol=crlf`; the two
  Windows batch files added by this layer (`tools/toolchain/download_toolchain.cmd`,
  `tools/build-editor.cmd`) checked out with LF and `cmd.exe` failed with
  `The system cannot find the batch label specified - fetch`. The batch files are now stored
  with literal CRLF bytes and marked `*.cmd -text` (EOL normalization would otherwise hand
  `cmd.exe` LF files, because `tools/apply.sh`'s `git apply --3way` fallback writes the patch
  bytes verbatim rather than doing a checkout conversion).
- **Windows downloader missing `zstandard`** — `download_toolchain.cmd` now installs
  `zstandard==0.25.0` into the bundle Python exactly like `download_toolchain.sh` does; 4.8's
  SCons needs it for `core/extension/gdextension_interface_dump.gen.h`.
- **Linux compiler too old** — Godot 4.8 refuses GCC < 11, so the pinned focal GCC 9 toolchain
  could not build the editor or any export at all. `make_linux_gcc.sh`/`linux_gcc_packages.txt`
  now provision jammy GCC 11.2 with the glibc 2.35 sysroot.

Results with those fixes (details and raw logs in the repo's ignored
`out/cross-platform-2026-12-08/` evidence folder):

| step | Windows 11 (MinGW-w64 GCC 16.2.0) | Linux (bundled GCC 11.2 / glibc 2.35) |
|---|---|---|
| editor build | `godot.windows.editor.x86_64.exe` **159,720,960 B** (16m49s) | `godot.linuxbsd.editor.x86_64` **147,749,192 B** (8m10s) |
| `--version` / `--headless --quit` | exit 0 | exit 0 |
| `test_project` headless run | `WEBGPU_TEST_READY`, exit 0 | `WEBGPU_TEST_READY`, exit 0 |
| engine unit tests (Linux `tests=yes`, system GCC 13 build) | — | 13/13 cases, 492/492 assertions |
| native Fast export | `Game.exe` **88,565,216 B** + `Game.pck` 7,476 B | `Game.x86_64` **75,900,048 B** + `Game.pck` 7,476 B (GDPC v4) |
| exported game | prints `1000`, exit 0 | prints `1000`, exit 0 |
| exported-binary runtime floor | standalone PE (MinGW template) | max symbol version `GLIBC_2.35` (jammy sysroot) |

The Windows build additionally needed two fixes in `0005` (stale rendering-driver call, console
manifest) and two in `0008` (GNU-ld link order, MinGW usrsctp/libjuice defines), plus the
MinGW include fix in `0006` (Tint `tmpfile_windows.cc`); all are documented in their layers.

## 3. Tests and fixtures

### 3.1 Engine unit suites (`<engine>/tests/`)

| file | cases | covers |
|---|---:|---|
| `tests/core/io/test_file_access_encrypted.cpp` | 7 | V2 header/geometry writer; keystream decoding byte-identical to the key path (non-block-aligned payload, with/without `GDEC` magic, seeks, whole-file, empty); partial reads inside a damaged chunk fail while untouched chunks still read (per-chunk tags); tag tamper/reorder, changed plaintext length, mismatched chunk count, truncated payload; eager `p_verify_at_open` fails at open; no-magic form; V1/MD5 files refused; ≥1 MiB files exercise the parallel windows (aligned, straddling, odd-size sequential reads, wrong key, damaged chunk) |
| `tests/core/crypto/test_ghash.cpp` | 4 | independent bitwise GF(2^128) multiply, NIST GCM vectors, hardware (PMULL/PCLMULQDQ) vs table path agreement, reset/independent `GHASHState` |
| `tests/core/io/test_fae_bench.cpp` | 1 (env-gated) | `FileAccessEncrypted` reader benchmark over serial and parallel chunk windows — see 3.2 |
| `tests/editor/test_editor_export_preset_key.cpp` | 1 | the repeated-export regression: an environment override of the encryption key is re-read on every `resolve_script_encryption_key()` call (the second export must not reuse the first key) |
| `tests/core/io/test_logger.cpp` | 4 (modified) | rotated-file/composite loggers; the added case checks same-second rotations and clock steps keep every backup and the newest line in `godot.log` |
| `tests/core/io/test_tcp_server.cpp` | 5 (modified) | TCPServer instantiate/accept/send, multiple clients, stopped server, disconnect; added `wait_for_bytes()` so a lost frame fails the test instead of blocking the (exception-less) runner |
| `tests/core/os/test_secure_memory.cpp` | 3 (new) | `SecureMemory::zero()` range/empty/null semantics, `lock()`/`exclude_from_dumps()` keep contents — the wiping helpers the encryption code uses |
| `tests/scene/test_control.cpp` | 2 (modified) | oversampling-with-scale propagation: a child Control's draw-time oversampling follows parent scale changes, and follows a real `GraphEdit` → `GraphNode` zoom; covers the bug fixed in layer `0005` §8.8 |
| `tests/SCsub` | — | build glue: prepends `#modules` to the test CPPPATH so Grit's `"grit/…"` includes resolve in the global test env; the existing force-link builder is untouched |

Build and run (a `tests=yes` build has a **different build signature**: use a scratch worktree, never
the release build tree — the binary name is still `bin/godot.macos.editor.arm64`, but every object is
rebuilt):

```sh
git worktree add --detach /tmp/godot48-tests 6b1d9928daae3867beddb1110a99468b4b09cf34
./tools/apply.sh /tmp/godot48-tests
STAGE_EDITOR=0 bash /tmp/godot48-tests/tools/build-editor.sh -Engine /tmp/godot48-tests tests=yes

/tmp/godot48-tests/bin/godot.macos.editor.arm64 --headless --test \
  --test-case="*FileAccessEncrypted*,*GHASH*,*EditorExportPreset*"

# CanvasItem oversampling-with-parent-scale regression (layer 0005 §8.8):
/tmp/godot48-tests/bin/godot.macos.editor.arm64 --headless --test \
  --test-case="*Oversampling*"
# expect: 2 test cases / 5 assertions passed, 0 failed.
```

**Expected result (historical run, 2026-12-03, recorded in the old white-box doc): 13 test cases /
492 assertions passed, 0 failed** — `FileAccessEncrypted` 8 cases / 154 assertions (seven V2 cases
plus the benchmark case, whose body only runs when `GRIT_FAE_BENCH=1`), `GHASH` 4 / 330,
`EditorExportPreset` 1 / 8. The negative-path `ERROR` lines (failed authentication, refused block,
wrong signature, truncated file) are **expected output**, not failures. That run also replaced the
earlier V1 suite (15 cases / 479 assertions); the V2 suite is smaller because the MD5-format cases
became chunk/tag cases.

### 3.2 Encryption reader benchmark

```sh
GRIT_FAE_BENCH=1 GRIT_FAE_BENCH_MB=256 GRIT_DECODE_THREADS=8 \
  /tmp/godot48-tests/bin/godot.macos.editor.arm64 --headless --test \
  --test-case="*FileAccessEncrypted*"
```

`GRIT_FAE_BENCH=1` enables the case; `GRIT_FAE_BENCH_MB` is the payload size (default 256);
`GRIT_DECODE_THREADS` is the worker count under test (1 = serial windows, 8 = parallel). Recorded
2026-12-03: open `0.000 s` (O(1) header/tag-table parse only); 256 MiB read `0.263–0.286 s` at 8
tasks (≈893–975 MiB/s) versus `1.363–1.382 s` at `GRIT_DECODE_THREADS=1` (≈185–188 MiB/s); 512 MiB
at 8 tasks `0.744–0.753 s` (≈680–688 MiB/s); on-disk `268,501,052 B` for a `268,435,456 B` payload
(≈0.024 % header/tag overhead). **The benchmark's provider is plain AES, not the white-box table
network** — it measures the `FileAccessEncrypted` plumbing (chunking, authentication, window
parallelism), not shipped-template throughput.

### 3.3 `test_project/`

The fork's live smoke/export project: `project.godot` (Forward+, `rendering_method.web="forward_plus"`,
960×540), `main.tscn`/`main.gd` (rotating shaded cube with a procedural checker texture, canvas-shadow
2D demo, depth-scan panel, soft particles, DOF; prints `WEBGPU_TEST_READY` and sets
`window.__webgpu_test_ready` plus `__webgpu_fps`/`__webgpu_draws` for `tools/smoke_webgpu.js`),
`export_presets.cfg` with an `HTML5 Fast` preset (`grit/enabled=true`, `grit/lto="Automatic"`,
`grit/optimize="Speed"`, encryption **off** in the shipped preset — turn on `encrypt_pck` +
`encrypt_directory` and set a 64-hex key to test the white-box path), two `.gdshader` demos, and
`shaders/*.uid`.

`test_project/.godot/` (7 files) is **deliberately tracked** although the root `.gitignore` ignores
`test_project/.godot/imported/`: the editor filesystem/export caches and metadata are part of the
fixture (`git add -N -f` covers the ignored paths). The cache still mentions an imported `index.png`
whose source is not shipped — stale editor state, harmless.

### 3.4 Inherited WebGPU suite (`webgpu/tests/`, 137 files)

This is the upstream `dwalter`/`komm64` test suite moved into this tree. It is **reference material**:
its READMEs and harnesses target a repo layout where the suite lived at `<repo>/webgpu_tests/` and
the stock `Web`/`WebGPU` export presets; this fork's preset is `HTML5 Fast` and the suite now lives
under `webgpu/tests/`, so several path assumptions are off (see §8).

| group | files | what it is | run |
|---|---:|---|---|
| `driver_unit_tests/` | 15 | pure-JS unit tests for driver subsystems: ring buffer, shadow buffer, bind-group layout/compat, pipeline hashing, command buffer, format mapping, buffer alignment, std140 packing, texture layout/conversion, override filtering | `cd webgpu/tests/driver_unit_tests && node run_tests.mjs` |
| `preprocessing_tests/` | 1 | 199 checks over the 12 SPIR-V rewriting passes end-to-end through `tint_convert_cli` (`TINT_FREEZE_SPEC_CONSTANTS=1` for the frozen corpus; test 22 exercises runtime override preservation) | `node preprocessing_tests/run_tests.mjs` (needs `bin/tint_convert_cli` and the fixtures path) |
| `shader_corpus/` | 33 | 13 GLSL→SPIR-V fixtures with committed `.spv` files (basic vert/frag, compute, shadow, depth sampling, storage image, multi-texture, spec constants, chained spec ops, many overrides, per-stage overrides, readonly SSBO) and their Tint WGSL validation; `expected_failures.json` baseline for the engine-wide SPIR-V dump validator; `validate_spirv_dump.mjs` validates `GODOT_DUMP_SPIRV` dumps (needs a windowed run, `--quit-after N`, not `--headless`) | `./compile_fixtures.sh` then `node run_tests.mjs` (glslangValidator; Tint CLI optional — the suite exits 0 with "skipped") |
| `wgsl_cache/` | 5 | WGSL precompilation tests: generated `drivers/webgpu/wgsl_precompiled.gen.h` format, table binary-search contract, Python generator tests, capture/verify scripts | `node test_wgsl_cache.mjs`; `python3 test_wgsl_precompile.py` |
| `test_project/` | 8 | the upstream shader-coverage project (env/SSAO/SSIL/SSR/fog/SDFGI/VoxelGI/glow/DOF/TAA/FSR2, 20+ material variants, lights/shadows, particles, canvas 2D, MultiMesh/skinning, decals/fog volumes) plus `smoke_test.mjs` (Playwright page + console scan for `[SHADER]` errors/device-lost) | `node smoke_test.mjs <export-dir>` after exporting; the README lists the upstream export commands |
| `scene_smoketest/` | 7 | `scenes.json` with 19 entries and multi-browser runner (Chrome/Firefox/Safari via Playwright/AppleScript): 10 benchmark scenes + 9 upstream demo-project paths (`../../../godot-demo-projects/…`, external) | `node run_scenes.mjs --browser chrome [--scene id]` |
| `screenshot_comparison/` | 6 | standalone WebGPU page (triangle/textured quad/instanced/compute Mandelbrot), Chrome/Firefox screenshot baselines with pixel-diff thresholds | `node screenshot_tests.mjs --update-baselines` first; `node screenshot_tests.mjs` after |
| `resource_lifecycle/` | 5 | standalone stress page: 10k buffer churn, 2k textures, 5k bind groups, 500 pipelines, async map+destroy, mixed churn | `node run_tests.mjs` (Playwright) |
| `benchmark/` | 52 | 10 Godot benchmark scenes (sprites, PBR, instances, particles, animated, post-fx, shadows, batching ×2), `benchmark_profiler.gd` autoload, `run_benchmark.sh` (native/WebGL/WebGPU), and 7 three.js comparison scenes (`threejs/`, npm `three`) | `./benchmark/run_benchmark.sh webgpu [scene]` |
| root | 5 | `README.md`, `TASKS.md`, `local_ci.sh` (stage orchestrator), `profile_startup.mjs` (GPUDevice instrumentation profiler for an exported platformer), `.gitignore` | `./local_ci.sh [--quick] [--no-rebuild] [--no-safari]` |

Dependencies: Node.js 20+, Playwright (`package.json` in each harness dir; `npm install playwright
&& npx playwright install chromium firefox`) for every browser test, `glslangValidator` for
recompiling fixtures, and `tint_convert_cli` (built from this tree by the `webgpu=yes` build via
`drivers/webgpu/tint_cli/build.sh` → `bin/tint_convert_cli`; cache `GRIT_TINT_CLI_CACHE` or
`~/.cache/godot-performance-patches/tint-cli`) for the offline validation suites.

Measured on the pinned tree, 2026-12-05, with a `/tmp` shim restoring the layout the harnesses expect (preprocessing used an older CLI from the build tree; see §8):

| suite | result |
|---|---|
| `driver_unit_tests/run_tests.mjs` / `shader_corpus/run_tests.mjs` (with `tint_convert_cli`) | **327 passed, 0 failed, 0 skipped** / **13 passed, 0 failed** (13 fixtures) |
| `wgsl_cache/test_wgsl_cache.mjs` | **20 passed, 0 failed** |
| `wgsl_cache/test_wgsl_precompile.py` | **128 passed, 0 failed** |
| `preprocessing_tests/run_tests.mjs` (older CLI) | 191 passed, 7 failed, 1 skipped of 199 checks — the 7 failures are the spec-constant override-preservation checks added with the WGSL-override writer; a `tint_convert_cli` built from this tree is required |

The numbers printed in the shipped `webgpu/tests/README.md`, `TASKS.md` and `local_ci.sh`
(305 driver / 191 preprocessing / 18 scenes / Godot 4.6) are the upstream snapshot and are stale in
this tree.

## 4. Documentation and notes in the layer

### 4.1 Engine-tree `docs/` — the shipped CFFI documentation site

These 14 paths are a **new directory inside the engine tree** (upstream Godot's API reference lives in
`doc/`, singular; `docs/` did not exist). It is a small GitHub Pages/Jekyll site for the CFFI module
implemented in [`0002-modules-cffi`](../0002-modules-cffi/README.md). `_config.yml` uses
`jekyll-theme-midnight` plus
`jekyll-optional-front-matter`/`jekyll-relative-links`, so pages need no front matter and inter-page
links are rewritten on publish.

| file | purpose |
|---|---|
| `docs/_config.yml` | Jekyll site config (title "CFFI", midnight theme, relative-link plugins). Its description is version-agnostic |
| `docs/index.md` | landing page: what CFFI is, quick start (`CFFI.open`, `get_function`, `invokev`), table of pages |
| `docs/cffi.md` | the `CFFI` singleton API: `open`, `find_type`, `define_struct`, `create_function`, pointer/string/memory helpers, null-terminated buffers |
| `docs/type-strings.md` | type-string grammar: base names, pointers/arrays, `const`, struct dictionaries, variadic markers |
| `docs/types.md` | `CFFIType`: size/alignment, `alloc`, `alloc_array`, struct construction |
| `docs/pointer.md` | `CFFIPointer`: read/write values, arithmetic, field access, strings, duplicated arrays |
| `docs/span.md` | `CFFISpan`: bounded views, subspan, `to_*_array` conversions, owned arrays |
| `docs/library-handle.md` | `CFFILibraryHandle`: `get_function`, `get_global` |
| `docs/function.md` | `CFFIFunction.invokev` and return-value conversion rules |
| `docs/callable-function.md` | `CFFICallableFunction`: passing a GDScript `Callable` to C, `set_callable` |
| `docs/stream-peer.md` | `StreamPeerCFFIPointer`: Godot binary readers/writers over C memory |
| `docs/examples.md` | worked examples (libc strings, math, structs, array allocation, memory helpers, callbacks, pointers to Godot data), all run on a macOS Fast build |
| `docs/webgpu_grit_export.png` | a Grit `HTML5 Fast` export screenshot (960×540) — evidence image, not referenced from the pages |

Deployment: push and enable GitHub Pages from the engine tree's `docs/`; nothing in the build depends on it.

### 4.2 WebGPU driver docs, notes and provenance

| path | what it is | status |
|---|---|---|
| `webgpu/DRIVER_README.md` | design document for `RenderingDeviceDriverWebGPU` / `RenderingContextDriverWebGPU`: architecture diagram, file/line table, push-constant ring emulation, subpass flattening, Tint translation, buffer/BGL workarounds, known limits (4 bind groups, no 3-component formats, no multi-draw-indirect, async readback), build instructions, browser matrix | written for the 4.6/4.6.2 port: says the Mobile renderer is auto-selected; this fork's web backend is **Forward+ only**, and build flags below are the upstream ones, not `grit_build.py`'s |
| `webgpu/UPSTREAM_README.md` | the `dwalter/godotwebgpu` project README kept as provenance: history, milestones, benchmark/marketing numbers, FAQ pointers | links to `webgpu_site/…`, `GODOT_README.md` (exists at tree root) and images that are not all in this tree; historical |
| `webgpu/notes/` (30 files) | engineering notebook from the port: design/research (`DESIGN`, `RESEARCH`, `IMPLEMENTATION`, `INITIAL_PLAN`, `TASKS`, `PR_DESCRIPTION`), IPC/command-stream work (`COMMAND_BUFFERING_WASM_TO_JS`, `COMMAND_STREAM_RECORDER_PERF_OPTIM`, `IPC_OPTIMIZATION_SUMMARY`), perf analyses (`perf_optimization_may3_2026`, `native_vs_web_benchmarks`, `benchmark_vs_threejs`, `STARTUP_PROFILING`, `SLOW_WINDOW_OR_TEXTURE_CREATION`, `finish_async_shader_comp`, `batched_images_to_vram`, `BUFFER_UNMAP_32MB_FLUSH_ROOT_CAUSE`, `push_constant_ring_buffer`), backend history (`naga_to_tint*`, `precompile_*`, `remove_rust`, `ASYNC_WEBGPU` — an abandoned experiment), build/fix logs (`BUILD_BLOCKERS`, `FIX_*`), and manual benchmark notes | reference only; mixed dates and some abandoned plans |
| `webgpu/notes/review_v3/` (15 files) | production-readiness review: 8 topic reviews (`01_driver_core` … `08_architecture`), 5 synthesis documents (`FINAL_1_ARCHITECTURE_AND_DESIGN`, `FINAL_2_TECHNICAL_REFERENCE`, `FINAL_3_PERFORMANCE_AND_OPTIMIZATION`, `FINAL_4_CORRECTNESS_AND_COMPATIBILITY`, `FINAL_5_LAUNCH_TODO`), `FINAL_FAQ`, `PLAN` | review snapshot |
| `webgpu/notes/stubs/` (9 files) | skeleton/API-mapping versions of the driver files (`rendering_device_driver_webgpu.*`, context driver, shader container, `webgpu_objects.h`, `pixel_formats_webgpu.h`, an `SCsub`) from the early port | **not compiled** (outside `drivers/`); design reference only — never add this directory to a build |
| `webgpu/site/` (5 files) | public-facing docs set (architecture, technical reference, performance, correctness, FAQ); near-copies of the `review_v3/FINAL_*` documents, staged for a published site | historical; describes the 4.6 Forward-Mobile port |

## 5. File map (252 paths)

Authoritative list: [`0007-tools-fixtures-docs.layer`](0007-tools-fixtures-docs.layer). Group counts:
`webgpu/` 198 (tests 137, notes 54, site 5, 2 readmes), `test_project/` 16, `tools/` 14, `docs/` 14,
`tests/` 8, root files 2 (`.gitignore`, `.gitattributes`).

**`tools/` — engine build/export tooling (14)**

| path | one-liner |
|---|---|
| `tools/grit_build.py` | the one build helper: editor + native/HTML5 per-project templates, profile trees, version hash, encryption-key wiring |
| `tools/build-editor.sh` / `.cmd` | find tree + toolchain, build the editor, stage on macOS (`.cmd`: fixed Windows SCons flags) |
| `tools/build.sh` | plain three-target SCons loop (`PLATFORM`, `JOBS`), not the toolchain path |
| `tools/stage_editor.sh` | copy/sign/verify the editor into `out/editor-staging/Godot_4.8_unofficial.app` |
| `tools/grit_stage_editor.sh` | staged-copy build verification (class count) before feature tests |
| `tools/export_webgpu_grit.sh` | export `test_project` through `HTML5 Fast`, with renderer checks |
| `tools/smoke_webgpu.js` | headless-Chrome smoke test of a served export (FPS, GPU errors) |
| `tools/toolchain/download_toolchain.sh` / `.cmd` | provision a complete toolchain bundle (pinned downloads) |
| `tools/toolchain/fetch_linux_toolchain.sh` | add Python/SCons/engine copy/toolchain.json to a Linux bundle |
| `tools/toolchain/make_linux_gcc.sh` | build the jammy GCC 11 + glibc 2.35 sysroot bundle |
| `tools/toolchain/linux_gcc_packages.txt` | pinned Linux package URLs + SHA-256 |
| `tools/toolchain/make_bundle_zip.py` | deterministic toolchain zip |

**`tests/` — engine unit suites (8)**

| path | one-liner |
|---|---|
| `tests/SCsub` | add `#modules` to the test include path so Grit headers resolve |
| `tests/core/io/test_file_access_encrypted.cpp` | V2 PCK encryption format/auth/parallel-window suite |
| `tests/core/crypto/test_ghash.cpp` | GHASH/GMAC known answers, hardware vs table path |
| `tests/core/io/test_fae_bench.cpp` | encryption-reader benchmark (`GRIT_FAE_BENCH*`) |
| `tests/editor/test_editor_export_preset_key.cpp` | repeated-export key-resolution regression |
| `tests/core/io/test_logger.cpp`, `test_tcp_server.cpp`, `tests/core/os/test_secure_memory.cpp` | de-flaked logger/TCP suites and the new SecureMemory cases |

**`test_project/` — live smoke/export project (16)**

| path | one-liner |
|---|---|
| `test_project/project.godot` | Forward+ 960×540 test project |
| `test_project/export_presets.cfg` | `HTML5 Fast` preset with Grit options (encryption off by default) |
| `test_project/main.gd` (+`.uid`) | 3D/2D demo scene, prints `WEBGPU_TEST_READY`, exposes FPS/draws JS hooks |
| `test_project/main.tscn` | main scene |
| `test_project/shaders/canvas_shadow.gdshader` (+`.uid`) | canvas shadow demo shader |
| `test_project/shaders/depth_scan.gdshader` (+`.uid`) | depth-scan panel shader |
| `test_project/.godot/` (7 files) | tracked editor/export caches and metadata: filesystem cache, project metadata, folding files, export `file_cache`, script class cache, stale `index.png` import checksum |

**`docs/` — shipped CFFI docs site (14)**: see the table in §4.1 (11 pages, `_config.yml`,
2 PNG assets).

**`webgpu/` — driver docs, notes, suite (198)**: see §4.2 and §3.4; the largest subtree is
`webgpu/tests/` (benchmark 52, shader_corpus 33, driver_unit_tests 15, test_project 8,
scene_smoketest 7, screenshot_comparison 6, resource_lifecycle 5, wgsl_cache 5,
preprocessing_tests 1, root files 5).

**root files (2)**: `.gitignore` additions (build output, per-project `bin/`/`out/`/`*.app`/
`test_project/build-fast/`, `test_project/exports/`, `test_project/.godot/grit/`, handoff notes,
test `HOME`); `.gitattributes` gains `*.cmd eol=crlf` so the Windows batch files in this layer
check out with CRLF line endings.

## 6. Changing or regenerating this layer

1. **Edit an applied tree**, not the bundle. Work in `/tmp` (the root README uses
   `/tmp/godot48-patched`): apply the stack, edit the engine-tree file, rebuild.
2. **New paths must be added to the `.layer`** — keep it sorted, engine-root-relative, one path per
   line; the layer union must cover every changed file (0 uncovered). `tools/make-patches.sh`
   regenerates a layer as `git diff --binary <pinned commit> -- <listed paths>`; untracked files are
   marked intent-to-add first (`git add -N -f`, which also covers ignored paths such as the
   `test_project/.godot` cache) — unlisted files silently disappear from the patch.
3. **Regenerate and round-trip** from the repo root:
   ```sh
   ./tools/make-patches.sh /tmp/godot48-patched         # rewrites patches/*/*.patch
   /tmp/fg-verify/roundtrip.sh --from-scratch       # external harness: expects byte-identical patches
   ```
4. **Rebuild what the change affects**: the editor via `tools/build-editor.sh`; templates are rebuilt
   per export (warm profile trees relink; an encrypted export always rebuilds to regenerate the key
   file). Unit-suite changes need the `tests=yes` scratch build of §3.1.
5. **Keep the build discipline** (from the [root README](../../README.md)):
   - build trees live **outside Dropbox** (`/tmp`); only the staged app goes to `out/editor-staging/`
     (`out/` is gitignored);
   - serialise heavy work on the shared lock (`/tmp/fg-verify/bin/flock` shim on macOS):
     `( /tmp/fg-verify/bin/flock -w 7200 9; <build-or-export> ) 9>/tmp/godot-performance-patches-build.lock`;
   - **delete the Grit profile tree** when the engine or Tint changes —
     `out/grit-profiles/<hash>-<platform>-<arch>-<target>` is keyed by profile + engine id + user key,
     not by source (a Tint patch change regenerates `drivers/webgpu/wgsl_precompiled.gen.h` through
     its SCons dependencies);
   - **never run two exports concurrently**, and keep the toolchain's engine copy
     (`<toolchain>/engine/source`) current: Grit web exports compile from it, so rsync the pristine
     stack there inside the lock; remember the threads/`nothreads` staging gotcha on variant switches.

## 7. Verification

### 7.1 Export-level PCK checks (historical recipe)

Recorded 2026-12-03 for the **V2 authenticated streaming format** on a 256 MiB-asset project (HTML5
Fast `threads=no` and macOS Fast presets). Treat the sizes/timings as evidence from that build, not
current state; the invariants are what to re-check. Implementation and format belong to
[`0005-engine-renderer-patches`](../0005-engine-renderer-patches/README.md); the recipe belongs here.

```sh
# encrypted export (preset: Encryption on, 64-hex key, encrypt_directory on)
~/Applications/Godot_4.8_unofficial.app/Contents/MacOS/Godot --headless \
  --path /path/to/project --export-release "HTML5 Fast" /tmp/enc/index.html

python3 - <<'PY'
d = open('/tmp/enc/index.pck', 'rb').read()
print(d.count(b'GDE2GMAC'))                       # expect > 0
PY
strings -a /tmp/enc/index.pck | grep -c 'res://'  # expect 0

python3 - <<'PY'
key = bytes.fromhex(open('/path/to/project/.godot/grit/generated/script_pack_key.txt').read().strip())
for name in ('/tmp/enc/index.wasm', '/tmp/enc/index.pck'):
    print(name, open(name, 'rb').read().count(key))   # expect 0 0
PY
# boot: serve with COOP/COEP, drive headless Chrome, expect
#   Godot Engine v4.8.stable.custom_build [<stack hash>] and 0 errors; then export the same preset
#   again without restarting the editor — the second pack must boot too (fresh pack key)
```

Recorded results: native macOS Fast pck `268,581,404 B`, **9 `GDE2GMAC` bodies, 0 `res://` strings,
0 pack-key occurrences** in template and pack; boot `BIG-PART open_us=140 read64k_us=537`,
`BIG-FULL open_us=23 read_us=373706` (≈685 MiB/s via the native worker pool), seeked 4,194,309 B in
7,315 µs. Web (`threads=no`) pck `268,581,404 B`, `index.wasm` `50,614,585 B`, same checks,
`WebGPU 1.0 - Forward+`, `BIG-PART open_us=65 read64k_us=615`, `BIG-FULL open_us=20 read_us=2301435`
(≈111 MiB/s synchronous), seeked read 35,560 µs, 0 errors. The `threads=yes` parallel-decode work
(2026-12-05) measured Play→level 3.87 s → 2.94 s warm; current-build numbers are in
`out/editor-staging/Godot_4.8_BUILD.txt` (build-machine state, outside `patches/`).

Steps **not** re-run at export level then: the second-export-in-one-session check (covered by the
`EditorExportPreset` unit test) and the export-level byte-tamper check (covered by the unit suites).
The unencrypted-export byte-identity comparison is the cheapest plain-path regression. To re-run
today: current staged editor, same preset settings, check the four invariants above (≥1 `GDE2GMAC`,
0 `res://`, 0 key occurrences, clean boot) — do not compare sizes/timings to a historical build.

### 7.2 Expected pass counts

| check | expected |
|---|---|
| `--test --test-case="*FileAccessEncrypted*,*GHASH*,*EditorExportPreset*"` (historical 2026-12-03) | 13 cases / 492 assertions: FileAccessEncrypted 8/154, GHASH 4/330, EditorExportPreset 1/8; negative-path ERROR lines expected |
| `GRIT_FAE_BENCH` reader bench (historical) | 256 MiB: 0.263–0.286 s @8 tasks vs 1.363–1.382 s @1 task |
| `driver_unit_tests` / `shader_corpus` / `wgsl_cache` (measured 2026-12-05) | 327 / 13 / 20 JS tests and 128 Python tests passed, 0 failed |

### 7.3 Other useful commands

```sh
# web smoke of the live test project (after a release export)
./tools/export_webgpu_grit.sh release
(cd test_project/build-fast && python3 -m http.server 8125 --bind 127.0.0.1) &
NODE_PATH=/tmp/node-test/node_modules node tools/smoke_webgpu.js   # RESULT: PASS, fps >= 50

# editor sanity (the staged binary should name the stack commit)
out/editor-staging/Godot_4.8_unofficial.app/Contents/MacOS/Godot --version
```

## 8. Limits and gotchas

- **A `tests=yes` build is a different build signature.** It shares the binary name
  (`bin/godot.macos.editor.arm64`) but every object differs; use a scratch worktree and never stage or
  ship it as the release editor. `build.sh` also produces a different signature (no toolchain/stack
  flags), which is why `build-editor.sh` is the supported path.
- **The benchmark provider is plain AES**, not the white-box table network, so the bench numbers
  measure `FileAccessEncrypted` plumbing/parallelism — not shipped-template decode throughput.
- **`test_project/.godot/` is tracked on purpose** (editor state part of the fixture) even though the
  root `.gitignore` ignores parts of it; regenerate with `git add -N -f` (what `make-patches.sh` does)
  and keep the stale `index.png` import checksum rather than "cleaning" it.
- **The inherited `webgpu/tests/` suite is not a drop-in for this repo.** Its harnesses compute
  `REPO_ROOT` two levels up (now `webgpu/`, was the repo root) and look for `bin/tint_convert_cli`
  and `webgpu_tests/shader_corpus/fixtures`; presets are the stock `Web`/`WebGPU` this fork does not
  offer (only `HTML5 Fast`); `scene_smoketest/scenes.json` points at an external
  `godot-demo-projects` checkout and `editor_bin="../../bin/…"` resolves under `webgpu/`. The
  measured counts above used a `/tmp` symlink shim restoring the old layout; for the fork's own smoke
  use `tools/export_webgpu_grit.sh` + `tools/smoke_webgpu.js`, and for the suite patch the constants
  or run it from a tree laid out as `webgpu_tests/` at the root.
- **Node/browser requirements**: Node 20+, Playwright (chromium + firefox, Safari via AppleScript),
  Chrome for Testing + `playwright-core` for `tools/smoke_webgpu.js`; WebGPU needs
  `--enable-unsafe-webgpu`, threaded builds need COOP/COEP, and screenshot baselines are **not**
  committed (only `screenshots/.gitignore`), so the first run needs `--update-baselines`.
- **No `SCONS_CACHE` env** is read by the helper; object caching is `cache_path` from
  `build_env.json`/toolchain. `GRIT_PROFILE_WORKDIR`, `GRIT_WEB_MAX_MEMORY`, `GRIT_JOBS`,
  `GRIT_ENGINE`, `GRIT_TOOLCHAIN`, `GRIT_TINT_CLI_CACHE`, `PATCH_STACK_HASH` are the helper's knobs
  (plus wrapper-only `GRIT_SRC`, `PATCH_STACK_TOOLCHAIN`, `STAGE_EDITOR`, `STAGE_DIR`,
  `GRIT_EDITOR_STAGE`, `GRIT_EDITOR_APP_NAME`, `PLATFORM`/`JOBS` for `build.sh`; `GRIT_TEMPLATES_SRC`
  is accepted but unused because templates are per project). `GRIT_WB_KEYSTREAM`, `GRIT_LTO` and
  `GRIT_OPTIMIZE` are *capability markers* the editor greps for in the helper source, not env vars.
- **Generated files are not in the layer**: `wgsl_precompiled.gen.h`, `*.gen.h/cpp`, profile trees,
  `bin/tint_convert_cli`, export/template artifacts. The only binaries in the patch are the two
  documentation PNGs and the 13 committed `.spv` fixtures.
- **Templates and stale toolchains**: an older toolchain's `grit_build.py` is refused for white-box
  encryption (the editor greps `SCRIPT_AES256_ENCRYPTION_KEY`/`GRIT_WB_KEYSTREAM`), and a template
  only decodes the pack it was built for — re-export both together, do not mix build tools.
- **Stale documentation is expected in this layer**: `webgpu/notes` and the review/site documents mix
  dates (2026-03…2026-05 notes, with a 2026-11-29 update); `webgpu/UPSTREAM_README.md` links to
  renamed/absent files; `webgpu/tests/README.md` speaks of Godot 4.6/`dlink_enabled` shared templates
  and 18 scenes (config has 19). None of it affects the build.
- **Staged app naming / staging contract**: `stage_editor.sh` stages `Godot_4.8_unofficial.app` (older
  build-machine docs mention the renamed `Godot_4.8_unofficial.app` — use what the script prints).
  `grit_stage_editor.sh` documents a `run.sh`/`home/`/`VERIFIED` staging layout it does not create;
  it stages the app, ad-hoc signs it, and verifies the class count (~1078).

## 9. Related layers

- [`0001-modules-grit`](../0001-modules-grit/README.md) — the Grit module and export plugin; its
  `_build_template`/`_generate_and_build` write `build_env.json`, the key files and `stack_version.txt` and
  spawn `tools/grit_build.py`; it also owns `GRIT_DISABLE` handling.
- [`0003-web-html5-fast-export`](../0003-web-html5-fast-export/README.md) — the `HTML5 Fast` platform
  that consumes `web_fast.zip` and resolves the per-project template.
- [`0004-webgpu-driver`](../0004-webgpu-driver/README.md) — the WebGPU driver that `webgpu/notes/`,
  `webgpu/site/` and the inherited test suite document and exercise.
- [`0005-engine-renderer-patches`](../0005-engine-renderer-patches/README.md) — the white-box PCK
  encryption implementation (V2 writer/reader, GHASH/GMAC, key generation) that the suites, benchmark
  and export recipe here verify.
- [Root README](../../README.md) — repo layout, `tools/apply.sh` / `tools/make-patches.sh`,
  stack-wide state, build/export discipline and verification.
