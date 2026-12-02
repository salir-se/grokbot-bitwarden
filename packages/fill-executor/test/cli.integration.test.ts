import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createConnectionId } from "@salir/gbb-common";

import { buildController } from "../build.ts";
import { binaryClient, managedProcess } from "./process-fixture.ts";

test("compiled controller starts, reports diagnostic status and shuts down without source files or system Bun", async () => {
  // Given: an actual standalone binary executed from an empty owned directory with no system executable path.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-controller-compiled-"));
  let process: ReturnType<typeof managedProcess> | undefined;
  try {
    const binary = await buildController(join(scratch, "controller"));
    const socket = join(scratch, "controller.sock");
    process = managedProcess(
      binary,
      ["start", "--local", "--state-dir", join(scratch, "state"), "--socket", socket],
      scratch,
    );
    expect(
      await process.command("configure", {
        configuration: { profile: "production", unexpected: "sample-private-diagnostic" },
      }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    const configured = await process.command("configure", {
      configuration: {
        profile: "local-sealed-v1",
        user_id: "owner-a",
        connection_id: createConnectionId(),
        enrollment_ref: crypto.randomUUID(),
        artifact_sha256: "a".repeat(64),
        authority: {
          socket: join(scratch, "authority-unavailable.sock"),
          configuration: {
            authority_id: crypto.randomUUID(),
            signing_public_key: "public-key-unavailable",
            sealing_public_key: "public-key-unavailable",
          },
        },
        broker: {
          socket: join(scratch, "broker-unavailable.sock"),
          token: "local-private-token",
          host_instance_id: crypto.randomUUID(),
        },
      },
    });
    expect(configured.ok).toBe(true);
    const { token, controller_instance_id } = configured.connection;

    // When: separate compiled clients use private access pipes for status and shutdown.
    const status = await binaryClient(
      binary,
      "status",
      socket,
      { token, controller_instance_id },
      scratch,
    );
    const shutdown = await binaryClient(
      binary,
      "shutdown",
      socket,
      { token, controller_instance_id },
      scratch,
    );

    // Then: real migration assets are embedded, diagnostics are honest and neither command needs source/Bun.
    expect(status.exit).toBe(0);
    expect(JSON.parse(status.stdout)).toMatchObject({ ok: true, ready: false, production: false });
    expect(shutdown.exit).toBe(0);
    expect(JSON.parse(shutdown.stdout)).toMatchObject({ ok: true, stopping: true });
    expect(status.stderr + shutdown.stderr).toBe("");
    expect(process.logs().stdout + process.logs().stderr).not.toContain(token);
  } finally {
    // And: the owned process and compiled artifact are discarded after the outcome.
    await process?.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 30000);
