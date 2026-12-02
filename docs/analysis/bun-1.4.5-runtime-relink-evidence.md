# Bun 1.4.5 source rebuild and replacement-runtime evidence

Verified on 2026-12-02. An actual Linux x64 source build, controlled TinyCC modification, native runtime relink and standalone repack passed. This closes the local feasibility question in the [owner-selected runtime qualification](../adr/0022-standalone-runtime-distribution-policy.md). It does not qualify the official runtime's complete source/license closure or authorize binary publication.

The [machine-readable evidence](bun-1.4.5-runtime-relink-evidence.json) binds source/tool identities, retained artifact hashes, selected evidence-input hashes, positive and negative outcomes, and the integrator's independent checks. Read it with the [native candidate inventory](bun-1.4.5-runtime-inventory-evidence.md); neither file is a complete SBOM.

## Sources and actual build

| Input | Identity |
| --- | --- |
| Bun | `a7733435cf40429e3b35c36072769df2052b80f1`, version 1.4.5 |
| WebKit / JavaScriptCore | `d6375c72affe0f70222cdcb45012b10f0bf3a9d5` |
| TinyCC | `05f0fafaa3be31e31d7b4b5c17dc60f62c991171`, including Bun's mandatory `patches/tinycc/tcc.h.patch` |
| Application | `13ce53794eafc7d76dcb773adf6b811433b774d4`; tracked-source archive SHA-256 `52f36c37229f1a356d8fa00416c61985330f457a7da95d43d4055fd5b088df0c` |
| Build tools | Bootstrap Bun 1.4.5, LLVM 23.1.1, Rustup 1.28.2, Rust nightly 2026-09-15, CMake 3.30.5, `bun-ninja-5ecd8831` |
| Local runtime profile | Linux x64 GNU, `release-local`, `nehalem`, canary off, LTO off; source-built JSC/WTF/bmalloc, system ICU 74.2 and glibc 2.39 |

The pinned [source-build instructions](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/CONTRIBUTING.md), [profiles](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/scripts/build/profiles.ts) and [WebKit dependency recipe](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/scripts/build/deps/webkit.ts) govern this build. With the recorded tools on `PATH` and `BUN_WEBKIT_PATH` pointing to the pinned source checkout, the executed command was:

```sh
export CMAKE_BUILD_PARALLEL_LEVEL=12
bun scripts/build.ts --profile=release-local --build-dir=build/release-local --os=linux --arch=x64 --abi=gnu --canary=off -j12
```

`CMAKE_BUILD_PARALLEL_LEVEL` is necessary because the outer job limit did not constrain nested WebKit compilation. The original build was interrupted and resumed using its existing objects after detecting this; no out-of-memory event occurred. Both final variants explicitly disabled canary mode. An earlier successful default-canary build is retained separately and is not the final baseline.

The controlled replacement used a separate checkout of the same TinyCC pin. Bun's required header patch was applied before adding this qualification-only predefine to `include/tccdefs.h`:

```c
    #define __GBB_RUNTIME_RELINK_PROBE__ 9180
```

The indentation matters to TinyCC's actual predefine generator. Rebuilding with the same command plus `--local-deps=tinycc=<modified-checkout>` compiled the TinyCC objects and relinked Bun. The proof patch is isolated from production application source; the mandatory Bun patch and proof patch have separate recorded hashes.

## Replacement and standalone outcomes

