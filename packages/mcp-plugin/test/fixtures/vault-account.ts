import { expect } from "bun:test";

import type { BitwardenKdfConfig } from "@salir/gbb-common/bitwarden";

import { deriveMasterKeyWithHashWasm } from "../../pairing-app/unlock/kdf-worker.ts";

export function randomText(length: number): string {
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
export async function encryptType2(key64: Uint8Array, plaintext: Uint8Array): Promise<string> {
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

export interface RegisteredAccount {
  readonly email: string;
  readonly password: string;
  readonly userKey: Uint8Array;
}

/** Two-phase registration exactly as an owner-facing client performs it. */
export async function registerAccount(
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
export function vaultRelayFetch(base: string): typeof fetch {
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

/** Signs in once with the real chain to obtain a bearer for item creation. */
export async function bearerFor(base: string, account: RegisteredAccount): Promise<string> {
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

export async function createLoginItem(
  apiBase: string,
  bearer: string,
  userKey: Uint8Array,
  userUuid: string,
  values: { name: string; username: string; password: string; uri: string; totp: string },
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
        totp: await encryptType2(userKey, new TextEncoder().encode(values.totp)),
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

export async function profileId(apiBase: string, bearer: string): Promise<string> {
  const sync = await fetch(`${apiBase}/sync`, { headers: { Authorization: `Bearer ${bearer}` } });
  expect(sync.status).toBe(200);
  const payload = (await sync.json()) as { profile?: { id?: unknown } };
  return String(payload.profile?.id);
}
