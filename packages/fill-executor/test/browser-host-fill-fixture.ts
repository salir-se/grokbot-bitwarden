import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  createConnectionId,
  type FillBinding,
  type SignedFillReceipt,
  type SignedPreparedFill,
} from "@salir/gbb-common";
import { openSqliteRepository } from "@salir/gbb-common/repository/sqlite";

import { recordTestPhase } from "../../../scripts/test/performance.ts";
import { startLocalWrangler } from "../../../scripts/test/wrangler-harness.ts";
import { buildReceiver } from "../../browser-receiver/build.ts";
import { LocalKeyAuthority } from "../../key-authority/src/authority.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { startBrowserHost } from "../src/browser-host.ts";
import { type ChromiumTransport, launchChromium } from "../src/chromium-pipe.ts";
import { receiverBridgeClient } from "../src/clients.ts";
import { OpaqueController } from "../src/controller.ts";
import { startWirePeer } from "./wire-peer.ts";

/** Only public relay infrastructure is shared; every fixture owns its keys, peer and browser. */
export async function startBrokerRelay() {
  const started = performance.now();
  const root = await mkdtemp(join(tmpdir(), "gbb-broker-relay-"));
  try {
    const config = join(root, "relay.toml");
    await writeFile(
      config,
      `name = "broker-fill-relay"\nmain = ${JSON.stringify(resolve("packages/ap-relay/src/worker.ts"))}\ncompatibility_date = "2025-07-01"\n[vars]\nAPP_ENV = "local"\n[[durable_objects.bindings]]\nname = "PEER_RELAY_DO"\nclass_name = "PeerRelayDurableObject"\n[[durable_objects.bindings]]\nname = "CONNECTION_GATEWAY_DO"\nclass_name = "ConnectionGatewayDurableObject"\n[[migrations]]\ntag = "broker-fill"\nnew_sqlite_classes = ["PeerRelayDurableObject", "ConnectionGatewayDurableObject"]\n`,
    );
    const relay = await startLocalWrangler(config);
    recordTestPhase("broker.relay.setup", performance.now() - started);
    return {
      url: relay.url,
      async stop() {
        const started = performance.now();
        try {
          await relay.stop();
        } finally {
          await rm(root, { recursive: true, force: true });
          recordTestPhase("broker.relay.cleanup", performance.now() - started);
        }
      },
    };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}

export async function brokerFillFixture(path = "/standard", sharedRelay?: { url: string }) {
  const started = performance.now();
  const root = await mkdtemp(join(tmpdir(), "gbb-broker-fill-"));
  const lab = await startHttpsLoginLab();
  const authority = await LocalKeyAuthority.open({
    directory: join(root, "authority"),
  });
  let relay: Awaited<ReturnType<typeof startBrokerRelay>> | undefined;
  let peer: Awaited<ReturnType<typeof startWirePeer>> | undefined;
  let host: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
  let controller: OpaqueController | undefined;
  let supervisor!: ChromiumTransport;
  let targetId = "";
  const receiverCommands: string[] = [];
  const hooks = {
    beforeExecute: async () => {},
    afterExecute: async (_reply: unknown) => {},
    beforeCall: async (_method: string, _params: object) => {},
    afterCall: async (_method: string, _params: object) => {},
  };
  const cleanup = async () => {
    const started = performance.now();
    let failed = false;
    for (const close of [
      () => controller?.close(),
      () => host?.management.stop(),
      () => peer?.stop(),
      () => relay?.stop(),
      () => authority.close(),
      () => lab.stop(),
      () => rm(root, { recursive: true, force: true }),
    ]) {
      try {
        await close();
      } catch {
        failed = true;
      }
    }
    recordTestPhase("broker.cleanup", performance.now() - started);
    if (failed) throw new Error("BROKER_FIXTURE_CLEANUP_FAILED");
  };
  try {
    const runtime = sharedRelay ?? (relay = await startBrokerRelay());
    const relayUrl = runtime.url.replace("http:", "ws:") + "/ws";
    peer = await startWirePeer(relayUrl);
    Object.assign(peer.credential, lab.sample(), { uri: lab.origin + path });
    const user_id = "owner-a",
      connection_id = createConnectionId();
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
    await mkdir(join(root, "profile"), { mode: 0o700 });
    host = await startBrowserHost({
      extension,
      profileDirectory: join(root, "profile"),
      user_id,
      connection_id,
      expectedArtifactSha256: receipt.artifact_sha256,
      authorityId: authority.configuration.authority_id,
      socket: join(root, "browser.sock"),
      browserFactory: async (extension, profile, binary) => {
        supervisor = await launchChromium(extension, profile, binary, {
          hosts: ["login.example.test", "other.example.test"],
          spki: lab.spki,
        });
        return {
          ...supervisor,
          call: async (method, params = {}, session, timeout) => {
            await hooks.beforeCall(method, params);
            const result = await supervisor.call(method, params, session, timeout);
            await hooks.afterCall(method, params);
            if (method === "Target.createTarget" && !targetId) targetId = result.targetId;
            return result;
          },
          dispatch: async (session, command) => {
            receiverCommands.push(String((command as Record<string, unknown>).operation));
            if ((command as any).operation === "fillGrantedLogin") await hooks.beforeExecute();
            const result = await supervisor.dispatch(session, command);
            if ((command as any).operation === "fillGrantedLogin") await hooks.afterExecute(result);
            return result;
          },
        };
      },
    });
    const offer = await host.management.prepareEnrollment();
    const enrolled = await authority.enroll({
      pairing_ref: provision.pairing_ref,
      offer,
      artifact_sha256: receipt.artifact_sha256,
      controller_id: "broker-proof",
    });
    const bridge = receiverBridgeClient(host.connection);
    controller = new OpaqueController({
      profile: "local-sealed-v1",
      user_id,
      connection_id,
      enrollment_ref: enrolled.enrollment_ref,
      artifact_sha256: receipt.artifact_sha256,
      authority,
      bridge,
      journal: (options) =>
        openSqliteRepository(join(root, "metadata.sqlite"), resolve("migrations"), options),
    });
    if (!(await controller.connect()).ok) throw new Error("BROKER_FIXTURE_UNAVAILABLE");
    const scope = {
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    };
    const context = {
      user_id,
      connection_id,
      ...scope,
      receiver_epoch: offer.receiver_epoch,
    };
    const context_ref = controller.management.openContext(scope);
    const target = await host.management.createFillTarget({
      context,
      url: lab.origin + path,
    });
    const requested = await controller.dispatch({
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: lab.origin, reason: "Local broker proof" }],
      },
    });
    const entry_id = (requested.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    const waitForGrant = async (entry_id: string) => {
      const deadline = performance.now() + 4000;
      do {
        const status = await controller!.dispatch({
          operation: "status",
          context_ref,
          entry_id,
        });
        if (status.state === "granted") return status;
        await Bun.sleep(10);
      } while (performance.now() < deadline);
      throw new Error("BROKER_FIXTURE_UNAVAILABLE");
    };
    const status = await waitForGrant(entry_id);
    const post = (command: unknown) => bridge.command(command);
    const prepare = async (operation_id: string, previous_operation_id: string | null = null) => {
      const acquired = await post({
        operation: "acquireFill",
        context,
        operation_id,
        site: lab.origin,
      });
      if (!acquired.ok) return acquired;
      const binding: FillBinding = {
        version: 1,
        purpose: "fill_intent",
        operation_id,
        previous_operation_id,
        context,
        entry_id,
        protocol_request_id: peer!.requests.at(-1)!.requestId,
        expires_at_ms: Date.parse(status.expires_at as string),
        target: acquired.target as never,
        submit: true,
      };
      return post({ operation: "prepareFill", binding });
    };
    const execute = async (prepared: SignedPreparedFill) => {
      const permit = await authority.reserveFill(enrolled.enrollment_ref, prepared);
      const result = await post({
        operation: "fillGrantedLogin",
        prepared,
        permit,
      });
      if (result.ok)
        await authority.finishFill(enrolled.enrollment_ref, result.receipt as SignedFillReceipt);
      return result;
    };
    const focus = async () => {
      await supervisor.call("Target.activateTarget", { targetId });
      const attached = await supervisor.call("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      try {
        await supervisor.call("Page.bringToFront", {}, attached.sessionId);
      } finally {
        await supervisor.call("Target.detachFromTarget", {
          sessionId: attached.sessionId,
        });
      }
    };
    recordTestPhase("broker.setup", performance.now() - started);
    return {
      root,
      lab,
      authority,
      host,
      controller,
      context,
      context_ref,
      target,
      entry_id,
      peer,
      hooks,
      receiverCommands,
      waitForGrant,
      supervisor,
      post,
      prepare,
      execute,
      focus,
      cleanup,
      targetId: () => targetId,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
