import { describe, expect, test } from "bun:test";

import type { BitwardenKdfConfig } from "@salir/gbb-common/bitwarden";
import { createRecipientKey, openRecipient } from "@salir/gbb-common/browser";

import { createUnlockController, maskEmail } from "../pairing-app/unlock/controller.ts";
import { deriveMasterKeyWithHashWasm } from "../pairing-app/unlock/kdf-worker.ts";

/**
 * Outcome test: the real unlock controller against a real local Bitwarden-compatible
 * vault (Vaultwarden), for a PBKDF2 account and for an Argon2id account. A disposable
 * account is registered through the two-phase endpoint, unlocked through the
 * controller with a `relayFetch` adapted to the vault's `/identity` and `/api` paths
 * (the deployed relay routes only to the cloud), an item is created, and
 * `findLogins` finds it by website, then an ephemeral receiver decrypts the exact
 * username and password. Skipped unless E2E_VAULTWARDEN_URL is set.
 * Passwords, tokens, wrapped keys and decrypted content are never printed.
 */

const VAULTWARDEN_URL = process.env.E2E_VAULTWARDEN_URL;

function randomText(length: number): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

function randomEmail(): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  const suffix = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `gbb-page-unlock-${suffix}@example.invalid`;
}

function plain(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function b64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Independent type-2 encryption for registration payloads and item creation. */
async function encryptType2(key64: Uint8Array, plaintext: Uint8Array): Promise<string> {
  const iv = new Uint8Array(16);
  crypto.getRandomValues(iv);
  const encKey = await crypto.subtle.importKey(
    "raw",
    plain(key64.subarray(0, 32)),
    "AES-CBC",
    false,
    ["encrypt"],
  );
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-CBC", iv }, encKey, plain(plaintext)),
  );
  const macKey = await crypto.subtle.importKey(
    "raw",
    plain(key64.subarray(32, 64)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const macInput = new Uint8Array(iv.length + ciphertext.length);
  macInput.set(iv, 0);
  macInput.set(ciphertext, iv.length);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", macKey, macInput));
  return `2.${b64(iv)}|${b64(ciphertext)}|${b64(mac)}`;
}

async function postJson(
  base: string,
  path: string,
  body: unknown,
  token?: string,
): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

interface RegisteredAccount {
  readonly email: string;
  readonly password: string;
  readonly userKey: Uint8Array;
}

/** Two-phase registration exactly as an owner-facing client performs it. */
async function registerAccount(
  identityBase: string,
  kdf: BitwardenKdfConfig,
): Promise<RegisteredAccount> {
  const { deriveLoginCredential, stretchMasterKey, wipeBytes } =
    await import("@salir/gbb-common/bitwarden");
  const email = randomEmail();
  const password = randomText(24);
  const passwordBytes = new TextEncoder().encode(password);

  const sendVerification = await postJson(
    identityBase,
    "/accounts/register/send-verification-email",
    { email, name: "", receiveOfferUpdates: false },
  );
  expect(sendVerification.status).toBe(200);
  const verificationToken = (await sendVerification.text()).trim();
  expect(verificationToken.length).toBeGreaterThan(40);

  const masterKey = await deriveMasterKeyWithHashWasm(passwordBytes, email, kdf);
  const credential = await deriveLoginCredential(masterKey, passwordBytes);
  const stretched = await stretchMasterKey(masterKey);
  wipeBytes(masterKey);

  const userKey = new Uint8Array(64);
  crypto.getRandomValues(userKey);
  const wrappedUserKey = await encryptType2(stretched, userKey);
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSA-OAEP",
      publicExponent: new Uint8Array([1, 0, 1]),
      modulusLength: 2048,
      hash: "SHA-256",
    },
    true,
    ["decrypt"],
  );
  const privateKeyPkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const publicKeySpki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
  const encryptedPrivateKey = await encryptType2(userKey, privateKeyPkcs8);
  wipeBytes(stretched);

  const finish = await postJson(identityBase, "/accounts/register/finish", {
    email,
    masterPasswordHash: credential,
    key: wrappedUserKey,
    kdf: kdf.kdf,
    kdfIterations: kdf.iterations,
    kdfMemory: kdf.memoryMiB,
    kdfParallelism: kdf.parallelism,
    keys: { encryptedPrivateKey, publicKey: b64(publicKeySpki) },
    emailVerificationToken: verificationToken,
  });
  expect(finish.status).toBe(200);

  return { email, password, userKey };
}

