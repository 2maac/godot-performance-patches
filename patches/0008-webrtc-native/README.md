# 0008-webrtc-native — built-in native WebRTC data channels (no separate library)

| field | value |
|---|---|
| Layer paths | `patches/0008-webrtc-native/` — `0008-webrtc-native.patch`, `0008-webrtc-native.layer`, this README |
| Files covered | **289 engine-tree paths**: 279 vendored third-party files (`thirdparty/libdatachannel/` and its deps), 9 new module files (`modules/webrtc_native/`), and 1 modified engine file (`modules/webrtc/webrtc_peer_connection.cpp`). The build-profile editor files that carried the "WebRTC" entry moved on to `0009-modules-brotli` (which now owns `editor/settings/editor_build_profile.{h,cpp}`); authoritative list [`0008-webrtc-native.layer`](0008-webrtc-native.layer) |
| Order | applied **after `0007`, before `0009-modules-brotli` and `0099`** (name order `0001` … `0099`; `0099-misc` stays last) |
| Upstream base | Godot 4.8-stable (`6b1d9928daae3867beddb1110a99468b4b09cf34`), pinned in [`../upstream.lock`](../upstream.lock) |
| Related layers | [`../0001-modules-grit/README.md`](../0001-modules-grit/README.md) — per-project template builds, export preset options, host-platform rule. [`../0002-modules-cffi/README.md`](../0002-modules-cffi/README.md) — precedent for porting a GDExtension into an engine module. [`../0003-web-html5-fast-export/README.md`](../0003-web-html5-fast-export/README.md) — HTML5/web rules; web keeps the browser WebRTC implementation. [`../0005-engine-renderer-patches/README.md`](../0005-engine-renderer-patches/README.md) — build-profile editor header ownership moved to this layer (§7). [`../0006-thirdparty-vendored/README.md`](../0006-thirdparty-vendored/README.md) — vendoring pattern. [`../0007-tools-fixtures-docs/README.md`](../0007-tools-fixtures-docs/README.md) — `grit_build.py`, toolchain, build profile plumbing. [`../0099-misc/README.md`](../0099-misc/README.md) — build/version identity. |
| Scope note | **Data channels only.** libdatachannel is built with `RTC_ENABLE_MEDIA=0` and `RTC_ENABLE_WEBSOCKET=0`; libsrtp is not vendored. Godot's GDScript WebRTC API exposes only data channels, so no media/RTP/SRTP code is needed. |

## 1. Purpose and invariants

