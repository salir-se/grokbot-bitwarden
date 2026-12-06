import { expect, test } from "bun:test";

import {
  ExtensionFillReceiver,
  type ProtectedFillBroker,
} from "../../browser-receiver/src/extension-fill.ts";
import { createRecipientKey, sealRecipient } from "../../common/src/bootstrap.ts";
import type { ExtensionFillBinding } from "../../common/src/extension-delivery.ts";
import { SecretBytes } from "../../common/src/secret.ts";
import { OwnerDeliverySession } from "../pairing-app/delivery.ts";
import type { UnlockController } from "../pairing-app/unlock/controller.ts";
import { type AuthContext } from "../src/auth.ts";
import {
  ExtensionFillCoordinator,
  type ExtensionOperationJournal,
  type ProtectedInputOutcome,
} from "../src/extension-coordinator.ts";
import { EXTENSION_FILL_SCOPE, type ExtensionFillCommand } from "../src/extension-fill.ts";
import { handleMcpPostRequest } from "../src/protocol.ts";

const NOW = 1_800_000_000_000;
const connection = "c.abcdefghijklmnopqrstuv";
const requestId = "r.abcdefghijklmnopqrstuv";
const context = { conversationId: "conversation-1", agentId: "agent-1", browserId: "browser-1" };

async function fixture() {
  const recipient = await createRecipientKey();
  const offer = {
    version: 1 as const,
    receiver_epoch: crypto.randomUUID(),
    recipient_public_key: recipient.publicKey,
  };
  let releases = 0;
  let inputs = 0;
  let active = true;
  let dropReply = false;
  const vault = {
    status: { phase: "unlocked" },
    subscribe() {
      return () => {};
    },
    async sealLoginForReceiver(input: { recipientPublicKey: string; binding: Uint8Array }) {
      releases += 1;
      const data = SecretBytes.fromUtf8(
        '{"username":"synthetic-login","password":"synthetic-password"}',
      );
      try {
        return await sealRecipient(input.recipientPublicKey, data, input.binding);
      } finally {
        data.zeroize();
      }
    },
  } as unknown as UnlockController;
  const owner = new OwnerDeliverySession(connection, vault, () => NOW);
  owner.enroll(offer, OwnerDeliverySession.receiverFingerprint(offer));
  owner.approve(requestId, {
    website: "https://example.com",
    itemId: "source-only-id",
    fields: 3,
    expiresAt: NOW + 60_000,
  });
  const broker: ProtectedFillBroker = {
    async enter(binding) {
      return {
        target: binding.target,
        async recheck() {
          return active;
        },
        async fill(values, authorize) {
          if (!authorize()) throw new Error("revoked");
          const item = values.expose((bytes) => JSON.parse(new TextDecoder().decode(bytes)));
          if (item.username !== "synthetic-login" || item.password !== "synthetic-password")
            throw new Error("fixture mismatch");
          inputs += 1;
          return { effect: "input", fields: binding.fields, cleanup: "document_destroyed" };
        },
        async quarantine() {},
      };
    },
  };
  const receiver = new ExtensionFillReceiver(recipient, owner.publicSigningKey, broker, () => NOW);
  const entries = new Map<string, { fingerprint: string; outcome: ProtectedInputOutcome | null }>();
  const journal: ExtensionOperationJournal = {
    async claim(id, fingerprint) {
      const prior = entries.get(id);
      if (prior)
        return prior.fingerprint === fingerprint
          ? { state: "existing", outcome: prior.outcome }
          : { state: "conflict" };
      entries.set(id, { fingerprint, outcome: null });
      return { state: "claimed" };
    },
    async finish(id, fingerprint, outcome) {
      if (entries.get(id)?.fingerprint !== fingerprint) throw new Error("journal mismatch");
      entries.set(id, { fingerprint, outcome });
    },
  };
  const port = new ExtensionFillCoordinator(
    {
      userId: "owner-1",
      trustedContext: context,
      connection,
      sourceGeneration: owner.generation,
      receiverEpoch: offer.receiver_epoch,
      async current() {
        return active;
      },
      async prepare(command: ExtensionFillCommand): Promise<ExtensionFillBinding> {
        return {
          version: 1,
          purpose: "extension_fill",
          connection,
          source_generation: owner.generation,
          receiver_epoch: offer.receiver_epoch,
          operation_id: command.idempotencyKey,
          request_id: command.request,
          target: {
            tab_id: 7,
            frame_id: 0,
            document_id: "document-1",
            origin: "https://example.com",
          },
          fields: 3,
          issued_at_ms: NOW,
          expires_at_ms: NOW + 5_000,
        };
      },
      release: (binding) => owner.release(binding),
      async deliver(delivery, binding) {
        const outcome = await receiver.fill(delivery, binding);
        if (dropReply) throw new Error("lost receipt");
        return outcome;
      },
    },
    journal,
    () => NOW,
  );
  const auth: AuthContext = {
    authenticated: true,
    userId: "owner-1",
    scopes: new Set([EXTENSION_FILL_SCOPE]),
    issuedAt: 1,
    expiresAt: 2_000_000_000,
    trustedContext: context,
  };
  const call = async (idempotencyKey: string, extra = {}) => {
    const response = await handleMcpPostRequest(
      new Request("https://mcp.example.com/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "bitwarden_fill_request",
            arguments: {
              connection,
              request: requestId,
              website: "https://example.com",
              mode: "login",
              idempotency_key: idempotencyKey,
              ...extra,
            },
          },
        }),
      }),
      { extensionFillPort: port },
      { overrideAuthContext: auth, nowSeconds: () => NOW / 1_000 },
    );
    return response.json() as Promise<any>;
  };
  return {
    call,
    counts: () => ({ releases, inputs }),
    entries,
    disconnect: () => {
      active = false;
      owner.revoke();
      receiver.revoke();
    },
    loseReply: () => {
      dropReply = true;
    },
  };
}

