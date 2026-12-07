# Project and party identities

`gbb.svg` is the editable, transparent **Orb in Shield** project mark selected by the owner. Its palette is navy `#0F2140`, blue `#2563FF`, and white. `gbb-app.svg` is the generated white-shield treatment on a blue rounded square, used by website/access mastheads, browser and Home Screen icons, and the hosted receiver.

Regenerate the app SVG and the committed 16/32/48/128/192/512-pixel PNG data with `bun scripts/generate-gbb-icons.ts`. The generator uses the existing ImageMagick `convert` development tool; application builds consume the committed data and need no rasterizer or new runtime dependency.

`grok-bot.json` and `grok-bot.base64.json` preserve the supplied Grok Bot artwork. It continues to identify the agent in connection diagrams and activity, rather than the combined GBB project. Vault line icons continue to identify Bitwarden. Existing video files are unchanged.

The asset test checks vector/source consistency and raster dimensions; hosted artifact tests check Chrome icon slots and receipt coverage. Desktop/mobile layout tests inspect actual page branding and retain reviewed screenshots.
