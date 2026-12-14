# 0099-misc — version identity, native export-plugin cleanups and engine-root misc files

| field | value |
|---|---|
| Layer paths | `patches/0099-misc/` — [`0099-misc.patch`](0099-misc.patch), [`0099-misc.layer`](0099-misc.layer), this README |
| Files covered | **37 engine-tree paths** (11 added, 24 modified, 2 deleted), all present in the diff; authoritative list [`0099-misc.layer`](0099-misc.layer) |
| Order | **10 of 10**, applied last (`0001` … `0099` by name order). The number is deliberately high: real layers can be inserted as `0010`–`0098` without renumbering; keep this layer last and never renumber it |
| Upstream base | Godot 4.8-stable (`6b1d9928daae3867beddb1110a99468b4b09cf34`), pinned in [`../upstream.lock`](../upstream.lock) |
| Related layers | [`../0001-modules-grit/README.md`](../0001-modules-grit/README.md) — consumes the GDScript hooks, writes `stack_version.txt` for templates. [`../0005-engine-renderer-patches/README.md`](../0005-engine-renderer-patches/README.md) — `main/main.cpp` (`--version`, banner), `editor/editor_node.cpp` (system info), shared export-platform base. [`../0007-tools-fixtures-docs/README.md`](../0007-tools-fixtures-docs/README.md) — `stack_version_hash()`, build tooling |

## 1. Purpose

This is the stack's catch-all "long tail" layer: changes that do not belong to a subsystem layer
(Grit, CFFI, web export, WebGPU driver, engine/renderer, vendored code, tooling). It keeps the
ordered subsystem layers readable and carries the one change that is cross-cutting by nature — the
`[<stack commit>]` version identity that makes every editor and per-project export template say
which Godot Engine revision it is. It holds the identity headers and editor display sites (§2), the
native export cleanups (§3), one engine-side GDScript patch with its test and one macOS display-server
fix (§4), and the remaining
engine-root files (`GODOT_README.md`, `NOTICE.md`, `.metadata_never_index`, `modules/ALLOWED`, a
class-reference note, stale Android generated assets). It must not contain repository documentation
or demo content, build artifacts, or generated files.

## 2. Version identity — `[<stack commit>]`

### 2.1 Why the upstream hash is not the identity

The stack patches upstream engine code, so `GODOT_VERSION_HASH` (the engine checkout's own commit)
only names the **base** — identical for every stack revision. Godot Engine builds therefore carry
their own identity: the short hash of the **patch-repo commit that last changed `patches/`**,
written `[<stack commit>]`, with a trailing `+` when the bundle was uncommitted at build time
(`[<stack commit>+]`).

### 2.2 The baked constant and helpers

`core/version.h` declares `extern const char *const GODOT_VERSION_STACK_HASH;`, generated at build time
into `core/version_hash.gen.cpp` from `PATCH_STACK_HASH` (empty without the patch repo).
`core/patch_stack_version.h` adds `patch_stack_version_tag()` → `"[" + hash + "]"` or `""` and
`patch_stack_version_suffix()` → `" " + tag` or `""` (no stray space).

### 2.3 How `stack_version_hash()` derives it

`tools/grit_build.py::stack_version_hash(engine)` (layer `0007`):

```text
common = git -C <engine> rev-parse --git-common-dir   # joined to <engine> if relative
repo   = dirname(normalize(common))                    # the patch repo root
if <repo>/patches is not a directory: return ""   # not a Godot Engine build tree
commit = git -C <repo> log -1 --format=%h -- patches
if commit is empty: return ""
if git -C <repo> status --porcelain -- patches is non-empty: commit += "+"
return commit
```

Only commits touching `patches/` move the identity: root-file commits (e.g. `README.md`) do not,
regenerating a `.patch`, a `.layer` list or a layer `README.md` does. The **`+` is about the patch
repo's checkout**, not the applied engine tree — staged/untracked changes under `patches/` produce
it, the applied stack in an engine worktree does not. Build trees are git worktrees of this repo at
the pinned upstream commit, so `--git-common-dir` resolves to this repo's `.git` and `patches/` is
found; a standalone Godot clone with the stack applied has no commit touching `patches/` and yields
`""` (see §8). `%h` length is git's auto-abbreviation (11 characters here); never hardcode it.

### 2.4 How the hash is baked into builds

The editor: `tools/grit_build.py editor` sets `PATCH_STACK_HASH = stack_version_hash(engine)` in the SCons
environment and logs `Grit: version identity [<hash>]`; `core/SCsub` runs
`core_builders.version_hash_builder` with `methods.get_git_info()` and writes
`core/version_hash.gen.cpp` with `GODOT_VERSION_STACK_HASH` plus the upstream
`GODOT_VERSION_HASH`/commit timestamp (bake/plumbing files are in `0005`). Templates: `OS::execute`
does not inherit the editor's environment, so `GritExportPlugin` writes `stack_version.txt` next to the
project's generated sources (layer `0001`), and `tools/grit_build.py` reads it (or
`PATCH_STACK_HASH` from the environment) and passes it to the template build. A plain `scons` build
has no `PATCH_STACK_HASH`, so its constant is `""` and it shows the plain upstream version string,
like a tree without the patch repo.

