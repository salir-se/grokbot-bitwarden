# Bun 1.4.5 runtime inventory: inspected evidence and remaining gates

Verified on 2026-12-02. This report supports the owner's selected qualification of a narrow exception for native components embedded by Bun 1.4.5. It does not approve binary publication or change application dependency licensing. Read it with the [runtime distribution policy report](standalone-bun-runtime-distribution.md).

The [candidate and input manifest](bun-1.4.5-runtime-candidate-inputs.json) records exact primary URLs, source pins, SHA-256 digests and input classifications. It is an evidence index, **not a complete SBOM**. A dependency declaration, package lock or archive member is not proof that its code survives in a particular executable.

## What was inspected

The pass inspected the [pinned Bun license inventory](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/LICENSE.md), its 24-entry [native dependency registry](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/scripts/build/deps/index.ts), dependency definitions, 47 referenced Bun patch files, build and linker configuration, and principal upstream license files and source copyright headers. It also inspected both pinned GNU compiler archives and their package metadata. No compiler package or library from those archives was installed or executed, and no source tree was cloned or built by this pass.

Each manifest input is classified as source, source header, complete legal text, notice inventory or reference. These describe what was inspected; they do not certify complete attribution for an artifact. For example, ICU's `icu4c/LICENSE` is a ten-byte reference to `../LICENSE`. The complete root license file was retrieved separately, so a pointer cannot be mistaken for the legal text.

Bun's root inventory is broader than the native dependency registry. It also credits in-tree code, ports and embedded polyfills. Its pinned `Cargo.lock` contains 305 packages: 180 registry packages and 125 path packages. That count includes candidates whose target, feature, build-time or test role is not yet resolved. This report does not claim that all of them ship.

## Principal source identities and text locations

Bun is pinned to source commit `a7733435cf40429e3b35c36072769df2052b80f1`. Native source identity includes both the upstream dependency pin and Bun's patches and generated configuration at that commit. An unmodified upstream checkout alone does not establish correspondence with the runtime.

