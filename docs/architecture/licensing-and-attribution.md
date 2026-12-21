# Licensing, attribution and unresolved provenance

Reviewed for the `0.1.0-rc.4` release-readiness train on 2026-12-09. This inventory records the grants and provenance present in the repository. It does not create missing permissions, determine ownership from a filename, or claim that a dependency scan settles artwork or source-document rights.

## Project and application dependencies

Project code is distributed under [Apache-2.0](../../LICENSE), with [the project notice](../../NOTICE). Preserve third-party grants and notices rather than replacing them with the root license. Names and logos do not imply endorsement or a trademark license.

`bun run check:licenses` enforces the existing permissive application-dependency policy, and fails when the release notices no longer match `bun.lock`. After a dependency change, run `bun run scripts/generate-sbom.ts --write-notices`. Release inventories and notices live in [the standalone-runtime qualification inputs](../../packaging/adr-0022/README.md) and [THIRD_PARTY_NOTICES.txt](../../packaging/adr-0022/THIRD_PARTY_NOTICES.txt). Carrying a license file in a ZIP is necessary where required; it does not by itself prove a complete artifact inventory, corresponding source, relinkability or publication qualification.

The owner-selected exception for native components embedded in pinned Bun 1.4.5 is conditional, limited to the controller/Browser Host and authority artifacts, and does not permit arbitrary npm/runtime upgrades. See the [standalone distribution decision and remaining conditions](../adr/0022-standalone-runtime-distribution-policy.md). The separately installed TruffleHog development scanner and private tutorial toolchain have narrow existing exceptions; they are not application dependencies. The [scanner decision](../adr/0019-offline-secret-scanners-in-git-hooks.md) and [private video-tool scope](../adr/0052-gbb-owned-tutorial-production.md) define those limits. Production license gates stay unchanged.

## Development skill bundles

The [development-skill inventory](../../.agents/skills/README.md) distinguishes two bundles with retained MIT grants from five installed bundles whose original license/source grant is not recorded. These files are agent/development instructions and are not imported by the application runtime. The explicit npm package inputs and receiver/plugin ZIP builders do not include `.agents/skills/`; their absence from an application bill of materials does not settle source-archive redistribution rights.

A full repository copy or source archive can include these tracked files. Before redistributing a bundle with unresolved provenance, obtain its original source, author and grant, retain the required notices and record any modifications, or exclude that bundle from the distribution. A commit saying “install skill” is provenance history, not a license grant. This is a missing-evidence blocker for redistribution of those files, not a conclusion that internal use infringes copyright or that the application's dependency gate fails.

## Branding and fonts

| Asset | Recorded source and grant | Distribution status |
| --- | --- | --- |
| [GBB Orb in Shield SVG](../../packages/mcp-plugin/assets/brand/gbb.svg), app SVG and generated icon data | Editable project source; project notice and root Apache-2.0 license apply to project-owned contributions. [The generator](../../scripts/generate-gbb-icons.ts) records how derivatives are made. | Keep project attribution. This does not grant rights to separate supplied artwork or third-party marks. |
| [Supplied Grok Bot artwork metadata](../../packages/mcp-plugin/assets/brand/grok-bot.json) and base64 PNG | Metadata records owner supply on 2026-12-05, dimensions and source SHA-256 `54439f0ca38e052aab3e8e85280e1bdfe6c820e8a625897400d4d347bf39d017`. No original rights-holder grant or redistribution terms are recorded. | **Unresolved:** obtain documented permission/terms or replace/remove this supplied image before distributing affected assets. Owner supply and a matching hash do not establish redistribution permission. |
| [Landing WebP](../../sites/gbb/assets/brand-256.webp) and [social-card source](../../sites/gbb/assets/social-card.html)/PNG | The [site README](../../sites/gbb/README.md) records the WebP's derivation from the supplied Grok Bot PNG; the social card includes that derivative. | Inherits the supplied-image provenance blocker; a new encoding or composition does not resolve it. |
| [README access-page screenshot](../assets/access-page-approval.webp) | Render of the project's own access-page markup with sample data. The supplied Grok Bot avatar is left out of the capture. | Project-owned content under the root license. Regenerate without the avatar while its grant is unresolved. |
| [Plugin logo PNG](../../plugins/grok-bitwarden/assets/logo.png) | Versioned binary, but no authoring source or separate rights record was found in the checked paths/history. | **Unresolved:** trace its original source/grant or replace it with a derivative of covered project-owned artwork before redistribution. |
| Roboto Slab/Roboto Condensed font assets | Apache-2.0 source URLs, hashes and license texts are preserved in [the companion font inventory](../../packages/mcp-plugin/assets/fonts/README.md); the [landing variants](../../sites/gbb/assets/fonts/README.md) preserve derivative provenance. | Preserve those font notices and embedded metadata. No runtime font service is used. |

The [brand directory's provenance note](../../packages/mcp-plugin/assets/brand/README.md) is the local pointer for image users. A site or extension build that embeds supplied Grok Bot artwork still has the same unresolved grant; passing a software dependency-license check does not remove that condition.

## Closure evidence

Before declaring release attribution complete, retain the upstream grant or rights-holder permission for every unresolved bundled file, identify the exact bytes/versions it covers, and record where notices accompany each distributed artifact. If replacing an asset, rebuild all consumers and verify that the affected artifact inventories no longer include it. Do not copy a generic MIT or Apache license into an unknown-origin directory as a substitute for this evidence.
