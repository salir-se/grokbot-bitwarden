import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import LANDING_FONTS from "../../../sites/gbb/assets/fonts.json";
import { buildSite, writeSite } from "../../../sites/gbb/build.ts";
import { PAGE_FONTS } from "../src/page-fonts.ts";
import { ACCESS_PAGE_HEADERS, ACCESS_PAGE_STYLE, pairingAsset } from "../src/pairing-page.ts";

test("both pages preserve approved local font families and licensed originals without external font requests", async () => {
  // Given: the bundled page fonts and an isolated install-site output.
  const output = await mkdtemp(join(tmpdir(), "gbb-font-build-"));
  try {
    // When: the install page is built and its fonts are requested from the companion.
    const site = await buildSite();
    await writeSite(site, output);
    expect(site.html).toContain('font-family: "Roboto Slab"');
    expect(site.html).toContain('font-family: "Roboto Condensed"');
    expect(ACCESS_PAGE_STYLE).toContain('font-family: "Roboto Slab"');
    expect(ACCESS_PAGE_HEADERS["content-security-policy"]).toContain("font-src 'self'");
    for (const font of PAGE_FONTS) {
      const response = pairingAsset(`/pair/fonts/${font.file}`)!;
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("font/woff2");
      const bytes = new Uint8Array(await response.arrayBuffer());
      // Then: both hosts deliver real WOFF2 bytes matching the pinned asset identity.
      expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("wOF2");
      expect(new Bun.CryptoHasher("sha256").update(bytes).digest("hex")).toBe(font.sha256);
      expect(bytes).toEqual(new Uint8Array(await readFile(join(output, "fonts", font.file))));
      expect(site.html).toContain(
        `/fonts/${LANDING_FONTS.find((subset) => subset.source_file === font.file)!.file}`,
      );
      expect(ACCESS_PAGE_STYLE).toContain(`/pair/fonts/${font.file}`);
    }
    const notice = await readFile(join(output, "fonts", "NOTICE.txt"), "utf8");
    expect(notice).toContain("Apache License");
    expect(notice).toContain("Roboto Slab");
    expect(notice.startsWith(await pairingAsset("/pair/fonts/NOTICE.txt")!.text())).toBe(true);
    for (const subset of LANDING_FONTS) expect(notice).toContain(subset.sha256);
    expect(pairingAsset("/pair/fonts/unknown.woff2")).toBeNull();
    expect(site.html).not.toContain("fonts.googleapis.com");
    expect(site.html).not.toContain("fonts.gstatic.com");
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});
