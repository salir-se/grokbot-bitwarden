import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { createConnectionId } from "@salir/gbb-common";

import { startLocalWrangler } from "../../../scripts/test/wrangler-harness.ts";
import { buildReceiver } from "../../browser-receiver/build.ts";
import { buildController } from "../build.ts";
import { controllerCommand, receiverBridgeClient } from "../src/clients.ts";
import { managedProcess } from "./process-fixture.ts";
import { startWirePeer } from "./wire-peer.ts";

async function until<T>(
  read: () => T | Promise<T>,
  accepts: (value: T) => boolean,
  milliseconds = 5000,
): Promise<T> {
  const deadline = Date.now() + milliseconds;
  do {
    const value = await read();
    if (accepts(value)) return value;
    await Bun.sleep(20);
  } while (Date.now() < deadline);
  throw new Error("NATIVE_JOURNEY_DEADLINE");
}
async function shutdown(child: ReturnType<typeof managedProcess>) {
  if (child.child.exitCode === null && child.child.signalCode === null) {
    const reply = await child.command("shutdown");
    if (reply.ok !== true) throw new Error("NATIVE_JOURNEY_SHUTDOWN");
    await until(
      () => child.child.exitCode !== null || child.child.signalCode !== null,
      (value) => value,
      3000,
    );
  }
  await child.stop();
}