/**
 * A `relayFetch` adapted to the local vault: the page calls `/vault/identity/...` and
 * `/vault/api/...` on its own origin, and this adapter maps those paths onto the
 * vault's `/identity` and `/api` prefixes, dropping the region header because the
 * local vault is the one and only target.
 */
function vaultRelayFetch(base: string): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    headers.delete("x-vault-region");
    const mapped = url.startsWith("/vault/identity/")
      ? `${base}/identity/${url.slice("/vault/identity/".length)}`
      : url.startsWith("/vault/api/")
        ? `${base}/api/${url.slice("/vault/api/".length)}`
        : (() => {
            throw new Error(`UNEXPECTED_RELAY_PATH ${url.slice(0, 32)}`);
          })();
    return fetch(mapped, { ...init, headers });
  }) as unknown as typeof fetch;
}

interface RunResult {
  readonly maskedAccount: string;
  readonly matches: Array<{ id: string; name: string | null; hasPassword: boolean }>;
}

/** Drives the real controller end to end and returns the found logins. */
async function unlockAndFind(
  base: string,
  account: RegisteredAccount,
  region: "us" | "eu",
  website: string,
  expected: { username: string; password: string; uri: string },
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
  } finally {
    controller.lock();
  }

  // And: locking makes the login unavailable for discovery and release.
  const afterLock = await controller.findLogins(website);
  if (afterLock.length !== 0) throw new Error("LOCK_LEFT_MATERIAL_REACHABLE");
  await expect(controller.sealLoginForReceiver(input)).rejects.toThrow("RELEASE_REFUSED");
  return { maskedAccount: status.account ?? "", matches };
}

/** Signs in once with the real chain to obtain a bearer for item creation. */
async function bearerFor(base: string, account: RegisteredAccount): Promise<string> {
  const {
    buildTokenRequestBody,
    deriveLoginCredential,
    generateBitwardenDeviceIdentifier,
    parsePreloginReply,
  } = await import("@salir/gbb-common/bitwarden");
  const identityBase = `${base}/identity`;
  const prelogin = await postJson(identityBase, "/accounts/prelogin/password", {
    email: account.email,
  });
  expect(prelogin.status).toBe(200);
  const config = parsePreloginReply(await prelogin.json());
  const masterKey = await deriveMasterKeyWithHashWasm(
    new TextEncoder().encode(account.password),
    account.email,
    config,
  );
  const credential = await deriveLoginCredential(
    masterKey,
    new TextEncoder().encode(account.password),
  );
  const token = await fetch(`${identityBase}/connect/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
      Accept: "application/json",
      "Device-Type": "14",
    },
    body: buildTokenRequestBody({
      email: account.email,
      loginCredential: credential,
      deviceIdentifier: generateBitwardenDeviceIdentifier(),
    }),
  });
  expect(token.status).toBe(200);
  const body = (await token.json()) as { access_token: string };
  return body.access_token;
}

async function createLoginItem(
  apiBase: string,
  bearer: string,
  userKey: Uint8Array,
  userUuid: string,
  values: { name: string; username: string; password: string; uri: string },
): Promise<void> {
  const response = await postJson(
    apiBase,
    "/ciphers",
    {
      type: 1,
      name: await encryptType2(userKey, new TextEncoder().encode(values.name)),
      notes: null,
      folderId: null,
      organizationId: null,
      key: null,
      reprompt: 0,
      favorite: false,
      encryptedFor: userUuid,
      encryptedByKeyId: null,
      login: {
        username: await encryptType2(userKey, new TextEncoder().encode(values.username)),
        password: await encryptType2(userKey, new TextEncoder().encode(values.password)),
        totp: null,
        uris: [
          { uri: await encryptType2(userKey, new TextEncoder().encode(values.uri)), match: null },
        ],
        passwordRevisionDate: null,
      },
      fields: null,
      passwordHistory: [],
      attachments: null,
      attachments2: null,
      lastKnownRevisionDate: null,
      creationDate: new Date().toISOString(),
      revisionDate: new Date().toISOString(),
      deletedDate: null,
      archivedDate: null,
    },
    bearer,
  );
  expect(response.status).toBe(200);
}

async function profileId(apiBase: string, bearer: string): Promise<string> {
  const sync = await fetch(`${apiBase}/sync`, { headers: { Authorization: `Bearer ${bearer}` } });
  expect(sync.status).toBe(200);
  const payload = (await sync.json()) as { profile?: { id?: unknown } };
  return String(payload.profile?.id);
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
    },
    120_000,
  );
});
