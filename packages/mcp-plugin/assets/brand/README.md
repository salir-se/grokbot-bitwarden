# Project and party identities

`gbb.svg` is the editable, transparent **Orb in Shield** project mark selected by the owner. Its palette is navy `#0F2140`, blue `#2563FF`, and white. `gbb-app.svg` is the generated white-shield treatment on a blue rounded square, used by website/access mastheads, browser and Home Screen icons, and the hosted receiver.

Regenerate the app SVG and the committed 16/32/48/128/192/512-pixel PNG data with `bun scripts/generate-gbb-icons.ts`. The generator uses the existing ImageMagick `convert` development tool; application builds consume the committed data and need no rasterizer or new runtime dependency.

`grok-bot.json` and `grok-bot.base64.json` preserve the supplied Grok Bot artwork. It continues to identify the agent in connection diagrams and activity, rather than the combined GBB project. Vault line icons continue to identify Bitwarden. Existing video files are unchanged.

The asset test checks vector/source consistency and raster dimensions; hosted artifact tests check Chrome icon slots and receipt coverage. Desktop/mobile layout tests inspect actual page branding and retain reviewed screenshots.

## Rights and provenance

The editable GBB mark and its generated app/icon treatments are project source under the root [Apache-2.0 license](../../../../LICENSE) to the extent of the project's own rights. Preserve [the project notice](../../../../NOTICE). This does not license separate supplied images or imply trademark permission or endorsement.

The Grok Bot PNG's metadata records its owner-supplied origin and exact hash, not an original rights-holder grant. No separate redistribution terms for that supplied artwork were found in this directory or the import history checked on 2026-12-09. The landing WebP and social card derive from it and retain that unresolved condition. Obtain recorded permission/terms, or replace/remove the affected imagery before distributing it; do not infer a grant from its presence in an Apache-licensed repository.

The [licensing and attribution inventory](../../../../docs/architecture/licensing-and-attribution.md) also records the plugin logo's missing source/grant evidence and the existing font notices. A software license scan does not settle these artwork rights.
