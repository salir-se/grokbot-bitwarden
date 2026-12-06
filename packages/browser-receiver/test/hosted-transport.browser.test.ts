import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  type ExtensionFillBinding,
  HOSTED_CHANNEL,
  publicSigningKey,
  sealExtensionDelivery,
  SecretBytes,
} from "@salir/gbb-common/browser";

import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { buildHostedReceiver } from "../build-hosted.ts";
import { launchChromium } from "./chromium.ts";

async function until<T>(read: () => Promise<T | undefined>): Promise<T> {
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    const value = await read();
    if (value !== undefined) return value;
    await Bun.sleep(10);
  }
  throw new Error("HOSTED_FIXTURE_DEADLINE");
}

test("the actual hosted artifact pairs on both sides and receives only encrypted credential delivery", async () => {
  // Given: the published build, real Chrome and a local protocol fixture, not a deployed owner/Worker authority.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-hosted-wire-"));
  const lab = await startHttpsLoginLab({
    totp: { secret: new TextEncoder().encode("12345678901234567890"), digits: 8 },
  });
  const signingSeed = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const source = { generation: crypto.randomUUID(), signing_key: publicSigningKey(signingSeed) };
  const connection = `c.${"a".repeat(22)}`;
  const incoming: any[] = [];
  let peer: Bun.ServerWebSocket<undefined> | undefined;
  let offer: any;
  let ownerConfirmed = false;
  let receiverConfirmed = false;
  let fingerprint = "";
  const confirmedAt = Date.now();
  const enrollmentId = crypto.randomUUID();
  const context = () => ({
    channel: HOSTED_CHANNEL,
    kind: "receiver.context",
    connection,
    accountRevision: 0,
    receiver: {
      offer,
      fingerprint,
      owner_confirmed: ownerConfirmed,
      receiver_confirmed: receiverConfirmed,
      ...(ownerConfirmed
        ? {
            enrollment: {
              id: enrollmentId,
              confirmation_id: "a".repeat(22),
              connection: `c.${"a".repeat(22)}`,
              account_revision: 0,
              issued_at_ms: confirmedAt,
              expires_at_ms: confirmedAt + 120_000,
              receiver_fingerprint: fingerprint,
              accepted_at_ms: confirmedAt + 1,
            },
          }
        : {}),
    },
    source,
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      if (
        new URL(request.url).pathname === "/pair/receiver" &&
        server.upgrade(request, { data: undefined })
      )
        return;
      return new Response("Not found", { status: 404 });
    },
    websocket: {
      open(socket) {
        peer = socket;
      },
      message(socket, raw) {
        const value = JSON.parse(String(raw));
        incoming.push(value);
        if (value.kind === "receiver.hello") {
          offer = value.offer;
        }
        if (value.kind === "receiver.confirm") {
          receiverConfirmed = true;
          socket.send(JSON.stringify(context()));
        }
        if (value.kind === "ping")
          socket.send(
            JSON.stringify({ channel: HOSTED_CHANNEL, kind: "pong", accountRevision: 0 }),
          );
      },
    },
  });
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = await buildHostedReceiver(join(scratch, "extension"), {
      serviceOrigin: `http://127.0.0.1:${server.port}`,
    });
    browser = await launchChromium(extension, join(scratch, "profile"), undefined, {
      hosts: ["login.example.test", "other.example.test"],
      spki: lab.spki,
    });
    const worker = await until(async () => {
      const { targetInfos } = await browser!.call("Target.getTargets");
      for (const target of targetInfos) {
        if (!target.url.startsWith("chrome-extension://") || !target.url.endsWith("/background.js"))
          continue;
        const attached = await browser!.call("Target.attachToTarget", {
          targetId: target.targetId,
          flatten: true,
        });
        const manifest = await browser!.call(
          "Runtime.evaluate",
          { expression: "chrome.runtime.getManifest().name", returnByValue: true },
          attached.sessionId,
        );
        if (manifest.result?.value === "Grok Bot Bitwarden Receiver")
          return { ...target, sessionId: attached.sessionId };
        await browser!.call("Target.detachFromTarget", { sessionId: attached.sessionId });
      }
      return undefined;
    });
    await browser.call("Runtime.runIfWaitingForDebugger", {}, worker.sessionId);
    await until(async () => {
      const opened = await browser!.call(
        "Runtime.evaluate",
        {
          expression: "chrome.action.openPopup().then(()=>true)",
          awaitPromise: true,
          returnByValue: true,
        },
        worker.sessionId,
      );
      return opened.exceptionDetails ? undefined : true;
    });
    const popup = await until(async () => {
      const { targetInfos } = await browser!.call("Target.getTargets");
      return targetInfos.find(
        (target: any) => target.url === new URL("popup.html", worker.url).href,
      );
    });
    const popupSession = await browser.call("Target.attachToTarget", {
      targetId: popup.targetId,
      flatten: true,
    });
    const popupCall = async (kind: string, extra: object = {}) => {
      const evaluated = await browser!.call(
        "Runtime.evaluate",
        {
          expression: `chrome.runtime.sendMessage(${JSON.stringify({ channel: "gbb-hosted-receiver-v1", kind, ...extra })})`,
          awaitPromise: true,
          returnByValue: true,
        },
        popupSession.sessionId,
      );
      if (evaluated.exceptionDetails) throw new Error("HOSTED_POPUP_REFUSED");
      return evaluated.result.value;
    };
    await until(async () => {
      try {
        const result = await popupCall("offer");
        return result?.ok ? result : undefined;
      } catch {
        return undefined;
      }
    });

    // When: the popup connects before receiving the code-authorized enrollment receipt.
    await popupCall("connect", { invitation: `e.${"a".repeat(22)}.${"b".repeat(22)}` });
    await until(async () => offer);
    fingerprint = (await popupCall("offer")).fingerprint;
    peer!.send(JSON.stringify(context()));
    await until(async () => {
      const result = await popupCall("offer");
      return result.state === "confirmation_required" ? result : undefined;
    });
    // Then: a context without that receipt cannot enable browser input.
    expect(receiverConfirmed).toBe(false);
    // And: the accepted code's receipt automatically binds the receiver's own key.
    ownerConfirmed = true;
    peer!.send(JSON.stringify(context()));
    await until(async () => {
      const result = await popupCall("offer");
      return result.state === "ready" ? result : undefined;
    });
    expect(receiverConfirmed).toBe(true);
    await browser.call("Target.closeTarget", { targetId: popup.targetId });

    // When: a fresh HTTPS target is inspected through the authenticated private channel.
    const page = await browser.call("Target.createTarget", {
      url: lab.origin + "/same-frame-shadow",
    });
    await browser.call("Target.activateTarget", { targetId: page.targetId });
    const command = async (frame: object) => {
      const id = crypto.randomUUID();
      peer!.send(JSON.stringify({ channel: HOSTED_CHANNEL, accountRevision: 0, id, ...frame }));
      return until(
        async () =>
          incoming.find((value) => value.kind === "receiver.reply" && value.id === id)?.result,
      );
    };
    const candidate = await until(async () => {
      const result = await command({
        kind: "discover",
        website: lab.origin,
        expires_at_ms: Date.now() + 5000,
      });
      return result?.candidates?.find((value: any) =>
        value.discovery.frames[0].fields.some((field: any) => field.role_hints.includes("totp")),
      );
    });
    const frame = candidate.discovery.frames[0];
    expect(frame.origin_chain).toEqual([lab.origin, lab.origin]);
    const selection = {
      discovery_id: candidate.discovery.discovery_id,
      frame_handle: frame.frame_handle,
      fields: ["username", "password", "totp"].map((role) => ({
        role,
        field_handle: frame.fields.find((field: any) => field.role_hints.includes(role))
          .field_handle,
      })),
    };
    const now = Date.now();
    const binding: ExtensionFillBinding = {
      version: 1,
      purpose: "extension_fill",
      connection,
      source_generation: source.generation,
      receiver_epoch: offer.receiver_epoch,
      operation_id: crypto.randomUUID(),
      request_id: `r.${"a".repeat(22)}`,
      target: candidate.target,
      fields: 7,
      issued_at_ms: now,
      expires_at_ms: now + 5000,
    };
    expect(await command({ kind: "prepare", binding, selection })).toEqual({ prepared: true });
    const credentials = SecretBytes.fromUtf8(
      '{"username":"synthetic-user","password":"synthetic-password","totp":"otpauth://totp/Fixture?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&digits=8"}',
    );
    let delivery;
    try {
      delivery = await sealExtensionDelivery(
        signingSeed,
        offer.recipient_public_key,
        binding,
        credentials,
      );
    } finally {
      credentials.zeroize();
    }
    const reply = await command({ kind: "deliver", binding, delivery });
    // Then: actual nested-shadow inputs receive all three roles, and the channel replies contain metadata only.
    expect(reply).toEqual({ state: "filled", fields_filled: ["username", "password", "totp"] });
    expect(JSON.stringify(incoming).includes("synthetic-password")).toBe(false);
    expect(JSON.stringify(delivery).includes("GEZDGNBV")).toBe(false);
    const pageSession = await browser.call("Target.attachToTarget", {
      targetId: page.targetId,
      flatten: true,
    });
    const verified = await browser.call(
      "Runtime.evaluate",
      {
        expression:
          "(()=>{const root=document.querySelector('iframe').contentDocument.querySelector('#shadow-host').shadowRoot;return root.querySelector('[name=username]').value==='synthetic-user'&&root.querySelector('[name=password]').value==='synthetic-password'&&/^[0-9]{8}$/.test(root.querySelector('[name=totp]').value)})()",
        returnByValue: true,
      },
      pageSession.sessionId,
    );
    expect(verified.result.value).toBe(true);
  } finally {
    await browser?.stop();
    await server.stop(true);
    await lab.stop();
    signingSeed.zeroize();
    await rm(scratch, { recursive: true, force: true });
  }
}, 30_000);
