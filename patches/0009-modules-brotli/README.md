# 0009-modules-brotli — optional Brotli compression (encoder) for the GDScript API

| field | value |
|---|---|
| Layer paths | `patches/0009-modules-brotli/` — `0009-modules-brotli.patch`, `0009-modules-brotli.layer`, this README |
| Files covered | **102 engine-tree paths** — 97 added (`modules/brotli_enc/`: module code, tests, vendored Brotli encoder) and 5 modified (`core/io/compression.{h,cpp}`, `doc/classes/FileAccess.xml`, `editor/settings/editor_build_profile.{h,cpp}` — the last two moved here from `0008`); authoritative list [`0009-modules-brotli.layer`](0009-modules-brotli.layer) |
| Order | **9 of 10**, applied after [`../0008-webrtc-native/README.md`](../0008-webrtc-native/README.md), before [`../0099-misc/README.md`](../0099-misc/README.md) |
| Upstream base | Godot 4.8-stable (`6b1d9928daae3867beddb1110a99468b4b09cf34`), pinned in [`../upstream.lock`](../upstream.lock) |
| Size / shape | ~1.9 MiB patch (1,949,767 B): 23 encoder `.c` files + 65 encoder/common/include headers + the module glue, plus ~60 lines of core/profile edits |
| Related layers | `0001` (Grit export plugin: per-project template builds consume the build profile), `0003`/`0004` (HTML5 Fast and its WebGPU-only wasm template), `0005` (engine `SConstruct`/`core/SCsub` — untouched, which is why the encoder ships as a module), `0007` (`grit_build.py` native/web export flags, build tooling), `0008` (module + build-profile precedent and the files that carry the profile entries), `0099` (version identity) |

## 1. Purpose

Godot 4 documents and exports `FileAccess.COMPRESSION_BROTLI` (`PackedByteArray.compress()`/
`decompress()`, `FileAccess.open_compressed()`), and core has shipped the Brotli **decoder** since
4.x (`thirdparty/brotli`: `common/` + `dec/`, `BROTLI_ENABLED`, used by WOFF2 fonts and the brotli
file reader). The **encoder was never implemented**: `Compression::compress(MODE_BROTLI)` and
`Compression::get_max_compressed_buffer_size(MODE_BROTLI)` hard-error with *"Only brotli
decompression is supported."* and `thirdparty/brotli` does not even vendor `enc/`. Compression is
therefore the only documented GDScript compression mode that cannot compress.

This layer closes that gap so Brotli behaves exactly like the built-in gzip/zstd/fastlz modes:

```gdscript
var raw := "hello hello hello".to_utf8_buffer()
var packed := raw.compress(FileAccess.COMPRESSION_BROTLI)
var restored := packed.decompress(raw.size(), FileAccess.COMPRESSION_BROTLI)

var f := FileAccess.open_compressed("user://save.dat", FileAccess.WRITE, FileAccess.COMPRESSION_BROTLI)
f.store_buffer(raw)
# ... and reading it back with the same mode
```

No new class, method, property or setting is added — the existing API simply stops returning an
error. Decompression keeps working when the encoder is excluded from a build, because the decoder
stays in core.

Two constraints drove the shape of the layer:

1. **Optional per export.** Brotli's encoder is a large amount of C (23 translation units); adding
   it to core would tax every build forever. It ships as a module (`module_brotli_enc_enabled`,
   default on) and is exposed in the editor's **Engine Compilation Configuration Profile** as
   **"Brotli Compression"**, so a per-project Fast template can be built without it — the same
   mechanism as the layer-0008 "WebRTC" entry.
2. **Both native and web.** The encoder is portable C compiled by the same SCons build for every
   platform, including the Emscripten wasm template. No extra JS, flags or platform code.

## 2. What the layer adds

### 2.1 The module (`modules/brotli_enc/`)

