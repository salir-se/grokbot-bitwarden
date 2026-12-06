import { describe, expect, test } from "bun:test";

import {
  createRecipientKey,
  type ExtensionFillBinding,
  openRecipient,
} from "@salir/gbb-common/browser";

import {
  ExtensionFillReceiver,
  type ProtectedFillBroker,
} from "../../browser-receiver/src/extension-fill.ts";
import { OwnerDeliverySession } from "../pairing-app/delivery.ts";
import {
  createUnlockController,
  maskEmail,
  type UnlockController,
} from "../pairing-app/unlock/controller.ts";
import { deriveMasterKeyWithHashWasm } from "../pairing-app/unlock/kdf-worker.ts";
import { type AuthContext } from "../src/auth.ts";
import {
  ExtensionFillCoordinator,
  type ProtectedInputOutcome,
} from "../src/extension-coordinator.ts";
import { EXTENSION_FILL_SCOPE } from "../src/extension-fill.ts";
import { handleMcpPostRequest } from "../src/protocol.ts";
import {
  bearerFor,
  createLoginItem,
  profileId,
  randomText,
  registerAccount,
  type RegisteredAccount,
  vaultRelayFetch,
} from "./fixtures/vault-account.ts";

/**
 * Outcome test: the real unlock controller against a real local Bitwarden-compatible
 * vault (Vaultwarden), for a PBKDF2 account and for an Argon2id account. A disposable
 * account is registered through the two-phase endpoint, unlocked through the
 * controller with a `relayFetch` adapted to the vault's `/identity` and `/api` paths
 * (the deployed relay routes only to the cloud), an item is created, and
 * `findLogins` finds it by website, then an ephemeral receiver decrypts the exact
 * username and password. Its TOTP seed travels through the signed owner/receiver
 * and scoped MCP actors; only the receiver computes the RFC code. Skipped unless
 * E2E_VAULTWARDEN_URL is set.
 * Passwords, tokens, wrapped keys and decrypted content are never printed.
 */

const VAULTWARDEN_URL = process.env.E2E_VAULTWARDEN_URL;

interface RunResult {
  readonly maskedAccount: string;
  readonly matches: Array<{
    id: string;
    name: string | null;
    hasPassword: boolean;
    hasTotp: boolean;
  }>;
}

/** Drives the real controller end to end and returns the found logins. */
async function unlockAndFind(
  base: string,
  account: RegisteredAccount,
  region: "us" | "eu",
  website: string,
  expected: { username: string; password: string; uri: string; totp: string; expectedCode: string },
): Promise<RunResult> {
  const controller = createUnlockController({
    relayFetch: vaultRelayFetch(base),
    // The page's own worker derivation runs here unchanged; Bun executes it inline.
    deriveMasterKey: deriveMasterKeyWithHashWasm,
  });
  const status = await controller.start({
    region,
    email: account.email,
    password: account.password,
  });
  if (status.phase !== "unlocked") {
    // Only the phase and the fixed code are reported, never any credential material.
    throw new Error(`UNLOCK_DID_NOT_COMPLETE phase=${status.phase} code=${status.errorCode ?? ""}`);
  }
  const matches = await controller.findLogins(website);
  const recipient = await createRecipientKey();
  const input = {
    website: new URL(expected.uri).origin,
    itemId: matches[0]?.id ?? "",
    recipientPublicKey: recipient.publicKey,
    binding: crypto.getRandomValues(new Uint8Array(32)),
    fields: ["username", "password"] as const,
  };
  try {
    // And: the selected login travels encrypted to its intended receiver.
    const sealed = await controller.sealLoginForReceiver(input);
    const opened = await openRecipient(recipient, sealed, input.binding);
    try {
      // Then: both fields match exactly, with no plaintext in assertion diagnostics.
      const correct = opened.expose((bytes) => {
        const fields = JSON.parse(new TextDecoder().decode(bytes));
        return fields.username === expected.username && fields.password === expected.password;
      });
      expect(correct).toBe(true);
      expect(JSON.stringify(sealed).includes(expected.password)).toBe(false);
    } finally {
      opened.zeroize();
    }

    // And: the actual synced seed is sealed by the owner and computed only inside the receiver.
    await exerciseTotpActors(controller, input.website, input.itemId, expected);
  } finally {
    controller.lock();
  }

  // And: locking makes the login unavailable for discovery and release.
  const afterLock = await controller.findLogins(website);
  if (afterLock.length !== 0) throw new Error("LOCK_LEFT_MATERIAL_REACHABLE");
  await expect(controller.sealLoginForReceiver(input)).rejects.toThrow("RELEASE_REFUSED");
  return { maskedAccount: status.account ?? "", matches };
}

