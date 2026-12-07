import { expect, test } from "bun:test";

import { GBB_APP_SVG, GBB_ICONS, GBB_MARK_SVG } from "../src/gbb-brand.ts";

test("GBB supplies self-contained vector and native-size raster identities", async () => {
  // Given: pages and Chrome consume the same owner-selected Orb in Shield artwork.
  // When: the shipped assets are inspected independently of a page layout.
  const directory = `${import.meta.dir}/../assets/brand`;

  // Then: the vectors remain editable, self-contained and independent of installed fonts.
  expect(GBB_MARK_SVG).toBe((await Bun.file(`${directory}/gbb.svg`).text()).trim());
  expect(GBB_APP_SVG).toBe((await Bun.file(`${directory}/gbb-app.svg`).text()).trim());
  for (const svg of [GBB_MARK_SVG, GBB_APP_SVG]) {
    expect(svg).toContain('data-brand="gbb"');
    expect(svg).not.toMatch(/<script|<text|href=|url\(/);
  }

  // And: every browser/platform slot receives its actual declared PNG dimensions.
  for (const size of [16, 32, 48, 128, 192, 512] as const) {
    const bytes = Buffer.from(GBB_ICONS[size], "base64");
    expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(bytes.readUInt32BE(16)).toBe(size);
    expect(bytes.readUInt32BE(20)).toBe(size);
  }
});