### 2.5 Every place the tag is displayed

`<base hash>` is `GODOT_VERSION_HASH.left(9)` (e.g. `6b1d9928d`); `<date>` is the upstream **commit**
timestamp (not build date), `YYYY-MM-DD HH:MM:SS UTC`. With an empty `GODOT_VERSION_STACK_HASH` the
tag/suffix is omitted entirely (`4.8.stable.custom_build`, `Godot Engine v4.8.stable.custom_build (base …) - https://godotengine.org`).

| surface | exact format | code owner |
|---|---|---|
| Version buttons: Project Manager / editor bottom bar / About | `v4.8.stable.custom_build [<stack commit>]` (`FORMAT_WITH_BUILD`) / `4.8.stable [<stack commit>]` (`FORMAT_BASIC`) / `Godot Engine v4.8.stable.custom_build [<stack commit>]` (`FORMAT_WITH_NAME_AND_BUILD`) | this layer, `editor/gui/editor_version_button.cpp` |
| Version-button tooltip / click | tooltip `Godot Engine [<stack commit>], based on upstream Godot <base hash>, <date> UTC.` + newline + `Click to copy the version information.`; clicking copies `v4.8.stable.custom_build [<stack commit>]` and toasts `Copied Godot editor version.` | this layer, `_get_upstream_base_string()` |
| Editor output log header | `Godot Engine v4.8.stable.custom_build [<stack commit>] (c) 2007-present Juan Linietsky, Ariel Manzur & Godot Contributors.` | this layer, `editor/editor_log.cpp` |
| Help → Copy System Info, first line | `Godot v4.8.stable [<stack commit>] (<base hash>)` | `editor/editor_node.cpp` (`0005`) |
| `--version` | `4.8.stable.custom_build [<stack commit>]` | `main/main.cpp` (`0005`) |
| Startup banner | `Godot Engine v4.8.stable.custom_build [<stack commit>] (base <base hash>, <date> UTC) - https://godotengine.org` | `main/main.cpp` (`0005`) |
| Grit editor startup line | `Grit: Fast export tools active (build 4.8.stable.custom_build [<stack commit>], base <base hash>).` | `modules/grit/register_types.cpp` (`0001`) |
| Exported HTML5 Fast template | same banner/tag in the browser console; the template wasm carries `GODOT_VERSION_STACK_HASH` via `stack_version.txt`/`PATCH_STACK_HASH` | this layer's constant |
| WebGPU WGSL cache key | cache directory embeds the stack hash so a browser cannot reuse WGSL from an older build | `drivers/webgpu/…_webgpu.cpp` (`0004`) |

### 2.6 Verifying against the build record

`out/editor-staging/Godot_4.8_BUILD.txt` is the canonical record of the current staged artifacts
(editor tag/stack commit, sizes/sha256). It is **gitignored build-machine state**, absent in a fresh
clone — point at it, never copy its hashes into docs. A build is trustworthy when `--version` reports
the same stack commit as the record and the banner's `base <hash>` matches `patches/upstream.lock`.