test("an approved owner item travels encrypted through a scoped MCP fill and is consumed once", async () => {
  // Given: independently enrolled source/receiver actors and a trusted broker fixture.
  const f = await fixture();
  const operation = crypto.randomUUID();

  // When: MCP dispatches the approved operation, then retries the identical command.
  const first = await f.call(operation);
  const retry = await f.call(operation);

  // Then: the receiver fills once and neither MCP nor the journal contains credential values.
  expect(first.result.structuredContent).toEqual({
    state: "filled",
    fields_filled: ["username", "password"],
  });
  expect(retry.result.structuredContent).toEqual(first.result.structuredContent);
  expect(f.counts()).toEqual({ releases: 1, inputs: 1 });
  expect(JSON.stringify([first, retry, [...f.entries]])).not.toMatch(
    /synthetic-login|synthetic-password|source-only-id|ciphertext/,
  );
  expect((await f.call(operation, { mode: "totp" })).result.structuredContent.state).toBe(
    "refused",
  );
  expect((await f.call(crypto.randomUUID())).result.structuredContent.state).toBe("refused");
  expect(f.counts()).toEqual({ releases: 1, inputs: 1 });
  f.disconnect();
});

test("a lost input receipt is terminal uncertainty, and source disconnect prevents new release", async () => {
  // Given: a protected input whose acknowledgment will be lost after the effect.
  const f = await fixture();
  f.loseReply();
  const operation = crypto.randomUUID();

  // When: MCP retries after the missing response.
  const first = await f.call(operation);
  const retry = await f.call(operation);

  // Then: uncertainty is retained and the input is never dispatched twice.
  expect(first.result.structuredContent).toEqual({ state: "input_unknown", fields_filled: [] });
  expect(retry.result.structuredContent).toEqual(first.result.structuredContent);
  expect(f.counts()).toEqual({ releases: 1, inputs: 1 });
  f.disconnect();
  const disconnected = await fixture();
  disconnected.disconnect();
  expect((await disconnected.call(crypto.randomUUID())).result.structuredContent.state).toBe(
    "refused",
  );
  expect(disconnected.counts()).toEqual({ releases: 0, inputs: 0 });
});
