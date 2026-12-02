import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  createRelayAuthResponse,
  decodeProtocolMessage,
  encodeProtocolMessage,
  NoiseHandshake,
  type NoiseTransport,
  SecretBytes,
  V0_CIPHERSUITE,
  verifyRelayAuthResponse,
} from "@salir/gbb-common/browser";

import { startLocalWrangler } from "../../../scripts/test/wrangler-harness.ts";
import { buildReceiver } from "../build.ts";
import { launchChromium } from "./chromium.ts";

async function samplePeer(url: string) {
  const seed = SecretBytes.fromBytes(new Uint8Array(32).fill(0x55));
  const socket = new WebSocket(url);
  let fingerprint = "";
  let transport: NoiseTransport | undefined;
  let source: number[];
  let ready!: () => void;
  let failed!: (error: Error) => void;
  const started = new Promise<void>((resolve, reject) => {
    ready = resolve;
    failed = reject;
  });
  const requests: string[] = [];
  const credential = {
    username: "receiver.canary@example.test",
    password: "LOCAL_CANARY_BROWSER_ONLY",
    uri: "https://example.test/login",
  };
  const send = (payload: Uint8Array, destination = source) =>
    socket.send(JSON.stringify({ Send: { destination, payload: [...payload] } }));
  let failure: Error | undefined;
  socket.addEventListener("message", (event) => {
    try {
      const frame = JSON.parse(String(event.data));
      if (frame.AuthChallenge) {
        const proof = createRelayAuthResponse(seed, Uint8Array.from(frame.AuthChallenge));
        const publicId = verifyRelayAuthResponse(proof, Uint8Array.from(frame.AuthChallenge))!;
        fingerprint = Buffer.from(publicId).toString("hex");
        socket.send(JSON.stringify(proof));
        send(Uint8Array.of(0), [...publicId]);
        return;
      }
      if (frame.Send.payload.length === 1 && frame.Send.payload[0] === 0) {
        ready();
        return;
      }
      source = frame.Send.source;
      const application = decodeProtocolMessage(Uint8Array.from(frame.Send.payload));
      if (application.type === "handshake-init") {
        transport?.zeroize();
        const psk = SecretBytes.fromBytes(Uint8Array.from({ length: 32 }, (_, index) => index));
        const handshake = new NoiseHandshake("responder", psk);
        psk.zeroize();
        handshake.readMessage(Uint8Array.from(Buffer.from(application.data, "base64")));
        const finish = handshake.writeMessage();
        transport = handshake.finish();
        send(
          encodeProtocolMessage({
            type: "handshake-response",
            ciphersuite: V0_CIPHERSUITE,
            data: Buffer.from(finish).toString("base64"),
          }),
        );
        return;
      }
      if (application.type !== "credential-request" || !transport)
        throw new Error("Unexpected sample request");
      const plaintext = transport.decrypt(
        Uint8Array.from(Buffer.from(application.encrypted, "base64")),
      );
      let request;
      try {
        request = plaintext.expose((bytes) => JSON.parse(new TextDecoder().decode(bytes)));
      } finally {
        plaintext.zeroize();
      }
      requests.push(request.query.domain);
      const answer = SecretBytes.fromUtf8(
        JSON.stringify({ requestId: request.requestId, credential }),
      );
      try {
        send(
          encodeProtocolMessage({
            type: "credential-response",
            encrypted: Buffer.from(transport.encrypt(answer)).toString("base64"),
          }),
        );
      } finally {
        answer.zeroize();
      }
    } catch {
      failure = new Error("Sample UserClient protocol failure");
      failed(failure);
      socket.close();
    }
  });
  const timeout = setTimeout(
    () => failed(new Error("Sample UserClient did not authenticate")),
    5000,
  );
  try {
    await started;
  } finally {
    clearTimeout(timeout);
  }
  return {
    fingerprint,
    requests,
    credential,
    assertHealthy: () => {
      if (failure) throw failure;
    },
    stop: () => {
      socket.close();
      transport?.zeroize();
      seed.zeroize();
    },
  };
}