## 3. Native export-plugin cleanups

The native (LinuxBSD/Windows/macOS) halves of "Fast presets never take a custom template and never
export debug symbols". The shared base-class half is in `0005` (`editor_export_platform.h`,
`editor_export_platform_pc.cpp`); this layer removes the base definition, the PC header
declarations, the platform implementations and the platform docs.

### 4.1 No custom templates on native Fast presets

`custom_template/debug` and `custom_template/release` are removed from the Linux/Windows and macOS
native platforms. `editor/export/editor_export_platform.cpp` drops
`get_official_debugsymbols_file_name()` (its declaration went with the option set in `0005`).
`platform/{linuxbsd,windows}/export/export_plugin.cpp` no longer read a custom path or compare its
executable architecture in `export_project()` — they always resolve
`find_export_template(get_template_file_name(…))`, validation no longer checks custom paths, and the
options are no longer registered/hidden; `platform/macos/export/export_plugin.cpp` loses the same
option registration, visibility entry, custom-path resolution and validation. The three
`platform/{linuxbsd,macos,windows}/doc_classes/*.xml` delete the removed `custom_template/*` members
so the class reference matches the dialog. Fast templates are per project (`<project>/exports/…`),
so a preset has nothing to point at.

### 4.2 No debug-symbol export

`debug/export_debug_symbols` is removed from the same native presets and every code path behind it.
`platform/macos/export/export_plugin.{cpp,h}` removes `_unzip_debugsymbols()`,
`_copy_debugsymbols_recursively()`, `_copy_debugsymbols()`, `check_export_template_debugsymbols()`,
the `copy_debug_symbols` block in `export_project()` and the debug-ID checks in
`has_valid_export_configuration()`. `platform/{linuxbsd,windows}/export/export_plugin.{cpp,h}` remove
the ELF/PE `.gnu_debuglink` patcher `fixup_debug_symbol_link()`, its callers and the header
overrides. `editor/export/editor_export_platform_pc.h` removes the `_unzip_debugsymbols` /
`_copy_debugsymbols` / `check_export_template_debugsymbols` declarations and the
`fixup_debug_symbol_link()` default override (the `_pc.cpp` implementations are removed in `0005`),
and the three platform doc XMLs delete the removed member. Rationale in the code: Fast templates are
compiled per project from source, so no stock/official debug-symbol archive (`.dSYM`,
`.debugsymbols.zip`) exists to pair with them.

### 4.3 "macOS Fast" is the only macOS platform

`platform/macos/export/export.cpp` registers **only** `EditorExportPlatformMacOSFast`, and only when
`OS::get_singleton()->get_name() == "macOS"`. The class is in
`platform/macos/export/export_plugin_fast.{h,cpp}`: `get_name()` returns `"macOS Fast"` (the stock
bytecode `"macOS"` platform is not offered at all, because Fast exports always compile the project's
scripts into the template); the compiled template is project-local (`TEMPLATE_DIR = "res://exports"`,
`TEMPLATE_FILE = "macos_fast.zip"`, returned by overridden `find_export_template()` /
`exists_export_template()`); `has_valid_export_configuration()` is overridden so "no template yet"
does **not** disable the Export button on a fresh project (the export builds the template), while
other configuration errors still block and the missing-template error/path lines are filtered out.
`export_plugin_fast.cpp` is a one-line `#include` of the header (SCons source entry point).

### 4.4 What is *not* in this cleanup

`custom_template/*` remains in generic editor code and in other export platforms (e.g.
`editor_export_platform_apple_embedded.cpp`); the HTML5 debug-symbol removal is in `0005`.
Codesigning, notarization, icon export, ANGLE/D3D12 options etc. are untouched here.

## 4. GDScript hook patch and the remaining files

### 5.1 Engine-side native-call hooks (`modules/gdscript/*`)