| file | role |
|---|---|
| `config.py` | `is_enabled()` default on; `can_build()` requires `brotli=yes` **and** `builtin_brotli=yes` — the encoder links against the `common/` objects core compiles for the decoder |
| `SCsub` | compiles `thirdparty/brotli/enc/*.c` (warnings disabled) and the two C++ files into `libmodule_brotli_enc`; adds the vendored `include/` to `CPPPATH`, defines `BROTLI_ENCODER_ENABLED` |
| `brotli_encoder.{h,cpp}` | the two backend functions: `BrotliEncoderCompress(BROTLI_DEFAULT_QUALITY, BROTLI_DEFAULT_WINDOW, BROTLI_MODE_GENERIC, …)` and `BrotliEncoderMaxCompressedSize(…)` |
| `register_types.{h,cpp}` | at `MODULE_INITIALIZATION_LEVEL_SCENE` registers the backend with core; unregisters on deinit |
| `tests/test_brotli_enc.h` | doctest suite (built with `tests=yes`): roundtrips, bound, `FileAccess` write/read |
| `README.md` | module-level documentation (pin, build option, limits) |
| `thirdparty/brotli/` | vendored encoder sources + licence (see §5) |

### 2.2 Core hook (`core/io/compression.{h,cpp}`)

`Compression` gains two function-pointer slots and a setter:

```cpp
typedef int64_t (*BrotliCompressFunc)(uint8_t *, const uint8_t *, int64_t);
typedef int64_t (*BrotliMaxCompressedSizeFunc)(int64_t);
static inline BrotliCompressFunc brotli_compress_func = nullptr;
static inline BrotliMaxCompressedSizeFunc brotli_max_compressed_size_func = nullptr;
static void set_brotli_encoder(BrotliCompressFunc, BrotliMaxCompressedSizeFunc);
```

The `MODE_BROTLI` branches of `compress()` and `get_max_compressed_buffer_size()` call through
them and otherwise fail with
`Godot was compiled without brotli compression support. Enable the "Brotli Compression" build option for this export.`
This keeps core free of any `enc/` dependency (core is built before modules and must compile with
the module absent), and makes an excluded encoder a graceful runtime error — the same shape as
`brotli=no` builds' decompression error. `decompress()` and `decompress_dynamic()` are untouched:
their `#ifdef BROTLI_ENABLED` decoder paths already exist.

### 2.3 Build-profile "Brotli Compression" entry (`editor/settings/editor_build_profile.{h,cpp}`)

`BUILD_OPTION_BROTLI_COMPRESSION` is appended before `BUILD_OPTION_MAX` and added to all seven
parallel arrays:

| array | value |
|---|---|
| `build_option_identifiers` | `module_brotli_enc_enabled` |
| `build_option_disabled_by_default` | `false` (enabled) |
| `build_option_disable_values` | `false` (SCons value written when disabled) |
| `build_option_explicit_use` | `false` |
| `build_option_category` | `BUILD_OPTION_CATEGORY_GENERAL` |
| `build_option_names` | `TTRC("Brotli Compression")` |
| `build_option_descriptions` | explains encoder-only/decoder-always, native + HTML5 |

Turning it off writes `"module_brotli_enc_enabled": false` into the profile's
`disabled_build_options`; `SConstruct` applies that to the environment at line ~672, *before* the
module list is built, so the module and its sources disappear from that template. No dependency
entries and no `build_option_classes` entry are needed: the API lives on `PackedByteArray`/
`FileAccess` methods, not on removable classes.

**Ownership move.** `editor/settings/editor_build_profile.{h,cpp}` were owned by layer `0008`
(after moving there from `0005`). This layer now owns them because the option table is shared, so
the "WebRTC" rows and the "Brotli Compression" rows both live in this layer's diff; `0008`'s
README/header records the move and its layer no longer lists the two files (its patch shrinks to
289 paths).

**Auto-detect ("Detect from project").** Brotli's API is a constant on an always-present class
(`FileAccess.COMPRESSION_BROTLI`), so there is no removable class for the detector to find and the
option would otherwise stay enabled forever. The build-profile data therefore gains
`build_option_usage_tokens` (option → tokens) and the detector records `module_brotli_enc_enabled`
as a per-file build dependency when a project text resource (`.gd`, `.tscn`, `.tres`, `.cs`)
contains `COMPRESSION_BROTLI` or `CompressionMode.Brotli`; the option is listed in
`build_option_explicit_use`, so "Detect from project" disables it when nothing matched. Because the
per-file cache predates the scan, it now carries a version prefix (`DETECT_CACHE_VERSION = 2`): an
unversioned cache is rescanned instead of trusted. A project that passes the mode as a literal
integer (`compress(4)`) or derives it at runtime cannot be detected and must uncheck the option by
hand.

