import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { HOSTED_RECEIVER_PATH } from "@salir/gbb-common/browser";

import {
  type ReceiverDevState,
  startReceiverDevSession,
} from "../../../scripts/dev-hosted-extension.ts";
import { HostedDeliveryHub } from "../../mcp-plugin/src/hosted-delivery.ts";
import type { PairingSocket } from "../../mcp-plugin/src/pairing-room.ts";
import { MemoryRuntime } from "../../mcp-plugin/test/fixtures/pairing-runtime.ts";
import { buildHostedReceiver } from "../build-hosted.ts";
import manifest from "../package.json";
import type { HostedPopupStatus } from "../src/hosted-channel.ts";
import { launchChromium } from "./chromium.ts";

type Browser = Awaited<ReturnType<typeof launchChromium>>;

/** Drive the real hub on loopback with in-memory storage and simulated owner confirmation. */
function localRelay() {
  const connection = "c.abcdefghijklmnopqrstuv";
  const grant = (revision: number) => {
    const now = Date.now();
    return {
      id: crypto.randomUUID(),
      confirmation_id: String(revision).padStart(22, "a"),
      connection,
      account_revision: revision,
      issued_at_ms: now,
      expires_at_ms: now + 120_000,
    };
  };
  let enrollment = grant(0);
  let refusals = 0;
  const runtime = new MemoryRuntime();
  const hub = new HostedDeliveryHub(runtime, {
    owner: () => null,
    owners: () => [],
    enrollment: () => enrollment,
    connection: (id) =>
      id === connection ? { accountRevision: enrollment.account_revision, bound: true } : null,
    createRequest: async () => null,
    decideRequest: async () => {},
  });
  const server = Bun.serve<{ socket?: PairingSocket }>({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      if (
        new URL(request.url).pathname === HOSTED_RECEIVER_PATH &&
        server.upgrade(request, { data: {} })
      )
        return;
      if (new URL(request.url).pathname === "/downloads/gbb-trusted-receiver.receipt.json") {
        return Response.json({
          service_origin: new URL(request.url).origin,
          profile: "trusted-hosted-distribution-v1",
          channel: "staging",
          minimum_version: "0.2.0",
          version: manifest.version,
          source_sha: "b".repeat(40),
          zip_sha256: "d".repeat(64),
          zip_filename: `gbb-trusted-receiver-v${manifest.version}-bbbbbbbb.zip`,
        });
      }
      return new Response(null, { status: 404 });
    },
    websocket: {
      open(ws) {
        let attachment: unknown;
        const socket: PairingSocket = {
          get readyState() {
            return ws.readyState;
          },
          send: (text) => ws.send(text),
          close: (code, reason) => {
            if (code === 1008) refusals++;
            ws.close(code, reason);
          },
          serializeAttachment: (value) => {
            attachment = structuredClone(value);
          },
          deserializeAttachment: () => attachment,
        };
        ws.data.socket = socket;
        runtime.accept(socket);
        hub.openReceiver(socket);
      },
      message: (ws, frame) => hub.receiverMessage(ws.data.socket!, frame),
      close: (ws) => hub.closed(ws.data.socket!),
    },
  });
  return {
    origin: server.url.origin,
    refusals: () => refusals,
    state: async () => (await hub.pair(connection)).state,
    invitation: async () => {
      const result = await hub.pair(connection);
      if (result.state !== "waiting_browser") throw new Error("INVITATION_UNAVAILABLE");
      return result.invitation;
    },
    reconfirm: async () => {
      enrollment = grant(1);
      await hub.invalidate(connection);
    },
    stop: () => server.stop(true),
  };
}

async function until<T>(read: () => Promise<T | undefined>, failure: string): Promise<T> {
  const end = Date.now() + 4000;
  while (Date.now() < end) {
    const value = await read();
    if (value !== undefined) return value;
    await Bun.sleep(20);
  }
  throw new Error(failure);
}

