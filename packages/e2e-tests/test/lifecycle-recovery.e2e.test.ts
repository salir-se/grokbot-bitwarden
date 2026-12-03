import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { createConnectionId, createGrantId } from "@salir/gbb-common";
import { openSqliteRepository } from "@salir/gbb-common/repository/sqlite";

import { startLocalWrangler } from "../../../scripts/test/wrangler-harness.ts";
import { buildReceiver } from "../../browser-receiver/build.ts";
import { receiverFixture } from "../../browser-receiver/test/fixture.ts";
import { startBrowserHost } from "../../fill-executor/src/browser-host.ts";
import { type ChromiumTransport, launchChromium } from "../../fill-executor/src/chromium-pipe.ts";
import { OpaqueController, receiverBridgeClient } from "../../fill-executor/src/index.ts";
import { startWirePeer } from "../../fill-executor/test/wire-peer.ts";
import { LocalKeyAuthority } from "../../key-authority/src/authority.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";

const MIGRATIONS_DIR = resolve(import.meta.dir, "../../../migrations");
const RELAY_ENTRY = resolve(import.meta.dir, "../../ap-relay/src/worker.ts");

async function waitUntil<T>(
  read: () => T | Promise<T>,
  accepts: (value: T) => boolean,
  budgetMs = 6000,
): Promise<T> {
  const deadline = Date.now() + budgetMs;

  do {
    const value = await read();
    if (accepts(value)) return value;
    await Bun.sleep(15);
  } while (Date.now() < deadline);

  throw new Error("E2E_LIFECYCLE_WAIT_DEADLINE");
}