### 2.4 Class-reference update (`doc/classes/FileAccess.xml`)

`COMPRESSION_BROTLI` no longer says "(only decompression is supported)"; it documents that
decompression is always available and compression needs a build with the Brotli Compression
module (on by default, can be disabled per export).

## 3. Behaviour

| operation | before this layer | after |
|---|---|---|
| `PackedByteArray.compress(COMPRESSION_BROTLI)` | `ERROR: Only brotli decompression is supported.` → empty array | Brotli stream, buffer from `BrotliEncoderMaxCompressedSize` |
| `PackedByteArray.decompress(size, COMPRESSION_BROTLI)` | worked | unchanged |
| `PackedByteArray.decompress_dynamic(-1, COMPRESSION_BROTLI)` | worked (core streaming decoder) | unchanged |
| `FileAccess.open_compressed(..., WRITE, COMPRESSION_BROTLI)` | `ERROR: Only brotli decompression is supported.` on close | compressed Godot file, readable back with the same mode |
| `PackedByteArray.compress()` on empty input | returns empty (core skips the encoder) | unchanged |
| build with module disabled | as "before" | same error, but text now names the build option |

Encoder settings match Brotli's own defaults and need no knobs: quality 11 (maximum),
window 22, `BROTLI_MODE_GENERIC`. That is deliberately CPU-heavy and appropriate for offline
asset compression; there is no per-call quality argument because the other modes have none either.

## 4. Build configuration and optional export

- Module option: `module_brotli_enc_enabled` (default `yes`). `can_build()` skips the module for
  `brotli=no` / `builtin_brotli=no` builds, where the `common/` symbols it links against do not
  exist; Brotli compression then reports the "compiled without" error like decompression does.
- Build profile: "Brotli Compression" entry (identifier `module_brotli_enc_enabled`, General
  category, enabled by default). It is a per-export switch for Fast templates: the Grit export
  plugin copies the preset's `grit/export/build_profile` JSON next to the generated sources and
  passes it to `tools/grit_build.py` (argument 6), which hands it to SCons as `build_profile=`;
  `SConstruct` applies `disabled_build_options` before modules are built.
- Platforms: **native (macOS/Linux/Windows) and web** — `config.py` has no platform filter, and the
  encoder is plain C. The wasm template compiles the identical translation units through
  Emscripten. Android/iOS/visionOS builds are not exercised by Fast exports, but nothing in the
  module is platform-specific.
- Size cost, measured on this stack's `production=yes` editor (both columns built after the
  detection changes in §6.8 and the macOS progress guard in `0099`) and an earlier HTML5 Fast export
  of a one-script test project (see §6):

| artifact | module enabled | module disabled | delta |
|---|---|---|---|
| macOS editor binary | 109,625,016 B | 108,997,288 B | +627,728 B (+0.58 %) |
| HTML5 `index.wasm` | 50,667,101 B | 50,067,637 B | +599,464 B (+1.20 %) |
| per-project web template `exports/web_fast.zip` | 14,343,462 B | 14,081,784 B | +261,678 B |
| macOS Fast template `exports/macos_fast.zip` | 45,937,159 B | 45,264,545 B | +672,614 B |
| exported macOS app binary (`Game.app/Contents/MacOS/…`) | 57,491,280 B | 56,780,912 B | +710,368 B |

The wasm delta is the reason the profile entry exists: a web game that never calls
`compress(COMPRESSION_BROTLI)` can strip ~586 KiB of uncompressed wasm (~256 KiB of compressed
template download) with one checkbox, and the same module flag also removes the encoder from
native Fast templates.

## 5. Vendored code

| | |
|---|---|
| Upstream | <https://github.com/google/brotli> (MIT) |
| Pin | **1.2.1**, commit `db24a98aed38a16de78cc05ca15cdd8dc2a0d92d` (2026) — identical to the decoder pin already in `thirdparty/README.md`, so the engine has one Brotli version |
| Licence | MIT; `modules/brotli_enc/thirdparty/brotli/LICENSE` is the upstream text |
| Vendored | `c/enc/*` (23 `.c`, 51 `.h`), `c/common/*.h` (9 headers), `c/include/brotli/*.h` (5), `LICENSE` — 89 files |
| Not vendored | `common/*.c` (core already compiles them for the decoder; duplicating the `.c` in a second archive would collide at link time), everything outside `c/`, test corpora, CMake/tools |

