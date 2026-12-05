/**
 * Outcome test: the whole browser unlock sequence against a real local
 * Bitwarden-compatible vault (Vaultwarden), for a PBKDF2 account and for an
 * Argon2id account. Registers a disposable account through the two-phase
 * endpoint, logs in, unlocks the vault in memory, creates one item, syncs and
 * decrypts its fields with this module's primitives only.
 *
 * Skipped unless E2E_VAULTWARDEN_URL is set (CI provisions the container for
 * the integration layer). Passwords, tokens, wrapped keys and decrypted
 * content are never printed: assertions compare values in memory only.
 */

import { describe, expect, test } from "bun:test";

import { argon2id } from "hash-wasm";

import {
  type Argon2idFunction,
  type BitwardenKdfConfig,
  type BitwardenUnlock,
  buildTokenRequestBody,
  classifyTokenFailure,
  decryptCipherFields,
  deriveLoginCredential,
  deriveMasterKey,
  generateBitwardenDeviceIdentifier,
  parsePreloginReply,
  stretchMasterKey,
  unlockFromTokenResponse,
  wipeBytes,
  wipeUnlock,
} from "../../src/bitwarden/index.ts";

const VAULTWARDEN_URL = process.env.E2E_VAULTWARDEN_URL;

/** The injected Argon2id function, exactly as the page would provide it. */
const argon2idFunction: Argon2idFunction = (password, salt, iterations, memoryMiB, parallelism) =>
  argon2id({
    password,
    salt,
    parallelism,
    iterations,
    memorySize: memoryMiB * 1024,
    hashLength: 32,
    outputType: "binary",
  });