| Component | Inspected identity | Legal-text evidence and limits |
| --- | --- | --- |
| JavaScriptCore / WTF | WebKit `d6375c72affe0f70222cdcb45012b10f0bf3a9d5` | [Complete LGPL version 2 text](https://github.com/oven-sh/WebKit/blob/d6375c72affe0f70222cdcb45012b10f0bf3a9d5/Source/JavaScriptCore/COPYING.LIB). A sampled JSC source header permits version 2 or later; other files have different terms, so a file map remains necessary. |
| TinyCC | `05f0fafaa3be31e31d7b4b5c17dc60f62c991171` | [Complete LGPL 2.1 text](https://github.com/oven-sh/tinycc/blob/05f0fafaa3be31e31d7b4b5c17dc60f62c991171/COPYING), with selected-file notices and version permissions still to map. |
| ICU | Version 78.3; source commit `21d1eb0f306e1141c10931e914dfc038c06121da` | [Complete root license and third-party notices](https://github.com/unicode-org/icu/blob/21d1eb0f306e1141c10931e914dfc038c06121da/LICENSE). The [pinned WebKit recipe](https://github.com/oven-sh/WebKit/blob/d6375c72affe0f70222cdcb45012b10f0bf3a9d5/icu/source.json) binds its source archive digest. |
| GCC runtime candidates | Ubuntu source package `gcc-13`, version `13.1.0-8ubuntu1~20.04.2` | The inspected package copyright identifies libgcc, libatomic and libstdc++ under GPL v3 or later with GCC Runtime Library Exception 3.1. Complete canonical [GPL v3](https://github.com/gcc-mirror/gcc/blob/cc035c5d8672f87dc8c2756d9f8367903aa72d93/COPYING3) and [exception](https://github.com/gcc-mirror/gcc/blob/cc035c5d8672f87dc8c2756d9f8367903aa72d93/COPYING.RUNTIME) texts are identified separately from the package copyright. |
| LLVM libc++abi fallback | `a4bf6cd7cfb1a1421ba92bca9d017b49936c55e4` | The [complete license file](https://github.com/llvm/llvm-project/blob/a4bf6cd7cfb1a1421ba92bca9d017b49936c55e4/libcxxabi/LICENSE.TXT) includes Apache 2.0 with LLVM exceptions and legacy text. Actual inclusion needs target-specific evidence. |

The manifest covers the other declared native dependencies and their inspected notices. Important cases include:

- BoringSSL's pinned aggregate contains Apache 2.0 and Go-derived BSD text; a single short license label would lose that detail.
- Libarchive says individual source notices control. Its pinned source list includes `archive_write_add_filter_compress.c`, which has an additional UC Regents notice. Upstream BLAKE2 files offer alternatives, but their translation units are not listed by that definition; the inspected BLAKE2 headers are notice candidates, not inclusion proof.
- Libjpeg-turbo's `LICENSE.md` and `README.ijg` address different portions, with further SIMD and component notices to preserve.
- LSQUIC has a separate Chromium-derived notice. WTF also has LLVM, libc++, simde, dragonbox and vendored simdutf notices.
- Zstandard and HdrHistogram offer permissive alternatives. Any chosen alternative must be recorded with the applicable copyright notices.
- Picohttpparser places its complete MIT alternative in source headers rather than a separate root license file.

Node 26.3.0 in the Bun definition is a header and ABI identity. It does not mean that a Node or V8 runtime is embedded. Likewise, native libuv is conditional on Windows in this registry and is not an active Linux C-library dependency.

## GNU compiler archive inspection

The [pinned CI image definition](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/scripts/build/ci-images/spec.ts) selects these [official compiler archives](https://github.com/oven-sh/WebKit/releases/tag/gcc-13-focal-debs). Their computed hashes matched both the source pins and available GitHub asset digests.

| Target | Archive | Size in bytes | SHA-256 |
| --- | --- | ---: | --- |
| x64 | `gcc-13-focal-amd64.tar.gz` | 222,044,996 | `a2b3b6e10b175bbaaefeb3e9e703ca26a97ed6c1f19ca842d3e0b0c8f941e65b` |
| arm64 | `gcc-13-focal-arm64.tar.gz` | 212,603,816 | `be19db90d94c52c6061280bbadcaad9b09db1e9f2e77a12f8c18c5425d2eb056` |

The archives contain 23 x64 and 22 arm64 Debian packages. In both, `libgcc-13-dev` contains `libatomic.a`, `libgcc.a` and `libgcc_eh.a`; `libstdc++-13-dev` contains `libstdc++.a` and `libstdc++exp.a`. These packages have version `13.1.0-8ubuntu1~20.04.2` and source package `gcc-13`. Their architecture-specific paths and package digests are recorded in the manifest.

`gcc-13-base` supplies `./usr/share/doc/gcc-13-base/copyright`. It is 68,194 bytes and identical across the two inspected architectures, with SHA-256 `8ba50f4dfe8dadecf284eded29df23e05824a417e814b86b113b4c924a795bd5`. The file includes the runtime exception, while referring to a separate common GPL text. It is therefore recorded alongside the complete canonical texts above. The upstream GCC source pin used for those canonical texts does **not** establish correspondence with the full Ubuntu-patched source package.

The [GNU linker policy](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/scripts/build/flags.ts) requests static libstdc++ and libgcc. [System library selection](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/scripts/build/bun.ts) defaults libatomic to a static archive. These facts identify candidates for inclusion. They do not prove which object members, inlined code or LTO results survive in either distributed Bun binary. Eligibility under the runtime exception and the actual compilation process remains a qualification item.

Source provenance and redistribution conditions are separate questions. The [GCC exception's additional permission](https://github.com/gcc-mirror/gcc/blob/cc035c5d8672f87dc8c2756d9f8367903aa72d93/COPYING.RUNTIME) addresses combinations produced by eligible compilation processes; its applicable route must be qualified rather than assuming ordinary GPL propagation requirements from the short license label. Identify the exact Ubuntu source/package provenance, then retain the materials required by the selected component-specific terms. This does not waive the separate LGPL source/relink conditions for WebKit or TinyCC.

## Architecture and ICU distinctions

The declared Linux GNU defaults select bundled SQLite, TinyCC and prebuilt JSC/WTF with bmalloc and static ICU. Architecture changes TinyCC backends, assembly/SIMD sources and compiler archive paths. CPU baseline, libc and release profile also affect the selected WebKit prebuilt identity. Each actual target must record its own runtime bytes and build settings.

The musl branch uses different C++ runtime linker flags. macOS defaults SQLite and ICU to system libraries, while Windows enables libuv. Those inventories are outside the current Linux GNU x64/arm64 evidence.

Three ICU roles must remain separate:

| Context | Version evidence | Meaning |
| --- | --- | --- |
| Official prebuilt runtime | ICU 78.3 from the pinned WebKit recipe | Source selection is verified; binding the exact shipped prebuilt bytes and sources remains open. |
| Completed local JSC rebuild | Ubuntu 24 system ICU 74.2, package `74.2-1ubuntu3.2` | The [source/replacement proof](bun-1.4.5-runtime-relink-evidence.md) records package, loader and link evidence. This local profile is not automatically equivalent to the official prebuilt. |
| LLVM loader | ICU 70, separately provided for LLVM's own executable loader | This is a build-tool dependency, not evidence that ICU 70 enters the application runtime. |

The completed x64 fixture also uses system glibc 2.39 and builds the Rust standard library from source through the Bun graph. Its retained link maps and member inventories now support further attribution work; they do not establish complete shipped-code or official-runtime closure. Do not substitute an assumed prebuilt Rust standard-library inventory. No arm64 rebuild or target-linked closure has been demonstrated by this inventory pass.

## Outstanding qualification

Publication remains blocked until the following are bound to each actual artifact:

1. The embedded runtime identity, target/profile/compile arguments, final executable digest, and link/member/LTO evidence.
2. Applicable corresponding source and modifications for the selected LGPL components, and exact source provenance plus qualified license/exception routes for the other linked components, including Ubuntu GCC and the selected WebKit/ICU prebuilt inputs.
3. The target-selected Rust, native, in-tree and embedded-code graph, with complete file-level copyright and notice mapping. Neither `Cargo.lock` nor the root license inventory closes this work.
4. An artifact-specific notice package and SPDX/CycloneDX inventory, including complete applicable texts, selected alternatives and exceptions. Bun's own attribution packaging also needs review; its root inventory alone is not every component's full legal text.
5. Delivery and retention of the necessary source/materials and a usable modification procedure, plus provenance/signature evidence. The [local x64 replacement/repack procedure](bun-1.4.5-runtime-relink-evidence.md) is demonstrated; official-runtime correspondence and public material delivery remain open.

The owner-selected exception remains limited to the named pinned runtime scope. This evidence does not exempt application or receiver dependencies, approve an unreviewed Bun upgrade, waive marketplace terms, or activate production credential release.
