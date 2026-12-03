import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { createConnectionId } from "@salir/gbb-common";

import { cleanupCompiledFixtures, compiledFixture } from "./compiled-fixture.ts";
import { binaryClient, managedProcess } from "./process-fixture.ts";

afterAll(cleanupCompiledFixtures);

test.each(["test", "runner"])("compiled fixture cleanup respects %s ownership", async (owner) => {
  // Given: an isolated child uses a compiler double and either owns its scratch or borrows the runner's directory.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-compiled-lifecycle-"));
  const environment: NodeJS.ProcessEnv = { ...process.env, GBB_TEST_REPORT_PHASES: "0" };
  if (owner === "runner") environment.GBB_TEST_COMPILED_DIR = join(scratch, "compiled");
  else delete environment.GBB_TEST_COMPILED_DIR;
  try {
    const source = `
      import { existsSync, mkdirSync, writeFileSync } from "node:fs";
      import { dirname } from "node:path";
      Bun.build = async options => {
        mkdirSync(dirname(options.compile.outfile), { recursive: true });
        writeFileSync(options.compile.outfile, "compiler-fixture");
        return { success: true };
      };
      const { compiledFixture, cleanupCompiledFixtures } = await import(${JSON.stringify(resolve(import.meta.dir, "compiled-fixture.ts"))});
      const first = await compiledFixture("authority");
      const reused = first === await compiledFixture("authority");
      cleanupCompiledFixtures();
      const retained = existsSync(first);
      const next = await compiledFixture("authority");
      cleanupCompiledFixtures();
      console.log(JSON.stringify({ reused, retained, replaced: first !== next, nextRetained: existsSync(next) }));
    `;

    // When: explicit cleanup runs twice around two uses of the same role.
    const child = Bun.spawn([process.execPath, "--eval", source], {
      env: environment,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [exit, output] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);

    // Then: owned artifacts disappear and borrowed artifacts remain reusable until their runner removes them.
    expect(exit).toBe(0);
    expect(JSON.parse(output)).toEqual({
      reused: true,
      retained: owner === "runner",
      replaced: owner === "test",
      nextRetained: owner === "runner",
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("compiled controller starts, reports diagnostic status and shuts down without source files or system Bun", async () => {
  // Given: an actual standalone binary executed from an empty owned directory with no system executable path.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-controller-compiled-"));
  let process: ReturnType<typeof managedProcess> | undefined;
  try {
    const binary = await compiledFixture("controller");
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