function plain(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function b64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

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
  return `gbb-crypto-outcome-${suffix}@example.invalid`;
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

interface GeneratedAccountKeys {
  readonly userKey: Uint8Array;
  readonly wrappedUserKey: string;
  readonly publicKey: string;
  readonly encryptedPrivateKey: string;
}

/** Creates the account's own user key and RSA pair for registration. */
async function generateAccountKeys(stretchedMasterKey: Uint8Array): Promise<GeneratedAccountKeys> {
  const userKey = new Uint8Array(64);
  crypto.getRandomValues(userKey);
  const wrappedUserKey = await encryptType2(stretchedMasterKey, userKey);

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
  privateKeyPkcs8.fill(0);

  return { userKey, wrappedUserKey, publicKey: b64(publicKeySpki), encryptedPrivateKey };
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

/** Runs the login sequence and returns the raw token response object. */
async function requestToken(
  identityBase: string,
  email: string,
  credential: string,
  deviceIdentifier: string,
): Promise<Record<string, unknown>> {
  const response = await fetch(`${identityBase}/connect/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
      Accept: "application/json",
      "Device-Type": "14",
    },
    body: buildTokenRequestBody({ email, loginCredential: credential, deviceIdentifier }),
  });
  const body = await response.json();
  if (!response.ok) {
    // The classification runs for real here; only the kind is reported,
    // never any credential material.
    throw new Error(
      `TOKEN_REQUEST_FAILED kind=${JSON.stringify(classifyTokenFailure(response.status, body)).slice(0, 48)}`,
    );
  }
  return body;
}

interface RegisteredAccount {
  readonly email: string;
  readonly password: Uint8Array;
  readonly userKey: Uint8Array;
  readonly credential: string;
  readonly deviceIdentifier: string;
}

/** Two-phase registration exactly as an owner-facing client performs it. */
async function registerAccount(
  identityBase: string,
  options: { kdf: BitwardenKdfConfig; argon2id?: Argon2idFunction },
): Promise<RegisteredAccount> {
  const email = randomEmail();
  const password = new TextEncoder().encode(randomText(24));
  const deviceIdentifier = generateBitwardenDeviceIdentifier();

  const sendVerification = await postJson(
    identityBase,
    "/accounts/register/send-verification-email",
    {
      email,
      name: "",
      receiveOfferUpdates: false,
    },
  );
  expect(sendVerification.status).toBe(200);
  const verificationToken = (await sendVerification.text()).trim();
  expect(verificationToken.length).toBeGreaterThan(40);

  const masterKey = await deriveMasterKey(password, email, options.kdf, options.argon2id);
  const credential = await deriveLoginCredential(masterKey, password);
  const stretched = await stretchMasterKey(masterKey);
  const accountKeys = await generateAccountKeys(stretched);
  wipeBytes(stretched);

  const finish = await postJson(identityBase, "/accounts/register/finish", {
    email,
    masterPasswordHash: credential,
    key: accountKeys.wrappedUserKey,
    kdf: options.kdf.kdf,
    kdfIterations: options.kdf.iterations,
    kdfMemory: options.kdf.memoryMiB,
    kdfParallelism: options.kdf.parallelism,
    keys: {
      encryptedPrivateKey: accountKeys.encryptedPrivateKey,
      publicKey: accountKeys.publicKey,
    },
    emailVerificationToken: verificationToken,
  });
  expect(finish.status).toBe(200);

  return { email, password, userKey: accountKeys.userKey, credential, deviceIdentifier };
}

interface VaultSession {
  readonly bearer: string;
  readonly unlock: BitwardenUnlock;
}

/** Prelogin, key derivation, token request and in-memory unlock. */
async function signInAndUnlock(
  identityBase: string,
  account: RegisteredAccount,
  argon2id?: Argon2idFunction,
): Promise<VaultSession> {
  const prelogin = await postJson(identityBase, "/accounts/prelogin/password", {
    email: account.email,
  });
  expect(prelogin.status).toBe(200);
  const config = parsePreloginReply(await prelogin.json());

  const masterKey = await deriveMasterKey(account.password, account.email, config, argon2id);
  const credential = await deriveLoginCredential(masterKey, account.password);
  const token = await requestToken(
    identityBase,
    account.email,
    credential,
    account.deviceIdentifier,
  );

  // The unlock uses the prelogin-derived master key, which after a KDF change
  // differs from the key captured at registration time.
  const unlock = await unlockFromTokenResponse(token, masterKey);
  wipeBytes(masterKey);
  return { bearer: String(token.access_token), unlock };
}

async function fetchProfileId(apiBase: string, bearer: string): Promise<string> {
  const sync = await fetch(`${apiBase}/sync`, { headers: { Authorization: `Bearer ${bearer}` } });
  expect(sync.status).toBe(200);
  const payload = await sync.json();
  const profile = payload?.profile;
  expect(typeof profile?.id).toBe("string");
  return String(profile.id);
}

interface CreatedItem {
  readonly nameCipherText: string;
  readonly usernameCipherText: string;
  readonly passwordCipherText: string;
  readonly uriCipherText: string;
}

async function createLoginItem(
  apiBase: string,
  bearer: string,
  userKey: Uint8Array,
  userUuid: string,
  values: { name: string; username: string; password: string; uri: string },
): Promise<CreatedItem> {
  const nameCipherText = await encryptType2(userKey, new TextEncoder().encode(values.name));
  const usernameCipherText = await encryptType2(userKey, new TextEncoder().encode(values.username));
  const passwordCipherText = await encryptType2(userKey, new TextEncoder().encode(values.password));
  const uriCipherText = await encryptType2(userKey, new TextEncoder().encode(values.uri));

  const response = await postJson(
    apiBase,
    "/ciphers",
    {
      type: 1,
      name: nameCipherText,
      notes: null,
      folderId: null,
      organizationId: null,
      key: null,
      reprompt: 0,
      favorite: false,
      encryptedFor: userUuid,
      encryptedByKeyId: null,
      login: {
        username: usernameCipherText,
        password: passwordCipherText,
        totp: null,
        uris: [{ uri: uriCipherText, match: null }],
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

  return { nameCipherText, usernameCipherText, passwordCipherText, uriCipherText };
}

async function fetchSyncedCipher(
  apiBase: string,
  bearer: string,
  nameCipherText: string,
): Promise<Record<string, unknown>> {
  const sync = await fetch(`${apiBase}/sync`, { headers: { Authorization: `Bearer ${bearer}` } });
  expect(sync.status).toBe(200);
  const payload = await sync.json();
  const ciphers = Array.isArray(payload?.ciphers) ? payload.ciphers : [];
  const cipher = ciphers.find((entry: Record<string, unknown>) => entry.name === nameCipherText);
  expect(cipher).toBeDefined();
  return cipher as Record<string, unknown>;
}

describe("browser unlock outcome against a real local vault", () => {
  test.skipIf(!VAULTWARDEN_URL)(
    "registers, signs in, unlocks, creates an item, syncs and decrypts it for a PBKDF2 account",
    async () => {
      // Given: a real local Bitwarden-compatible vault and a fresh disposable account
      const base = VAULTWARDEN_URL!;
      const identityBase = `${base}/identity`;
      const apiBase = `${base}/api`;
      const account = await registerAccount(identityBase, {
        kdf: { kdf: 0, iterations: 600_000, memoryMiB: null, parallelism: null },
      });

      // When: prelogin reports the account's key-derivation configuration
      const prelogin = await postJson(identityBase, "/accounts/prelogin/password", {
        email: account.email,
      });
      expect(prelogin.status).toBe(200);
      const config = parsePreloginReply(await prelogin.json());
      expect(config.kdf).toBe(0);
      expect(config.iterations).toBe(600_000);

      // And: the master key, login credential and token follow the module's chain
      const masterKey = await deriveMasterKey(account.password, account.email, config);
      const credential = await deriveLoginCredential(masterKey, account.password);
      const token = await requestToken(
        identityBase,
        account.email,
        credential,
        account.deviceIdentifier,
      );
      const unlock = await unlockFromTokenResponse(token, masterKey);
      wipeBytes(masterKey);

      // Then: the unwrapped user key matches the key generated at registration
      expect(b64(unlock.userKey.encKey) === b64(account.userKey.subarray(0, 32))).toBe(true);
      expect(b64(unlock.userKey.macKey) === b64(account.userKey.subarray(32, 64))).toBe(true);
      expect(unlock.rsaPrivateKey).not.toBeNull();

      // And: a created login item round-trips through sync and decrypts with the user key
      const bearer = String(token.access_token);
      const userUuid = await fetchProfileId(apiBase, bearer);
      const values = {
        name: `Outcome item ${randomText(8)}`,
        username: `owner-${randomText(8)}@example.invalid`,
        password: `item-secret-${randomText(16)}`,
        uri: "https://example.invalid/sign-in",
      };
      const created = await createLoginItem(apiBase, bearer, account.userKey, userUuid, values);
      const cipher = await fetchSyncedCipher(apiBase, bearer, created.nameCipherText);
      const fields = await decryptCipherFields(cipher, unlock.userKey);
      expect(fields.name).toBe(values.name);
      expect(fields.username === values.username).toBe(true);
      expect(fields.password === values.password).toBe(true);
      expect(fields.uris).toEqual([values.uri]);

      wipeUnlock(unlock);
    },
    60_000,
  );

  test.skipIf(!VAULTWARDEN_URL)(
    "switches an account to Argon2id through the KDF endpoint, then signs in, unlocks and decrypts with an injected Argon2id function",
    async () => {
      // Given: a fresh disposable PBKDF2 account that has signed in once
      const base = VAULTWARDEN_URL!;
      const identityBase = `${base}/identity`;
      const apiBase = `${base}/api`;
      const account = await registerAccount(identityBase, {
        kdf: { kdf: 0, iterations: 600_000, memoryMiB: null, parallelism: null },
      });
      const firstSession = await signInAndUnlock(identityBase, account);

      // When: the account's KDF is switched to Argon2id through the authenticated KDF endpoint
      const newKdf: BitwardenKdfConfig = { kdf: 1, iterations: 3, memoryMiB: 16, parallelism: 2 };
      const newMasterKey = await deriveMasterKey(
        account.password,
        account.email,
        newKdf,
        argon2idFunction,
      );
      const newCredential = await deriveLoginCredential(newMasterKey, account.password);
      const newStretched = await stretchMasterKey(newMasterKey);
      const wrappedUserKey = await encryptType2(newStretched, account.userKey);
      wipeBytes(newStretched);
      wipeBytes(newMasterKey);
      const salt = account.email.trim().toLowerCase();
      const kdfParams = {
        kdf: newKdf.kdf,
        kdfIterations: newKdf.iterations,
        kdfMemory: newKdf.memoryMiB,
        kdfParallelism: newKdf.parallelism,
      };
      const kdfChange = await postJson(
        apiBase,
        "/accounts/kdf",
        {
          masterPasswordHash: account.credential,
          authenticationData: {
            salt,
            kdf: kdfParams,
            masterPasswordAuthenticationHash: newCredential,
          },
          unlockData: {
            salt,
            kdf: kdfParams,
            masterKeyWrappedUserKey: wrappedUserKey,
          },
        },
        firstSession.bearer,
      );
      expect(kdfChange.status).toBe(200);

      // And: the account signs in again, with Argon2id now served by prelogin
      const prelogin = await postJson(identityBase, "/accounts/prelogin/password", {
        email: account.email,
      });
      expect(prelogin.status).toBe(200);
      const config = parsePreloginReply(await prelogin.json());
      expect(config.kdf).toBe(1);
      expect(config.iterations).toBe(3);
      expect(config.memoryMiB).toBe(16);
      expect(config.parallelism).toBe(2);

      const secondSession = await signInAndUnlock(identityBase, account, argon2idFunction);

      // Then: the Argon2id login unwraps exactly the same user key as the PBKDF2 login did
      expect(
        b64(secondSession.unlock.userKey.encKey) === b64(firstSession.unlock.userKey.encKey),
      ).toBe(true);
      expect(
        b64(secondSession.unlock.userKey.macKey) === b64(firstSession.unlock.userKey.macKey),
      ).toBe(true);

      // And: a created login item round-trips through sync and decrypts
      const userUuid = await fetchProfileId(apiBase, secondSession.bearer);
      const values = {
        name: `Argon2 outcome item ${randomText(8)}`,
        username: `owner-${randomText(8)}@example.invalid`,
        password: `item-secret-${randomText(16)}`,
        uri: "https://example.invalid/sign-in",
      };
      const created = await createLoginItem(
        apiBase,
        secondSession.bearer,
        account.userKey,
        userUuid,
        values,
      );
      const cipher = await fetchSyncedCipher(apiBase, secondSession.bearer, created.nameCipherText);
      const fields = await decryptCipherFields(cipher, secondSession.unlock.userKey);
      expect(fields.name).toBe(values.name);
      expect(fields.username === values.username).toBe(true);
      expect(fields.password === values.password).toBe(true);
      expect(fields.uris).toEqual([values.uri]);

      wipeUnlock(firstSession.unlock);
      wipeUnlock(secondSession.unlock);
    },
    60_000,
  );
});
