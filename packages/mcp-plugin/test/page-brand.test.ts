import { expect, test } from "bun:test";

import { PAGE_BRAND, PAGE_BRAND_PNG, pageBrandMark } from "../src/page-brand.ts";

test("the shared Grok Bot mark preserves the supplied square app icon unchanged", () => {
  // Given: the owner's square app icon, shared by both public pages.
  const bytes = Uint8Array.from(atob(PAGE_BRAND_PNG), (c) => c.charCodeAt(0));

  // When: its stored bytes and presentation viewport are inspected.
  const [x, y, width, height] = PAGE_BRAND.viewBox.split(" ").map(Number);

  // Then: no raster editing changes its identity or its full square presentation.
  expect(new Bun.CryptoHasher("sha256").update(bytes).digest("hex")).toBe(
    "54439f0ca38e052aab3e8e85280e1bdfe6c820e8a625897400d4d347bf39d017",
  );
  expect([PAGE_BRAND.width, PAGE_BRAND.height]).toEqual([512, 512]);
  expect(PAGE_BRAND.viewBox).toBe("0 0 512 512");
  expect(PAGE_BRAND.sourceSha256).toBe(new Bun.CryptoHasher("sha256").update(bytes).digest("hex"));
  expect([...bytes.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(x! + width!).toBeLessThanOrEqual(PAGE_BRAND.width);
  expect(y! + height!).toBeLessThanOrEqual(PAGE_BRAND.height);
  expect(width).toBe(height);
  expect(x).toBeGreaterThanOrEqual(0);
  expect(y).toBeGreaterThanOrEqual(0);
  expect(pageBrandMark("/pair/brand.png")).toContain('href="/pair/brand.png"');
  expect(pageBrandMark("/brand.png")).toContain('href="/brand.png"');
  expect(pageBrandMark("/brand.png")).toContain('aria-hidden="true"');
});