async function openPopup(browser: Browser, state: ReceiverDevState, stamp: string) {
  const evaluate = async (sessionId: string, expression: string) => {
    const result = await browser.call(
      "Runtime.evaluate",
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
      },
      sessionId,
    );
    if (result.exceptionDetails) throw new Error("POPUP_COMMAND_FAILED");
    return result.result.value;
  };
  const worker = await browser.call("Target.attachToTarget", {
    targetId: state.workerTargetId,
    flatten: true,
  });
  await evaluate(worker.sessionId, "chrome.action.openPopup().then(()=>true)");
  await browser.call("Target.detachFromTarget", { sessionId: worker.sessionId });
  const url = `chrome-extension://${state.extensionId}/popup.html`;
  const popup = await until(async () => {
    const { targetInfos } = await browser.call("Target.getTargets");
    return targetInfos.find((target: { url: string }) => target.url === url);
  }, "POPUP_MISSING");
  const { sessionId } = await browser.call("Target.attachToTarget", {
    targetId: popup.targetId,
    flatten: true,
  });
  await until(async () => {
    const ready = await evaluate(
      sessionId,
      `document.getElementById('installed-build')?.textContent === ${JSON.stringify(`${manifest.version} (${stamp})`)} &&
      document.getElementById('status-title')?.textContent === 'Pair this browser' &&
      Boolean(document.getElementById('enrollment-offer')?.value)`,
    ).catch(() => false);
    return ready || undefined;
  }, "UPDATED_POPUP_NOT_READY");
  const message = (kind: string, extra = {}): Promise<HostedPopupStatus> =>
    evaluate(
      sessionId,
      `chrome.runtime.sendMessage(${JSON.stringify({ channel: "gbb-hosted-receiver-v1", kind, ...extra })})`,
    );
  const status = () => message("offer");
  return {
    status,
    async existingDeadline(expiresAt: number) {
      // An existing profile from the prior release. Keep its opaque ticket inside the browser.
      await evaluate(
        sessionId,
        `new Promise((resolve,reject)=>{
        const request=indexedDB.open("gbb-website-cleanup",1);
        request.onerror=reject;
        request.onsuccess=()=>{
          const db=request.result;
          const tx=db.transaction("journal","readwrite");
          tx.objectStore("journal").put([{website:"https://shop.example.test",token:crypto.randomUUID(),
            expiresAt:${expiresAt},state:"scheduled"}],"sites");
          tx.onabort=reject;
          tx.oncomplete=()=>{db.close();resolve(true)};
        };
      })`,
      );
    },
    managedSites: () =>
      evaluate(sessionId, `chrome.runtime.sendMessage({channel:"gbb-cleanup-v1",kind:"list"})`),
    async checkUpdates() {
      await until(
        async () =>
          (await evaluate(sessionId, `!document.getElementById('check-updates').disabled`)) ||
          undefined,
        "UPDATE_CHECK_UNAVAILABLE",
      );
      await evaluate(sessionId, `document.getElementById('check-updates').click()`);
      return until(
        async () =>
          (await evaluate(
            sessionId,
            `document.getElementById('check-updates').disabled ? null : document.getElementById('update-status').textContent`,
          )) || undefined,
        "UPDATE_CHECK_INCOMPLETE",
      );
    },
    async connect(invitation: string, expected: HostedPopupStatus["state"]) {
      const result = await message("connect", { invitation });
      expect(result.state).toBe("connecting");
      return until(async () => {
        const value = await status();
        return value.state === expected ? value : undefined;
      }, "EXPECTED_PAIRING_STATE_MISSING");
    },
    close: () => browser.call("Target.closeTarget", { targetId: popup.targetId }),
  };
}

test("updating an enrolled unpacked receiver requires a fresh confirmation", async () => {
  // Given: Chrome has an enrolled browser and no unlocked vault.
  const workspace = await mkdtemp(join(tmpdir(), "gbb-update-"));
  const relay = localRelay();
  let browser: Browser;
  let session: Awaited<ReturnType<typeof startReceiverDevSession>> | undefined;
  let sourceSha = "a".repeat(40);
  try {
    session = await startReceiverDevSession(
      { workspace, serviceOrigin: relay.origin },
      {
        build: (directory, serviceOrigin) =>
          buildHostedReceiver(directory, { serviceOrigin, sourceSha }),
        runner: async (root) => ({
          root,
          env: { CHROMIUM_BIN: "", TMPDIR: root },
          stop: async () => {},
        }),
        launch: async (extension, profile) => (browser = await launchChromium(extension, profile)),
      },
    );
    const installed = session.state();
    const first = await openPopup(browser!, installed, "aaaaaaaa");
    expect(await first.checkUpdates()).toContain("staging build differs");
    const invitation = await relay.invitation();
    const paired = await first.connect(invitation, "source_locked");
    expect(await relay.state()).toBe("paired");
    const expiresAt = Date.now() + 60_000;
    await first.existingDeadline(expiresAt);
    await first.close();

    // When: the same Chrome profile reloads the same extension directory with a different build.
    sourceSha = "b".repeat(40);
    const updated = await session.reload();
    expect(updated.extensionId === installed.extensionId).toBe(true);
    expect(updated.workerTargetId !== installed.workerTargetId).toBe(true);
    const second = await openPopup(browser!, updated, "bbbbbbbb");

    // Then: the updated popup asks to pair again and the previous recipient has no authority.
    expect(await second.checkUpdates()).toBe("Up to date.");
    const fresh = await second.status();
    expect(fresh.state).toBe("disconnected");
    expect(fresh.fill).toEqual({ state: "unavailable", reason: "BROWSER_NOT_PAIRED" });
    expect(fresh.owner_confirmed || fresh.receiver_confirmed).toBe(false);
    expect(fresh.offer.receiver_epoch !== paired.offer.receiver_epoch).toBe(true);
    expect(fresh.offer.recipient_public_key !== paired.offer.recipient_public_key).toBe(true);
    expect(await relay.state()).toBe("confirmation_required");

    // And: the deadline still applies while unpaired, without the ticket reaching the popup.
    expect(await second.managedSites()).toEqual([
      {
        website: "https://shop.example.test",
        domain: "example.test",
        expiresAt,
        state: "scheduled",
      },
    ]);

    // And: replaying the old invitation cannot restore the spent confirmation.
    expect(relay.refusals()).toBe(0);
    const refused = await second.connect(invitation, "disconnected");
    expect(relay.refusals()).toBe(1);
    expect(refused.fill).toEqual(fresh.fill);
    expect(await relay.state()).toBe("confirmation_required");

    // And: a new simulated owner confirmation enables pairing again without unlocking the source.
    await relay.reconfirm();
    const recovered = await second.connect(await relay.invitation(), "source_locked");
    expect(recovered.owner_confirmed && recovered.receiver_confirmed).toBe(true);
    expect(recovered.fill).toEqual({ state: "unavailable", reason: "SOURCE_LOCKED" });
    expect(await relay.state()).toBe("paired");
  } finally {
    await session?.stop();
    await relay.stop();
    await rm(workspace, { recursive: true, force: true });
  }
}, 25_000);