describe("PR-11 Lifecycle, Epoch Fencing & Recovery E2E Suite", () => {
  test("T-EXP-04: forced MV3 service worker suspension/restart fences old epoch and grants without reconstructing secrets from storage", async () => {
    // Given: a connected local stack with an active granted credential, a pending request, and a real Chromium MV3 worker
    const root = await mkdtemp(join(tmpdir(), "gbb-e2e-mv3-restart-"));
    const lab = await startHttpsLoginLab();
    const authority = await LocalKeyAuthority.open({ directory: join(root, "authority") });

    let relay: Awaited<ReturnType<typeof startLocalWrangler>> | undefined;
    let peer: Awaited<ReturnType<typeof startWirePeer>> | undefined;
    let host: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
    let controller: OpaqueController | undefined;
    let recoveredController: OpaqueController | undefined;
    let supervisor!: ChromiumTransport;

    try {
      const relayToml = join(root, "relay.toml");
      await writeFile(
        relayToml,
        `name = "e2e-mv3-relay"\nmain = ${JSON.stringify(RELAY_ENTRY)}\ncompatibility_date = "2025-07-01"\n[vars]\nAPP_ENV = "local"\n[[durable_objects.bindings]]\nname = "PEER_RELAY_DO"\nclass_name = "PeerRelayDurableObject"\n[[durable_objects.bindings]]\nname = "CONNECTION_GATEWAY_DO"\nclass_name = "ConnectionGatewayDurableObject"\n[[migrations]]\ntag = "e2e-mv3"\nnew_sqlite_classes = ["PeerRelayDurableObject", "ConnectionGatewayDurableObject"]\n`,
      );
      relay = await startLocalWrangler(relayToml);
      const relayUrl = relay.url.replace("http:", "ws:") + "/ws";
      peer = await startWirePeer(relayUrl);
      Object.assign(peer.credential, lab.sample(), { uri: `${lab.origin}/standard` });

      const user_id = "owner-mv3";
      const connection_id = createConnectionId();
      const provision = await authority.provision({
        user_id,
        connection_id,
        relay_url: relayUrl,
        peer_fingerprint: peer.fingerprint,
      });
      const pskBase64 = provision.psk.expose((bytes) => Buffer.from(bytes).toString("base64"));
      provision.psk.zeroize();
      peer.setPairingKey(pskBase64);

      const extension = await buildReceiver(join(root, "extension"), {
        authority: authority.configuration,
        fillOrigins: [lab.origin],
      });
      const receipt = JSON.parse(await readFile(join(extension, "build-receipt.json"), "utf8"));
      const profileDirectory = join(root, "profile");
      await mkdir(profileDirectory, { mode: 0o700 });

      host = await startBrowserHost({
        extension,
        profileDirectory,
        user_id,
        connection_id,
        expectedArtifactSha256: receipt.artifact_sha256,
        authorityId: authority.configuration.authority_id,
        socket: join(root, "host.sock"),
        browserFactory: async (ext, profile, binary) => {
          supervisor = await launchChromium(ext, profile, binary, {
            hosts: ["login.example.test", "other.example.test"],
            spki: lab.spki,
          });
          return supervisor;
        },
      });

      const firstOffer = await host.management.prepareEnrollment();
      const firstEnrollment = await authority.enroll({
        pairing_ref: provision.pairing_ref,
        offer: firstOffer,
        artifact_sha256: receipt.artifact_sha256,
        controller_id: "e2e-mv3-controller",
      });

      const sqlitePath = join(root, "metadata.sqlite");
      const openJournal = (opts: Parameters<typeof openSqliteRepository>[2]) =>
        openSqliteRepository(sqlitePath, MIGRATIONS_DIR, opts);

      controller = new OpaqueController({
        profile: "local-sealed-v1",
        user_id,
        connection_id,
        enrollment_ref: firstEnrollment.enrollment_ref,
        artifact_sha256: receipt.artifact_sha256,
        authority,
        bridge: receiverBridgeClient(host.connection),
        journal: openJournal,
      });

      expect((await controller.connect()).ok).toBe(true);

      const grantedScope = {
        conversation_id: "conv-granted",
        agent_id: "agent-granted",
        browser_id: "browser-granted",
      };
      const pendingScope = {
        conversation_id: "conv-pending",
        agent_id: "agent-pending",
        browser_id: "browser-pending",
      };
      const grantedCtxRef = controller.management.openContext(grantedScope);
      const pendingCtxRef = controller.management.openContext(pendingScope);

      await host.management.createFillTarget({
        context: {
          user_id,
          connection_id,
          ...grantedScope,
          receiver_epoch: firstOffer.receiver_epoch,
        },
        url: `${lab.origin}/standard`,
      });
      await host.management.createFillTarget({
        context: {
          user_id,
          connection_id,
          ...pendingScope,
          receiver_epoch: firstOffer.receiver_epoch,
        },
        url: `${lab.origin}/standard`,
      });

      const grantedReq = await controller.dispatch({
        operation: "request",
        context_ref: grantedCtxRef,
        input: {
          goal: "Sign in before MV3 suspension",
          logins: [{ website: lab.origin, reason: "Pre-restart grant" }],
        },
      });
      const grantedEntryId = (grantedReq.grants as Array<{ entry_id: string }>)[0]!.entry_id;

      await waitUntil(
        () =>
          controller!.dispatch({
            operation: "status",
            context_ref: grantedCtxRef,
            entry_id: grantedEntryId,
          }),
        (value) => value.state === "granted",
      );

      peer.setMode("delay");
      const pendingReq = await controller.dispatch({
        operation: "request",
        context_ref: pendingCtxRef,
        input: {
          goal: "Pending request across MV3 restart",
          logins: [{ website: lab.origin, reason: "Pre-restart pending" }],
        },
      });
      const pendingEntryId = (pendingReq.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      const oldRequestId = peer.requests.at(-1)!.requestId;

      // When: the Chromium MV3 service worker is forcibly stopped and restarted mid-lifecycle
      const worker = await supervisor.worker();
      const scopeExpr = await supervisor.call(
        "Runtime.evaluate",
        { expression: "self.registration.scope", returnByValue: true },
        worker.sessionId,
      );
      const page = await supervisor.call("Target.createTarget", { url: "about:blank" });
      const pageSession = await supervisor.call("Target.attachToTarget", {
        targetId: page.targetId,
        flatten: true,
      });
      await supervisor.call("ServiceWorker.enable", {}, pageSession.sessionId);
      await supervisor.call("Target.detachFromTarget", { sessionId: worker.sessionId });
      await supervisor.call("ServiceWorker.stopAllWorkers", {}, pageSession.sessionId);
      await supervisor.call(
        "ServiceWorker.startWorker",
        { scopeURL: scopeExpr.result.value },
        pageSession.sessionId,
      );

      const replacementWorker = await supervisor.worker(worker.targetId);
      const restartedCaps = await supervisor.dispatch(replacementWorker.sessionId, {
        operation: "getCapabilities",
      });

      // Then: the restarted worker has a new epoch, ready=false, and refuses all old-epoch grants without stored secrets
      expect(restartedCaps.ready).toBe(false);
      expect(restartedCaps.receiver_epoch).not.toBe(firstOffer.receiver_epoch);
      expect(
        await supervisor.dispatch(replacementWorker.sessionId, {
          operation: "getRequestStatus",
          context: {
            user_id,
            connection_id,
            ...grantedScope,
            receiver_epoch: firstOffer.receiver_epoch,
          },
          entry_id: grantedEntryId,
        }),
      ).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });

      // And: re-enrolling a fresh receiver epoch and recovering OpaqueController fences old grants and replays zero requests
      await controller.close();
      controller = undefined;

      await host.management.stop();
      const freshProfileDir = join(root, "profile-recovered");
      await mkdir(freshProfileDir, { mode: 0o700 });
      host = await startBrowserHost({
        extension,
        profileDirectory: freshProfileDir,
        user_id,
        connection_id,
        expectedArtifactSha256: receipt.artifact_sha256,
        authorityId: authority.configuration.authority_id,
        socket: join(root, "host-recovered.sock"),
        browserFactory: async (ext, profile, binary) => {
          supervisor = await launchChromium(ext, profile, binary, {
            hosts: ["login.example.test", "other.example.test"],
            spki: lab.spki,
          });
          return supervisor;
        },
      });

      const secondOffer = await host.management.prepareEnrollment();
      expect(secondOffer.receiver_epoch).not.toBe(firstOffer.receiver_epoch);

      const secondEnrollment = await waitUntil(
        async () => {
          try {
            return await authority.enroll({
              pairing_ref: provision.pairing_ref,
              offer: secondOffer,
              artifact_sha256: receipt.artifact_sha256,
              controller_id: "e2e-mv3-controller-recovered",
            });
          } catch {
            return null;
          }
        },
        (res): res is NonNullable<typeof res> => Boolean(res?.enrollment_ref),
      );

      recoveredController = new OpaqueController({
        profile: "local-sealed-v1",
        user_id,
        connection_id,
        enrollment_ref: secondEnrollment!.enrollment_ref,
        artifact_sha256: receipt.artifact_sha256,
        authority,
        bridge: receiverBridgeClient(host.connection),
        journal: openJournal,
      });

      expect((await recoveredController.connect()).ok).toBe(true);
      const recoveredGrantedCtx = recoveredController.management.openContext(grantedScope);
      const recoveredPendingCtx = recoveredController.management.openContext(pendingScope);

      expect(
        await recoveredController.dispatch({
          operation: "status",
          context_ref: recoveredGrantedCtx,
          entry_id: grantedEntryId,
        }),
      ).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });

      expect(
        await recoveredController.dispatch({
          operation: "status",
          context_ref: recoveredPendingCtx,
          entry_id: pendingEntryId,
        }),
      ).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });

      // Old wire response arriving late cannot resurrect any fenced request
      const requestsBeforeLate = peer.requests.length;
      peer.answer(oldRequestId);
      await Bun.sleep(40);
      expect(peer.requests.length).toBe(requestsBeforeLate);

      const dbBytes = await readFile(sqlitePath);
      expect(dbBytes.includes(Buffer.from(peer.credential.password))).toBe(false);
      expect(dbBytes.includes(Buffer.from(peer.credential.username))).toBe(false);
      peer.assertHealthy();
    } finally {
      await recoveredController?.close().catch(() => {});
      await controller?.close().catch(() => {});
      await host?.management.stop().catch(() => {});
      peer?.stop();
      await relay?.stop().catch(() => {});
      authority.close();
      await lab.stop();
      await rm(root, { recursive: true, force: true });
    }
  }, 60000);

  test("polling stops immediately on final decision (approval, denial, revocation, timeout)", async () => {
    // Given: an OpaqueController + receiverFixture with an instrumented bridge counting getRequestStatus calls
    const scratch = await mkdtemp(join(tmpdir(), "gbb-e2e-stop-poll-"));
    const peer = receiverFixture("delay");
    const user_id = "owner-poll";
    const connection_id = createConnectionId();
    const authority = await LocalKeyAuthority.open({
      directory: join(scratch, "authority"),
      now: peer.now,
    });
    const provision = await authority.provision({
      user_id,
      connection_id,
      relay_url: peer.bootstrap.relay_url,
      peer_fingerprint: peer.bootstrap.peer_fingerprint,
    });
    const psk = provision.psk.expose((bytes) => bytes.slice());
    provision.psk.zeroize();

    const receiver = receiverFixture("delay", {
      psk,
      receiver: {
        authority: authority.configuration,
        buildId: "receiver-local-1",
        monotonic: () => 0,
      },
    });
    psk.fill(0);

    let statusBridgePolls = 0;
    let controller: OpaqueController | undefined;

    try {
      const offer = await receiver.receiver.dispatch({
        operation: "prepareEnrollment",
        profile: "local-sealed-v1",
        user_id,
        connection_id,
      });
      const artifact_sha256 = "b".repeat(64);
      const enrolled = await authority.enroll({
        pairing_ref: provision.pairing_ref,
        offer: offer.offer as never,
        artifact_sha256,
        controller_id: "poll-stop-controller",
      });

      controller = new OpaqueController({
        profile: "local-sealed-v1",
        user_id,
        connection_id,
        enrollment_ref: enrolled.enrollment_ref,
        artifact_sha256,
        authority,
        bridge: {
          async command(cmd) {
            const op = (cmd as { operation: string }).operation;
            if (op === "getRequestStatus") statusBridgePolls++;
            const res = await receiver.receiver.dispatch(cmd);
            return op === "getCapabilities" ? { ...res, artifact_sha256 } : res;
          },
        },
        journal: (opts) =>
          openSqliteRepository(join(scratch, "metadata.sqlite"), MIGRATIONS_DIR, opts),
        now: receiver.now,
      });

      await controller.connect();

      const ctx = (suffix: string) =>
        controller!.management.openContext({
          conversation_id: `conv-${suffix}`,
          agent_id: `agent-${suffix}`,
          browser_id: `browser-${suffix}`,
        });

      // When: a request reaches final approval
      const approveCtx = ctx("approve");
      const approveReq = await controller.dispatch({
        operation: "request",
        context_ref: approveCtx,
        input: {
          goal: "Approve stop test",
          logins: [{ website: "https://approve.example.test", reason: "Stop poll on approve" }],
        },
      });
      const approveEntry = (approveReq.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      receiver.socket.answer();
      await Promise.resolve();

      const approved = await controller.dispatch({
        operation: "status",
        context_ref: approveCtx,
        entry_id: approveEntry,
      });
      expect(approved.state).toBe("granted");

      const pollsAfterGrant = statusBridgePolls;
      await controller.dispatch({
        operation: "status",
        context_ref: approveCtx,
        entry_id: approveEntry,
      });
      await controller.dispatch({
        operation: "status",
        context_ref: approveCtx,
        entry_id: approveEntry,
      });
      expect(statusBridgePolls).toBe(pollsAfterGrant);

      // And: a request reaches explicit denial
      const denyCtx = ctx("deny");
      const denyReq = await controller.dispatch({
        operation: "request",
        context_ref: denyCtx,
        input: {
          goal: "Deny stop test",
          logins: [{ website: "https://deny.example.test", reason: "Stop poll on deny" }],
        },
      });
      const denyEntry = (denyReq.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      receiver.socket.answer(undefined, { credential: undefined, error: "APPROVAL_DENIED" });
      await Promise.resolve();

      const denied = await controller.dispatch({
        operation: "status",
        context_ref: denyCtx,
        entry_id: denyEntry,
      });
      expect(denied.state).toBe("denied");

      const pollsAfterDeny = statusBridgePolls;
      await controller.dispatch({ operation: "status", context_ref: denyCtx, entry_id: denyEntry });
      expect(statusBridgePolls).toBe(pollsAfterDeny);

      // And: a pending request times out cleanly
      const timeoutCtx = ctx("timeout");
      const timeoutReq = await controller.dispatch({
        operation: "request",
        context_ref: timeoutCtx,
        input: {
          goal: "Timeout stop test",
          logins: [{ website: "https://timeout.example.test", reason: "Stop poll on timeout" }],
        },
      });
      const timeoutEntry = (timeoutReq.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      receiver.socket.answer(undefined, { credential: undefined, error: "APPROVAL_TIMEOUT" });
      await Promise.resolve();

      const timedOut = await controller.dispatch({
        operation: "status",
        context_ref: timeoutCtx,
        entry_id: timeoutEntry,
      });
      expect(timedOut.state).toBe("timed_out");

      const pollsAfterTimeout = statusBridgePolls;
      await controller.dispatch({
        operation: "status",
        context_ref: timeoutCtx,
        entry_id: timeoutEntry,
      });
      expect(statusBridgePolls).toBe(pollsAfterTimeout);

      // And: a pending request is cancelled, then another is revoked via disconnect
      const cancelCtx = ctx("cancel");
      const cancelReq = await controller.dispatch({
        operation: "request",
        context_ref: cancelCtx,
        input: {
          goal: "Cancel stop test",
          logins: [{ website: "https://cancel.example.test", reason: "Stop poll on cancel" }],
        },
      });
      const cancelEntry = (cancelReq.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      expect(
        await controller.dispatch({ operation: "cancel", context_ref: cancelCtx }),
      ).toMatchObject({ ok: true, cancelled: true });
      const pollsAfterCancel = statusBridgePolls;
      expect(
        await controller.dispatch({
          operation: "status",
          context_ref: cancelCtx,
          entry_id: cancelEntry,
        }),
      ).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
      expect(statusBridgePolls).toBe(pollsAfterCancel);

      const revokeCtx = ctx("revoke");
      const revokeReq = await controller.dispatch({
        operation: "request",
        context_ref: revokeCtx,
        input: {
          goal: "Revoke stop test",
          logins: [{ website: "https://revoke.example.test", reason: "Stop poll on revoke" }],
        },
      });
      const revokeEntry = (revokeReq.grants as Array<{ entry_id: string }>)[0]!.entry_id;

      expect(await controller.dispatch({ operation: "disconnect" })).toMatchObject({
        ok: true,
        revoked: true,
      });

      const pollsAfterRevoke = statusBridgePolls;
      const afterRevokeStatus = await controller.dispatch({
        operation: "status",
        context_ref: revokeCtx,
        entry_id: revokeEntry,
      });

      // Then: status reports terminal state and ZERO additional receiver getRequestStatus polls occur
      expect(afterRevokeStatus).toMatchObject({ ok: false, error: { code: "NOT_CONNECTED" } });
      expect(statusBridgePolls).toBe(pollsAfterRevoke);
    } finally {
      await controller?.close();
      receiver.stop();
      peer.stop();
      authority.close();
      await rm(scratch, { recursive: true, force: true });
    }
  });

  test("rejects wrong receiver artifact, wrong epoch, and wrong owner/context fail-closed", async () => {
    // Given: a pinned receiver build and an active BrowserHost + LocalKeyAuthority
    const root = await mkdtemp(join(tmpdir(), "gbb-e2e-wrong-auth-"));
    const authority = await LocalKeyAuthority.open({ directory: join(root, "authority") });
    let host: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
    let launches = 0;

    try {
      const extension = await buildReceiver(join(root, "extension"), {
        authority: authority.configuration,
      });
      const receipt = JSON.parse(await readFile(join(extension, "build-receipt.json"), "utf8"));
      const profileDirectory = join(root, "profile");
      await mkdir(profileDirectory, { mode: 0o700 });
      const user_id = "owner-real";
      const connection_id = createConnectionId();

      // When: BrowserHost is configured with a wrong artifact SHA-256 or wrong authorityId
      await expect(
        startBrowserHost({
          extension,
          profileDirectory,
          user_id,
          connection_id,
          expectedArtifactSha256: "f".repeat(64),
          authorityId: authority.configuration.authority_id,
          socket: join(root, "bad-hash.sock"),
          browserFactory: async (...args) => {
            launches++;
            return launchChromium(...args);
          },
        }),
      ).rejects.toThrow("BROWSER_HOST_UNAVAILABLE");

      await expect(
        startBrowserHost({
          extension,
          profileDirectory,
          user_id,
          connection_id,
          expectedArtifactSha256: receipt.artifact_sha256,
          authorityId: crypto.randomUUID(),
          socket: join(root, "bad-auth.sock"),
          browserFactory: async (...args) => {
            launches++;
            return launchChromium(...args);
          },
        }),
      ).rejects.toThrow("BROWSER_HOST_UNAVAILABLE");

      // Then: zero browser instances launched on artifact/authority mismatch
      expect(launches).toBe(0);

      // When: a valid BrowserHost is running and callers present bad tokens, wrong epoch, or wrong owner
      host = await startBrowserHost({
        extension,
        profileDirectory,
        user_id,
        connection_id,
        expectedArtifactSha256: receipt.artifact_sha256,
        authorityId: authority.configuration.authority_id,
        socket: join(root, "host.sock"),
      });
      const offer = await host.management.prepareEnrollment();

      const postHost = (command: unknown, token = host!.connection.token) =>
        fetch("http://host/command", {
          unix: host!.connection.socket,
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
          body: JSON.stringify({
            host_instance_id: host!.connection.host_instance_id,
            command,
          }),
        });

      const badTokenRes = await postHost({ operation: "getCapabilities" }, "wrong-bearer-token");
      expect(badTokenRes.status).toBe(401);

      const wrongEpochRes = await postHost({
        operation: "beginRequest",
        context: {
          user_id,
          connection_id,
          receiver_epoch: crypto.randomUUID(),
          conversation_id: "conv-a",
          agent_id: "agent-a",
          browser_id: "browser-a",
        },
        website: "https://example.test",
        entry_id: createGrantId(),
        host_intent_id: crypto.randomUUID(),
      });
      expect(wrongEpochRes.status).toBe(403);

      const wrongOwnerRes = await postHost({
        operation: "beginRequest",
        context: {
          user_id: "foreign-owner",
          connection_id,
          receiver_epoch: offer.receiver_epoch,
          conversation_id: "conv-a",
          agent_id: "agent-a",
          browser_id: "browser-a",
        },
        website: "https://example.test",
        entry_id: createGrantId(),
        host_intent_id: crypto.randomUUID(),
      });
      expect(wrongOwnerRes.status).toBe(403);

      const wrongRevokeEpoch = await postHost({
        operation: "revokeSession",
        user_id,
        connection_id,
        receiver_epoch: crypto.randomUUID(),
      });
      expect(wrongRevokeEpoch.status).toBe(403);
    } finally {
      await host?.management.stop().catch(() => {});
      authority.close();
      await rm(root, { recursive: true, force: true });
    }
  }, 30000);

  test("T-FIL-10: lost fill acknowledgment reports SUBMISSION_UNKNOWN and consumes grant without replay", async () => {
    // Given: a real BrowserHost + Chromium + LocalKeyAuthority + OpaqueController with a proxy dropping fillGrantedLogin replies
    const root = await mkdtemp(join(tmpdir(), "gbb-e2e-lost-ack-"));
    const lab = await startHttpsLoginLab();
    const authority = await LocalKeyAuthority.open({ directory: join(root, "authority") });

    let relay: Awaited<ReturnType<typeof startLocalWrangler>> | undefined;
    let peer: Awaited<ReturnType<typeof startWirePeer>> | undefined;
    let host: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
    let controller: OpaqueController | undefined;
    let restoredController: OpaqueController | undefined;
    let proxy: ReturnType<typeof Bun.serve> | undefined;
    let dropFillAck = false;

    try {
      const relayToml = join(root, "relay.toml");
      await writeFile(
        relayToml,
        `name = "e2e-lost-ack-relay"\nmain = ${JSON.stringify(RELAY_ENTRY)}\ncompatibility_date = "2025-07-01"\n[vars]\nAPP_ENV = "local"\n[[durable_objects.bindings]]\nname = "PEER_RELAY_DO"\nclass_name = "PeerRelayDurableObject"\n[[durable_objects.bindings]]\nname = "CONNECTION_GATEWAY_DO"\nclass_name = "ConnectionGatewayDurableObject"\n[[migrations]]\ntag = "e2e-ack"\nnew_sqlite_classes = ["PeerRelayDurableObject", "ConnectionGatewayDurableObject"]\n`,
      );
      relay = await startLocalWrangler(relayToml);
      const relayUrl = relay.url.replace("http:", "ws:") + "/ws";
      peer = await startWirePeer(relayUrl);
      Object.assign(peer.credential, lab.sample(), { uri: `${lab.origin}/standard` });

      const user_id = "owner-ack";
      const connection_id = createConnectionId();
      const provision = await authority.provision({
        user_id,
        connection_id,
        relay_url: relayUrl,
        peer_fingerprint: peer.fingerprint,
      });
      provision.psk.expose((bytes) => peer!.setPairingKey(Buffer.from(bytes).toString("base64")));
      provision.psk.zeroize();

      const extension = await buildReceiver(join(root, "extension"), {
        authority: authority.configuration,
        fillOrigins: [lab.origin],
      });
      const receipt = JSON.parse(await readFile(join(extension, "build-receipt.json"), "utf8"));
      const profileDirectory = join(root, "profile");
      await mkdir(profileDirectory, { mode: 0o700 });

      host = await startBrowserHost({
        extension,
        profileDirectory,
        user_id,
        connection_id,
        expectedArtifactSha256: receipt.artifact_sha256,
        authorityId: authority.configuration.authority_id,
        socket: join(root, "host.sock"),
        browserFactory: (ext, profile, binary) =>
          launchChromium(ext, profile, binary, {
            hosts: ["login.example.test", "other.example.test"],
            spki: lab.spki,
          }),
      });

      const proxySocket = join(root, "broker-proxy.sock");
      proxy = Bun.serve({
        unix: proxySocket,
        async fetch(request) {
          const raw = await request.text();
          const parsed = JSON.parse(raw) as { command: { operation: string } };
          const response = await fetch("http://broker/command", {
            unix: host!.connection.socket,
            method: "POST",
            headers: {
              authorization: request.headers.get("authorization") ?? "",
              "content-type": "application/json",
            },
            body: raw,
            signal: AbortSignal.timeout(10000),
          });
          const body = await response.text();
          if (
            dropFillAck &&
            ["fillGrantedLogin", "cleanupFill"].includes(parsed.command.operation)
          ) {
            return Response.json(
              { ok: false, error: { code: "FEATURE_UNAVAILABLE" } },
              { status: 503 },
            );
          }
          return new Response(body, {
            status: response.status,
            headers: { "content-type": "application/json" },
          });
        },
      });
      await chmod(proxySocket, 0o600);

      const offer = await host.management.prepareEnrollment();
      const enrolled = await authority.enroll({
        pairing_ref: provision.pairing_ref,
        offer,
        artifact_sha256: receipt.artifact_sha256,
        controller_id: "e2e-lost-ack-controller",
      });

      const sqlitePath = join(root, "metadata.sqlite");
      const openJournal = (opts: Parameters<typeof openSqliteRepository>[2]) =>
        openSqliteRepository(sqlitePath, MIGRATIONS_DIR, opts);

      const controllerConfig = {
        profile: "local-sealed-v1" as const,
        user_id,
        connection_id,
        enrollment_ref: enrolled.enrollment_ref,
        artifact_sha256: receipt.artifact_sha256,
        authority,
        bridge: receiverBridgeClient({ ...host.connection, socket: proxySocket }),
        journal: openJournal,
      };
      controller = new OpaqueController(controllerConfig);
      expect((await controller.connect()).ok).toBe(true);

      const scope = {
        conversation_id: "conv-ack",
        agent_id: "agent-ack",
        browser_id: "browser-ack",
      };
      const context_ref = controller.management.openContext(scope);
      await host.management.createFillTarget({
        context: { user_id, connection_id, ...scope, receiver_epoch: offer.receiver_epoch },
        url: `${lab.origin}/standard`,
      });

      const req = await controller.dispatch({
        operation: "request",
        context_ref,
        input: {
          goal: "Sign in with lost ack test",
          logins: [{ website: lab.origin, reason: "T-FIL-10 lost ack" }],
        },
      });
      const entry_id = (req.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      await waitUntil(
        () => controller!.dispatch({ operation: "status", context_ref, entry_id }),
        (val) => val.state === "granted",
      );

      // Snapshot pre-fill app SQLite DB
      const snapReader = new Database(sqlitePath, { readonly: true });
      const preFillSnapshot = snapReader.serialize();
      snapReader.close();

      // When: fill executes the real browser submission, but the acknowledgment across IPC is lost
      dropFillAck = true;
      const fillResult = await controller.dispatch({
        operation: "fill",
        context_ref,
        input: { entry_id, site: `${lab.origin}/standard` },
      });

      // Then: SUBMISSION_UNKNOWN is returned with next_action=ask_user and the site received exactly 1 POST
      expect(fillResult).toMatchObject({
        ok: false,
        error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" },
      });
      expect(lab.counters.posts).toBe(1);

      // And: even after restoring the pre-fill SQLite snapshot, independent authority fillWitness prevents replay
      await controller.close();
      controller = undefined;
      await rm(`${sqlitePath}-wal`, { force: true });
      await rm(`${sqlitePath}-shm`, { force: true });
      await writeFile(sqlitePath, preFillSnapshot);

      restoredController = new OpaqueController(controllerConfig);
      const restoredCtx = restoredController.management.openContext(scope);
      const requestsBeforeReplay = peer.requests.length;

      expect(
        await restoredController.dispatch({
          operation: "status",
          context_ref: restoredCtx,
          entry_id,
        }),
      ).toMatchObject({
        state: "consumed",
        error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" },
      });
      expect(
        await restoredController.dispatch({
          operation: "fill",
          context_ref: restoredCtx,
          input: { entry_id, site: `${lab.origin}/standard` },
        }),
      ).toMatchObject({
        ok: false,
        error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" },
      });
      expect(lab.counters.posts).toBe(1);
      expect(peer.requests.length).toBe(requestsBeforeReplay);
    } finally {
      await restoredController?.close().catch(() => {});
      await controller?.close().catch(() => {});
      await proxy?.stop(true);
      await host?.management.stop().catch(() => {});
      peer?.stop();
      await relay?.stop().catch(() => {});
      authority.close();
      await lab.stop();
      await rm(root, { recursive: true, force: true });
    }
  }, 45000);

  test("T-SEC-10/T-SEC-15: unconfirmed cleanup or active fill keeps target quarantined and observations withheld", async () => {
    // Given: a real BrowserHost + Chromium + OpaqueController where Target.closeTarget fails after input
    const root = await mkdtemp(join(tmpdir(), "gbb-e2e-quarantine-"));
    const lab = await startHttpsLoginLab();
    const authority = await LocalKeyAuthority.open({ directory: join(root, "authority") });

    let relay: Awaited<ReturnType<typeof startLocalWrangler>> | undefined;
    let peer: Awaited<ReturnType<typeof startWirePeer>> | undefined;
    let host: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
    let controller: OpaqueController | undefined;
    let supervisor!: ChromiumTransport;
    let failCloseTarget = false;

    try {
      const relayToml = join(root, "relay.toml");
      await writeFile(
        relayToml,
        `name = "e2e-quarantine-relay"\nmain = ${JSON.stringify(RELAY_ENTRY)}\ncompatibility_date = "2025-07-01"\n[vars]\nAPP_ENV = "local"\n[[durable_objects.bindings]]\nname = "PEER_RELAY_DO"\nclass_name = "PeerRelayDurableObject"\n[[durable_objects.bindings]]\nname = "CONNECTION_GATEWAY_DO"\nclass_name = "ConnectionGatewayDurableObject"\n[[migrations]]\ntag = "e2e-quar"\nnew_sqlite_classes = ["PeerRelayDurableObject", "ConnectionGatewayDurableObject"]\n`,
      );
      relay = await startLocalWrangler(relayToml);
      const relayUrl = relay.url.replace("http:", "ws:") + "/ws";
      peer = await startWirePeer(relayUrl);
      Object.assign(peer.credential, lab.sample(), { uri: `${lab.origin}/standard` });

      const user_id = "owner-quar";
      const connection_id = createConnectionId();
      const provision = await authority.provision({
        user_id,
        connection_id,
        relay_url: relayUrl,
        peer_fingerprint: peer.fingerprint,
      });
      provision.psk.expose((bytes) => peer!.setPairingKey(Buffer.from(bytes).toString("base64")));
      provision.psk.zeroize();

      const extension = await buildReceiver(join(root, "extension"), {
        authority: authority.configuration,
        fillOrigins: [lab.origin],
      });
      const receipt = JSON.parse(await readFile(join(extension, "build-receipt.json"), "utf8"));
      const profileDirectory = join(root, "profile");
      await mkdir(profileDirectory, { mode: 0o700 });

      host = await startBrowserHost({
        extension,
        profileDirectory,
        user_id,
        connection_id,
        expectedArtifactSha256: receipt.artifact_sha256,
        authorityId: authority.configuration.authority_id,
        socket: join(root, "host.sock"),
        browserFactory: async (ext, profile, binary) => {
          supervisor = await launchChromium(ext, profile, binary, {
            hosts: ["login.example.test", "other.example.test"],
            spki: lab.spki,
          });
          return {
            ...supervisor,
            call: async (method, params, session, timeout) => {
              if (failCloseTarget && method === "Target.closeTarget") {
                throw new Error("CONTROLLED_CLOSE_UNAVAILABLE");
              }
              return supervisor.call(method, params, session, timeout);
            },
          };
        },
      });

      const offer = await host.management.prepareEnrollment();
      const enrolled = await authority.enroll({
        pairing_ref: provision.pairing_ref,
        offer,
        artifact_sha256: receipt.artifact_sha256,
        controller_id: "e2e-quarantine-controller",
      });

      controller = new OpaqueController({
        profile: "local-sealed-v1",
        user_id,
        connection_id,
        enrollment_ref: enrolled.enrollment_ref,
        artifact_sha256: receipt.artifact_sha256,
        authority,
        bridge: receiverBridgeClient(host.connection),
        journal: (opts) =>
          openSqliteRepository(join(root, "metadata.sqlite"), MIGRATIONS_DIR, opts),
      });
      expect((await controller.connect()).ok).toBe(true);

      const scope = {
        conversation_id: "conv-quar",
        agent_id: "agent-quar",
        browser_id: "browser-quar",
      };
      const context = {
        user_id,
        connection_id,
        ...scope,
        receiver_epoch: offer.receiver_epoch,
      };
      const context_ref = controller.management.openContext(scope);
      await host.management.createFillTarget({
        context,
        url: `${lab.origin}/standard`,
      });

      // Pre-fill observations work before any credential input
      expect((await host.management.observe({ context, kind: "dom" })).ok).toBe(true);
      expect((await host.management.observe({ context, kind: "screenshot" })).ok).toBe(true);

      const req = await controller.dispatch({
        operation: "request",
        context_ref,
        input: {
          goal: "Sign in with submit=false and unconfirmed close",
          logins: [{ website: lab.origin, reason: "Quarantine verification" }],
        },
      });
      const entry_id = (req.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      await waitUntil(
        () => controller!.dispatch({ operation: "status", context_ref, entry_id }),
        (val) => val.state === "granted",
      );

      // When: target destruction cannot be confirmed after fill input (submit: false)
      failCloseTarget = true;
      const fillResult = await controller.dispatch({
        operation: "fill",
        context_ref,
        input: { entry_id, site: `${lab.origin}/standard`, submit: false },
      });

      // Then: controller fails closed with FILL_FAILED and all observations and generic actions stay quarantined
      expect(fillResult).toMatchObject({
        ok: false,
        error: { code: "FILL_FAILED" },
      });

      for (const kind of ["dom", "screenshot", "accessibility"] as const) {
        expect((await host.management.observe({ context, kind })).ok).toBe(false);
      }
      expect(
        (
          await host.management.act({
            context,
            action: { kind: "click", x: 1, y: 1 },
          })
        ).ok,
      ).toBe(false);
    } finally {
      failCloseTarget = false;
      await controller?.close().catch(() => {});
      await host?.management.stop().catch(() => {});
      peer?.stop();
      await relay?.stop().catch(() => {});
      authority.close();
      await lab.stop();
      await rm(root, { recursive: true, force: true });
    }
  }, 45000);
});