The engine half of Grit's AOT execution: a generated C++ function is attached to a
`GDScriptFunction` and called instead of bytecode. `gdscript.h` makes `GritRuntimeAccess` a friend of
`GDScript`, `GDScriptInstance` and `GDScriptLanguage`. `gdscript_compiler.{cpp,h}` add a static
`CodeGeneratorFactory` + `set_code_generator_factory()`; `_create_code_generator()` returns the
factory's generator or the stock `GDScriptByteCodeGenerator` (used by `_parse_function()` and
`_make_static_initializer()`). `gdscript_function.h` adds the `NativeCall` typedef, the
`native_call` pointer and `native_constants` (read by Grit via `GritRuntimeAccess`), accessors, a
`CallState` forward declaration, a shared `static thread_local int call_depth`, and friends for
`GritRuntimeAccess`/`GDScriptFunctionState`. `gdscript_vm.cpp` defines `GDScriptFunction::call_depth`
(replacing a function-local static) and dispatches `native_call` after the `_code_ptr` null check and
the `MAX_CALL_DEPTH` check, so native frames count against the same call-depth limit.
`gdscript_editor.cpp` makes `debug_get_stack_level_locals()` return early when the frame has no VM
stack (`if (!cl->stack)`) — the case for native frames, which otherwise crashed the locals view.

### 5.2 The engine-tree `patches/` copies of the Grit engine hooks

This layer also creates files **inside the engine tree** at `<engine>/patches/`. They are not this
repo's bundle: standalone copies of the upstream hook change-sets, kept for provenance. No build
file in the applied tree reads them (verified), so they are inert for normal builds — shipped
standalone copies, not something `tools/apply.sh` applies.

* `0001-gdscript-native-call-hooks.patch` — the 194-line hook change-set (the same
  `modules/gdscript` friend/factory/`NativeCall`/dispatch edits plus the `core/object/object.h`
  `GritRuntimeAccess` friends); verbatim from DasDarki/grit's 4.7.2 engine patch.
* `0002-gdscript-export-source-override.patch` — verbatim from DasDarki/grit #13 (AkibaAT's
  commit): `GDScriptLanguage::set_export_source_override()` and the GDScript export plugin's use
  of it. The 4.8 integration of those two edits lives in this layer's `modules/gdscript/gdscript.h`
  and `modules/gdscript/register_types.cpp` (4.8 renamed the export plugin class to
  `GDScriptExportPlugin`); the vendored copy targets 4.7.2 and does not apply to 4.8 as-is.

### 5.3 Regression test `packed_array_temporary_reuse`

`modules/gdscript/tests/scripts/runtime/features/packed_array_temporary_reuse.{gd,out}` — a GDScript
integration test for the native-code path: it decodes bytes through a `PackedByteArray` local and
checks that assigning a packed array to another local still shares the payload. It exists because the
native code generator may reuse a `Variant` temporary as a builtin call's result slot, which must not
alias a packed array already stored in a local. The `.out` expects `GDTEST_OK` plus `/a.js`, `abcd`,
`[1, 2, 3]`, `[1, 2, 3]`. Grit's test (`modules/grit/tests/test_grit.h`) runs the whole
`modules/gdscript/tests/scripts` tree through its recording/native path, so this file also runs
natively; the normal GDScript runner covers the bytecode path.

### 5.4 Engine-root docs, metadata and misc files

`GODOT_README.md` is a second copy of Godot's README at the engine root (the engine's `README.md` is
left untouched — no layer changes it); it differs from the pinned `README.md` only in two links
(root-relative `logo_outlined.svg`; "awesome Godot community resources" instead of the Asset Store)
and nothing reads it. `NOTICE.md` holds notices for Godot (MIT), Grit (MIT) and CFFI (Unlicense,
derived from the CFFI GDExtension); MABA's licence/NOTICE is a third-party file in layer `0006`.
`.metadata_never_index` is an empty macOS Spotlight opt-out marker (ignored by this repo's
`.gitignore`, listed in the layer so it lands in applied trees).

`modules/ALLOWED` is a plain list of 59 module names (including `grit`, `cffi`); no file in the
applied tree reads it (verified), so it does not restrict a build — keep it in sync by hand.
`doc/classes/SoftBody3D.xml` adds one Jolt note on `total_mass` (with Jolt the default becomes `0.0`
and the body computes 1 kg per point). The two Android instrumented-asset files
(`platform/android/java/app/src/instrumented/assets/.godot/global_script_class_cache.cfg` and
`.../imported/icon.svg-218a8f2b3041327d8a5756f3a245f83b.md5`) are deleted: stale generated Godot
import/script-class cache shipped inside the test app's assets, not source.

