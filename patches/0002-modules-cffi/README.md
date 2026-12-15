# 0002-modules-cffi — CFFI FFI module (editor, native templates and API-compatible web runtime)

- **Layer paths:** `modules/cffi/` — 57 paths, **all additions**: `0002-modules-cffi.patch` has 57 `new file mode` entries, 0 modified, 0 deleted. Nothing outside `modules/cffi/` is changed.
- **Files covered:** 57 listed paths (map in [§4](#4-file-map-57-paths)); authoritative list [`0002-modules-cffi.layer`](0002-modules-cffi.layer). Keep the two in sync when adding a file.
- **Order:** applied **2 of 10**, after [`../0001-modules-grit/README.md`](../0001-modules-grit/README.md), before [`../0003-web-html5-fast-export/README.md`](../0003-web-html5-fast-export/README.md).
- **Upstream base:** Godot 4.8-stable (`6b1d9928daae3867beddb1110a99468b4b09cf34`), pinned in [`../upstream.lock`](../upstream.lock).
- **Related layers:** [`../0001-modules-grit/README.md`](../0001-modules-grit/README.md) (Grit export plugin — no longer refuses HTML5 projects that use CFFI), [`../0003-web-html5-fast-export/README.md`](../0003-web-html5-fast-export/README.md) (web platform; the JavaScriptBridge callback return-value fix and web template flags), [`../0005-engine-renderer-patches/README.md`](../0005-engine-renderer-patches/README.md) (the only other engine-layer GDScript surface in the stack: the MABA 3 enum constants, `WorkerThreadPool.get_thread_count()` and `OS.get_thread_count()`). Build flags are driven by layer 0007 (`tools/grit_build.py`). Top-level inventory: [`../../README.md`](../../README.md).

## 1. Purpose

**CFFI is native FFI from GDScript**: it loads a shared library, looks up exported functions and globals, calls them against a user-declared prototype, and wraps native memory in refcounted, typed objects.

- **Library handles:** `CFFI.open(name_or_path)` → `CFFILibraryHandle`; `get_function()` / `get_global()` wrap `dlsym`/`GetProcAddress`.
- **Function pointers:** `CFFIFunction` (address + `ffi_cif` prototype) with `invoke(...)`/`invokev([...])`; `CFFICallableFunction` is a native function pointer that calls back into a GDScript `Callable`.
- **Types:** `CFFIType` with pointer (`CFFIPointerType`), fixed-array (`CFFIArrayType`) and struct (`CFFIStructType`) specializations; `find_type()` parses C-ish type strings, `define_struct()` builds a layout from an ordered `Dictionary`.
- **Pointers/memory:** `CFFIPointer` (non-owning), `CFFIOwnedValue` (allocated + freed on last reference), `CFFISpan`/`CFFIOwnedArray` (pointer + length), `memcpy`/`memmove`/`memset`/`memcmp`/`memequal`, null-terminated string buffers, struct-field access, `Packed*Array` copies.
- **Streams:** `StreamPeerCFFIPointer` exposes a native buffer as a `StreamPeer`, so existing pack/unpack helpers work on native memory.

**Why a module, not a GDExtension.** The C++ sources are compiled into the editor/template with the module system and registered at `MODULE_INITIALIZATION_LEVEL_SCENE`; there is no `.gdextension` and nothing to install at runtime. It is a port of the standalone `godot-cffi` GDExtension: two godot-cpp conveniences the engine lacks are shimmed in `modules/cffi/cffi_compat.hpp` — variadic `Array::make(...)` and `String % Variant` (mapped to `String::sprintf`).

**Platforms.** `modules/cffi/config.py` enables `macos`, `linuxbsd`, `windows` and `web`. Native targets use libffi and the OS dynamic loader. Windows needs a libffi prefix at build time (`cffi_libffi_path`); macOS uses the SDK's libffi; Linux uses the distro's or the toolchain's prefix. The **HTML5/WebGPU templates contain the same 14 CFFI classes and the `CFFI` singleton** through a wasm FFI/type layer (§7.4): memory/type/pointer/array/struct/stream operations run on wasm linear memory, while native library calls go through a JavaScript provider bridge. Native dynamic libraries cannot be loaded in a browser, and the web export gate is removed — projects may keep CFFI code in their GDScript.

## 2. Architecture

### 2.1 Registration and the singleton

`modules/cffi/register_types.cpp` is the entire registration surface. At `MODULE_INITIALIZATION_LEVEL_SCENE` it registers **13 abstract classes** + **1 concrete class** — `CFFIScope`, `CFFILibraryHandle`, `CFFIFunction`, `CFFICallableFunction`, `CFFIType`, `CFFIArrayType`, `CFFIPointerType`, `CFFIStructType`, `CFFIPointer`, `CFFISpan`, `CFFIOwnedArray`, `CFFIOwnedValue`, `CFFI` with `GDREGISTER_ABSTRACT_CLASS`, and `StreamPeerCFFIPointer` with `GDREGISTER_CLASS` — then calls `CFFI::get_or_create_singleton()`; the matching `uninitialize_cffi_module()` calls `CFFI::delete_singleton()`.

`CFFI` is a plain `Object` (not `RefCounted`), created once and added with `Engine::add_singleton(Engine::Singleton("CFFI", …))`, so `Engine.has_singleton("CFFI")` is true and scripts write `CFFI.find_type(...)`, `CFFI.open(...)`, `CFFI.memcpy(...)`. It is registered abstract, so `CFFI.new()` is a GDScript parse error. It owns the global `CFFIScope` (`scope` property, `get_scope`); `CFFIScope::_get()` resolves unknown property names through the type parser, which is why `CFFI["int32_t"]` and `CFFI["int *"]` return a `CFFIType` (`CFFI::_get()` forwards to the same scope). Every class except `StreamPeerCFFIPointer` is abstract and `RefCounted`-based: instances come from the API and free themselves when unreferenced.

### 2.2 Class hierarchy and ownership model

The full 14-class table is in [§2.6](#26-gdscript-api-inventory). Ownership rules:

- **`CFFIPointer` never owns memory** — it is `element_type` + a raw `uint8_t *`; the user decides whether the address is valid. `offset_by(n)` (in elements) and `cast_elements(type)` create new views of the same address; `duplicate()`/`duplicate_array(n)` copy into owned wrappers; `get_field()`/`to_dictionary()` only apply to structs.
- **`CFFIOwnedValue`** owns one value: `memalloc()` in the constructor, `memfree()` in the destructor. Returned by `CFFIType::alloc()`, `CFFIPointer::duplicate()` and by native functions/struct fields that return a struct by value. `alloc(true)` (default) zero-fills; `alloc(false)` leaves garbage.
- **`CFFISpan`** is pointer + count, non-owning; **`CFFIOwnedArray`** allocates `count * element_size` and frees on destruction. Returned by `CFFIType::alloc_array()`, `CFFIPointer::duplicate_array()`, `CFFISpan::duplicate()` and by functions returning arrays. Span element access is bounds-checked (out-of-range errors and returns `null`/`false`).
- **`CFFILibraryHandle`** owns the OS handle (`dlopen`/`LoadLibrary`; `dlclose`/`FreeLibrary` in its destructor) and is also a **scope**: structs defined on a handle are local to it, and `find_type()` falls back to the global scope, so two libraries can define the same struct name differently. `CFFI.define_struct()` defines into the global scope.
- **`CFFIFunction`** holds name, code address, `ffi_cif`, return type and `CFFITypeTuple` argument types. **`CFFICallableFunction`** also owns an `ffi_closure` plus the `Callable`; keep it alive while native code can call it (the closure stores a raw `this`).
- **`CFFIType`** wraps an `ffi_type`; the specializations add layout (element type / length / field map + offsets). `CFFIStructType` multiply inherits `CFFITypeTuple` to supply libffi's `ffi_type.elements`.

### 2.3 Type parsing (`cffi_type_parser.*`)

`CFFITypeParser::parse()` is a hand-written single pass (it used to compile two `RegEx` per call). Grammar as implemented and verified:

| Input | Result |
|---|---|
| `int`, `double`, `size_t`, `uint32_t`… | base type from the scope's builtin map |
| optional leading `const` / `volatile` | accepted, ignored for layout |
| `int *`, `int **`, `const char **` | one pointer level per `*` |
| `int[4]`, `int[ 4 ]`, `int[3][4]` | fixed array levels (nested arrays build array-of-array) |
| `int[]` | a **pointer**, not a zero-length array |
| `int[0]` | zero-length (flexible) array member |

Deliberate quirks (see the source comments): only **one** leading qualifier (`"const volatile int"`, trailing `"int *const"` fail); qualifiers match as bare prefixes without a word boundary (`"constant"` parses as `ant`, then fails as unknown); text between levels is skipped (`"int !!! *"` parses as `int *`); **multi-word C names do not parse** (`"unsigned int"`, `"unsigned char"`, `"long double"`, `"long long"`, `"complex float"` all fail). `CFFIScope::setup_builtin_types()` still registers those multi-word aliases (from the GDExtension), but no GDScript path can reach them because `find_type` parses the name first. Resolvable names: `void`, `uint8`…`uint64`, `sint8`…`sint64`, `uint8_t`…`uint64_t`, `char`, `short`, `int`, `long`, `float`, `double`, `pointer`, `bool`, `size_t`, `ssize_t`, `intptr_t`, `uintptr_t`, `char16_t`, `char32_t`, `real_t` (aliases report the target type's name, e.g. `size_t` → `uint64`).

### 2.4 Calling native functions

- `CFFILibraryHandle::get_function(name, return_type, argument_types, is_variadic)` resolves the symbol and builds a `CFFIFunction`; `ffi_prep_cif()` gets the return `ffi_type` and an `ffi_type**` built from a `CFFITypeTuple`. Array argument types decay to pointers, as in C. `CFFI.get_function_at(pointer, …)` does the same for a raw address / `CFFIPointer` / `CFFIFunction` (COM/vtable methods, callbacks stored in structs, `dlsym`/`GetProcAddress` results).
- Per call, `CFFIValueTuple` packs all GDScript arguments into one `PackedByteArray` and hands their addresses to `ffi_call()`. Conversions: scalars become the C value; a **`String`** for a pointer parameter becomes a null-terminated buffer of the element width (1/2/4 B → UTF-8/16/32) carried inside the argument blob, with the pointer fixed up if the blob reallocates; **`Packed*Array`** arguments pass their data pointer; `CFFIPointer`/`CFFISpan`/`CFFIFunction` pass their address/code address. The caller's `Array` keeps the Variants alive for the synchronous call. Returns: scalars/structs ≤16 B use a stack buffer; larger returns use a heap `PackedByteArray`; structs by value become `CFFIOwnedValue`, array returns become owned arrays.
- `invoke(...)` is a `bind_vararg_method`; `invokev(args: Array)` takes an array. Both require an argument count matching the declared prototype.
- **Variadic:** `is_variadic` exists on `get_function()`/`get_function_at()` and relaxes the arity check in `invoke`/`invokev`, but the header says "for now, it's ignored" and that is true: `ffi_prep_cif` is built from the full declared list, so every argument — including the variadic ones — still needs a declared type and a converted value. Declare the full prototype; type-less extra arguments cannot be passed.
- `create_function(callable, return_type, argument_types)` wraps a GDScript `Callable` in an `ffi_closure`: `CFFICallableFunction::closure_handler` converts native args to Variants, calls `callable.callv()`, converts the result back and errors if the Callable is no longer valid.

### 2.5 Structs, arrays, pointers, spans, streams

- `define_struct()` builds a `CFFIStructType` from an ordered `Dictionary` (`field → type string or CFFIType`). Insertion order **is** memory order. Size/alignment/offsets come from `ffi_get_struct_offsets()`; values convert to/from `Dictionary`, can be copied from a `CFFIPointer` of the same struct type, and flexible-array (zero-sized) fields share the next field's FFI slot while still reporting correct offsets.
- Array element reads use the element converter: an `int[3]` field reads back as a `CFFIOwnedArray` of 3 ints. Array-typed fields/arguments accept a matching `Packed*Array`, a `CFFISpan` or a `CFFIPointer` (copied up to the declared byte size). `CFFIArrayType.alloc_array(n)` allocates **n elements of the array type** (e.g. `int[3]` → n × 3 ints); use the element type's `alloc_array` for a flat array.
- `CFFISpan` adds `subspan()`, `get_pointer()`, `is_empty()`, `duplicate()` and whole-span `to_*_array()` / `get_string_from_*()` readers; readers check element width and error on mismatch. `CFFI.get_pointer(value)` makes a non-owning pointer to a `String`'s UTF-32 data (`char32_t` alias) or a `Packed*Array`'s data — valid only while that value exists and is unmodified.
- `StreamPeerCFFIPointer` implements the `StreamPeer` virtuals over a `CFFIPointer` with `size_in_bytes` and a byte cursor (`seek`, `get_position`, `clear`), so inherited helpers (`get_u8`, `put_utf8_string`, `get_utf8_string`, …) work on native memory. Setting the pointer resets the cursor; `clear()` zeroes the buffer.

### 2.6 GDScript API inventory

**Totals (verified against the built editor's ClassDB, §7.2):** 14 classes, **98 methods** (77 explicit + **21 property accessors**), **17 properties**, 1 engine singleton (`CFFI`). The only other GDScript surface in the stack is in [`../0005-engine-renderer-patches/README.md`](../0005-engine-renderer-patches/README.md) (the MABA 3 enum constants, `WorkerThreadPool.get_thread_count()` and `OS.get_thread_count()`), so this layer is the entire CFFI method/property addition of the stack. `static` in a signature means it is called on the class (`CFFI.memcpy(...)`). Getter/setter methods appear in the property *Accessors* column, not as separate method rows; they are counted in the 98.

```gdscript
# Type lookup, allocation and value access (verified; prints 4 4 then 42).
var int_type: CFFIType = CFFI.find_type("int")
print(int_type.get_size(), " ", int_type.get_alignment())
var value := int_type.alloc()                                # CFFIOwnedValue
value.set_value(42)
print(value.get_value())
var buf: PackedByteArray = CFFI.null_terminated_utf8_buffer("hi")   # size 3

# Open a library and call a function (macOS example; Linux "libm.so.6", Windows "msvcrt.dll").
# Bare names without a "." get the platform suffix appended.
var lib := CFFI.open("libSystem.B.dylib")                      # CFFILibraryHandle
var cos_fn := lib.get_function("cos", "double", ["double"])    # CFFIFunction
print(cos_fn.invokev([0.5]))                                    # 0.87758256189037
# A GDScript String converts to a null-terminated buffer for a pointer parameter:
var strlen_fn := lib.get_function("strlen", "size_t", ["const char *"])
print(strlen_fn.invokev(["hello"]))                            # 5
```

> The old doc's commented `get_function` example passed `CFFI.find_type("double").alloc()` — an owned pointer object — as the `double` argument, which converts the object to `0.0` (result `1.0`). Pass the value or `arg.get_value()`; corrected above.

| Class | Inherits | Abstract | Summary |
|---|---|---|---|
| `CFFI` | `Object` | yes | The global FFI type scope and entrypoint for opening libraries. |
| `CFFIScope` | `RefCounted` | yes | CFFI type scopes, so that different libraries can have distinct struct definitions with the same name. |
| `CFFILibraryHandle` | `CFFIScope` | yes | Native dynamic library handle, where native functions live. |
| `CFFIFunction` | `RefCounted` | yes | Object that represents a native function pointer. |
| `CFFICallableFunction` | `CFFIFunction` | yes | A native function that invokes a user provided Callable. |
| `CFFIType` | `RefCounted` | yes | Godot class that represents an FFI type. |
| `CFFIArrayType` | `CFFIType` | yes | CFFIType specialized for array types. |
| `CFFIPointerType` | `CFFIType` | yes | CFFIType specialized for pointer types. |
| `CFFIStructType` | `CFFIType` | yes | CFFIType specialized for Struct types. |
| `CFFIPointer` | `RefCounted` | yes | FFI pointers wrapped in a RefCounted object. |
| `CFFIOwnedValue` | `CFFIPointer` | yes | Godot object that stores a pointer with managed memory, which is released automatically. |
| `CFFISpan` | `RefCounted` | yes | Object that provides access to a finite number of contiguous elements in memory. |
| `CFFIOwnedArray` | `CFFISpan` | yes | Godot object that stores an array with managed memory, which is released automatically. |
| `StreamPeerCFFIPointer` | `StreamPeerExtension` | no | A stream peer used to handle binary data streams from native pointers. |

#### `CFFI` — inherits `Object`; the global FFI type scope and entrypoint for opening libraries

| Method | Signature | Description |
|---|---|---|
| `create_function` | `create_function(callable: Callable, return_type: Variant, argument_types: Array = []) -> CFFICallableFunction` | Create a new native function from a Callable and the function's prototype. |
| `define_struct` | `define_struct(name: String, fields: Dictionary) -> CFFIStructType` | Defines a new struct type. |
| `find_type` | `find_type(name: String) -> CFFIType` | Finds a type by name. |
| `get_function_at` | `get_function_at(pointer: Variant, return_type: Variant, argument_types: Array = [], is_variadic: bool = false) -> CFFIFunction` | Wraps a raw code address into a CFFIFunction that can be invoked from script. |
| `get_pointer` | `get_pointer(value: Variant) -> CFFIPointer` | Returns a pointer to the memory of value. |
| `memcmp` | `static memcmp(s1: CFFIPointer, s2: CFFIPointer, size_bytes: int) -> int` | Compares the first size_bytes from s1 against s2. |
| `memcpy` | `static memcpy(dest: CFFIPointer, src: CFFIPointer, size_bytes: int) -> CFFIPointer` | Copies size_bytes bytes of memory from src to dest. |
| `memequal` | `static memequal(s1: CFFIPointer, s2: CFFIPointer, size_bytes: int) -> bool` | Compares the first size_bytes from s1 against s2, returning whether both ranges hold the same bytes. |
| `memmove` | `static memmove(dest: CFFIPointer, src: CFFIPointer, size_bytes: int) -> CFFIPointer` | Copies size_bytes bytes from src to dest, allowing overlap. |
| `memset` | `static memset(dest: CFFIPointer, byte_value: int, size_bytes: int) -> CFFIPointer` | Writes size_bytes bytes of value byte_value to dest. |
| `null_terminated_ascii_buffer` | `static null_terminated_ascii_buffer(str: String) -> PackedByteArray` | Like `String.to_ascii_buffer()`, with a trailing NUL. |
| `null_terminated_utf8_buffer` | `static null_terminated_utf8_buffer(str: String) -> PackedByteArray` | Like `String.to_utf8_buffer()`, with a trailing NUL. |
| `null_terminated_utf16_buffer` | `static null_terminated_utf16_buffer(str: String) -> PackedByteArray` | Like `String.to_utf16_buffer()`, with a trailing NUL (two zero bytes). |
| `null_terminated_utf32_buffer` | `static null_terminated_utf32_buffer(str: String) -> PackedByteArray` | Like `String.to_utf32_buffer()`, with a trailing NUL (four zero bytes). |
| `null_terminated_wchar_buffer` | `static null_terminated_wchar_buffer(str: String) -> PackedByteArray` | Like `String.to_wchar_buffer()`, with a trailing NUL (`sizeof(wchar_t)` zero bytes). |
| `open` | `open(name_or_path: String) -> CFFILibraryHandle` | Opens a native library by its name or file path. |

| Property | Type | Default | Accessors (ClassDB methods) | Description |
|---|---|---|---|---|
| `scope` | `CFFIScope` | `None` | `get_scope` / — | The global FFI type scope. |

#### `CFFIScope` — inherits `RefCounted`; type scopes (distinct struct definitions per library)

| Method | Signature | Description |
|---|---|---|
| `create_function` | `create_function(callable: Callable, return_type: Variant, argument_types: Array = []) -> CFFICallableFunction` | Create a new native function from a Callable and the function's prototype. |
| `define_struct` | `define_struct(name: String, fields: Dictionary) -> CFFIStructType` | Defines a new struct type. |
| `find_type` | `find_type(name: String) -> CFFIType` | Finds a type by name. |

#### `CFFILibraryHandle` — inherits `CFFIScope`; native dynamic library handle

| Method | Signature | Description |
|---|---|---|
| `get_function` | `get_function(name: String, return_type: Variant, argument_types: Array = [], is_variadic: bool = false) -> CFFIFunction` | Get the function named name from the library. |
| `get_global` | `get_global(name: String, type: Variant) -> CFFIPointer` | Get a pointer to the global variable named name from the library. |

#### `CFFIFunction` — inherits `RefCounted`; a native function pointer

| Method | Signature | Description |
|---|---|---|
| `invoke` | `invoke() -> Variant` | Invoke the function forwarding the passed arguments. |
| `invokev` | `invokev(args: Array) -> Variant` | Invoke the function passing it all arguments in args. |

#### `CFFICallableFunction` — inherits `CFFIFunction`; a native function that invokes a Callable

Created with `CFFIScope.create_function()`. Keep this instance alive while native code has access to it; invoking a released instance from native code is undefined behavior.

| Property | Type | Default | Accessors (ClassDB methods) | Description |
|---|---|---|---|---|
| `callable` | `Callable` | `None` | `get_callable` / `set_callable` | Callable that is called whenever the native function is invoked. |

#### `CFFIType` — inherits `RefCounted`; an FFI type

| Method | Signature | Description |
|---|---|---|
| `alloc` | `alloc(initialize_with_zeros: bool = true) -> CFFIOwnedValue` | Allocates a new value of this type. |
| `alloc_array` | `alloc_array(size: int, initialize_with_zeros: bool = true) -> CFFIOwnedArray` | Allocates a new array with size elements of this type. |

| Property | Type | Default | Accessors (ClassDB methods) | Description |
|---|---|---|---|---|
| `alignment` | `int` | `None` | `get_alignment` / — | FFI type's alignment in bytes. |
| `name` | `String` | `None` | `get_name` / — | Type's name. |
| `size` | `int` | `None` | `get_size` / — | FFI type's size in bytes. |

#### `CFFIArrayType` — inherits `CFFIType`; array types

| Method | Signature | Description |
|---|---|---|
| `from` | `static from(type: Variant, length: int) -> CFFIArrayType` | Creates a new CFFIArrayType with the specified element type and length. |

| Property | Type | Default | Accessors (ClassDB methods) | Description |
|---|---|---|---|---|
| `element_type` | `CFFIType` | `None` | `get_element_type` / — | Type of the array elements. |
| `length` | `int` | `None` | `get_length` / — | Number of elements in the fixed array. |

#### `CFFIPointerType` — inherits `CFFIType`; pointer types

| Method | Signature | Description |
|---|---|---|
| `from` | `static from(type: Variant) -> CFFIPointerType` | Creates a new CFFIPointerType with the specified element type. |

| Property | Type | Default | Accessors (ClassDB methods) | Description |
|---|---|---|---|---|
| `element_type` | `CFFIType` | `None` | `get_element_type` / — | Type the pointer points to. |

#### `CFFIStructType` — inherits `CFFIType`; struct types

| Method | Signature | Description |
|---|---|---|
| `offset_of` | `offset_of(field_name: StringName) -> int` | Get the offset of the field named field_name. |
| `type_of` | `type_of(field_name: StringName) -> CFFIType` | Get the type of the field named field_name. |

#### `CFFIPointer` — inherits `RefCounted`; raw pointers wrapped in a refcounted object

This class is merely a representation of raw pointers in a Godot object. Users are responsible for knowing when a pointer is valid and managing it; misuse may crash the application and/or the editor.

| Method | Signature | Description |
|---|---|---|
| `cast_elements` | `cast_elements(element_type: Variant) -> CFFIPointer` | Get a new pointer with the same base address, but pointing to a different element type. |
| `duplicate` | `duplicate() -> CFFIOwnedValue` | Duplicate data into a new CFFIOwnedValue. |
| `duplicate_array` | `duplicate_array(size: int) -> CFFIOwnedArray` | Duplicate data into a new CFFIOwnedArray. |
| `get_field` | `get_field(field_name: StringName) -> CFFIPointer` | Get the address of a Struct or Union field named field_name. |
| `get_string_from_ascii` | `get_string_from_ascii(length: int = -1) -> String` | Get a String from this pointer, using ASCII encoding. |
| `get_string_from_utf8` | `get_string_from_utf8(length: int = -1) -> String` | Get a String from this pointer, using UTF-8 encoding. |
| `get_string_from_utf16` | `get_string_from_utf16(length: int = -1) -> String` | Get a String from this pointer, using UTF-16 encoding. |
| `get_string_from_utf32` | `get_string_from_utf32(length: int = -1) -> String` | Get a String from this pointer, using UTF-32 encoding. |
| `get_string_from_wchar` | `get_string_from_wchar(length: int = -1) -> String` | Get a String from a pointer to wchar_t. |
| `get_value` | `get_value(index: int = 0) -> Variant` | Get the value at index. |
| `offset_by` | `offset_by(offset: int) -> CFFIPointer` | Returns a new pointer pointing to the base address offset by offset elements. |
| `set_value` | `set_value(value: Variant, index: int = 0) -> bool` | Set the value at index. |
| `to_array` | `to_array(length: int) -> Array` | Get an Array with the values pointed by this pointer using get_value(). |
| `to_byte_array` | `to_byte_array(length: int) -> PackedByteArray` | Get a copy of the memory pointed by this pointer as a PackedByteArray. |
| `to_color_array` | `to_color_array(length: int) -> PackedColorArray` | Get a copy of the memory pointed by this pointer as a PackedColorArray. |
| `to_dictionary` | `to_dictionary() -> Dictionary` | Get a Dictionary representation of this value (struct values only). |
| `to_float32_array` | `to_float32_array(length: int) -> PackedFloat32Array` | Get a copy of the memory pointed by this pointer as a PackedFloat32Array. |
| `to_float64_array` | `to_float64_array(length: int) -> PackedFloat64Array` | Get a copy of the memory pointed by this pointer as a PackedFloat64Array. |
| `to_int32_array` | `to_int32_array(length: int) -> PackedInt32Array` | Get a copy of the memory pointed by this pointer as a PackedInt32Array. |
| `to_int64_array` | `to_int64_array(length: int) -> PackedInt64Array` | Get a copy of the memory pointed by this pointer as a PackedInt64Array. |
| `to_vector2_array` | `to_vector2_array(length: int) -> PackedVector2Array` | Get a copy of the memory pointed by this pointer as a PackedVector2Array. |
| `to_vector3_array` | `to_vector3_array(length: int) -> PackedVector3Array` | Get a copy of the memory pointed by this pointer as a PackedVector3Array. |
| `to_vector4_array` | `to_vector4_array(length: int) -> PackedVector4Array` | Get a copy of the memory pointed by this pointer as a PackedVector4Array. |

| Property | Type | Default | Accessors (ClassDB methods) | Description |
|---|---|---|---|---|
| `address` | `int` | `None` | `get_address` / — | Raw address as an integer. |
| `element_type` | `CFFIType` | `None` | `get_element_type` / — | Type of the pointed-to elements. |

#### `CFFIOwnedValue` — inherits `CFFIPointer`; owned single value

Allocated with `CFFIType.alloc()`; also returned by `CFFIFunction`s that return struct values. It releases its memory automatically. No additional methods or properties.

#### `CFFISpan` — inherits `RefCounted`; a finite run of contiguous elements

| Method | Signature | Description |
|---|---|---|
| `duplicate` | `duplicate() -> CFFIOwnedArray` | Duplicate data into a new CFFIOwnedArray. |
| `from` | `static from(pointer: CFFIPointer, count: int) -> CFFISpan` | Create a new span from a pointer and a count. |
| `get_pointer` | `get_pointer(index: int) -> CFFIPointer` | Get a pointer for the element at index. |
| `get_string_from_ascii` | `get_string_from_ascii() -> String` | Get a String from this span, using ASCII encoding. |
| `get_string_from_utf8` | `get_string_from_utf8() -> String` | Get a String from this span, using UTF-8 encoding. |
| `get_string_from_utf16` | `get_string_from_utf16() -> String` | Get a String from this span, using UTF-16 encoding. |
| `get_string_from_utf32` | `get_string_from_utf32() -> String` | Get a String from this span, using UTF-32 encoding. |
| `get_string_from_wchar` | `get_string_from_wchar() -> String` | Get a String from a span of wchar_t. |
| `get_value` | `get_value(index: int) -> Variant` | Get the value at index. |
| `is_empty` | `is_empty() -> bool` | Returns true if the span has no elements. |
| `set_value` | `set_value(index: int, value: Variant) -> bool` | Sets the value at index. |
| `subspan` | `subspan(from: int, count: int = -1) -> CFFISpan` | Returns part of the span from the position from with count elements. |
| `to_array` | `to_array() -> Array` | Get an Array with the values of this span using get_value(). |
| `to_byte_array` | `to_byte_array() -> PackedByteArray` | Get a copy of the memory of the span as a PackedByteArray. |
| `to_color_array` | `to_color_array() -> PackedColorArray` | Get a copy of the memory of the span as a PackedColorArray. |
| `to_float32_array` | `to_float32_array() -> PackedFloat32Array` | Get a copy of the memory of the span as a PackedFloat32Array. |
| `to_float64_array` | `to_float64_array() -> PackedFloat64Array` | Get a copy of the memory of the span as a PackedFloat64Array. |
| `to_int32_array` | `to_int32_array() -> PackedInt32Array` | Get a copy of the memory of the span as a PackedInt32Array. |
| `to_int64_array` | `to_int64_array() -> PackedInt64Array` | Get a copy of the memory of the span as a PackedInt64Array. |
| `to_vector2_array` | `to_vector2_array() -> PackedVector2Array` | Get a copy of the memory of the span as a PackedVector2Array. |
| `to_vector3_array` | `to_vector3_array() -> PackedVector3Array` | Get a copy of the memory of the span as a PackedVector3Array. |
| `to_vector4_array` | `to_vector4_array() -> PackedVector4Array` | Get a copy of the memory of the span as a PackedVector4Array. |

| Property | Type | Default | Accessors (ClassDB methods) | Description |
|---|---|---|---|---|
| `data` | `CFFIPointer` | `None` | `get_data` / — | Pointer to the first element. |
| `element_type` | `CFFIType` | `None` | `get_element_type` / — | Type of the elements. |
| `length` | `int` | `None` | `get_length` / — | Number of elements. |
| `size_bytes` | `int` | `None` | `get_size_bytes` / — | Size of the span in bytes. |

#### `CFFIOwnedArray` — inherits `CFFISpan`; owned array

Allocated with `CFFIType.alloc_array()`; also returned by `CFFIFunction`s that return array values. It releases its memory automatically. No additional methods or properties.

#### `StreamPeerCFFIPointer` — inherits `StreamPeerExtension`; a StreamPeer over a native buffer

Keeps an internal byte cursor; get/put operations happen at the cursor and advance it.

| Method | Signature | Description |
|---|---|---|
| `clear` | `clear()` | Clears the data contained in and resets the cursor. |
| `get_position` | `get_position() -> int` | Returns the current cursor position. |
| `seek` | `seek(position: int)` | Moves the cursor to the specified position. |

| Property | Type | Default | Accessors (ClassDB methods) | Description |
|---|---|---|---|---|
| `pointer` | `CFFIPointer` | `None` | `get_pointer` / `set_pointer` | Native pointer used as the underlying buffer. |
| `size` | `int` | `0` | `get_size` / `set_size` | Buffer size in elements. |
| `size_in_bytes` | `int` | `0` | `get_size_in_bytes` / `set_size_in_bytes` | Buffer size in bytes. |

### 2.7 Web runtime (API-compatible)

The web template compiles the real CFFI C++ classes against `modules/cffi/web/ffi.h`; the 14
classes, the `CFFI` singleton, all method/property bindings, and wasm32 type metadata are present
on HTML5. Type parsing, allocations, structs, pointers, arrays, spans, streams and the static
`CFFI.mem*`/`null_terminated_*` helpers operate on wasm linear memory. Native library loading is
replaced by a JavaScript provider bridge:

- At module initialization (`register_types.cpp`), `web::install()` installs
  `globalThis.__godot_cffi_web__`.
- Register providers from JavaScript (or `JavaScriptBridge.eval`) before using CFFI:

  ```js
  globalThis.__godot_cffi_web__.registerLibrary("libSystem.B.dylib", {
      OSAtomicAdd32: function(value, pointer) {
          return globalThis.__godot_cffi_web__.memory.readInt32(pointer) + value;
      }
  });
  ```

  `registerLibrary(name, library)` stores a JavaScript object; `CFFI.open(name)` succeeds when
  the name is registered or is a global object (`globalThis[name]`). `get_function(name, ...)`
  acquires a function property. Provider function arguments are JavaScript numbers for scalar
  types, integer wasm addresses for pointer arguments, and an address for struct-by-value
  arguments. Return a number/bool for scalar types, an integer address (or `null`) for pointer
  returns, and an address containing the bytes for struct-by-value returns. Use the helper's
  `memory.*` (`readInt8`/`readUint8`/`readInt16`/`readUint16`/`readInt32`/`readUint32`/
  `readFloat32`/`readFloat64`/`readCString`/`readBytes` and matching `write*`) to access wasm
  memory from JavaScript.
- A provider object may expose `globals` (`{name: address}`) or `getGlobalAddress(name)` for
  `CFFILibraryHandle.get_global()`.
- `CFFI.create_function(callable, return_type, argument_types)` registers a JavaScript callback
  wrapper and returns a `CFFICallableFunction` whose code address is a provider token. A
  JavaScript provider can invoke it with `globalThis.__godot_cffi_web__.call(token, ...args)`.
  `set_callable()` updates the backing Callable without replacing the registered callback.
- JavaScriptBridge callbacks propagate the GDScript return value back to JS (layer 0003); this
  is required for synchronous CFFI callback calls.

`ffi_call` on web dispatches provider-backed function tokens through this bridge; no native
machine code addresses are invoked. Native `.dylib`/`.so`/`.dll` files cannot be loaded in a
browser, so each native function used by shared GDScript needs a JavaScript/wasm implementation.
Provider functions must be called on the main thread; struct/array callback returns and complex
value conversion are rejected with an explicit error. Raw arbitrary integer function addresses
remain unsupported, while existing provider `CFFIFunction`s can be wrapped with
`get_function_at` (their token is preserved).

## 3. Build configuration

### 3.1 `config.py` gates (`modules/cffi/config.py`)

`can_build(env, platform)` returns `platform in ("macos", "linuxbsd", "windows", "web")`; `configure(env)` is empty. Web builds compile the real CFFI classes against `modules/cffi/web/ffi.h` and do not need libffi. `get_opts(platform)` adds one path variable:

| Option | Meaning | Required on Windows |
|---|---|---|
| `cffi_libffi_path` | libffi prefix containing `include/` and `lib/` | yes — the Windows SDK/MSVC runtime has no libffi |

### 3.2 `SCsub` and libffi linking

`SCsub` adds all `*.cpp` to `env.modules_sources`, then:

- **Windows:** `cffi_libffi_path` must be set (missing → `print_error` + `env.Exit(255)` with a vcpkg example); prepends `<prefix>/include`, adds `FFI_STATIC` (otherwise declarations are `__declspec(dllimport)` and fail against the static archive), finds a `*ffi*.lib/.a` in `<prefix>/lib` (preferring `libffi.a`/`ffi.lib` over an import library), and links it on the executable `env` as `-Wl,--whole-archive <archive> -Wl,--no-whole-archive` (whole-archive is needed because GNU ld does not pull members for references it has not seen yet).
- **macOS/Linux without a prefix:** `env.Append(LIBS=["ffi"])` — macOS ships libffi in the SDK, Linux needs libffi-dev.
- **macOS/Linux with a prefix:** prepend `<prefix>/include` and link `<prefix>/lib/libffi.a` the same whole-archive way. The Fast Linux/Windows toolchains supply this prefix; `tools/grit_build.py` passes `cffi_libffi_path=<toolchain>/libffi/linux-x86_64` or `.../libffi/3.8.0/mingw64` for native template builds and fails early when the Windows prefix is missing.
- **Web:** prepend `#modules/cffi/web` to the module include path and compile `web/*.cpp`. `web/ffi.h` supplies wasm32 `ffi_type` metadata plus stub `ffi_prep_cif`/`ffi_call`/closure primitives, so no libffi is linked. `web/cffi_web.cpp` installs the JavaScript provider bridge; `ffi_call` dispatches provider-backed addresses through it.

Sources include `<ffi/ffi.h>` on Apple, `<ffi.h>` elsewhere; complex types are registered only under `FFI_TARGET_HAS_COMPLEX_TYPE`. No libffi source is vendored in this layer.

### 3.3 `module_cffi_enabled` and per-platform status

Every module is gated by an SCons variable `module_<name>_enabled` (default yes). `module_cffi_enabled=no` removes all CFFI sources from a build that opts out. Web template builds no longer pass that flag (`tools/grit_build.py` only strips host-only flags such as `cffi_libffi_path`), so the web wasm contains the CFFI classes, singleton, memory APIs and provider bridge.

| Target | CFFI built? | How |
|---|---|---|
| macOS editor / native templates | yes | SDK libffi (`LIBS=ffi`) |
| Linux editor / native templates | yes | distro libffi, or toolchain prefix archive |
| Windows editor / native templates | yes | `cffi_libffi_path` → static libffi (`FFI_STATIC`, whole-archive) |
| HTML5/WebGPU templates | yes | wasm FFI/type layer in `modules/cffi/web/`; same classes + singleton; JS provider bridge for function calls |
| Android / iOS / visionOS / other | no | `can_build()` returns false |

## 4. File map (57 paths)

All paths under `modules/cffi/`. Order is grouped by role; the authoritative ordered list is [`0002-modules-cffi.layer`](0002-modules-cffi.layer). 5 single files + 17 `*.hpp`/`*.cpp` pairs (34) + 14 XML docs + the 4 web-runtime files = 57.

| Path | Purpose |
|---|---|
| `modules/cffi/config.py` | Module gate (`can_build` for macos/linuxbsd/windows) + `cffi_libffi_path` option. |
| `modules/cffi/SCsub` | Adds module sources; per-platform libffi include/link handling. |
| `modules/cffi/register_types.cpp` | Registers 13 abstract + 1 concrete class at SCENE level; creates/deletes the `CFFI` singleton. |
| `modules/cffi/register_types.h` | Module init/uninit entry points. |
| `modules/cffi/cffi_compat.hpp` | godot-cpp→engine shims: variadic `make_array(...)`, `String % Variant` (maps to `sprintf`). |
| `modules/cffi/cffi.hpp` / `modules/cffi/cffi.cpp` | `CFFI` singleton: global scope, `open`, static memory helpers, `get_function_at`, property lookup. |
| `modules/cffi/cffi_scope.hpp` / `modules/cffi/cffi_scope.cpp` | `CFFIScope`: builtin type table, `find_type`/`define_struct`/`create_function`, global-scope fallback. |
| `modules/cffi/cffi_library_handle.hpp` / `modules/cffi/cffi_library_handle.cpp` | `CFFILibraryHandle`: OS handle ownership, symbol lookup, `get_function`/`get_global`, platform suffix. |
| `modules/cffi/cffi_function.hpp` / `modules/cffi/cffi_function.cpp` | `CFFIFunction`: `ffi_cif` prep, `invoke`/`invokev`, argument/return conversion. |
| `modules/cffi/cffi_callable_function.hpp` / `modules/cffi/cffi_callable_function.cpp` | `CFFICallableFunction`: `ffi_closure` over a `Callable`, native↔Variant↔native marshalling. |
| `modules/cffi/cffi_type.hpp` / `modules/cffi/cffi_type.cpp` | `CFFIType`: `ffi_type` wrapper, size/alignment, scalar↔Variant, `alloc`/`alloc_array`, `from_variant`. |
| `modules/cffi/cffi_pointer_type.hpp` / `modules/cffi/cffi_pointer_type.cpp` | `CFFIPointerType`: pointer layout; accepts Packed arrays/Strings/pointers/spans/functions as pointer args. |
| `modules/cffi/cffi_array_type.hpp` / `modules/cffi/cffi_array_type.cpp` | `CFFIArrayType`: fixed-array layout, array↔Packed/Span conversions, `from`. |
| `modules/cffi/cffi_struct_type.hpp` / `modules/cffi/cffi_struct_type.cpp` | `CFFIStructType`: layout via `ffi_get_struct_offsets`, field maps, Dictionary↔struct, flexible-array offsets. |
| `modules/cffi/cffi_pointer.hpp` / `modules/cffi/cffi_pointer.cpp` | `CFFIPointer`: raw address + element type; readers, `offset_by`, `cast_elements`, `get_field`, `to_dictionary`, `_get`/`_set`. |
| `modules/cffi/cffi_owned_value.hpp` / `modules/cffi/cffi_owned_value.cpp` | `CFFIOwnedValue`: `memalloc`/`memfree` single value; struct-by-value returns. |
| `modules/cffi/cffi_span.hpp` / `modules/cffi/cffi_span.cpp` | `CFFISpan`: pointer + length, bounds-checked get/set, `subspan`, `duplicate`, string/Packed readers, `from`. |
| `modules/cffi/cffi_owned_array.hpp` / `modules/cffi/cffi_owned_array.cpp` | `CFFIOwnedArray`: `memalloc`/`memfree` array; array returns. |
| `modules/cffi/cffi_type_tuple.hpp` / `modules/cffi/cffi_type_tuple.cpp` | `CFFITypeTuple`: `LocalVector<Ref<CFFIType>>` → `ffi_type**`; filters zero-sized array fields. |
| `modules/cffi/cffi_value_tuple.hpp` / `modules/cffi/cffi_value_tuple.cpp` | `CFFIValueTuple`: packs call arguments into one `PackedByteArray`, per-argument addresses, string-pointer fixup, error index. |
| `modules/cffi/cffi_type_parser.hpp` / `modules/cffi/cffi_type_parser.cpp` | `CFFITypeParser`: type-string grammar (base name, qualifiers, `*`/`[]`/`[N]` levels). |
| `modules/cffi/stream_peer_cffi_pointer.hpp` / `modules/cffi/stream_peer_cffi_pointer.cpp` | `StreamPeerCFFIPointer`: `StreamPeerExtension` over a `CFFIPointer` with cursor, `seek`, `clear`. |
| `modules/cffi/doc_classes/CFFI.xml`, `modules/cffi/doc_classes/CFFIScope.xml`, `modules/cffi/doc_classes/CFFILibraryHandle.xml` | Class reference for the singleton and its two scope/handle classes. |
| `modules/cffi/doc_classes/CFFIFunction.xml`, `modules/cffi/doc_classes/CFFICallableFunction.xml` | Class reference for the function-pointer classes. |
| `modules/cffi/doc_classes/CFFIType.xml`, `modules/cffi/doc_classes/CFFIArrayType.xml`, `modules/cffi/doc_classes/CFFIPointerType.xml`, `modules/cffi/doc_classes/CFFIStructType.xml` | Class reference for the type classes. |
| `modules/cffi/doc_classes/CFFIPointer.xml`, `modules/cffi/doc_classes/CFFIOwnedValue.xml`, `modules/cffi/doc_classes/CFFISpan.xml`, `modules/cffi/doc_classes/CFFIOwnedArray.xml` | Class reference for the pointer/memory classes. |
| `modules/cffi/doc_classes/StreamPeerCFFIPointer.xml` | Class reference for the stream peer. |
| `modules/cffi/web/ffi.h` | Minimal libffi-compatible wasm32 type metadata (`ffi_type` globals, statuses, struct offsets, closure stubs). |
| `modules/cffi/web/cffi_web_ffi.cpp` | Web implementations of the wasm32 type metadata and no-op native FFI entry points. |
| `modules/cffi/web/cffi_web.cpp` | JavaScript provider bridge: helper install, library/function lookup, `ffi_call` dispatch, JS↔CFFI conversion, GDScript callbacks. |
| `modules/cffi/web/cffi_web.h` | Web bridge declarations and the shared `CFFIWebCallableState` for `create_function`/`set_callable`. |

Check the source counts: `grep -c . patches/0002-modules-cffi/0002-modules-cffi.layer` → 57; `grep -c '^diff --git' patches/0002-modules-cffi/0002-modules-cffi.patch` → 57.
## 5. Safety and limits

CFFI is an escape hatch: most failures are undefined behavior, not an error return.

- **Raw-pointer misuse is UB.** Stale/freed/mistyped `CFFIPointer` dereferences, a wrong `element_type`, or a `StreamPeerCFFIPointer` whose `size`/`size_in_bytes` exceeds the real buffer read/write arbitrary memory and can crash the game **or the editor**. The class reference repeats this on `CFFIPointer`, `CFFILibraryHandle.get_function`/`get_global`, `CFFICallableFunction` and the stream-peer sizes.
- **A wrong function prototype is UB.** `get_function`/`get_function_at` trust the declared return/argument types; an incorrect prototype crashes inside `ffi_call`. Free-function signatures cannot be verified from GDScript.
- **Abstract classes are not constructible.** `CFFI.new()` → parse error `Cannot construct native class "CFFI" because it is an engine singleton.`; any other CFFI class except `StreamPeerCFFIPointer` → `Native class "…" cannot be constructed as it is abstract.`
- **Pointer lifetime is the script's job.** `CFFI.get_pointer(value)` is valid only while `value` is alive and unmodified; `get_field`/`offset_by` views and pointer/span values returned from native code have the same rule.
- **Allocation contract.** Owned wrappers free themselves when the last reference dies; there is no `free()` in the API. Do not hand their addresses to native code that keeps them past the wrapper's life. `alloc(false)` / `alloc_array(n, false)` return **uninitialized** memory (garbage), not zeros.
- **Variadic:** `is_variadic` relaxes only the arity check; every argument still needs a declared type and a converted value (§2.4). Declare the full prototype.
- **`CFFICallableFunction` lifetime:** keep it alive while native code holds the function pointer; calling a released closure from native code is UB.
- **Array-type gotcha:** `CFFIArrayType.alloc_array(n)` allocates `n` elements **of the array type** (array-of-array); use the element type for a flat array.
- **`CFFI.open` path semantics on native targets (implementation):** the string goes to `dlopen`/`LoadLibrary` as-is; a bare name without `.` gets `.dylib`/`.so`/`.dll` appended. There is **no `res://` handling** (verified: a `res://…` path reaches `dlopen` verbatim and returns null). Use `ProjectSettings.globalize_path()` for editor-time files; in exported games the library must be a real file reachable by the OS — it cannot live inside the PCK. The `CFFI.xml` text (and the `cffi_library_handle.hpp` comment it came from) promising `res://` support and "directory part ignored in built games" describes the original GDExtension, not this build. On web, `CFFI.open` looks up a registered JavaScript provider instead of calling `dlopen`.
- **Web providers are app-supplied.** HTML5 builds have no dynamic loader or native system libraries. Shared GDScript that calls `CFFI.open("libSystem.B.dylib")` / `CFFI.open("AudioToolbox")` or makes callbacks still needs a JavaScript/wasm provider for every function it uses. Without one, the operation errors at runtime with the library/function name. There is no way to run the native .dylib/.so/.dll in the browser.
- **Web number precision.** Provider arguments/returns are JavaScript numbers; integers beyond ±2^53 lose precision before conversion. Pointer arguments and return addresses are passed as integer wasm addresses and must be used with the provider `memory` helpers.
- **`CFFI.get_pointer(String)`** points at internal UTF-32 data (`char32_t`-width elements), not UTF-8; pass a `String` directly to a `const char *` parameter instead, or use `null_terminated_utf8_buffer()`.
- **Editor class help is not wired in yet** (§6.4(5), §7.6): the XML files exist but are not in the built editor's class reference, so editor help shows the CFFI classes with empty descriptions.

## 6. How to modify / regenerate

### 6.1 Edit the applied tree, regenerate the patch

Never hand-edit `0002-modules-cffi.patch`; it is generated. Edit the source in an applied engine checkout (`/tmp/applytest-new`, or the build tree `/tmp/godot48-patched`), then regenerate from the repo root:

```sh
$EDITOR /tmp/applytest-new/modules/cffi/cffi.cpp
# new file? list it in the layer first — make-patches diffs only listed paths
printf '%s\n' modules/cffi/new_thing.cpp >> patches/0002-modules-cffi/0002-modules-cffi.layer
./tools/make-patches.sh /tmp/applytest-new
```

`tools/make-patches.sh` marks untracked listed files intent-to-add and writes `--binary` diffs for every layer; the READMEs are hand-maintained and are not regenerated.

### 6.2 Round-trip check

The committed bundle must reproduce byte-identically from a pristine checkout of the pinned commit (run from the repo root):

```sh
git clone https://github.com/godotengine/godot /tmp/fg-rt
git -C /tmp/fg-rt checkout 6b1d9928daae3867beddb1110a99468b4b09cf34
./tools/apply.sh /tmp/fg-rt
./tools/make-patches.sh /tmp/fg-rt
git status --porcelain -- patches      # expect empty: regenerated == committed
```

The recorded harness `/tmp/fg-verify/roundtrip.sh --from-scratch` (outside the repo) expects "all patches byte-identical".

### 6.3 Rebuild and re-dump ClassDB

ClassDB signatures come from the C++ bindings, so rebuild before verifying a surface change:

```sh
/tmp/godot48-patched/tools/build-editor.sh -Engine /tmp/godot48-patched
# no staging/install: STAGE_EDITOR=0 /tmp/godot48-patched/tools/build-editor.sh -Engine /tmp/godot48-patched

~/Applications/Godot_4.8_unofficial.app/Contents/MacOS/Godot --headless \
  --path /tmp/cffi-api-dump --script dump_api.gd      # writes res://api_dump.json
```

### 6.4 If the ClassDB surface changes

1. Update the matching `modules/cffi/doc_classes/*.xml` (one of 14): same names, types, defaults, getters/setters.
2. Update this README's affected class table plus the totals line in §2.6 (98 methods = 77 explicit + 21 accessors; 17 properties; 14 classes).
3. The web runtime compiles the same C++ class sources against `web/ffi.h` and registers them from `register_types.cpp`; there is no separate web-only API list to maintain. New CFFI methods/classes get the same web registration and bindings automatically. A new class that has a meaningful web provider protocol still needs provider documentation in §2.7.
4. Keep the web invariants: `modules/cffi/config.py` allows `web`; `SCsub` compiles `web/*.cpp` with the web include path; the HTML5 exporter/Grit no longer reject CFFI references; `tools/grit_build.py` (layer 0007) must **not** append `module_cffi_enabled=no`; and `platform/web/javascript_bridge_singleton.cpp` must keep returning GDScript callback results to JS (layer 0003). The web bridge must also stay registered in `register_types.cpp`.
5. **To wire the docs into editor help** (currently missing): add to `modules/cffi/config.py`, then rebuild:

   ```python
   def get_doc_classes():
       return ["CFFI", "CFFIScope", "CFFILibraryHandle", "CFFIFunction", "CFFICallableFunction",
               "CFFIType", "CFFIArrayType", "CFFIPointerType", "CFFIStructType", "CFFIPointer",
               "CFFIOwnedValue", "CFFISpan", "CFFIOwnedArray", "StreamPeerCFFIPointer"]

   def get_doc_path():
       return "doc_classes"
   ```

   Stock Godot only picks up module `doc_classes/*.xml` through those two functions (`SConstruct` module loop → `env.doc_class_path` → `editor/SCsub` builds `editor/doc/doc_data_compressed.gen.h`). Without them the XMLs are inert.

### 6.5 Rebuilding the API inventory (ClassDB dump recipe)

The tables in §2.6 come from the **built editor's ClassDB**, not from reading the source. Reproduce:

```sh
# every ClassDB registration this layer adds
git -C /tmp/godot48-patched diff 6b1d9928daa -- modules/cffi \
  | grep -E '^\+.*(ClassDB::bind_method|ClassDB::bind_static_method|bind_vararg_method|ADD_PROPERTY)'
# dump the shipping editor's ClassDB (any Godot project works; here /tmp/cffi-api-dump)
~/Applications/Godot_4.8_unofficial.app/Contents/MacOS/Godot --headless \
  --path /tmp/cffi-api-dump --script dump_api.gd
# then diff the dump against doc_classes/*.xml (names, signatures, defaults, properties, accessors)
```

```gdscript
extends SceneTree

func _dump_class(cls: String) -> Dictionary:
	var props: Array = []
	for p in ClassDB.class_get_property_list(cls, true):
		var d: Dictionary = p.duplicate()
		d["getter"] = ClassDB.class_get_property_getter(cls, p["name"])
		d["setter"] = ClassDB.class_get_property_setter(cls, p["name"])
		props.append(d)
	return {
		"class": cls,
		"inherits": ClassDB.get_parent_class(cls),
		"instantiable": ClassDB.can_instantiate(cls),
		"methods": ClassDB.class_get_method_list(cls, true),
		"properties": props,
		"signals": ClassDB.class_get_signal_list(cls, true),
		"constants": ClassDB.class_get_integer_constant_list(cls, true),
		"enums": ClassDB.class_get_enum_list(cls, true),
	}

func _initialize() -> void:
	var out := {
		"engine": Engine.get_version_info(),
		"singleton": Engine.has_singleton("CFFI"),
		"cffi": [],
	}
	for c in ClassDB.get_class_list():
		var n := String(c)
		if n.begins_with("CFFI") or n == "StreamPeerCFFIPointer":
			out["cffi"].append(_dump_class(n))
	var f := FileAccess.open("res://api_dump.json", FileAccess.WRITE)
	f.store_string(JSON.stringify(out, "  "))
	f.close()
	quit()
```

## 7. Verification / evidence

### 7.1 Build identity context

These historical checks used stack commit `c5b656dd06e` and the editor at
`~/Applications/Godot_4.8_unofficial.app/Contents/MacOS/Godot`. Its SHA-256 digest
`44a398e1a3ad5e1c680a6a5cf352b1a1116d030b88491f5410f106ee388c0f0f` — matches
`out/editor-staging/Godot_4.8_BUILD.txt`. `/tmp/godot48-patched/modules/cffi` and
`/tmp/applytest-new/modules/cffi` are byte-identical (only `__pycache__` differs).

### 7.2 ClassDB dump vs docs

The §6.5 dump against the installed editor reports **14 classes**, `Engine.has_singleton("CFFI") == true`, **98 methods**, **17 properties**, and `instantiable` true only for
`StreamPeerCFFIPointer` (all 13 others false). Every `modules/cffi/doc_classes/*.xml` method
(name, return, args, defaults), member (type, getter, setter) and class inheritance matches the
dump; the only extra ClassDB entries are the 21 property accessors. The tables above are therefore
the built editor's surface, not just the source's. The retired `docs/GDSCRIPT_API_ADDITIONS.md` §2
tables agree with the dump apart from formatting (`static` prefix, `true`/`false`, no return for
`void`).

### 7.3 Behavior spot checks (same editor)

`find_type("int")` → size/alignment `4 4`; `alloc().set_value(42).get_value()` → `42`;
`null_terminated_utf8_buffer("hi").size()` → `3`; `CFFI["int32_t"].get_size()` → `4`;
`find_type("int *")` → `CFFIPointerType`; `find_type("int[4]")` → `CFFIArrayType` (size 16);
`find_type("int[]")` → `CFFIPointerType`; multi-word names (`"unsigned int"`, `"long double"`,
`"unsigned char"`) error and return null. `define_struct("Point", {"x":"int","y":"int"})` →
`offset_of("y") == 4` and Dictionary round-trips. `CFFI.open("libSystem.B.dylib")` +
`get_function("cos","double",["double"])` → `0.87758256189037`; a `String` passed to a
`const char *` parameter (`strlen`) → `5`; `invoke(...)` equals `invokev([...])`;
`get_function_at(existing_function, …)` invokes the same address. `CFFI.open("res://…")` fails (§5).
`CFFI.new()` and `CFFIType.new()` produce the parse errors quoted in §5.

### 7.4 Web CFFI runtime (layers 0002 + 0003 + 0007)

The HTML5 Fast template now contains the same CFFI runtime as the native targets. The web-specific
implementation lives in `modules/cffi/web/`:

- `ffi.h` / `cffi_web_ffi.cpp` provide wasm32 `ffi_type` metadata, struct layout, and stub native
  call/closure primitives;
- `cffi_web.cpp` installs the JavaScript provider bridge, converts CFFI values to/from JavaScript,
  dispatches provider-backed `CFFI.open`/`get_function`/`get_global` lookups, and builds
  `CFFI.create_function` callbacks through `JavaScriptBridge.create_callback`;
- the real `modules/cffi/*.cpp` classes are compiled unchanged against that layer, so the 14
  ClassDB classes, the `CFFI` singleton, and all method/property bindings match the native build.

The old refusal is removed end to end: `platform/web/export/export_plugin.{cpp,h}` no longer has
`get_gdscript_cffi_usage_error()` (layer 0003), `GritExportPlugin::prepare_export()` no longer
runs it (layer 0001), and `tools/grit_build.py` no longer appends `module_cffi_enabled=no`
(layer 0007). HTML5 builds therefore compile and pack shared GDScript that references
CFFI. No source-file exclusion is required.

Verified on a WebGPU web template built with `module_cffi_enabled=yes` and loaded in headless
Chrome (`navigator.gpu` available), with a packed GDScript test covering:

- the `CFFI` singleton and all 14 classes present; `int32_t` size 4, wasm32 pointer size 4,
  struct size/offset, and `CFFI.memcpy` on owned values;
- JavaScript providers registered via `globalThis.__godot_cffi_web__.registerLibrary(...)`:
  integer/pointer arguments, pointer returns, memory reads/writes, string arguments, provider
  exception propagation, method `this` binding, `CFFI.get_global()` via `getGlobalAddress()`,
  and provider function wrapping via `CFFI.get_function_at()`;
- `CFFI.create_function()` callbacks (through a provider, with pointer arguments, and via direct
  `invokev`), `set_callable()` updates, and the JavaScriptBridge callback return propagation fix
  in layer 0003 that makes these synchronous.

The test ended with `CFFI_WEB_TEST_PASS`. This verifies the runtime on the generic web template
path, which uses the same SCons module wiring as Grit-built Fast templates now that layer 0007 no
longer disables the module. The editor build (including the Grit/export-plugin changes) also
compile-checked successfully; a full Grit per-project template export was not re-run in this
verification because the local toolchain engine tree is still on an older base.

### 7.5 Web template contains CFFI symbols

`modules/cffi/config.py` allows `web` and the web bridge does not link libffi. The classes are
present in the wasm:

```sh
strings -a bin/godot.web.template_release.wasm32.nothreads.wasm | grep -c CFFILibraryHandle  # > 0
unzip -p web_fast.zip godot.wasm > /tmp/godot.wasm && strings -a /tmp/godot.wasm | grep -c CFFI  # > 0
```

Native semantics remain as before for the desktop editor. Browser native dynamic libraries are not
available; provider functions/globals and callbacks are the web replacement (§2.7).

### 7.6 Known doc/code discrepancies (trust the code)

1. **Editor class help is not compiled in.** `config.py` has no `get_doc_classes()`/`get_doc_path()`, so the XMLs are not part of `editor/doc/doc_data_compressed.gen.h`. Evidence: `/tmp/godot48-patched/editor/doc/doc_data_class_path.gen.h` has no `cffi` entries (279 entries, none CFFI), and `Godot --headless --doctool /tmp/doctool-out` regenerates `CFFI*.xml` with `api_type="core"` and **empty descriptions**. Fix recipe: §6.4(5). The old API-additions doc's claim that the reference "ships as in-editor help" is wrong for this build.
2. **`CFFI.open` and `res://` on native targets** — the XML/header text promises `res://` support and executable-path search; the native implementation passes the string to `dlopen`/`LoadLibrary` (plus platform suffix), so only real filesystem paths/bare names work. On web, `CFFI.open` uses the provider registry instead (§2.7).
3. **The old doc's `get_function` example** passed an owned pointer object as the `double` argument; corrected in §2.6.
4. **Multi-word builtin aliases are unreachable** from GDScript (the parser reads one identifier word) even though `setup_builtin_types()` registers them. The engine-tree narrative docs shipped by layer 0007 (`docs/type-strings.md`) list `unsigned int`, `long long`, `long double`, `complex *` as usable and mention passing a `Dictionary` "where a type is accepted"; both overstate the implementation — fix belongs to 0007 if those docs are kept.

## 8. Related layers and contracts

- **Layer 0003** owns the web-platform side of the runtime: the removed HTML5 CFFI refusal and the
  `platform/web/javascript_bridge_singleton.cpp` callback return-value fix used by web
  `CFFI.create_function` callbacks.
- **Layer 0001** owns `modules/grit/editor/grit_export_plugin.cpp`; its `prepare_export()` no
  longer refuses `HTML5 Fast` projects that contain CFFI references.
- **Layer 0007** owns the build driver: `tools/grit_build.py` passes `cffi_libffi_path` for
  Windows/Linux native builds but leaves `module_cffi_enabled` at its default for web builds; it
  also ships the
  engine-tree narrative CFFI docs (`docs/cffi.md`, `types.md`, `pointer.md`, `span.md`,
  `stream-peer.md`, `callable-function.md`, `function.md`, `library-handle.md`,
  `type-strings.md`, `examples.md` — see §7.6(4)).
- **Layer 0005** owns the only other GDScript surface in the stack (the MABA 3 enum constants plus
  `WorkerThreadPool.get_thread_count()` and `OS.get_thread_count()`) and the
  `doc/classes/{Viewport,RenderingServer,ProjectSettings,WorkerThreadPool}.xml` edits. No CFFI
  hook lives there; the CFFI class reference lives solely in this layer's `doc_classes/`.
- **Invariants:** `modules/cffi/config.py` platform gate + `register_types.cpp` class list +
  `modules/cffi/web/` runtime + `tools/grit_build.py`'s web flags + the JavaScriptBridge callback
  return propagation fix + this README's inventory must stay in sync. **No other layer adds
  GDScript API**; `CFFI` is the only new engine singleton.