test("real MV3 receiver exchanges opaque grants through workerd and fences an actual worker restart", async () => {
  // Given: a built restricted extension, actual relay Worker/DOs and a synthetic encrypted UserClient.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-receiver-browser-"));
  let relay: Awaited<ReturnType<typeof startLocalWrangler>> | undefined;
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  let peer: Awaited<ReturnType<typeof samplePeer>> | undefined;
  try {
    const extension = await buildReceiver(join(scratch, "extension"));
    const config = join(scratch, "wrangler.toml");
    await writeFile(
      config,
      `name = "receiver-proof-relay"\nmain = ${JSON.stringify(resolve("packages/ap-relay/src/worker.ts"))}\ncompatibility_date = "2025-07-01"\n[vars]\nAPP_ENV = "local"\n[[durable_objects.bindings]]\nname = "PEER_RELAY_DO"\nclass_name = "PeerRelayDurableObject"\n[[durable_objects.bindings]]\nname = "CONNECTION_GATEWAY_DO"\nclass_name = "ConnectionGatewayDurableObject"\n[[migrations]]\ntag = "proof"\nnew_sqlite_classes = ["PeerRelayDurableObject", "ConnectionGatewayDurableObject"]\n`,
    );
    relay = await startLocalWrangler(config);
    const relayUrl = relay.url.replace("http:", "ws:") + "/ws";
    peer = await samplePeer(relayUrl);
    await mkdir(join(scratch, "profile"));
    browser = await launchChromium(extension, join(scratch, "profile"));
    const worker = await browser.worker();
    const noNode = await browser.call(
      "Runtime.evaluate",
      {
        expression: "({bun:typeof Bun,buffer:typeof Buffer,process:typeof process})",
        returnByValue: true,
      },
      worker.sessionId,
    );
    expect(noNode.result.value).toEqual({
      bun: "undefined",
      buffer: "undefined",
      process: "undefined",
    });
    const bootstrap = {
      operation: "bootstrapSynthetic",
      profile: "local-synthetic-v1",
      user_id: "owner-a",
      connection_id: "connection-a",
      relay_url: relayUrl,
      peer_fingerprint: peer.fingerprint,
    };

    // When: private host commands bootstrap the sample transport and request a login in one context.
    const capabilities = await browser.dispatch(worker.sessionId, bootstrap);
    expect(capabilities).toMatchObject({ ok: true, ready: true, production: false, fill: false });
    const context = {
      user_id: "owner-a",
      connection_id: "connection-a",
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
      receiver_epoch: capabilities.receiver_epoch,
    };
    const granted = await browser.dispatch(worker.sessionId, {
      operation: "beginRequest",
      context,
      website: "https://example.test/login",
    });
    expect(granted).toMatchObject({ ok: true, state: "pending" });
    const statusCommand = { operation: "getRequestStatus", context, entry_id: granted.entry_id };
    let status;
    const deadline = Date.now() + 5000;
    do {
      status = await browser.dispatch(worker.sessionId, statusCommand);
      if (status.state === "granted") break;
      await Bun.sleep(10);
    } while (Date.now() < deadline);

    // Then: only correlated metadata returns; a second conversation cannot read the grant.
    expect(status).toMatchObject({ ok: true, state: "granted", entry_id: granted.entry_id });
    expect(peer.requests).toEqual(["example.test"]);
    expect(JSON.stringify({ capabilities, granted, status })).not.toContain(
      peer.credential.password,
    );
    expect(JSON.stringify({ capabilities, granted, status })).not.toContain(
      peer.credential.username,
    );
    expect(
      await browser.dispatch(worker.sessionId, {
        ...statusCommand,
        context: { ...context, conversation_id: "conversation-b" },
      }),
    ).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
    expect(
      await browser.dispatch(worker.sessionId, { ...bootstrap, profile: "production" }),
    ).toMatchObject({ ok: false, error: { code: "FEATURE_UNAVAILABLE" } });
    expect(
      await browser.dispatch(worker.sessionId, {
        operation: "fillGrantedLogin",
        context,
        entry_id: granted.entry_id,
      }),
    ).toMatchObject({ ok: false, error: { code: "FEATURE_UNAVAILABLE" } });

    // And: real ServiceWorker stop/start destroys worker memory and fences old requests and epochs.
    const ownedUrl = new URL("./probe.html#owned", worker.url).href;
    const ownedPage = await browser.call("Target.createTarget", { url: ownedUrl });
    const ownedSession = await browser.call("Target.attachToTarget", {
      targetId: ownedPage.targetId,
      flatten: true,
    });
    let chromeTabId;
    const tabDeadline = Date.now() + 3000;
    while (Date.now() < tabDeadline) {
      const current = await browser.call(
        "Runtime.evaluate",
        {
          expression:
            "typeof chrome !== 'undefined' && chrome.tabs?.getCurrent ? chrome.tabs.getCurrent().then(tab => tab?.id) : null",
          awaitPromise: true,
          returnByValue: true,
        },
        ownedSession.sessionId,
      );
      chromeTabId = current.result.value;
      if (typeof chromeTabId === "number") break;
      await Bun.sleep(10);
    }
    const tabProbe = await browser.call(
      "Runtime.evaluate",
      {
        expression: "chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))",
        awaitPromise: true,
        returnByValue: true,
      },
      worker.sessionId,
    );
    expect(typeof chromeTabId).toBe("number");
    expect(tabProbe.result.value).toContain(chromeTabId);
    expect(typeof ownedPage.targetId).toBe("string");
    expect(String(chromeTabId)).not.toBe(ownedPage.targetId);
    const scope = await browser.call(
      "Runtime.evaluate",
      { expression: "self.registration.scope", returnByValue: true },
      worker.sessionId,
    );
    const page = await browser.call("Target.createTarget", { url: "about:blank" });
    const pageSession = await browser.call("Target.attachToTarget", {
      targetId: page.targetId,
      flatten: true,
    });
    await browser.call("ServiceWorker.enable", {}, pageSession.sessionId);
    await browser.call("Target.detachFromTarget", { sessionId: worker.sessionId });
    await browser.call("ServiceWorker.stopAllWorkers", {}, pageSession.sessionId);
    await browser.call(
      "ServiceWorker.startWorker",
      { scopeURL: scope.result.value },
      pageSession.sessionId,
    );
    const replacement = await browser.worker(worker.targetId);
    const restarted = await browser.dispatch(replacement.sessionId, {
      operation: "getCapabilities",
    });
    expect(restarted.ready).toBe(false);
    expect(restarted.receiver_epoch).not.toBe(context.receiver_epoch);
    expect(await browser.dispatch(replacement.sessionId, statusCommand)).toMatchObject({
      ok: false,
      error: { code: "GRANT_GONE" },
    });
    const renewed = await browser.dispatch(replacement.sessionId, bootstrap);
    expect(renewed).toMatchObject({ ok: true, ready: true });
    const renewedContext = { ...context, receiver_epoch: renewed.receiver_epoch };
    const renewedGrant = await browser.dispatch(replacement.sessionId, {
      operation: "beginRequest",
      context: renewedContext,
      website: "https://example.test/login",
    });
    let renewedStatus;
    const renewedDeadline = Date.now() + 5000;
    do {
      renewedStatus = await browser.dispatch(replacement.sessionId, {
        operation: "getRequestStatus",
        context: renewedContext,
        entry_id: renewedGrant.entry_id,
      });
      if (renewedStatus.state === "granted") break;
      await Bun.sleep(10);
    } while (Date.now() < renewedDeadline);
    expect(renewedStatus.state).toBe("granted");
    expect(renewedGrant.entry_id).not.toBe(granted.entry_id);
    expect(peer.requests).toEqual(["example.test", "example.test"]);
    peer.assertHealthy();
  } finally {
    // And: every owned browser, relay, profile, socket and synthetic key fixture is cleaned up.
    await browser?.stop();
    peer?.stop();
    await relay?.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 45000);

test("the private driver receives the receiver's bounded bootstrap failure", async () => {
  // Given: a real receiver connects to a disposable relay that never sends its authentication challenge.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-bootstrap-deadline-"));
  const relay = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request, server) {
      if (server.upgrade(request)) return;
      return new Response(null, { status: 404 });
    },
    websocket: { message() {} },
  });
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = await buildReceiver(join(scratch, "extension"));
    browser = await launchChromium(extension, join(scratch, "profile"));
    const worker = await browser.worker();

    // When: the receiver's own bootstrap deadline expires before it can establish transport.
    const result = await browser.dispatch(worker.sessionId, {
      operation: "bootstrapSynthetic",
      profile: "local-synthetic-v1",
      user_id: "owner-a",
      connection_id: "connection-a",
      relay_url: `ws://127.0.0.1:${relay.port}/ws`,
      peer_fingerprint: "a".repeat(64),
    });

    // Then: the host receives the bounded application error rather than racing an equal CDP timeout.
    expect(result).toEqual({ ok: false, error: { code: "RELAY_UNAVAILABLE" } });
  } finally {
    // And: the disposable browser, relay and profile are removed even if a deadline fails.
    await browser?.stop();
    relay.stop(true);
    await rm(scratch, { recursive: true, force: true });
  }
}, 20000);