/** The trusted broker/journal are explicit local fixtures, never a production host claim. */
async function exerciseTotpActors(
  controller: UnlockController,
  website: string,
  itemId: string,
  expected: { username: string; password: string; totp: string; expectedCode: string },
): Promise<void> {
  const now = 59_000;
  const connection = "c.abcdefghijklmnopqrstuv";
  const request = "r.abcdefghijklmnopqrstuv";
  const context = {
    conversationId: "totp-proof",
    agentId: "agent-proof",
    browserId: "browser-proof",
  };
  const recipient = await createRecipientKey();
  const owner = new OwnerDeliverySession(connection, controller, () => now);
  const offer = {
    version: 1 as const,
    receiver_epoch: crypto.randomUUID(),
    recipient_public_key: recipient.publicKey,
  };
  owner.enroll(offer, OwnerDeliverySession.receiverFingerprint(offer));
  owner.approve(request, { website, itemId, fields: 4, expiresAt: now + 60_000 });
  let inputs = 0;
  let releases = 0;
  const broker: ProtectedFillBroker = {
    async enter(binding) {
      return {
        target: binding.target,
        async recheck() {
          return controller.status.phase === "unlocked";
        },
        async fill(values, authorize) {
          if (!authorize()) return { effect: "none", fields: 0, cleanup: "quarantined" };
          const correct = values.expose((bytes) => {
            const item = JSON.parse(new TextDecoder().decode(bytes));
            return Object.keys(item).join() === "totp" && item.totp === expected.expectedCode;
          });
          expect(correct).toBe(true);
          inputs += 1;
          return { effect: "input", fields: 4, cleanup: "quarantined" };
        },
        async quarantine() {},
      };
    },
  };
  const receiver = new ExtensionFillReceiver(recipient, owner.publicSigningKey, broker, () => now);
  const journal = new Map<string, { fingerprint: string; outcome: ProtectedInputOutcome | null }>();
  const port = new ExtensionFillCoordinator(
    {
      userId: "owner-proof",
      trustedContext: context,
      connection,
      sourceGeneration: owner.generation,
      receiverEpoch: offer.receiver_epoch,
      async current() {
        return controller.status.phase === "unlocked";
      },
      async prepare(command): Promise<ExtensionFillBinding> {
        return {
          version: 1,
          purpose: "extension_fill",
          connection,
          source_generation: owner.generation,
          receiver_epoch: offer.receiver_epoch,
          operation_id: command.idempotencyKey,
          request_id: request,
          target: { tab_id: 7, frame_id: 0, document_id: "totp-document", origin: website },
          fields: 4,
          issued_at_ms: now,
          expires_at_ms: now + 5_000,
        };
      },
      async release(binding) {
        releases += 1;
        const delivery = await owner.release(binding);
        const serialized = JSON.stringify(delivery);
        expect(
          [
            itemId,
            expected.username,
            expected.password,
            expected.totp,
            expected.expectedCode,
          ].every((value) => !serialized.includes(value)),
        ).toBe(true);
        return delivery;
      },
      deliver: (delivery, binding) => receiver.fill(delivery, binding),
    },
    {
      async claim(id, fingerprint) {
        const prior = journal.get(id);
        if (prior)
          return prior.fingerprint === fingerprint
            ? { state: "existing", outcome: prior.outcome }
            : { state: "conflict" };
        journal.set(id, { fingerprint, outcome: null });
        return { state: "claimed" };
      },
      async finish(id, fingerprint, outcome) {
        journal.set(id, { fingerprint, outcome });
      },
    },
    () => now,
  );
  const auth: AuthContext = {
    authenticated: true,
    userId: "owner-proof",
    scopes: new Set([EXTENSION_FILL_SCOPE]),
    issuedAt: 1,
    expiresAt: 2_000_000_000,
    trustedContext: context,
  };
  const operation = crypto.randomUUID();
  const call = async (idempotencyKey: string) => {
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
              request,
              website,
              mode: "totp",
              idempotency_key: idempotencyKey,
            },
          },
        }),
      }),
      { extensionFillPort: port },
      { overrideAuthContext: auth, nowSeconds: () => now / 1_000 },
    );
    return response.json() as Promise<any>;
  };
  try {
    // When: scoped MCP requests TOTP for the selected synced item, then retries the same operation.
    const first = await call(operation);
    const retry = await call(operation);

    // Then: one receiver input occurs and replies/journal contain only fixed metadata.
    expect(
      JSON.stringify(first.result.structuredContent) ===
        JSON.stringify({ state: "filled", fields_filled: ["totp"] }),
    ).toBe(true);
    expect(
      JSON.stringify(retry.result.structuredContent) ===
        JSON.stringify(first.result.structuredContent),
    ).toBe(true);
    expect({ releases, inputs }).toEqual({ releases: 1, inputs: 1 });
    const metadata = JSON.stringify([first, retry, [...journal]]);
    expect(
      [itemId, expected.username, expected.password, expected.totp, expected.expectedCode].every(
        (value) => !metadata.includes(value),
      ),
    ).toBe(true);

    // And: locking the real source prevents another release and input.
    controller.lock();
    expect(
      JSON.stringify((await call(crypto.randomUUID())).result.structuredContent) ===
        JSON.stringify({ state: "refused", fields_filled: [] }),
    ).toBe(true);
    expect({ releases, inputs }).toEqual({ releases: 1, inputs: 1 });
  } finally {
    owner.revoke();
    receiver.revoke();
  }
}

