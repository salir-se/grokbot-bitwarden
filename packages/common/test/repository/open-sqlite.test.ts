import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { createConnectionId } from "../../src/ids.ts";
import { openSqliteRepository } from "../../src/repository/sqlite.ts";

test("opens and reopens migrated local metadata without storing invented relay URLs", async () => {
  // Given: an owned metadata directory and the actual immutable migration catalog.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-controller-repository-"));
  const file = join(scratch, "metadata.sqlite");
  const migrations = resolve(import.meta.dir, "../../../../migrations");
  let handle: ReturnType<typeof openSqliteRepository> | undefined;
  try {
    handle = openSqliteRepository(file, migrations, { relayProfile: "local" });
    const connectionId = createConnectionId();

    // When: a local-only controller records its real loopback relay and later restarts.
    expect(
      await handle.repository.createConnection("owner", {
        connectionId,
        label: "Local",
        relayUrl: "ws://127.0.0.1:12345/ws",
        now: "2026-12-02T12:00:00.000Z",
      }),
    ).toBe(true);
    handle.close();
    handle = openSqliteRepository(file, migrations, { relayProfile: "local" });

    // Then: metadata survives with the actual endpoint while plaintext external relays remain refused.
    expect((await handle.repository.getConnection("owner", connectionId))?.relayUrl).toBe(
      "ws://127.0.0.1:12345/ws",
    );
    await expect(
      handle.repository.createConnection("other", {
        connectionId: createConnectionId(),
        label: "Invalid",
        relayUrl: "ws://outside.test/ws",
        now: "2026-12-02T12:00:00.000Z",
      }),
    ).rejects.toThrow("INVALID_INPUT");
  } finally {
    // And: the owned database and migration resources are closed and discarded.
    handle?.close();
    await rm(scratch, { recursive: true, force: true });
  }
});
