import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

import {
  buildHeartbeatWorkerScript,
  buildKdfWorkerScript,
  buildPairingAppScript,
  HEARTBEAT_OUTPUT,
  renderBundleModule,
  renderHeartbeatBundleModule,
  renderWorkerBundleModule,
} from "../build-pairing-app.ts";

const COMMITTED = resolve(import.meta.dir, "../../packages/mcp-plugin/src/pairing-app.bundle.ts");
const COMMITTED_WORKER = resolve(
  import.meta.dir,
  "../../packages/mcp-plugin/src/kdf-worker.bundle.ts",
);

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
    expect(script).toContain('type: "account.disconnect"');
    expect(script).toContain('type: "lock"');
    expect(script).toContain("notifyBitwardenUnlocked");
    expect(script).toContain("notifyBitwardenLocked");
    expect(script).toContain("/pair/kdf-worker.js");
    expect(script).toContain("/pair/heartbeat-worker.js");
    expect(script).not.toContain("Approve Grok Bot");
    expect(() => new Function(script)).not.toThrow();
  });

  test("the committed key-derivation worker bundle is exactly a fresh build", async () => {
    // Given: the worker source and the bundle the page actually serves
    const committed = await Bun.file(COMMITTED_WORKER).text();

    // When: the worker source is built and wrapped again
    const fresh = renderWorkerBundleModule(await buildKdfWorkerScript());

    // Then: they are byte for byte the same; drift fails here instead of serving stale code
    expect(committed).toBe(fresh);
  });

  test("the worker bundle derives keys and never imports vault content", async () => {
    // Given: the committed worker script text
    const { PAIRING_KDF_WORKER_SCRIPT } = await import(COMMITTED_WORKER);
    const script = PAIRING_KDF_WORKER_SCRIPT as string;

    // Then: it parses as one program, speaks the message protocol, and carries no page glue
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain("argon2id");
    expect(script).toContain("KDF_FAILED");
    expect(script).not.toContain("indexedDB");
    expect(script).not.toContain("WebSocket");
    expect(script).not.toContain("localStorage");
  });

  test("the committed heartbeat worker bundle is exactly a fresh build", async () => {
    // Given: the heartbeat worker source and the bundle the page actually serves
    const committed = await Bun.file(HEARTBEAT_OUTPUT).text();

    // When: the source is built and wrapped again
    const fresh = renderHeartbeatBundleModule(await buildHeartbeatWorkerScript());

    // Then: they are byte for byte the same
    expect(committed).toBe(fresh);
  });

  test("the heartbeat worker bundle only ticks and reaches nothing of the page", async () => {
    // Given: the committed heartbeat worker script text
    const { HEARTBEAT_WORKER_SCRIPT } = await import(HEARTBEAT_OUTPUT);
    const script = HEARTBEAT_WORKER_SCRIPT as string;

    // Then: it parses as one program, ticks, and has no socket, storage, network or key code
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain('type: "tick"');
    for (const forbidden of [
      "WebSocket",
      "indexedDB",
      "localStorage",
      "sessionStorage",
      "fetch(",
      "crypto",
      "argon2",
      "poll",
    ])
      expect(script).not.toContain(forbidden);
  });
});