test("compiled local processes exchange only opaque metadata through approval, denial, cancellation, lease expiry and browser recovery", async () => {
  // Given: actual compiled binaries run from empty directories without a system Bun executable path
  const root = await mkdtemp(join(tmpdir(), "gbb-native-journey-"));
  const processes: Array<ReturnType<typeof managedProcess>> = [];
  let relay: Awaited<ReturnType<typeof startLocalWrangler>> | undefined;
  let peer: Awaited<ReturnType<typeof startWirePeer>> | undefined;
  const ordinary: unknown[] = [];
  try {
    const runtime = join(root, "empty-cwd");
    await mkdir(runtime, { mode: 0o700 });
    const binary = await buildController(join(root, "controller"));
    const authorityBinary = join(root, "authority");
    const built = await Bun.build({
      entrypoints: [resolve("packages/key-authority/src/cli.ts")],
      target: "bun",
      compile: { outfile: authorityBinary },
    });
    expect(built.success).toBe(true);
    const config = join(root, "relay.toml");
    await writeFile(
      config,
      `name = "native-journey-relay"\nmain = ${JSON.stringify(resolve("packages/ap-relay/src/worker.ts"))}\ncompatibility_date = "2025-07-01"\n[vars]\nAPP_ENV = "local"\n[[durable_objects.bindings]]\nname = "PEER_RELAY_DO"\nclass_name = "PeerRelayDurableObject"\n[[durable_objects.bindings]]\nname = "CONNECTION_GATEWAY_DO"\nclass_name = "ConnectionGatewayDurableObject"\n[[migrations]]\ntag = "native-proof"\nnew_sqlite_classes = ["PeerRelayDurableObject", "ConnectionGatewayDurableObject"]\n`,
    );
    relay = await startLocalWrangler(config);
    const relayUrl = relay.url.replace("http:", "ws:") + "/ws";
    peer = await startWirePeer(relayUrl);
    const authoritySocket = join(root, "authority.sock");
    const authority = managedProcess(
      authorityBinary,
      ["--local", "--state-dir", join(root, "authority-state"), "--socket", authoritySocket],
      runtime,
      { idFormat: "uuid" },
    );
    processes.push(authority);
    const ready = await until(
      () => {
        const first = authority.logs().stdout.split("\n")[0];
        return first ? JSON.parse(first) : undefined;
      },
      (value) => !!value?.configuration,
    );
    const roots = ready.configuration;
    const user_id = "owner-a",
      connection_id = createConnectionId();
    const provision = await authority.command("provision", {
      user_id,
      connection_id,
      relay_url: relayUrl,
      peer_fingerprint: peer.fingerprint,
    });
    expect(provision.ok).toBe(true);
    peer.setPairingKey(provision.psk);
    const canaries = [
      provision.psk,
      peer.credential.username,
      peer.credential.password,
      peer.credential.notes,
      peer.credential.credentialId,
    ];
    const extension = await buildReceiver(join(root, "extension"), {
      authority: roots,
      buildId: "receiver-local-1",
    });
    const receipt = JSON.parse(await readFile(join(extension, "build-receipt.json"), "utf8"));
    const profileDirectory = join(root, "profile");
    await mkdir(profileDirectory, { mode: 0o700 });
    let browser!: ReturnType<typeof managedProcess>;
    let controller!: ReturnType<typeof managedProcess>;
    let access!: Parameters<typeof controllerCommand>[0];
    let bridge!: ReturnType<typeof receiverBridgeClient>;
    let currentOffer: Record<string, unknown> | undefined;
    let controllerConfiguration!: Record<string, unknown>;
    const journalDirectory = join(root, "controller-state");
    const launch = async () => {
      browser = managedProcess(
        binary,
        [
          "browser-host",
          "--local",
          "--state-dir",
          join(root, "host-state"),
          "--socket",
          join(root, "browser.sock"),
        ],
        runtime,
      );
      processes.push(browser);
      const configured = await browser.command("configure", {
        configuration: {
          extension,
          profileDirectory,
          expectedArtifactSha256: receipt.artifact_sha256,
          authorityId: roots.authority_id,
          user_id,
          connection_id,
          chromiumBin: process.env.CHROMIUM_BIN ?? null,
        },
      });
      expect(configured.ok).toBe(true);
      bridge = receiverBridgeClient(configured.connection);
      const prepared = await browser.command("prepareEnrollment");
      expect(prepared.ok).toBe(true);
      currentOffer = prepared.offer;
      // Management waits for the independent authority's prior-lease fence, which can outlast
      // the browser's earlier local teardown; neither observation grants permission to bypass it.
      const enrollment = await until(
        () =>
          authority.command("enroll", {
            pairing_ref: provision.pairing_ref,
            offer: prepared.offer,
            artifact_sha256: receipt.artifact_sha256,
            controller_id: "compiled-controller",
          }),
        (value) => value.ok === true,
        6000,
      );
      expect(enrollment.ok).toBe(true);
      controller = managedProcess(
        binary,
        [
          "start",
          "--local",
          "--state-dir",
          journalDirectory,
          "--socket",
          join(root, "controller.sock"),
        ],
        runtime,
      );
      processes.push(controller);
      controllerConfiguration = {
        profile: "local-sealed-v1",
        user_id,
        connection_id,
        enrollment_ref: enrollment.enrollment_ref,
        artifact_sha256: receipt.artifact_sha256,
        authority: { socket: authoritySocket, configuration: roots },
        broker: configured.connection,
      };
      const started = await controller.command("configure", {
        configuration: controllerConfiguration,
      });
      expect(started.ok).toBe(true);
      access = started.connection;
      const connected = await controllerCommand(access, { operation: "connect" });
      ordinary.push(connected);
      expect(connected).toMatchObject({ ok: true, ready: true, production: false });
    };
    const command = async (value: unknown) => {
      const result = await controllerCommand(access, value);
      ordinary.push(result);
      return result;
    };
    const context = async (agent_id: string) => {
      const result = await controller.command("openContext", {
        context: {
          conversation_id: agent_id + "-conversation",
          agent_id,
          browser_id: agent_id + "-browser",
        },
      });
      expect(result.ok).toBe(true);
      return result.context_ref as string;
    };
    const request = async (context_ref: string) => {
      const received = peer!.requests.length;
      const result = await command({
        operation: "request",
        context_ref,
        input: {
          goal: "Sign in",
          logins: [{ website: "https://example.test/login", reason: "Continue sample task" }],
        },
      });
      expect(result).toMatchObject({ ok: true, status: "pending_approval" });
      await until(
        () => peer!.requests.length,
        (count) => count > received,
      );
      return (result.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    };
    const status = (context_ref: string, entry_id: string, state: string) =>
      until(
        () => command({ operation: "status", context_ref, entry_id }),
        (value) => value.state === state,
      );
    await launch();
    const firstEpoch = currentOffer!.receiver_epoch;
    const approvedContext = await context("agent-approved");

    // When: the sample UserClient approves one item and denies a separate context's request
    const approved = await request(approvedContext);
    expect(await status(approvedContext, approved, "granted")).toMatchObject({
      ok: true,
      entry_id: approved,
    });
    const deniedContext = await context("agent-denied");
    peer.setMode("deny");
    const denied = await request(deniedContext);
    expect(await status(deniedContext, denied, "denied")).toMatchObject({ ok: true });
    expect(
      await command({ operation: "status", context_ref: deniedContext, entry_id: approved }),
    ).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
    peer.setMode("delay");
    const cancelledContext = await context("agent-cancelled");
    const cancelled = await request(cancelledContext);
    const oldRequestId = peer.requests.at(-1)!.requestId;
    expect(await command({ operation: "cancel", context_ref: cancelledContext })).toMatchObject({
      ok: true,
      cancelled: true,
    });
    expect(
      await command({ operation: "status", context_ref: cancelledContext, entry_id: cancelled }),
    ).toMatchObject({ ok: false });

    // Then: a crashed controller cannot keep the browser's real five-second live-use lease alive
    await controller.stop();
    const expired = await until(
      () => bridge.command({ operation: "getCapabilities" }),
      (value) => value.ready === false && value.receiver_epoch !== firstEpoch,
      6500,
    );
    ordinary.push(expired);
    expect(expired.ready).toBe(false);
    await shutdown(browser);
    // The crashed process leaves its owned socket path for explicit, supervisor-verified removal.
    await rm(join(root, "controller.sock"), { force: true });

    // And: actual browser restart explicitly enrolls a fresh epoch while the independent peer retains Noise state
    await launch();
    expect(currentOffer!.receiver_epoch).not.toBe(firstEpoch);
    const previousContext = await context("agent-approved");
    expect(
      await command({ operation: "status", context_ref: previousContext, entry_id: approved }),
    ).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
    const recoveredContext = await context("agent-recovered");
    const recovered = await request(recoveredContext);
    const newRequestId = peer.requests.at(-1)!.requestId;
    expect(newRequestId).not.toBe(oldRequestId);
    peer.answer(oldRequestId);
    expect(
      await command({ operation: "status", context_ref: recoveredContext, entry_id: recovered }),
    ).toMatchObject({ ok: true, state: "pending" });
    peer.answer(newRequestId);
    expect(await status(recoveredContext, recovered, "granted")).toMatchObject({ ok: true });
    expect(
      await command({
        operation: "fill",
        context_ref: recoveredContext,
        input: { entry_id: recovered, site: "https://example.test/login" },
      }),
    ).toMatchObject({ ok: false, error: { code: "FEATURE_UNAVAILABLE" } });

    const snapshotReader = new Database(join(journalDirectory, "metadata.sqlite"), {
      readonly: true,
    });
    let activeSnapshot: Uint8Array;
    try {
      expect(
        (snapshotReader.query("SELECT state FROM provider_connection").get() as { state: string })
          .state,
      ).toBe("connected");
      activeSnapshot = snapshotReader.serialize();
    } finally {
      snapshotReader.close();
    }

    // And: losing the actual independent authority process fences the receiver within its five-second lease
    const outage = Date.now();
    await authority.stop();
    const unavailable = await until(
      () => bridge.command({ operation: "getCapabilities" }),
      (value) => value.ready === false && value.receiver_epoch !== currentOffer!.receiver_epoch,
      5000,
    );
    ordinary.push(unavailable);
    expect(Date.now() - outage).toBeLessThanOrEqual(5000);
    expect(unavailable.ready).toBe(false);

    // And: disconnect still commits a local terminal fence while unavailable remote cleanup stays pending
    expect(await command({ operation: "disconnect" })).toMatchObject({
      ok: true,
      revoked: true,
      cleanup_pending: true,
    });
    const journal = new Database(join(journalDirectory, "metadata.sqlite"), { readonly: true });
    try {
      const row = journal
        .query(
          "SELECT state,disconnect_requested_at FROM provider_connection WHERE connection_id=? AND user_id=?",
        )
        .get(connection_id, user_id) as { state: string; disconnect_requested_at: string | null };
      expect(row.state).toBe("revoked");
      expect(typeof row.disconnect_requested_at).toBe("string");
    } finally {
      journal.close();
    }
    expect(
      await command({
        operation: "request",
        context_ref: recoveredContext,
        input: {
          goal: "Sign in",
          logins: [{ website: "https://example.test", reason: "Continue" }],
        },
      }),
    ).toMatchObject({ ok: false });
    peer.assertHealthy();

    // And: restoring only the real active application snapshot cannot restore authority or resurrect live use
    await shutdown(controller);
    const journalPath = join(journalDirectory, "metadata.sqlite");
    await rm(journalPath + "-wal", { force: true });
    await rm(journalPath + "-shm", { force: true });
    await writeFile(journalPath, activeSnapshot, { mode: 0o600 });
    controller = managedProcess(
      binary,
      [
        "start",
        "--local",
        "--state-dir",
        journalDirectory,
        "--socket",
        join(root, "controller.sock"),
      ],
      runtime,
    );
    processes.push(controller);
    const restored = await controller.command("configure", {
      configuration: controllerConfiguration,
    });
    expect(restored.ok).toBe(true);
    access = restored.connection;
    const received = peer.requests.length;
    expect(await command({ operation: "connect" })).toMatchObject({
      ok: false,
      error: { code: "FEATURE_UNAVAILABLE" },
    });
    expect(await command({ operation: "health" })).toMatchObject({
      ok: true,
      ready: false,
      production: false,
    });
    expect(peer.requests.length).toBe(received);
    await shutdown(controller);

    // And: ordinary results, process diagnostics and every journal file exclude all sample credential values
    const diagnostics =
      JSON.stringify(ordinary) +
      processes.map((process) => JSON.stringify(process.logs())).join("");
    for (const canary of canaries) expect(diagnostics.includes(canary)).toBe(false);
    for (const name of await readdir(journalDirectory)) {
      const bytes = await readFile(join(journalDirectory, name));
      for (const canary of canaries) expect(bytes.includes(Buffer.from(canary))).toBe(false);
    }
    expect(await readdir(runtime)).toEqual([]);
  } finally {
    // And: management shutdown reaches owned Chrome cleanup before any forced child fallback
    for (const child of [...processes].reverse()) {
      await shutdown(child).catch(() => child.stop());
    }
    peer?.stop();
    await relay?.stop();
    await rm(root, { recursive: true, force: true });
  }
}, 60000);