### 5.5 macOS taskbar progress on sub-windows

`platform/macos/display_server_macos.mm`'s `window_set_taskbar_progress_value()` and
`window_set_taskbar_progress_state()` asserted `p_window == MAIN_WINDOW_ID`. That is wrong for the
editor: with the default editor settings (`interface/editor/display/single_window_mode=false`)
editor dialogs are native windows, and `ProgressDialog` reparents itself into the last exclusive
window before running a task (`editor/gui/progress_dialog.cpp`). A progress task started while a
tool dialog (for example the build profile manager's "Detect from project") owns the dialog thus
called the taskbar API with a non-main window id and printed one error per progress step — the
reported `Condition "p_window != DisplayServerEnums::MAIN_WINDOW_ID" is true.` spam.

**The error also occurred in the unmodified upstream build used for comparison.**
In a minimal project with `display/window/subwindows/embed_subwindows=false`, calling
`Window.set_taskbar_progress_value()` on a child window printed
`... at: window_set_taskbar_progress_value (platform/macos/display_server_macos.mm:2772)`, and the
pre-fix Fast editor did the same. The stack does not modify `display_server_macos.mm`,
`progress_dialog.cpp` or `window.cpp` (the build-profile files only gained extra option rows).

Fix: on macOS dock progress is app-global, so a sub-window request is ignored (as
`window_request_attention()` already ignores the window id) instead of erroring; main-window calls
still drive the dock. Windows keeps its per-window taskbar support because that platform implements
it. Verified with the minimal project: pre-fix editor 1 error, fixed editor 0, both print
`SUBWINDOW_PROGRESS_ATTEMPTED`; the upstream comparison build printed the same error as the pre-fix editor.

## 5. File map — all 37 paths

| group | path | one-liner |
|---|---|---|
| identity | `core/version.h` | declares `GODOT_VERSION_STACK_HASH` next to the upstream `GODOT_VERSION_HASH` |
| identity | `core/patch_stack_version.h` | new; `patch_stack_version_tag()` / `_suffix()` helpers |
| identity | `editor/gui/editor_version_button.cpp` | version label = build string + tag; tooltip names the upstream base hash/date |
| identity | `editor/editor_log.cpp` | editor log header appends the tag |
| docs | `GODOT_README.md` | new; Godot README preserved under a second name (two link edits) |
| docs | `NOTICE.md` | new; Godot/Grit/CFFI third-party notices |
| docs | `.metadata_never_index` | new, empty; macOS Spotlight opt-out marker |
| gdscript | `modules/gdscript/gdscript.h` | `GritRuntimeAccess` friends |
| gdscript | `modules/gdscript/gdscript_compiler.cpp` | pluggable code-generator factory |
| gdscript | `modules/gdscript/gdscript_compiler.h` | `CodeGeneratorFactory` typedef/setter |
| gdscript | `modules/gdscript/gdscript_editor.cpp` | guard stack-locals lookup for VM-less frames |
| gdscript | `modules/gdscript/gdscript_function.h` | `NativeCall`, `native_call`, `native_constants`, shared `call_depth`, friends |
| gdscript | `modules/gdscript/gdscript_vm.cpp` | define `call_depth`, dispatch `native_call` |
| gdscript | `modules/gdscript/register_types.cpp` | export-source override storage and the `GDScriptExportPlugin` hook |
| gdscript | `patches/0002-gdscript-export-source-override.patch` | new; engine-tree standalone copy of the export-source override diff |
| gdscript | `modules/gdscript/tests/scripts/runtime/features/packed_array_temporary_reuse.gd` | new regression script |
| gdscript | `modules/gdscript/tests/scripts/runtime/features/packed_array_temporary_reuse.out` | expected output |
| gdscript | `patches/0001-gdscript-native-call-hooks.patch` | new; engine-tree standalone copy of the hook diff (not this repo's bundle) |
| android | `platform/android/java/app/src/instrumented/assets/.godot/global_script_class_cache.cfg` | deleted stale cache |
| android | `platform/android/java/app/src/instrumented/assets/.godot/imported/icon.svg-218a8f2b3041327d8a5756f3a245f83b.md5` | deleted stale import cache |
| export | `editor/export/editor_export_platform.cpp` | remove `get_official_debugsymbols_file_name()` |
| export | `editor/export/editor_export_platform_pc.h` | remove debug-symbol helper declarations and the `fixup_debug_symbol_link()` override |
| export | `platform/macos/export/export.cpp` | register only `EditorExportPlatformMacOSFast` (macOS only) |
| export | `platform/macos/export/export_plugin_fast.cpp` | new; one-line include |
| export | `platform/macos/export/export_plugin_fast.h` | new; "macOS Fast" platform, project-local `res://exports/macos_fast.zip`, template/validation overrides |
| export | `platform/macos/export/export_plugin.cpp` | remove custom-template + debug-symbol code |
| export | `platform/macos/export/export_plugin.h` | remove the corresponding private declarations |
| export | `platform/linuxbsd/export/export_plugin.cpp` | remove custom templates and the ELF `.gnu_debuglink` patcher |
| export | `platform/linuxbsd/export/export_plugin.h` | drop the removed overrides |
| export | `platform/windows/export/export_plugin.cpp` | remove custom templates and the PE `.gnu_debuglink` patcher |
| export | `platform/windows/export/export_plugin.h` | drop the removed overrides |
| export | `platform/linuxbsd/doc_classes/EditorExportPlatformLinuxBSD.xml` | remove the options from docs |
| export | `platform/macos/doc_classes/EditorExportPlatformMacOS.xml` | remove the options from docs |
| export | `platform/windows/doc_classes/EditorExportPlatformWindows.xml` | remove the options from docs |
| platform | `platform/macos/display_server_macos.mm` | ignore taskbar-progress calls for non-main windows (dock progress is app-global; fixed upstream ERR spam) |
| misc | `doc/classes/SoftBody3D.xml` | one Jolt note on `total_mass` (doc-only) |
| misc | `modules/ALLOWED` | new; hand-maintained module allow-list (no in-tree consumer) |

## 6. How to modify and regenerate

1. **Edit the applied engine tree** (e.g. `/tmp/godot48-patched`), never the generated `.patch`. Adding or
   removing a file requires updating [`0099-misc.layer`](0099-misc.layer) — layer lists are
   hand-maintained, unlisted paths drop out, and a path belongs to exactly one layer.
2. **Regenerate:** `./tools/make-patches.sh /tmp/godot48-patched` — diffs each layer's listed paths
   against `patches/upstream.lock`'s commit (`git diff --binary`, untracked files intent-to-added)
   and rewrites `patches/<layer>/<layer>.patch` for all 10 layers.
3. **Round-trip before committing:** `git worktree add --detach /tmp/fg-rt <pinned>` +
   `./tools/apply.sh /tmp/fg-rt`, regenerate into a scratch copy and `cmp` the ten `.patch` files —
   they must be byte-identical. (The old `/tmp/fg-verify/roundtrip.sh` predates the layer layout and
   is stale; don't run `make-patches.sh` against the live bundle.)
4. **Rebuild through the toolchain path**, not plain `scons`:
   `bash <toolchain>/tools/build-editor.sh -Engine /tmp/godot48-patched` (or `tools/grit_build.py editor`)
   — only that sets `PATCH_STACK_HASH`. Re-export Fast templates after rebuilding; they are per project.
5. **The identity is committed, not edited.** After committing `patches/` changes, rebuild (and
   re-stage) so the shipped editor names the new stack commit; a build made while `patches/` is dirty
   carries `+`, so commit first, then rebuild. Commits outside `patches/` do not move the identity.
6. **Keep this layer last.** New real layers go in as `0010`–`0098` with their own
   `.layer`/`.patch`/`README.md`; never renumber `0099` (name order is the apply/regenerate order).

## 7. Verification

```sh
# version identity and banner of a built editor (path is an example; use your build)
BIN=out/editor-staging/Godot_4.8_unofficial.app/Contents/MacOS/Godot
"$BIN" --version                                   # 4.8.stable.custom_build [<stack commit>]
"$BIN" --headless --quit 2>&1 | head -1             # Godot Engine v4.8.stable.custom_build [<stack commit>] (base <base hash>, <date> UTC) - https://godotengine.org

# strings checks on the same binary
strings -a "$BIN" | grep -c dynamic_resolution            # 0
strings -a "$BIN" | grep -c SCALING_3D_MODE_MABA          # > 0
strings -a "$BIN" | grep -c 6b1d9928d                     # > 0 (upstream base hash baked in)
strings -a "$BIN" | grep -c '<stack commit>'              # 1   (identity baked in)
strings -a "$BIN" | grep -F 'Godot Engine %s, unofficial build, based on upstream Godot %s.'  # tooltip format present

# canonical build record (gitignored): its editor tag must equal "$BIN" --version
grep -m1 '^Editor' out/editor-staging/Godot_4.8_BUILD.txt

# an exported web template carries the same tag
unzip -p <project>/exports/web_fast.zip godot.wasm > /tmp/fast.wasm
grep -a -c '<stack commit>' /tmp/fast.wasm                 # 1
strings -a /tmp/fast.wasm | grep 'Godot Engine v4.8.stable.custom_build'

# macOS sub-window taskbar progress (the §4.5 regression): a project with
# display/window/subwindows/embed_subwindows=false whose script calls
# Window.set_taskbar_progress_value() on a child window must print no
# "display_server_macos.mm:… p_window != MAIN_WINDOW_ID" error.
```

These commands need only a built binary. Machine-local paths such as `/tmp/fg-verify/…` and
`~/Applications/…` are environment-specific; `out/` and `bin/` are gitignored.

## 8. Limits and gotchas

- **Build record is state, not source.** `out/editor-staging/Godot_4.8_BUILD.txt` is gitignored
  and exists only on the build machine; never copy its current hashes into docs.
- **No tags, by design** (one branch per Godot line, currently `4.8-stable`; Grit's bootstrap downloads the branch archive). The
  identity is a commit hash, and it is only baked when `stack_version_hash()` can see the patch repo:
  in practice the engine tree must be a worktree of this repo at the pinned commit; a standalone
  Godot clone with the stack applied has no commit that changed `patches/`, so the hash is empty.
- **Stale comments.** `tools/grit_build.py`, `methods.py` and `grit_export_plugin.cpp` still talk in
  comments about `[stack-<hash>]`, a "manual `[stack Patch NN]` revision" fallback, or a build-date tooltip.
  Comments only: the real tag is the bare `[<stack commit>]`, and the only fallback is plain upstream.
- **Generated file.** `core/version_hash.gen.cpp` is build output (gitignored); never edit/commit it.
  The banner's `<date>` is the upstream **commit** date, not the build date.
- **macOS taskbar progress is main-window only.** Sub-window requests are no-ops after the §4.5 fix;
  the dock progress stays app-global. Other platforms keep their per-window behaviour.
- **Features straddle layers.** The debug-symbol/custom-template cleanup is split between this layer
  and `0005`; the version identity is split between this layer (constant + editor display), `0005`
  (bake, banner, system info) and `0007`/`0001` (computation, `stack_version.txt`). Read the related
  layers before judging "the whole change".
- **Inert files.** `modules/ALLOWED` has no build reader; the engine-tree hook patch is applied by
  nothing.

## 9. Related layers

- [`../0001-modules-grit/README.md`](../0001-modules-grit/README.md) — consumes the hooks in §4.1
  (`set_native_call`/`set_native_constants`) and writes `stack_version.txt` for template builds.
- [`../0005-engine-renderer-patches/README.md`](../0005-engine-renderer-patches/README.md) — banner,
  `--version`, system info, the hash bake and the shared export-platform changes.
- [`../0007-tools-fixtures-docs/README.md`](../0007-tools-fixtures-docs/README.md) — `grit_build.py`
  (`stack_version_hash()`), build/stage wrappers and the toolchain the rebuild uses; [`../../README.md`](../../README.md)
  holds the repo-level apply/build/verification recipes.