The actual compiler [runtime-template path](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/src/standalone_graph/StandaloneModuleGraph.rs#L2797) selects a runtime and writes the standalone module graph into its ELF section. `--compile-executable-path` alone does not relink native libraries. The source rebuild above performs that replacement; packaging follows it:

```sh
bun build --compile --target=bun-linux-x64 --compile-executable-path <rebuilt-runtime> <fixture.ts> --outfile <standalone-output>
```

The same functional fixture, SHA-256 `437d8ba2c1f063eed55614ac3bf8f68f75e45009679cbfb3a1105c255d25d884`, ran against both runtimes and their standalone outputs. TinyCC compiled C code that reports the predefine, with a fallback of zero when absent.

| Check | Baseline | Modified |
| --- | --- | --- |
| Version / revision | 1.4.5 / `a7733435c` | 1.4.5 / `a7733435c` |
| Native TinyCC predefine, direct runtime and standalone | `0` | `9180` |
| SQLite, P-256 signing/verification, Unix socket HTTP, C compilation | Passed | Passed |
| Expecting the other variant's predefine | Exit 1 | Exit 1 |
| Repacked authority/controller, source hidden and child `PATH` empty | Passed | Passed |

The existing authority/compiled-daemon/controller subset passed 17 tests and 153 assertions. Additional retained-binary checks provisioned a random authority identity through private pipes, opened the controller's embedded SQLite schema, and exercised status/shutdown through separate compiled processes. Ordinary outputs remained metadata-only. Controller and Browser Host are roles of the same binary; no extra Browser Host binary is invented here.

The integrator independently rehashed every listed retained executable/link map, the unchanged fixture and the original object archive. Fresh executions of both standalone fixtures used the retained provisioned image with networking disabled, an empty `PATH`, an unprivileged user, no capabilities, `NoNewPrivs`, a read-only root and only the selected standalone directory mounted read-only. Both again passed the native and functional checks. The integrator did not repeat the source build or application test subset.

| Artifact | SHA-256 |
| --- | --- |
| Baseline runtime | `8dd21794115a4f97be55612099496cf381b83fe3309e218d7ff03af49d71554d` |
| Modified runtime | `3224f907728f904d4a656c20f0ca577e630dc0f640eb5381927e5d87b080fe26` |
| Baseline authority | `a39182a15da12d414b6df304c6a544d41191e334647b320ffdcef6755b4549a2` |
| Baseline controller / Browser Host | `d77eb75fb2b22d51a2ef760c1e2781104269e2327185e1fc626cd2feebfc3025` |

Both modified application digests, standalone probes, development variants, link maps and exact byte counts are in the evidence JSON. Original baseline artifacts remained unchanged after the modified build. Their retained copies have independent regular-file inodes and read-only modes. The original build-object archive is 4,067,973,120 bytes, SHA-256 `e3df33342105771a30f093d681e7171748b15cf2c8ca0c47eced7d22029c94c7`.

## Isolation, retention and remaining publication work

The owned qualification bundle is `gbb-bun145-qualification-9hj0lo03` under the host's configured scratch root. It retains source checkouts, modifications, build objects, artifacts, input hashes, package inventory, commands, logs and linker/member evidence. It occupied approximately 34 GiB and completed within the original 120-minute allowance. Only that directory was mounted into the build environment; user home, Git/SSH credentials, SOPS keys, tokens and the Docker socket were not mounted. Build execution used UID/GID 1000, no capabilities, `NoNewPrivs`, 12 CPUs and 48 GiB. All seven owned stopped containers were removed. The provisioned image and required materials remain for review; a local scratch copy does not establish durable public source/material delivery.

This local source profile dynamically links system ICU 74.2 and GNU runtime libraries. It differs from official Bun's prebuilt JSC/ICU 78.3 and GNU sysroot selection. No byte-for-byte reproduction or complete source correspondence with the official release is claimed. Link maps also include debug-section membership; their contents are evidence to resolve, not an exhaustive shipped-code inventory.

Before publishing actual binaries, complete the artifact-specific inventory and notices, applicable corresponding source and modification materials, a usable delivery/retention mechanism, and checksums/provenance for the exact shipped source/runtime/target. Assess the GCC Runtime Library Exception through its eligibility conditions rather than treating every compiler archive as subject to the same source/relink obligations as LGPL components. No arm64 rebuild/execution or fresh Chromium/workerd journey under this custom runtime occurred. The official runtime remains the configured release input; this proof does not silently replace it.

Application/npm and receiver dependencies retain their permissive-only gate. No production activation, marketplace submission, tag or binary publication occurred. AppImage automation remains deferred.
