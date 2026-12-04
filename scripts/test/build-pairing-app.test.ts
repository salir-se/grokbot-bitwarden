import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

import { buildPairingAppScript, renderBundleModule } from "../build-pairing-app.ts";

const COMMITTED = resolve(import.meta.dir, "../../packages/mcp-plugin/src/pairing-app.bundle.ts");

describe("the generated access page bundle", () => {
  test("the committed bundle is exactly a fresh build of the TypeScript sources", async () => {
    // Given: the pairing app sources and the bundle the page actually serves
    const committed = await Bun.file(COMMITTED).text();

    // When: the sources are built and wrapped again
    const fresh = renderBundleModule(await buildPairingAppScript());

    // Then: they are byte for byte the same; drift fails here instead of shipping stale code
    expect(committed).toBe(fresh);
  });

  test("the bundled script keeps the page's own behaviour", async () => {
    // Given: the committed script text
    const { PAIRING_APP_SCRIPT } = await import(COMMITTED);
    const script = PAIRING_APP_SCRIPT as string;

    // Then: it still stores the address, polls over its socket, and parses as one program
    expect(script).toContain("indexedDB.open");
    expect(script).toContain("new WebSocket");
    expect(script).toContain('type: "poll"');
    expect(script).toContain('type: "unlocked"');
    expect(script).toContain('type: "bind"');
    expect(script).toContain('type: "disconnect"');
    expect(script).toContain("notifyBitwardenUnlocked");
    expect(script).not.toContain("Approve Grok Bot");
    expect(() => new Function(script)).not.toThrow();
  });
});