Godot's native platforms have no WebRTC implementation in the engine: `modules/webrtc`
ships the WebRTC classes, the `WebRTCPeerConnectionExtension`/`WebRTCDataChannelExtension`
hooks and the browser (JavaScript) implementation, and on native `WebRTCPeerConnection.create()`
warns *"No default WebRTC extension configured."* until the separate
[`godotengine/webrtc-native`](https://github.com/godotengine/webrtc-native) GDExtension is
installed. That extension (libdatachannel + deps + Mbed TLS 3.x) is a per-platform library a
project has to download and ship.

This layer folds that implementation into the engine so native Fast exports contain WebRTC
with **no separate library**:

1. **Native only.** The module is built for `macos`, `linuxbsd`, `windows`; `config.py`
   returns false for `web` (HTML5 exports keep using the browser's `RTCPeerConnection` from
   `modules/webrtc`, byte-for-byte unchanged).
2. **No media.** Data channels only, as exposed by `WebRTCPeerConnection`,
   `WebRTCDataChannel` and `WebRTCMultiplayerPeer`. Media transport/WebSocket support of
   libdatachannel is compiled out and libsrtp is absent.
3. **Built-in by default, excludable per export.** The module option
   `module_webrtc_native_enabled` defaults to on. The editor's **Engine Compilation
   Configuration Editor** ("Edit Compilation Configuration Profile") has a **WebRTC** entry;
   unchecking it writes `"module_webrtc_native_enabled": false` into the build profile and
   the module (and its ~105 third-party TUs) is not compiled into that export.
4. **One implementation.** The old GDExtension must not be used: its
   `set_default_extension("WebRTCLibPeerConnection")` is rejected with an explicit error, and
   the module reports a detected WebRTC `.gdextension` addon at startup.
5. **Self-contained layer.** The module, its vendored sources and the engine-side edits
   (build-profile entry, GDExtension rejection) live in this layer. Path ownership moved out
   of `0005` for `editor/settings/editor_build_profile.h` (see §7).

## 2. What the layer adds

### 2.1 `modules/webrtc_native/` (new module)

- `webrtc_peer_connection_native.{h,cpp}` — `WebRTCPeerConnectionNative`, a
  `WebRTCPeerConnectionExtension` subclass owning an `rtc::PeerConnection`. Implements
  `initialize`, `create_data_channel`, `create_offer`, `set_local_description`,
  `set_remote_description`, `add_ice_candidate`, `poll`, `close` and the three state getters.
- `webrtc_data_channel_native.{h,cpp}` — `WebRTCDataChannelNative`, a `WebRTCDataChannel`
  implementation over `rtc::DataChannel`: PacketPeer send/receive, write mode,
  ready state, label/id/ordered/reliability/protocol/negotiated/buffered amount.
- `register_types.{h,cpp}` — registers both classes at `MODULE_INITIALIZATION_LEVEL_SCENE`,
  initializes libdatachannel (`rtc::Preload()`), calls
  `WebRTCPeerConnection::set_default_extension("WebRTCPeerConnectionNative")` and scans
  `res://addons` for a WebRTC `.gdextension` to report.
- `config.py` — platform gate (native only), requires the stock `webrtc` module and
  `builtin_mbedtls`.
- `SCsub` — explicit source lists for the vendored trees; no CMake, no submodules, no network
  at build time.
- `README.md` — module-level notes (licensing, threading, GDExtension rejection).

The adapter is a port of the MIT `godotengine/webrtc-native` GDExtension (the same code path
the extension uses on Godot 4), rewritten against engine types. libdatachannel callbacks run
on its own threads; they only enqueue C++ data, and the queue is drained on the main thread in
`poll()`, which is where the `session_description_created`, `ice_candidate_created` and
`data_channel_received` signals are emitted. The adapter also handles the engine's built-in
`WebRTCMultiplayerPeer` (create/accept data channels, poll cadence owned by `SceneMultiplayer`).

### 2.2 Vendored third-party tree `thirdparty/libdatachannel/`

| tree | upstream | pin | license |
|---|---|---|---|
| `thirdparty/libdatachannel` | [libdatachannel](https://github.com/paullouisageneau/libdatachannel) | 0.24.6 `6b1e2e620f1e37f0eafeee702eaea0043cb305fd` | MPL-2.0 |
| `deps/libjuice` | [libjuice](https://github.com/paullouisageneau/libjuice) | 1.7.4 `b89c792e3612faf2f12cf35bcc56857313a06be3` | MPL-2.0 |
| `deps/usrsctp` | [usrsctp](https://github.com/sctplab/usrsctp) | `fec583d54493f879d2ae44a743423bf8a04371ab` | BSD-3-Clause |
| `deps/plog` | [plog](https://github.com/SergiusTheBest/plog) | 1.1.10 `94899e0b926ac1b0f4750bfbd495167b4a6ae9ef` | MIT |

`thirdparty/libdatachannel/VENDORING.md` records the pins, layout, trimming rules and the
in-tree modifications (MPL-2.0 requires that modifications to MPL-covered files be made
available; they are published in this layer). The vendored trees are trimmed to the files the
data-channel build needs: tests, examples, fuzzers, benchmarks, CI, CMake files and
unused helper trees removed; usrsctp only `usrsctplib/`; plog only headers.

usrsctp's CMake derives platform feature macros from `check_include_file` /
`check_struct_has_member`; the module `SCsub` reproduces them. In particular **`HAVE_SCONN_LEN`
must be defined on macOS/iOS** for both usrsctp and the libdatachannel TUs: without it the
AF_CONN `sockaddr_conn` length is not set and `usrsctp_bind()` fails with `EADDRNOTAVAIL`
(symptom: `Could not bind usrsctp socket, errno=49`, data channels never open). Darwin also
needs `HAVE_SYS_QUEUE_H`, `HAVE_SA_LEN`, `HAVE_SIN_LEN`, `HAVE_SIN6_LEN`, `HAVE_NET_ROUTE_H`,
`HAVE_NETINET_IP_ICMP_H`, `HAVE_STDATOMIC_H`; Linux needs `HAVE_SYS_QUEUE_H`,
`HAVE_NETINET_IP_ICMP_H`, `HAVE_STDATOMIC_H`, `HAVE_LINUX_IF_ADDR_H`,
`HAVE_LINUX_RTNETLINK_H`; MinGW needs `HAVE_STDATOMIC_H`. Keep these in sync with usrsctp's
CMake checks when re-vendoring.

### 2.3 Mbed TLS 4.1.2 compatibility port

The extension bundles Mbed TLS 3.6.x; this layer deliberately reuses the **engine's** Mbed TLS
4.1.2 / TF-PSA-Crypto (`thirdparty/mbedtls`) instead of vendoring a second copy (identical
`mbedtls_*` symbols). The libdatachannel Mbed TLS glue is adapted in-tree:

- `src/impl/certificate.cpp` — fingerprints via PSA hashes
  (`psa_hash_compute(PSA_ALG_SHA_*)`); self-signed certificate generation via
  `psa_generate_key` (P-256, or RSA-2048) → `mbedtls_pk_copy_from_psa` → 16 random serial →
  `mbedtls_x509write_crt_set_serial_raw` → `mbedtls_x509write_crt_der` (4.x has no RNG
  arguments); certificate/key parsing uses the 4.x `mbedtls_pk_parse_*` signatures.
- `src/impl/tls.cpp`, `tlstransport.{cpp,hpp}`, `dtlstransport.{cpp,hpp}` — entropy/CTR-DRBG
  contexts and `mbedtls_ssl_conf_rng` removed (Mbed TLS 4 takes randomness from PSA);
  `mbedtls_ssl_conf_max_version` → `mbedtls_ssl_conf_max_tls_version(...,
  MBEDTLS_SSL_VERSION_TLS1_2)`; DTLS-SRTP calls are compiled out
  (`#if RTC_ENABLE_MEDIA && defined(MBEDTLS_SSL_DTLS_SRTP)`).
- `src/impl/verifiedtlstransport.*` needed no change; a missing `<algorithm>` include in
  `src/configuration.cpp` was added for libc++.

The third-party objects are compiled with the same Mbed TLS config as `modules/mbedtls`
(`MBEDTLS_CONFIG_FILE=godot_mbedtls_config.h`, `TF_PSA_CRYPTO_CONFIG_FILE=godot_psa_config.h`).

### 2.4 Build-profile "WebRTC" entry

The build-profile editor files — `editor/settings/editor_build_profile.{h,cpp}`, now owned by layer `0009-modules-brotli` which also adds its "Brotli Compression" entry — gain `BUILD_OPTION_WEBRTC`:
name "WebRTC", identifier `module_webrtc_native_enabled`, category General, enabled by
default, no dependencies, classes `WebRTCPeerConnection`/`WebRTCDataChannel`/
`WebRTCMultiplayerPeer` (so "Detect from project" keeps the module when the project uses
WebRTC and disables it otherwise). Disabling writes
`"module_webrtc_native_enabled": false` to the profile's `disabled_build_options`, which
`SConstruct` applies before modules are built.

### 2.5 GDExtension rejection

`modules/webrtc/webrtc_peer_connection.cpp` rejects the extension's default-extension takeover
in `WebRTCPeerConnection::set_default_extension()`: class names `WebRTCLibPeerConnection`,
`WebRTCLibDataChannel`, `WebRTCPeerConnectionGDNative` and any `WebRTCLib*` prefix print

> The WebRTC GDExtension (webrtc-native) is no longer supported: native WebRTC is built into
> Godot Engine. Remove the `webrtc_native` addon from the project. HTML5 exports use the
> browser's built-in WebRTC implementation instead.

and the assignment is aborted, so the built-in implementation stays active. In addition the
module reports a detected `*.gdextension` addon at startup (best-effort scan of
`res://addons`).

## 3. How a peer comes to life

1. Scene init: `initialize_webrtc_native_module()` calls `rtc::Preload()`, registers
   `WebRTCDataChannelNative`/`WebRTCPeerConnectionNative`, installs the latter as default
   extension. `psa_crypto_init()` is already done by the engine and is re-asserted here.
2. GDScript `WebRTCPeerConnection.create()` (stock `modules/webrtc`) instantiates the default
   extension class, i.e. `WebRTCPeerConnectionNative`.
3. `initialize({"iceServers": [...]})` builds `rtc::Configuration`; `libjuice` handles ICE.
4. `create_offer()`/`set_remote_description()` exchange SDP through the libdatachannel
   callbacks; the `poll()` queue emits `session_description_created` and
   `ice_candidate_created` on the main thread.
5. `create_data_channel()` / incoming `onDataChannel` produce `WebRTCDataChannelNative`
   instances; `get_packet`/`put_packet` work as a normal `PacketPeer`.
6. `WebRTCMultiplayerPeer` is unchanged: it drives the same API and calls `poll()` from the
   multiplayer loop.

## 4. File map (289 paths)

| group | paths | what it is |
|---|---:|---|
| `modules/webrtc_native/` | 9 | new native module: adapter classes, registration, `config.py`, `SCsub`, README |
| `modules/webrtc/webrtc_peer_connection.cpp` | 1 | GDExtension takeover rejection + error message |
| `thirdparty/libdatachannel/` (incl. top-level license/README/VENDORING) | 136 | libdatachannel 0.24.6: public headers, sources, `src/impl`, Mbed TLS 4 port |
| `thirdparty/libdatachannel/deps/libjuice/` | 47 | ICE/STUN/TURN |
| `thirdparty/libdatachannel/deps/usrsctp/` | 68 | SCTP (`usrsctplib` only + license/README) |
| `thirdparty/libdatachannel/deps/plog/` | 28 | header-only logging |

## 5. Configuration and build

- Module option: `module_webrtc_native_enabled` (default `yes`, native platforms only).
- Excluded automatically on `web` (`config.py`), when `module_webrtc_enabled` or
  `module_mbedtls_enabled` is off, or when `builtin_mbedtls=no`.
- Build profile: "WebRTC" entry in the Engine Compilation Configuration Editor (§2.4).
- Third-party source lists live in `modules/webrtc_native/SCsub` (no CMake); ~105 TUs:
  62 libdatachannel (32 root + 30 `impl`), 21 libjuice, 23 usrsctp. libdatachannel is C++17
  with **exceptions enabled** for those TUs (Godot builds `-fno-exceptions`); warnings are
  disabled for the vendored trees; TLS objects get the engine Mbed TLS config defines.
- Platform link needs: Windows `ws2_32 iphlpapi bcrypt`, Linux `pthread`; macOS none extra.
- **Module link dependency (GNU ld, 2026-12-08):** `config.py` declares
  `env.module_add_dependencies("webrtc_native", ["mbedtls"])`. GNU ld resolves archives in
  command-line order and does not rescan, so without the dependency `libmodule_mbedtls` is linked
  before `libmodule_webrtc_native` and `rtc::mbedtls::check()`'s `mbedtls_strerror` stays
  undefined; macOS ld64 rescans archives, which is why the macOS build linked without it.
- **MinGW portability (2026-12-08):** the usrsctp sources need `min`/`max` macros on Windows
  (Godot defines `NOMINMAX` globally and usrsctp's `user_environment.h` only defines its own
  fallbacks for non-Windows compilers), and the libdatachannel TUs need `JUICE_STATIC` so
  `<juice.h>` declares static functions instead of `dllimport` ones (`__imp_juice_*` link errors).
- Fast native templates are built per project, so WebRTC code is part of each native export's
  template; the option/profile flag participates in the build command and must be part of the
  Grit profile-tree identity (see §9).

## 6. Platform support

| target | built? | WebRTC implementation |
|---|---|---|
| macOS Fast (arm64 / universal) | yes | this module |
| Linux Fast (x86_64 / arm64) | yes | this module |
| Windows Fast (x86_64 / arm64) | yes | this module (built and exported on Windows 11 / MinGW-w64, 2026-12-08) |
| HTML5 Fast (web) | **no** | browser `RTCPeerConnection` via `modules/webrtc`'s JS implementation |
| Android/iOS/visionOS | not wired | GDExtension or platform support only (out of scope, as before) |

## 7. How to modify / regenerate

1. Edit the applied tree (`/tmp/godot48-patched` or another worktree), never the generated patch.
2. Keep [`0008-webrtc-native.layer`](0008-webrtc-native.layer) authoritative: new or removed
   files must be added/removed there; `tools/make-patches.sh` diffs only listed paths.
3. **Ownership history:** `editor/settings/editor_build_profile.h` was listed in `0005`, moved
   to this layer (with the previously unowned `.cpp`) so the WebRTC entry was self-contained,
   and moved again to `0009-modules-brotli`, which adds the "Brotli Compression" entry to the
   same arrays. The "WebRTC" rows are therefore in `0009`'s diff, not this patch; edit that
   layer's README/file map when touching those files.
4. Re-vendoring a dependency: replace the tree at the pinned version, refresh
   `thirdparty/libdatachannel/VENDORING.md` (and the Mbed TLS 4 port if the TLS code moved),
   add/remove paths in the `.layer`, then regenerate. Keep `RTC_ENABLE_MEDIA=0`/
   `RTC_ENABLE_WEBSOCKET=0`/`USE_MBEDTLS=1` and the engine Mbed TLS config defines consistent
   with this README.
5. Regenerate and prove the bundle: `./tools/make-patches.sh /tmp/godot48-patched`, then
   `./tools/apply.sh` on a pristine checkout at the pinned commit and confirm the ten
   `.patch` files regenerate byte-identically.
6. Rebuild the editor and re-export Fast templates after changing the module or its sources
   (native templates are per project; clear `<engine>/out/grit-profiles/` if a tree predates
   an engine revision).
7. Never renumber layers; `0099` stays last.

## 8. Verification

```sh
# Build the editor with the module (toolchain flags as in 0007):
#   scons platform=macos target=editor -j10 production=yes lto=none vulkan=yes \
#     vulkan_sdk_path=… module_webrtc_native_enabled=yes ccflags=…

# The editor reports the built-in implementation at runtime (no "No default WebRTC
# extension configured." warning) and native exports need no addon or library.

# 1. Bundle still applies cleanly and reproduces itself byte-identically
./tools/apply.sh /tmp/fg-webRTC-check        # all 10 patches ok
./tools/make-patches.sh /tmp/fg-webRTC-check # cmp against patches/*/*.patch

# 2. WebRTC without a separate library (native Fast export of a test project):
#    - WebRTCPeerConnection.create() returns a working native object
#    - two exports connect over STUN/TURN, exchange data-channel packets in both directions
#    - WebRTCMultiplayerPeer creates/joins a game
#    - `otool -L`/`ldd`/`dumpbin` on the exported binary show no WebRTC library,
#      and the export contains no webrtc-native addon/dylib
#    - a project still shipping the old .gdextension prints the rejection error

# 3. HTML5 unchanged: web templates still build without this module and use the browser
#    WebRTC implementation (no libdatachannel symbols in godot.wasm).

# 4. Excluding it: save a build profile with the "WebRTC" entry unchecked
#    ({"module_webrtc_native_enabled": false}) and verify the export's build log/args and
#    that the resulting binary does not contain libdatachannel code, while the rest of the
#    export is unchanged.
```

### 8.1 Evidence recorded when the layer was written (2026-12-05)

- Editor build from this tree with `module_webrtc_native_enabled=yes`: successful, including
  the stock `modules/webrtc` change and the build-profile editor change.
- Loopback data-channel test (two `WebRTCPeerConnection`s in one process, SDP + trickle ICE
  relayed between their signals, host candidates): `RESULT: PASS`, channel opened and a
  `PackedByteArray` round-tripped.
- `WebRTCMultiplayerPeer` test (server id 1 + client id 2 in one process, negotiated channels):
  client connection status `CONNECTED`, server `peer 2 connected`, packet delivered.
- GDExtension rejection: `set_default_extension("WebRTCLibPeerConnection")` prints the error and
  the default stays `WebRTCPeerConnectionNative`; a project containing
  `addons/webrtc_native/webrtc_native.gdextension` triggers the startup report.
- Build-profile exclusion: a macOS template dry-run with
  `{"module_webrtc_native_enabled": false}` lists **0** libdatachannel/webrtc_native objects,
  while the default dry-run lists 106 vendored objects + 3 module objects.
- Native Fast export of the loopback project (macOS Fast preset, `grit/optimize=Speed`,
  `lto=none`, template built by Grit from the toolchain engine source): the exported
  `.app` ran the same two-peer data-channel test and printed `RESULT: PASS`; `otool -L` on the
  exported binary lists only system frameworks (no WebRTC dylib/framework), and the bundle
  contains no `*webrtc*`/`*datachannel*` library files. Exported `Contents/MacOS` binary:
  **56,517,056 B (53.89 MiB)**.
- Build-profile exclusion measured on the same project/preset with a profile containing
  `{"module_webrtc_native_enabled": false}`: the second export built a separate template with
  **0** libdatachannel/webrtc_native compile lines, `ClassDB.class_exists("WebRTCPeerConnectionNative")`
  is false and `WebRTCPeerConnection.new()` falls back to the extension base with the stock
  "No default WebRTC extension configured." warning. Binary: **55,455,024 B (52.88 MiB)** —
  the module costs **+1,062,032 B ≈ +1.01 MiB (+1.91 %)** in a macOS arm64 release export with
  `grit/optimize=Speed` and `lto=none` (unused code is dropped by the macOS linker's dead-strip).
- HTML5: the module is not built (`config.py` returns false for `web`). A Fast HTML5 export of
  the same test project (build log: `platform=web … webgpu=yes opengl3=no`, **0**
  libdatachannel/webrtc_native compile lines) boots in headless Chrome 158 as
  `WebGPU 1.0 - Forward+`, `Emscripten 6.0.12, single-threaded`: the browser implementation is
  used unchanged (`WebRTCPeerConnectionJS`/`WebRTCDataChannelJS`, native classes absent), two
  in-page peers connect over host candidates, the data channel opens, the packet round-trips
  (`RESULT: PASS`) and the console shows **0 errors/warnings**. The export's `index.wasm`
  contains **0** libdatachannel/usrsctp/`WebRTCPeerConnectionNative` symbols while `index.js`
  carries the browser `RTCPeerConnection` glue. Note the web implementation requires the app to
  call `set_local_description()` from the `session_description_created` handler (the native
  adapter sets it internally); the verification script was made portable accordingly and passes
  on both natively and on web.
- HTML5: the module is not built (`config.py` returns false for `web`). A Fast HTML5 export of
  the same test project (build log: `platform=web … webgpu=yes opengl3=no`, **0**
  libdatachannel/webrtc_native compile lines) boots in headless Chrome 158 as
  `WebGPU 1.0 - Forward+`, `Emscripten 6.0.12, single-threaded`: the browser implementation is
  used unchanged (`WebRTCPeerConnectionJS`/`WebRTCDataChannelJS`, native classes absent), two
  in-page peers connect over host candidates, the data channel opens, the packet round-trips
  (`RESULT: PASS`) and the console shows **0 errors/warnings**. The export's `index.wasm`
  contains **0** libdatachannel/usrsctp/`WebRTCPeerConnectionNative` symbols while `index.js`
  carries the browser `RTCPeerConnection` glue. Note the web implementation requires the app to
  call `set_local_description()` from the `session_description_created` handler (the native
  adapter sets it internally); the verification script was made portable accordingly and passes
  on both natively and on web.

### 8.2 Cross-platform validation (2026-12-08, Windows 11 + WSL2)

The module was built for the first time on Windows (MinGW-w64 GCC 16.2.0) and on Linux
(bundled jammy GCC 11 / glibc 2.35 from the toolchain) from the same tree:

- Windows editor: `godot.windows.editor.x86_64.exe` (159,720,960 B, MinGW-w64 GCC 16.2.0) builds,
  boots headless, registers `WebRTCPeerConnectionNative`, and exports a runnable `Windows Fast`
  game (`Game.exe` 88,565,216 B + 7,476 B pack, prints `1000`).
- Linux editor: `godot.linuxbsd.editor.x86_64` (147,749,192 B, bundled jammy GCC 11.2/glibc 2.35)
  builds and boots headless; the `tests=yes` build passes the engine suites (13/13 cases,
  492/492 assertions) and exports a runnable `Linux Fast` game (`Game.x86_64` 75,900,048 B +
  7,476 B pack, prints `1000`).
- The three build fixes above were required; they are the Linux/MinGW half of the layer (the
  macOS build never compiled the Windows-only code paths). The GNU-ld link-order defect also hit
  Windows, so the `config.py` dependency is not Linux-specific.

## 9. Limits and gotchas

- **License:** libdatachannel and libjuice are MPL-2.0 (file-level copyleft; static linking is
  allowed, modified MPL files are published in this layer). usrsctp BSD-3, plog MIT, adapter
  code MIT. Keep `LICENSE` files and `VENDORING.md` when re-vendoring.
- **Mbed TLS coupling:** this layer depends on the engine's Mbed TLS 4.1.2 API. Upstream
  libdatachannel targets Mbed TLS 3.x; do not reintroduce Mbed TLS 3 headers or a second
  Mbed TLS copy. If the engine's Mbed TLS is upgraded, re-check
  `certificate.cpp`/`tlstransport.cpp`/`dtlstransport.cpp`.
- **Data channels only.** Media/RTP/SRTP and WebSockets are compiled out; enabling them later
  means adding libsrtp, `RTC_ENABLE_MEDIA=1` and `MBEDTLS_SSL_DTLS_SRTP` to the engine config.
- **Exceptions:** libdatachannel throws internally; only its TUs (and the adapter) are
  compiled with exceptions enabled. Keep `-fexceptions`/`/EHsc` in the module env, and keep
  exception-using code behind the adapter boundary (catch to `Error`).
- **Poll cadence:** `WebRTCPeerConnection.poll()` must run every frame for signaling signals
  to be emitted; `WebRTCMultiplayerPeer` does this itself, plain API users must call it.
- **GDExtension coexistence:** the old addon is rejected on purpose. The startup scan is a
  best-effort convenience (the authoritative error is `set_default_extension`). If a project
  needs a *different* WebRTC backend (e.g. a custom GDExtension), it must not use the
  `WebRTCLib*` names and must accept that the built-in implementation is the default.
- **Template staleness:** the module flag is part of the export build; changing it must
  rebuild the per-project template. Delete `<engine>/out/grit-profiles/*` after engine changes
  and keep the Grit profile-tree key including the module flag.
- **No ICE server = no connectivity:** real deployments need STUN (and usually TURN) just like
  the GDExtension.

## 10. Related layers

- [`../0001-modules-grit/README.md`](../0001-modules-grit/README.md) — per-project template
  builds, preset options and host-only native compilation (why the module is built into each
  native export's template).
- [`../0002-modules-cffi/README.md`](../0002-modules-cffi/README.md) — GDExtension-to-module
  precedent (porting, web exclusion, ClassDB surface).
- [`../0003-web-html5-fast-export/README.md`](../0003-web-html5-fast-export/README.md) — web
  platform; HTML5 exports keep the browser WebRTC path and never build this module.
- [`../0005-engine-renderer-patches/README.md`](../0005-engine-renderer-patches/README.md) —
  build-profile editor header ownership moved here.
- [`../0006-thirdparty-vendored/README.md`](../0006-thirdparty-vendored/README.md) — vendored
  source-drop pattern used for this layer's third-party trees.
- [`../0007-tools-fixtures-docs/README.md`](../0007-tools-fixtures-docs/README.md) —
  `tools/grit_build.py` (module flag/build profile plumbing, profile-tree identity) and the
  toolchain used to build/test.
- [`../0099-misc/README.md`](../0099-misc/README.md) — version identity of the application and
  the built templates.
