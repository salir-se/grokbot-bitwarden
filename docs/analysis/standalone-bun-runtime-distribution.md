# Standalone Bun runtime distribution: evidence and selected qualification

Verified 2026-12-02. The owner selected qualification of a narrow Bun-runtime exception on this date. This report concerns standalone executable contents; it does not authorize publication before qualification or broaden application dependency licensing.

## Verified boundary

The repository's [application dependency policy](../../AGENTS.md) permits Apache-2.0, MIT, BSD and ISC dependencies. The [accepted workspace decision](../adr/0010-polyglot-monorepo-structure.md) also excludes GPL, AGPL and LGPL dependencies. The current [license checker](../../scripts/check-licenses.ts) reads installed npm manifests; its passing result does not inspect a native executable or establish its complete redistribution inventory.

[Bun's compiler documentation](https://bun.sh/docs/compiler/executables) explains that a standalone build embeds application code and the Bun runtime. Bun's own MIT license therefore does not describe every component in the resulting executable. The [pinned runtime license inventory](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/LICENSE.md) identifies statically linked JavaScriptCore/WebKit under LGPL-2 and TinyCC under LGPL-2.1, alongside other third-party terms. This creates a distribution-policy decision that the npm gate cannot resolve.

The browser receiver ZIP has a different closure: it contains browser JavaScript and its bundled dependencies. It does not embed Bun merely because Bun builds it. A separately installed development tool is also different from a runtime redistributed inside an application. The [specific TruffleHog development-tool exception](../adr/0019-offline-secret-scanners-in-git-hooks.md) does not approve embedded Bun components.

## Exact evidence

| Input | Verified identity or result |
| --- | --- |
| Bun host | `1.4.5`; source commit `a7733435cf40429e3b35c36072769df2052b80f1`; installed revision `1.4.5+a7733435c` |
| Linux x64 upstream runtime ZIP | SHA-256 `94559b3b528995a49452f9f2404cec74f2efd7d06e0a000a8cd214b02c3666eb` |
| Linux arm64 upstream runtime ZIP | SHA-256 `18656a3bf0ea5641f5796ae4213b75255579a70a0fded2f337933785568cdf84` |
| Upstream ZIP inspection | Each archive contains its directory and executable, with no separate license, notice, source or object-code files. Downloads were inspected in memory and were not executed. |
| Archive authentication | Computed hashes matched the [GitHub release asset digests](https://api.github.com/repos/oven-sh/bun/releases/tags/bun-v1.4.5). The release also offers signed checksum metadata; its signer identity was not verified. |
| WebKit source selected by Bun | Commit `d6375c72affe0f70222cdcb45012b10f0bf3a9d5`, from [the pinned dependency definition](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/scripts/build/deps/webkit.ts) |
| TinyCC source selected by Bun | Commit `05f0fafaa3be31e31d7b4b5c17dc60f62c991171`; [license text](https://github.com/oven-sh/tinycc/blob/05f0fafaa3be31e31d7b4b5c17dc60f62c991171/COPYING) |

These are identities for the inspected upstream archives, not digests of this project's future executables. Baseline, architecture and libc variants must each record the runtime actually used; do not reuse an x64 digest for an arm64 or baseline build.

The pinned upstream inventory also identifies multi-license BoringSSL/libarchive components and zlib/LLVM-exception terms. A complete artifact review must resolve the actual selected component files and include their applicable texts and notices. This report does not conclude that adding a summary notice alone satisfies those terms.

## Bounded native inventory follow-up

The [independent Bun 1.4.5 inventory pass](bun-1.4.5-runtime-inventory-evidence.md) and its [candidate/input manifest](bun-1.4.5-runtime-candidate-inputs.json) record native dependency pins, inspected legal texts, verified GNU compiler package contents and the separate ICU roles. They distinguish declared or selected inputs from actual binary retention and preserve the outstanding source, link-map, relink and arm64 gates. They are not a complete SBOM or a publication approval.

## Minimum release inventory

Record one entry per actual executable and target architecture. If controller and Browser Host are roles of one executable, record one artifact with both roles, rather than inventing two binaries. Record the authority separately if it is shipped separately.

For each standalone executable, retain:

- Application source SHA, lockfile, toolchain configuration and build-script digests.
- Exact host Bun revision, exact target runtime archive/executable digest, architecture, libc, CPU baseline and compile arguments.
- Artifact filename, size, SHA-256, builder/workflow identity and test evidence from running without source files or a system Bun installation.
- A machine-readable SPDX or CycloneDX inventory covering both bundled JavaScript and native runtime components.
- Root application license, artifact-specific third-party notices and the applicable pinned copyright/license/NOTICE texts.
- Qualified availability and retention of the corresponding source and any materials needed for a supported modification/relink procedure.

For the receiver ZIP, record its build profile and identity, worker/manifest/build-receipt digests, embedded public trust-root digest, bundled JavaScript inventory and browser evidence. Never include private authority roots, local state, profiles or vault data. Chromium, Grok Bot and AppImage clients remain external prerequisites unless a later decision explicitly adds their redistribution; no AppImage installation or E2E implementation is authorized by this report.

Bind the executable/ZIP, inventory, notices and any required source-material digests together in checksums and provenance. An npm-only SBOM must not be labelled a complete standalone-binary SBOM.

## Decision options

1. **Preserve standalone Bun, with a specific runtime exception after qualification (owner-selected direction).** This preserves the current implementation and no-system-Bun acceptance. The owner authorized qualification on 2026-12-02; the required redistribution package is not yet qualified.
2. **Preserve a strictly permissive redistributed closure and redesign the runtime/distribution.** This requires a separate architecture plan and meaningful implementation work. A launcher that needs a system Bun installation changes the existing standalone acceptance and must be described as such.
3. **Hold binary publication while continuing source implementation and local testing.** This is the current reversible baseline. It avoids claiming compliance or replacing the runtime before the owner can review the first two options.

The [proposed distribution decision](../adr/0022-standalone-runtime-distribution-policy.md) records the selected direction and its conditions. Scope is the native components actually embedded by pinned Bun 1.4.5 in the standalone controller/Browser Host and authority executables. Application/npm dependencies, receiver contents, unrelated runtimes and unreviewed Bun upgrades are outside this exception. No accepted architecture record or dependency allowlist is amended here.

Repository authorization does not waive external marketplace terms. The [Cursor Publisher Terms](https://cursor.com/marketplace-publisher-terms) restrict included plugin components to permissive licenses. Eligibility of any proposed listing and its actual delivered contents needs separate review; no marketplace submission is authorized by the runtime exception.

## Still unverified

The [actual x64 source/replacement/repack proof](bun-1.4.5-runtime-relink-evidence.md) now demonstrates a source-built Bun/JavaScriptCore runtime, a controlled native TinyCC modification and repacked standalone authority/controller outcomes. Its local system-library profile differs from the official release input; it does not prove official-runtime source correspondence. The complete native-component inventory/notices, applicable source and relinking materials, durable delivery/retention, legal sufficiency and release-signature identity remain open. Local executable tests and passing npm license checks cannot close them.