**Why the C reference implementation and not a "C++ MIT library".** Brotli has exactly one
production implementation: Google's, which is MIT-licensed and exposes an `extern "C"` C API that
is used from C++ (the module is C++ and calls `BrotliEncoderCompress` directly). The C++ projects
on GitHub are wrappers around those very sources — e.g. [`brotli-hpp`](https://github.com/newyaroslav/brotli-hpp)
(MIT, header-only C++ wrapper) and [`bagder/libbrotli`](https://github.com/bagder/libbrotli)
(autotools build scripts) both depend on google/brotli. Vendoring a wrapper would add a second
project and still compile the same C encoder, with the extra risk of a second Brotli pin drifting
from the decoder's. Keeping the encoder at the decoder's exact commit is the smallest, safest
choice: one implementation, one format version, and encoder output that is byte-identical to
upstream built with the same parameters (§6).

## 6. Verification / evidence

All commands below were run in this stack's applied tree (`/tmp/godot48-patched`) with the Fast
toolchain; machine-local paths are illustrative.

### 6.1 Editor build and module wiring

```sh
cd /tmp/godot48-patched && ./tools/build-editor.sh        # production=yes lto=none, as always
# build log: "Compiling modules/brotli_enc/thirdparty/brotli/enc/*.c ..." (23 TUs)
#            "Linking Static Library bin/obj/modules/libmodule_brotli_enc..."
# editor version line must be unchanged apart from the stack identity
```
`modules/modules_enabled.gen.h` contains `#define MODULE_BROTLI_ENC_ENABLED`. Editor binary grew
108,997,272 → 109,625,016 B (+627,744 B) versus the same tree without the module.

### 6.2 Native GDScript API (staged editor, `--headless --script`)

Script: 1-byte, 24,000-byte repetitive, 1 MiB pseudo-random payloads; `compress` →
`decompress(size)` and → `decompress_dynamic(-1)`; `FileAccess.open_compressed` write→read;
gzip as a control.

```
PASS 1-byte roundtrip raw=1 comp=5
PASS repetitive roundtrip raw=24000 comp=35
PASS repetitive decompress_dynamic dyn=24000
PASS repetitive compresses 24000 -> 35
PASS 1MiB random roundtrip raw=1048576 comp=1048581
PASS 1MiB random decompress_dynamic dyn=1048576
PASS gzip roundtrip gz=111
PASS open_compressed write / read / FileAccess brotli roundtrip 1048576 bytes
RESULT: PASS   (elapsed_ms=1128)
```

### 6.3 Independent format check against upstream 1.2.1

A 1 MiB `.br` produced by the module was decoded with an independently compiled upstream decoder
(`clang` over `c/common/*.c` + `c/dec/*.c` from the pinned tarball) — identical to the source.
Upstream `BrotliEncoderCompress` compiled from the same commit with the same parameters produced a
**byte-identical** file (`cmp` clean), confirming the module's parameters/version wiring:
`1,048,576 B → 1,048,581 B`, output identical to the Godot-produced stream.

### 6.4 HTML5 Fast export, runtime (module enabled)

```
# export (per-project template is built by Grit: web_fast.zip, marker "grit")
Godot --headless --path /tmp/brotli-web --export-release "HTML5 Fast" /tmp/brotli-web/build/index.html
# -> exports/web_fast.zip 14,343,462 B (sha256 45199a53…d21762c), build/index.wasm 50,667,101 B
```
The exported page from stack `9a254c630a6` was served locally and driven in headless Chrome 158 via the DevTools protocol
(console capture; WebGPU adapter available):

```
WebGPU 1.0 - Forward+ - Using Device #0: Unknown - WebGPU Device
PASS compress 68000 -> 38
PASS compresses
PASS roundtrip
PASS decompress_dynamic
PASS binary roundtrip comp=262149
PASS open_compressed write
PASS FileAccess brotli read
RESULT: PASS   (elapsed_ms=72)
```

### 6.5 Optional export: build profile with the module disabled

A build profile `{"type":"build_profile","disabled_build_options":{"module_brotli_enc_enabled":false}}`
was set as the project's `grit/export/build_profile` and the same project re-exported. The wasm
shrank to 50,067,637 B (template zip 14,081,784 B, sha256 `3f83861de5a2…97ac684`) and the same
headless-Chrome harness reported:

```
PASS decompress still works (decoder in core) bytes=32
PASS compression reports unsupported gracefully result=0
RESULT: PASS
```
with the expected console error
`Godot was compiled without brotli compression support. Enable the "Brotli Compression" build option for this export.`
This proves both halves of the requirement: the module works on web, and excluding it per export
removes the encoder while decompression (and the rest of the project) keeps working.

### 6.6 Tests

`modules/brotli_enc/tests/test_brotli_enc.h` is a doctest suite (roundtrip incl. empty/binary,
bound checks, `FileAccess` roundtrip); it asserts the hook is registered, which is only true in a
build that includes the module. Run from a `tests=yes` editor build:

```sh
scons ... target=editor tests=yes ...      # via tools/build-editor.sh tests=yes
bin/godot.macos.editor.arm64 --headless --test --test-case="*Brotli*"
# [doctest] test cases:  3 |  3 passed | 0 failed | 1479 skipped
# [doctest] assertions: 33 | 33 passed | 0 failed
# [doctest] Status: SUCCESS!
```
The suite was run in the `tests=yes` build tree `/tmp/godot48-tests` (121,116,888 B editor) after
copying this layer's module and core hook; the 3 cases/33 assertions above are its output.

### 6.7 Native Fast export (macOS): enabled and disabled

The same project was exported for `macOS Fast` twice — default profile, then a profile with
`module_brotli_enc_enabled: false` — and both exported `.app` bundles were run headless. Enabled:

```
PASS compress 76000 -> 43
PASS roundtrip
PASS decompress_dynamic
PASS binary roundtrip comp=131077
PASS external upstream stream decodes
PASS FileAccess brotli read
RESULT: PASS   (elapsed_ms=21)
# template exports/macos_fast.zip 45,937,159 B, app binary 57,491,280 B
```
Disabled (template 45,264,545 B, app binary 56,780,912 B — 672,614 B / 710,368 B smaller):

```
PASS decompress still works (decoder in core)
PASS compression reports unsupported gracefully result=0
RESULT: PASS
ERROR: Godot was compiled without brotli compression support. Enable the "Brotli Compression" build option for this export.
```
This is the native half of §6.4/§6.5: the optional profile entry removes the encoder from native
Fast templates too, while the exported game still reads Brotli (including the external upstream
stream from §6.3) and the native app runs the same Brotli roundtrip as the editor build.

### 6.8 Auto-detect ("Detect from project")

The detector was exercised with a temporary headless probe build (removed before the patches were
regenerated) that ran the detector's action and printed
`is_build_option_disabled(BUILD_OPTION_BROTLI_COMPRESSION)`:

| project content | brotli_disabled ("unchecked") | notes |
|---|---|---|
| one plain `.gd` script, no compression | **yes** | option unchecked |
| one `.gd` script calling `compress(FileAccess.COMPRESSION_BROTLI)` | **no** | kept; the script's cache line lists `module_brotli_enc_enabled` |
| plain project with an old-format (unversioned) cache file | **yes** | old cache ignored and rescanned; cache rewritten with a leading `2` version line |

A second run of each case gave the same answer from the version-2 cache, so cached files keep their
recorded dependency. The GUI path (open the tool → "Detect from project") runs the same code.
Brotli usage that is not visible as those tokens (`compress(4)`, a mode stored in a variable) is not
detected — see §7.

## 7. Limits, gotchas and invariants

- **Encoder only, and the split is deliberate.** Decoding is core's `#ifdef BROTLI_ENABLED` path;
  never move `enc/` into core or duplicate `common/*.c` in the module archive (static-link
  collision or two pins). The module links against core's `common/` objects, hence the
  `brotli`/`builtin_brotli` requirement in `config.py`.
- **The hook is set at `MODULE_INITIALIZATION_LEVEL_SCENE`.** Compression calls before module init
  (none in practice) would see "compiled without brotli compression support".
- **Quality is fixed at 11.** Brotli q11 is slow on multi-MiB buffers (the 1 MiB incompressible
  probe takes most of the 1.1 s in §6.2 because the encoder, not the API, dominates). That is the
  documented trade-off of "maximum quality, same API as gzip"; offline compression is the intended
  use. Do not add a per-call parameter without extending all modes' API.
- **A disabled encoder is a runtime error, not a link error.** Any script that calls
  `compress(COMPRESSION_BROTLI)` in an export whose profile disabled it gets an empty result plus
  the error above. There is no compile-time warning for GDScript call sites (same as WebRTC).
- **Profile table is parallel-array code.** Add an option by appending to *all seven* arrays in
  `editor_build_profile.cpp` and the enum in `editor_build_profile.h`; the arrays are indexed by
  the enum, a missing row silently shifts every option after it.
- **Auto-detect is textual.** Brotli usage is found by scanning project text resources for
  `COMPRESSION_BROTLI`/`CompressionMode.Brotli`; a literal `4` or a runtime-chosen mode is invisible
  to the detector, and the option must then be unchecked by hand. The per-file cache is versioned
  (`DETECT_CACHE_VERSION = 2`); bump it again if detection learns a new signal.
- **Web build needs nothing extra.** No JS changes, no COOP/COEP change, no threads requirement;
  the encoder is in the wasm like any other module. A threads-enabled template is unaffected.
- **Ownership:** `core/io/compression.*` and `doc/classes/FileAccess.xml` were unowned before this
  layer; `editor/settings/editor_build_profile.{h,cpp}` came from `0008` (see §2.3). When editing
  those files, this layer's `.layer`/README is the reference, and `0008`'s README points here.
- **`thirdparty/README.md` is untouched.** The encoder lives under the module
  (`modules/brotli_enc/thirdparty/brotli/`), not in the core `thirdparty/brotli` tree, so the
  engine's vendored-decoder inventory stays accurate; this layer's README and the module README
  carry the encoder pin.

## 8. How to modify / regenerate

1. Edit the applied tree (`/tmp/godot48-patched` or another pinned worktree); never the generated
   patch. Add new files to [`0009-modules-brotli.layer`](0009-modules-brotli.layer) first —
   `tools/make-patches.sh` diffs only listed paths.
2. Re-vendoring/updating Brotli: replace `modules/brotli_enc/thirdparty/brotli/` at the new
   upstream commit, keep `enc/` + `common/*.h` + `include/` (no `common/*.c`), update the pin in
   `modules/brotli_enc/README.md` and §5 here, and keep it in lockstep with the decoder pin in
   `thirdparty/README.md` — encoder and decoder should stay one version. Regenerate, then rebuild
   the editor and re-export Fast templates (each project compiles its own; delete
   `<engine>/out/grit-profiles/` if the tree predates the change).
3. Regenerate: `./tools/make-patches.sh /tmp/godot48-patched`, then round-trip: apply all ten layers
   to a pristine checkout at the pinned commit and confirm the `.patch` files regenerate
   byte-identically (`shasum -a 256 patches/*/*.patch` before/after).
4. Rebuild and re-verify: `./tools/build-editor.sh`, run the native probe (§6.2), and re-export an
   HTML5 Fast project with and without the profile entry (§6.4/§6.5). Update the size table in §4
   when the encoder, toolchain or platform flags change.
5. Never renumber layers; `0099` stays last.

## 9. Related layers

- [`../0005-engine-renderer-patches/README.md`](../0005-engine-renderer-patches/README.md) — owns
  `SConstruct`/`core/SCsub`; this layer deliberately avoids them by shipping a module.
- [`../0007-tools-fixtures-docs/README.md`](../0007-tools-fixtures-docs/README.md) —
  `tools/grit_build.py` (build profile argument, native/web export flags) and the test/build
  scripts used above.
- [`../0008-webrtc-native/README.md`](../0008-webrtc-native/README.md) — the module +
  build-profile-entry precedent; its README records the ownership move of
  `editor/settings/editor_build_profile.{h,cpp}` to this layer.
- [`../0003-web-html5-fast-export/README.md`](../0003-web-html5-fast-export/README.md) — HTML5 Fast
  / wasm template this layer's encoder is compiled into.
- [`../0001-modules-grit/README.md`](../0001-modules-grit/README.md) — the export plugin that
  builds per-project templates and passes the preset's build profile to SCons.
- [`../0099-misc/README.md`](../0099-misc/README.md) — version identity; a rebuild after this layer
  reports the new stack commit and the same `base 6b1d9928d`.