describe("the page unlock controller against a real local vault", () => {
  test.skipIf(!VAULTWARDEN_URL)(
    "registers, unlocks and delivers the exact login for a PBKDF2 account",
    async () => {
      // Given: a real local vault and a fresh disposable PBKDF2 account with one login
      const base = VAULTWARDEN_URL!;
      const account = await registerAccount(`${base}/identity`, {
        kdf: 0,
        iterations: 600_000,
        memoryMiB: null,
        parallelism: null,
      });
      const bearer = await bearerFor(base, account);
      const userUuid = await profileId(`${base}/api`, bearer);
      const item = {
        name: `Page outcome ${randomText(8)}`,
        username: `owner-${randomText(8)}@example.invalid`,
        password: `site-secret-${randomText(16)}`,
        uri: "https://pbkdf2.example.invalid/sign-in",
        totp: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
        expectedCode: "287082",
      };
      await createLoginItem(`${base}/api`, bearer, account.userKey, userUuid, item);

      // When: the real controller unlocks through the adapted relay paths
      const { maskedAccount, matches } = await unlockAndFind(
        base,
        account,
        "us",
        "https://pbkdf2.example.invalid/profile",
        item,
      );

      // Then: the vault unlocked with the masked account label and the item was found
      expect(maskedAccount).toBe(maskEmail(account.email));
      expect(matches.length).toBe(1);
      expect(matches[0]!.name).toBe(item.name);
      expect(matches[0]!.hasPassword).toBe(true);
      expect(matches[0]!.hasTotp).toBe(true);
    },
    120_000,
  );

  test.skipIf(!VAULTWARDEN_URL)(
    "registers, unlocks and delivers the exact login for an Argon2id account",
    async () => {
      // Given: a fresh disposable Argon2id account with one login
      const base = VAULTWARDEN_URL!;
      const account = await registerAccount(`${base}/identity`, {
        kdf: 1,
        iterations: 3,
        memoryMiB: 16,
        parallelism: 2,
      });
      const bearer = await bearerFor(base, account);
      const userUuid = await profileId(`${base}/api`, bearer);
      const item = {
        name: `Argon2 page outcome ${randomText(8)}`,
        username: `owner-${randomText(8)}@example.invalid`,
        password: `site-secret-${randomText(16)}`,
        uri: "https://argon2.example.invalid/sign-in",
        totp: "otpauth://totp/Proof?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&digits=8",
        expectedCode: "94287082",
      };
      await createLoginItem(`${base}/api`, bearer, account.userKey, userUuid, item);

      // When: the real controller unlocks with the worker's Argon2id derivation
      const { maskedAccount, matches } = await unlockAndFind(
        base,
        account,
        "eu",
        "argon2.example.invalid",
        item,
      );

      // Then: the vault unlocked and the item was found by registrable domain
      expect(maskedAccount).toBe(maskEmail(account.email));
      expect(matches.length).toBe(1);
      expect(matches[0]!.name).toBe(item.name);
      expect(matches[0]!.hasPassword).toBe(true);
      expect(matches[0]!.hasTotp).toBe(true);
    },
    120_000,
  );
});
