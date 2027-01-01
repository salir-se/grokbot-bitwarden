/**
 * The Bitwarden unlock state machine of the access page (ADR-036).
 *
 * The page signs the owner into Bitwarden through the narrow vault relay, unwraps the
 * vault keys with the primitives from `@salir/gbb-common/bitwarden`, fetches the
 * encrypted vault through the relay's sync route, and keeps everything — the master
 * key, the unwrapped user key, the session tokens and the encrypted items — in page
 * memory only. Nothing is ever written to localStorage, sessionStorage or IndexedDB,
 * nothing is put in a URL, and nothing is logged; `lock()` wipes what wiping can reach
 * and forgets the account.
 *
 * The controller is pure: every side effect is injected. `relayFetch` has the same
 * signature as `fetch` (the page passes its same-origin fetch; tests pass a fake), and
 * `deriveMasterKey` runs the derivation off the UI thread (the page passes the worker
 * client; tests pass a fake). Status transitions are plain data for the view-model.
 *
 * Fixed copy only: no input value, key material, ciphertext or vault content ever
 * reaches a message, a status, or an error code.
 */

import {
  BitwardenCryptoError,
  type BitwardenKdfConfig,
  type BitwardenSecondFactorProvider,
  type BitwardenTokenRequestInput,
  type BitwardenUnlock,
  buildTokenRequestBody,
  classifyTokenFailure,
  decryptCipherFields,
  deriveLoginCredential,
  generateBitwardenDeviceIdentifier,
  isBitwardenCryptoError,
  matchesBitwardenUri,
  parsePreloginReply,
  unlockFromTokenResponse,
  wipeBytes,
  wipeUnlock,
} from "@salir/gbb-common/bitwarden";
import {
  isExactOriginMatch,
  normalizeHttpsOrigin,
  type SealedRecipient,
  sealRecipient,
  SecretBytes,
} from "@salir/gbb-common/browser";

/** The two regions the relay serves; anything else is refused before any call. */
export type VaultRegion = "us" | "eu";

/** The phases of the unlock flow the view-model maps to the form. */
export type UnlockPhase =
  "idle" | "signing_in" | "second_factor" | "new_device" | "unlocking" | "unlocked" | "locked";

/** Which supported second factor the page is collecting. */
export type SecondFactorKind = "authenticator" | "email";

/** Plain status for the view-model; `account` is always the masked e-mail. */
export interface UnlockStatus {
  readonly phase: UnlockPhase;
  /** Fixed, secret-free page text for the owner, or null. */
  readonly message: string | null;
  /** One fixed code for the last refusal, or null when nothing failed. */
  readonly errorCode: string | null;
  /** The supported second factor being collected, or null. */
  readonly secondFactor: SecondFactorKind | null;
  /** The masked account e-mail, shown only in the unlocked phase. */
  readonly account: string | null;
}

/** One login the owner's page matched for a website; values never leave the page. */
export interface MatchedLogin {
  /** The cipher's internal id. */
  readonly id: string;
  readonly name: string | null;
  /** Local owner-page account label only; never serialize to MCP, relay messages or diagnostics. */
  readonly username?: string | null;
  readonly hasUsername?: boolean;
  readonly hasPassword: boolean;
  readonly hasTotp: boolean;
}

export interface UnlockStartInput {
  readonly region: VaultRegion;
  readonly email: string;
  readonly password: string;
}

/**
 * Derives the master key off the UI thread. The page injects the worker client;
 * tests inject a fake. The password and salt bytes are the caller's copies.
 */
export type DeriveMasterKeyOffThread = (
  password: Uint8Array,
  salt: string,
  config: BitwardenKdfConfig,
) => Promise<Uint8Array>;

export interface UnlockControllerOptions {
  /** Same call signature as `fetch`; the page passes its same-origin fetch. */
  readonly relayFetch: FetchLike;
  /** Runs the master-key derivation off the UI thread. */
  readonly deriveMasterKey: DeriveMasterKeyOffThread;
  /** Stable per-browser device identifier; a fresh UUID is generated once by default. */
  readonly deviceIdentifier?: string;
  /** Injected clock; reserved for token-lifetime awareness and tests. */
  readonly now?: () => number;
}

/** The call signature of `fetch`, stated structurally so tests and hosts need no casts. */
export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface UnlockController {
  start(input: UnlockStartInput): Promise<UnlockStatus>;
  submitSecondFactor(code: string): Promise<UnlockStatus>;
  submitNewDeviceCode(code: string): Promise<UnlockStatus>;
  /** Wipes every key and item this page holds and forgets the account. */
  lock(): UnlockStatus;
  /** Check that the restored connection can still read its vault. */
  sync(): Promise<void>;
  /** Local lookup accepts HTTPS URLs or bare hostnames; delivery still requires a canonical HTTPS origin. */
  findLogins(
    website: string,
    options?: {
      readonly exactOrigin?: boolean;
      readonly fields?: readonly ("username" | "password" | "totp")[];
    },
  ): Promise<MatchedLogin[]>;
  /** Source-only release: the caller separately verifies owner approval and receiver enrollment. */
  sealLoginForReceiver(input: {
    readonly frameOrigin?: string;
    readonly website: string;
    readonly itemId: string;
    readonly recipientPublicKey: string;
    readonly binding: Uint8Array;
    readonly fields: readonly ("username" | "password" | "totp")[];
  }): Promise<SealedRecipient>;
  readonly status: UnlockStatus;
  subscribe(listener: (status: UnlockStatus) => void): () => void;
}

/** Fixed page copy. Nothing dynamic except the masked account ever lands here. */
const COPY = {
  signingIn: "Signing in to Bitwarden…",
  unlocking: "Unlocking your vault…",
  authenticator: "Enter the six-digit code from your authenticator app.",
  email: "Enter the code Bitwarden e-mailed you.",
  newDevice: "Bitwarden does not know this browser yet. Enter the one-time code it e-mailed you.",
  wrongCode: "That code was not accepted. Check it and try again.",
  inputInvalid: "Choose a region and enter your e-mail and master password.",
  unreachable: "Bitwarden could not be reached. Try again later.",
  derivationFailed: "The key derivation could not finish in this browser. Try again.",
  refused: "Bitwarden refused the sign-in. Try again later.",
  sso: "This account signs in through an enterprise SSO, which this page does not support.",
  invalidCredentials: "The e-mail or master password is not correct.",
  unsupportedSecondFactor:
    "This account requires a second-factor type this page does not support, such as Duo, YubiKey, or a security key.",
  locked: "Bitwarden is locked in this browser. Unlock again to continue.",
} as const;

/** Fixed refusal codes this module adds to the primitives' codes. */
const PAGE_ERROR_CODES = [
  "UNLOCK_INPUT_INVALID",
  "VAULT_UNREACHABLE",
  "VAULT_REFUSED",
  "SSO_REQUIRED",
  "INVALID_CREDENTIALS",
  "KDF_FAILED",
] as const;
type PageErrorCode = (typeof PAGE_ERROR_CODES)[number] | string;

/** One refusal with a fixed code; the message is chosen by the caller. */
export class UnlockError extends Error {
  readonly code: PageErrorCode;
  constructor(code: PageErrorCode) {
    super(code);
    this.name = "UnlockError";
    this.code = code;
  }
}

const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]{1,255}$/;
const LABEL_MAX = 80;

/** The masked account label the page shows and the room stores, e.g. jo***ph@example.com. */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0 || at === email.length - 1) return "Bitwarden account";
  const head = email.slice(0, at > 4 ? 2 : 1);
  const tail = at > 4 ? email.slice(at - 2, at) : at > 2 ? email.slice(at - 1, at) : "";
  const domain = email.slice(at + 1);
  const masked = `${head}***${tail}@${domain}`;
  // The room's display label is bounded; truncation keeps the mask honest.
  return masked.length <= LABEL_MAX ? masked : `${masked.slice(0, LABEL_MAX - 1)}…`;
}

/** What stays in memory between the prelogin and the completed token grant. */
interface PendingAttempt {
  region: VaultRegion;
  email: string;
  loginCredential: string;
  masterKey: Uint8Array;
  passwordBytes: Uint8Array;
  secondFactorProvider: BitwardenSecondFactorProvider | null;
  secondFactorKind: SecondFactorKind | null;
  newDevicePending: boolean;
}

/** The unlocked vault session; every field is page memory only. */
interface VaultSession {
  unlock: BitwardenUnlock;
  accessToken: string;
  refreshToken: string | null;
  region: VaultRegion;
  /** The masked account label. */
  account: string;
}

export function createUnlockController(options: UnlockControllerOptions): UnlockController {
  const relayFetch = options.relayFetch;
  const deriveMasterKey = options.deriveMasterKey;
  const now = options.now ?? Date.now;
  // Not unlocking material: a stable identifier this page keeps for its lifetime so
  // Bitwarden's new-device check treats the same browser consistently.
  const deviceIdentifier = options.deviceIdentifier ?? generateBitwardenDeviceIdentifier();

  let phase: UnlockPhase = "idle";
  let message: string | null = null;
  let errorCode: string | null = null;
  let secondFactorKind: SecondFactorKind | null = null;
  let account: string | null = null;
  let pending: PendingAttempt | null = null;
  let session: VaultSession | null = null;
  let tokenExpiresAt = 0;
  let generation = 0;
  const cancelled = Symbol("unlock cancelled");
  const listeners = new Set<(status: UnlockStatus) => void>();

  function ensureCurrent(expected: number): void {
    if (expected !== generation) throw cancelled;
  }

  function current(): UnlockStatus {
    return { phase, message, errorCode, secondFactor: secondFactorKind, account };
  }

  function set(next: {
    phase: UnlockPhase;
    message: string | null;
    errorCode: string | null;
    secondFactor?: SecondFactorKind | null;
    account?: string | null;
  }): UnlockStatus {
    phase = next.phase;
    message = next.message;
    errorCode = next.errorCode;
    secondFactorKind = next.secondFactor ?? null;
    account = next.account ?? null;
    const status = current();
    const expected = generation;
    for (const listener of listeners) {
      if (expected !== generation) break;
      listener(status);
    }
    return current();
  }

  function dropAttempt(attempt: PendingAttempt): void {
    wipeBytes(attempt.masterKey, attempt.passwordBytes);
    attempt.loginCredential = "";
    if (pending === attempt) pending = null;
  }

  function dropPending(): void {
    if (pending) {
      dropAttempt(pending);
    }
  }

  function dropSession(): void {
    if (session) {
      wipeUnlock(session.unlock);
      session = null;
    }
  }

  function fixedError(code: PageErrorCode): UnlockStatus {
    dropPending();
    const text =
      code === "SSO_REQUIRED"
        ? COPY.sso
        : code === "INVALID_CREDENTIALS"
          ? COPY.invalidCredentials
          : code === "SECOND_FACTOR_UNSUPPORTED"
            ? COPY.unsupportedSecondFactor
            : code === "VAULT_UNREACHABLE"
              ? COPY.unreachable
              : code === "KDF_FAILED"
                ? COPY.derivationFailed
                : COPY.refused;
    return set({ phase: "idle", message: text, errorCode: code });
  }

  /** Maps an UnlockError to its fixed copy; derivation failures are not Bitwarden's doing. */
  function unlockErrorStatus(error: UnlockError): UnlockStatus {
    const text =
      error.code === "VAULT_UNREACHABLE"
        ? COPY.unreachable
        : error.code === "KDF_FAILED"
          ? COPY.derivationFailed
          : COPY.refused;
    return set({ phase: "idle", message: text, errorCode: error.code });
  }

  function codeFor(error: unknown): PageErrorCode {
    if (isBitwardenCryptoError(error)) return error.code;
    if (error instanceof UnlockError) return error.code;
    return "KDF_FAILED";
  }

  /** Identity prelogin: parse and validate the key-derivation configuration. */
  async function prelogin(
    region: VaultRegion,
    email: string,
    expected: number,
  ): Promise<BitwardenKdfConfig> {
    let response: Response;
    try {
      response = await relayFetch("/vault/identity/accounts/prelogin/password", {
        method: "POST",
        headers: { "content-type": "application/json", "x-vault-region": region },
        body: JSON.stringify({ email }),
      });
    } catch {
      throw new UnlockError("VAULT_UNREACHABLE");
    }
    ensureCurrent(expected);
    if (!response.ok) throw new UnlockError("VAULT_UNREACHABLE");
    const body: unknown = await response.json().catch(() => null);
    ensureCurrent(expected);
    return parsePreloginReply(body);
  }

  interface TokenOutcome {
    readonly ok: boolean;
    readonly body: unknown;
    readonly status: number;
    readonly failure: ReturnType<typeof classifyTokenFailure> | null;
    readonly failureCode: string | null;
  }

  async function tokenRequest(
    body: string,
    region: VaultRegion,
    expected: number,
  ): Promise<TokenOutcome> {
    let response: Response;
    try {
      response = await relayFetch("/vault/identity/connect/token", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded; charset=utf-8",
          accept: "application/json",
          "x-vault-region": region,
        },
        body,
      });
    } catch {
      throw new UnlockError("VAULT_UNREACHABLE");
    }
    ensureCurrent(expected);
    const raw: unknown = await response.json().catch(() => null);
    ensureCurrent(expected);
    if (response.ok)
      return { ok: true, body: raw, status: response.status, failure: null, failureCode: null };
    try {
      return {
        ok: false,
        body: raw,
        status: response.status,
        failure: classifyTokenFailure(response.status, raw),
        failureCode: null,
      };
    } catch (error) {
      return {
        ok: false,
        body: raw,
        status: response.status,
        failure: null,
        failureCode: codeFor(error),
      };
    }
  }

  function handleChallenge(outcome: TokenOutcome, attempt: PendingAttempt): UnlockStatus | null {
    const failure = outcome.failure;
    if (failure === null) return null;
    if (failure.kind === "second_factor_required") {
      const provider = failure.providers[0] ?? null;
      if (provider === null) return null;
      attempt.secondFactorProvider = provider;
      attempt.secondFactorKind = provider === 0 ? "authenticator" : "email";
      attempt.newDevicePending = false;
      secondFactorKind = attempt.secondFactorKind;
      return set({
        phase: "second_factor",
        message: attempt.secondFactorKind === "authenticator" ? COPY.authenticator : COPY.email,
        errorCode: null,
        secondFactor: attempt.secondFactorKind,
      });
    }
    if (failure.kind === "new_device_verification_required") {
      attempt.newDevicePending = true;
      return set({
        phase: "new_device",
        message: COPY.newDevice,
        errorCode: null,
        secondFactor: null,
      });
    }
    if (failure.kind === "sso_required") {
      dropPending();
      return set({ phase: "idle", message: COPY.sso, errorCode: "SSO_REQUIRED" });
    }
    if (failure.kind === "invalid_credentials") {
      dropPending();
      return set({
        phase: "idle",
        message: COPY.invalidCredentials,
        errorCode: "INVALID_CREDENTIALS",
      });
    }
    // "other": on a first attempt this is a plain refusal; during a resubmission a
    // 400 usually means the code was wrong, so the prompt stays with fixed copy.
    if (attempt.secondFactorProvider !== null || attempt.newDevicePending) {
      if (outcome.status === 400) {
        return set({
          phase: attempt.newDevicePending ? "new_device" : "second_factor",
          message: COPY.wrongCode,
          errorCode: null,
          secondFactor: attempt.secondFactorKind,
        });
      }
    }
    return null;
  }

  // Each lookup and release gets its own snapshot so a late reply cannot replace a newer vault.
  async function syncVault(region: VaultRegion, accessToken: string): Promise<readonly unknown[]> {
    try {
      const response = await relayFetch("/vault/api/sync", {
        headers: {
          authorization: `Bearer ${accessToken}`,
          accept: "application/json",
          "x-vault-region": region,
        },
      });
      if (response.ok) {
        const sync: unknown = await response.json();
        if (sync && typeof sync === "object" && "ciphers" in sync && Array.isArray(sync.ciphers)) {
          return sync.ciphers.filter((item) => item?.deletedDate == null);
        }
      }
    } catch {
      // Never expose transport or response details to the caller.
    }
    throw new UnlockError("VAULT_UNREACHABLE");
  }

  async function finishUnlock(
    tokenResponse: unknown,
    attempt: PendingAttempt,
    expected: number,
  ): Promise<UnlockStatus> {
    let unlock: BitwardenUnlock | null = null;
    try {
      ensureCurrent(expected);
      set({ phase: "unlocking", message: COPY.unlocking, errorCode: null });
      ensureCurrent(expected);
      unlock = await unlockFromTokenResponse(tokenResponse, attempt.masterKey);
      ensureCurrent(expected);
      wipeBytes(attempt.masterKey);
      const accessToken = String((tokenResponse as Record<string, unknown>).access_token ?? "");
      await syncVault(attempt.region, accessToken);
      ensureCurrent(expected);
      const masked = maskEmail(attempt.email);
      session = {
        unlock,
        accessToken,
        refreshToken:
          typeof (tokenResponse as Record<string, unknown>).refresh_token === "string"
            ? String((tokenResponse as Record<string, unknown>).refresh_token)
            : null,
        region: attempt.region,
        account: masked,
      };
      unlock = null;
      tokenExpiresAt = now() + 3_600_000;
      dropAttempt(attempt);
      return set({
        phase: "unlocked",
        message: `Bitwarden unlocked as ${masked}`,
        errorCode: null,
        secondFactor: null,
        account: masked,
      });
    } catch (error) {
      if (unlock) {
        wipeUnlock(unlock);
        unlock = null;
      }
      dropAttempt(attempt);
      if (expected !== generation) return current();
      if (error instanceof UnlockError) {
        return unlockErrorStatus(error);
      }
      return set({ phase: "idle", message: COPY.refused, errorCode: codeFor(error) });
    }
  }

  async function runSignIn(input: UnlockStartInput, expected: number): Promise<UnlockStatus> {
    const attempt: PendingAttempt = {
      region: input.region,
      email: input.email,
      loginCredential: "",
      masterKey: new Uint8Array(0),
      passwordBytes: new TextEncoder().encode(input.password),
      secondFactorProvider: null,
      secondFactorKind: null,
      newDevicePending: false,
    };
    pending = attempt;
    const passwordBytes = attempt.passwordBytes;
    try {
      set({ phase: "signing_in", message: COPY.signingIn, errorCode: null, secondFactor: null });
      ensureCurrent(expected);
      const config = await prelogin(input.region, input.email, expected);
      attempt.masterKey = await deriveMasterKey(passwordBytes, input.email, config);
      ensureCurrent(expected);
      attempt.loginCredential = await deriveLoginCredential(attempt.masterKey, passwordBytes);
      ensureCurrent(expected);
    } catch (error) {
      wipeBytes(passwordBytes);
      dropAttempt(attempt);
      if (expected !== generation) return current();
      if (error instanceof UnlockError) {
        return unlockErrorStatus(error);
      }
      // A malformed prelogin reply or a failed derivation: fixed code, fixed copy.
      const code = codeFor(error);
      return fixedError(code);
    }
    let body: string;
    try {
      body = buildTokenRequestBody({
        email: input.email,
        loginCredential: attempt.loginCredential,
        deviceIdentifier,
      });
    } catch (error) {
      wipeBytes(passwordBytes);
      dropPending();
      return set({ phase: "idle", message: COPY.inputInvalid, errorCode: codeFor(error) });
    }
    wipeBytes(passwordBytes);
    try {
      const outcome = await tokenRequest(body, input.region, expected);
      if (outcome.ok) {
        return await finishUnlock(outcome.body, attempt, expected);
      }
      const challenge = handleChallenge(outcome, attempt);
      if (challenge !== null) return challenge;
      if (outcome.failureCode !== null) return fixedError(outcome.failureCode);
      return fixedError("VAULT_REFUSED");
    } catch (error) {
      dropAttempt(attempt);
      if (expected !== generation) return current();
      return error instanceof UnlockError ? unlockErrorStatus(error) : fixedError(codeFor(error));
    }
  }

  async function resubmit(extra: {
    twoFactorToken?: string;
    twoFactorProvider?: BitwardenSecondFactorProvider;
    newDeviceOtp?: string;
  }): Promise<UnlockStatus> {
    const attempt = pending;
    if (!attempt) return current();
    const expected = generation;
    // The input type is readonly; the optional resubmission fields are added by
    // building exactly the shape each case needs.
    const input: BitwardenTokenRequestInput =
      extra.twoFactorToken !== undefined && extra.twoFactorProvider !== undefined
        ? {
            email: attempt.email,
            loginCredential: attempt.loginCredential,
            deviceIdentifier,
            secondFactorToken: extra.twoFactorToken,
            secondFactorProvider: extra.twoFactorProvider,
            secondFactorRemember: false,
            ...(extra.newDeviceOtp !== undefined ? { newDeviceOtp: extra.newDeviceOtp } : {}),
          }
        : extra.newDeviceOtp !== undefined
          ? {
              email: attempt.email,
              loginCredential: attempt.loginCredential,
              deviceIdentifier,
              newDeviceOtp: extra.newDeviceOtp,
            }
          : {
              email: attempt.email,
              loginCredential: attempt.loginCredential,
              deviceIdentifier,
            };
    let body: string;
    try {
      body = buildTokenRequestBody(input);
    } catch (error) {
      dropPending();
      return set({ phase: "idle", message: COPY.refused, errorCode: codeFor(error) });
    }
    try {
      set({ phase: "signing_in", message: COPY.signingIn, errorCode: null });
      ensureCurrent(expected);
      const outcome = await tokenRequest(body, attempt.region, expected);
      if (outcome.ok) return await finishUnlock(outcome.body, attempt, expected);
      const challenge = handleChallenge(outcome, attempt);
      if (challenge !== null) return challenge;
      if (outcome.failureCode !== null) return fixedError(outcome.failureCode);
      return fixedError("VAULT_REFUSED");
    } catch (error) {
      dropAttempt(attempt);
      if (expected !== generation) return current();
      return error instanceof UnlockError ? unlockErrorStatus(error) : fixedError(codeFor(error));
    }
  }

  return {
    async start(input: UnlockStartInput): Promise<UnlockStatus> {
      if (phase === "signing_in" || phase === "unlocking") return current();
      if (
        (input.region !== "us" && input.region !== "eu") ||
        typeof input.email !== "string" ||
        !EMAIL_PATTERN.test(input.email) ||
        typeof input.password !== "string" ||
        input.password.length === 0
      ) {
        return set({
          phase: "idle",
          message: COPY.inputInvalid,
          errorCode: "UNLOCK_INPUT_INVALID",
        });
      }
      generation += 1;
      dropPending();
      dropSession();
      return runSignIn(input, generation);
    },

    async submitSecondFactor(code: string): Promise<UnlockStatus> {
      if (phase !== "second_factor" || !pending) return current();
      const trimmed = code.trim();
      if (trimmed.length === 0) {
        return set({
          phase: "second_factor",
          message: COPY.wrongCode,
          errorCode: null,
          secondFactor: secondFactorKind,
        });
      }
      return resubmit({
        twoFactorToken: trimmed,
        twoFactorProvider: pending.secondFactorProvider ?? 0,
      });
    },

    async submitNewDeviceCode(code: string): Promise<UnlockStatus> {
      if (phase !== "new_device" || !pending) return current();
      const trimmed = code.trim();
      if (trimmed.length === 0) {
        return set({ phase: "new_device", message: COPY.wrongCode, errorCode: null });
      }
      return resubmit({ newDeviceOtp: trimmed });
    },

    lock(): UnlockStatus {
      generation += 1;
      dropSession();
      dropPending();
      return set({
        phase: "locked",
        message: COPY.locked,
        errorCode: null,
        secondFactor: null,
        account: null,
      });
    },

    async sync(): Promise<void> {
      if (!session) throw new UnlockError("VAULT_UNREACHABLE");
      await syncVault(session.region, session.accessToken);
    },

    async findLogins(website, options): Promise<MatchedLogin[]> {
      const active = session;
      const expected = generation;
      if (!active || typeof website !== "string" || website.trim().length === 0) return [];
      const hasScheme = website.includes("://");
      if (!hasScheme && /[\u0000-\u0020\u007f/?#@:\\]/.test(website)) return [];
      const origin = normalizeHttpsOrigin(hasScheme ? website : `https://${website}`);
      if (!origin.ok) return [];
      const matches: MatchedLogin[] = [];
      const ciphers = await syncVault(active.region, active.accessToken);
      if (expected !== generation || session !== active) return [];
      for (const cipher of ciphers) {
        try {
          const fields = await decryptCipherFields(cipher, active.unlock.userKey);
          if (expected !== generation || session !== active) return [];
          const matched = fields.uriRules.some(
            (rule) =>
              matchesBitwardenUri(origin.origin, rule) &&
              (!options?.exactOrigin || isExactOriginMatch(origin.origin, rule.uri)),
          );
          const eligible =
            !options?.fields ||
            options.fields.every(
              (role) => typeof fields[role] === "string" && fields[role]!.length > 0,
            );
          if (matched && eligible) {
            matches.push({
              id:
                typeof (cipher as Record<string, unknown>).id === "string"
                  ? String((cipher as Record<string, unknown>).id)
                  : "",
              name: fields.name,
              username: fields.username,
              hasUsername: typeof fields.username === "string" && fields.username.length > 0,
              hasPassword: typeof fields.password === "string" && fields.password.length > 0,
              hasTotp: typeof fields.totp === "string" && fields.totp.length > 0,
            });
          }
        } catch {
          if (expected !== generation || session !== active) return [];
          // Organization items and items with their own key are refused by the
          // primitives; they are skipped, never guessed at.
        }
      }
      return expected === generation && session === active ? matches : [];
    },

    async sealLoginForReceiver(input): Promise<SealedRecipient> {
      const active = session;
      const expected = generation;
      let plaintext: SecretBytes | undefined;
      try {
        const origin =
          typeof input.website === "string" ? normalizeHttpsOrigin(input.website) : null;
        if (
          phase !== "unlocked" ||
          !active ||
          !origin?.ok ||
          origin.origin !== input.website ||
          typeof input.itemId !== "string" ||
          input.itemId.length === 0 ||
          input.itemId.length > 128 ||
          typeof input.recipientPublicKey !== "string" ||
          !(input.binding instanceof Uint8Array) ||
          input.binding.length === 0 ||
          input.binding.length > 16384 ||
          !Array.isArray(input.fields) ||
          input.fields.length === 0 ||
          input.fields.length > 3 ||
          new Set(input.fields).size !== input.fields.length ||
          input.fields.some(
            (field) => field !== "username" && field !== "password" && field !== "totp",
          )
        )
          throw new UnlockError("RELEASE_REFUSED");
        const frameOrigin = input.frameOrigin;
        const requestedFields: Array<"username" | "password" | "totp"> = [...input.fields];
        const recipientPublicKey = input.recipientPublicKey;
        const binding = input.binding.slice();
        const itemId = input.itemId;
        const ciphers = await syncVault(active.region, active.accessToken);
        ensureCurrent(expected);
        const item = ciphers.find(
          (cipher) =>
            cipher !== null &&
            typeof cipher === "object" &&
            (cipher as Record<string, unknown>).id === itemId,
        );
        if (!item) throw new UnlockError("RELEASE_REFUSED");
        const fields = await decryptCipherFields(item, active.unlock.userKey);
        ensureCurrent(expected);
        if (
          session !== active ||
          (frameOrigin !== undefined &&
            !fields.uriRules.some((rule) => matchesBitwardenUri(frameOrigin, rule))) ||
          !fields.uriRules.some((rule) => matchesBitwardenUri(origin.origin, rule))
        ) {
          throw new UnlockError("RELEASE_REFUSED");
        }
        const selected: Partial<Record<"username" | "password" | "totp", string>> = {};
        for (const field of requestedFields) {
          const value = fields[field];
          if (typeof value !== "string" || value.length === 0)
            throw new UnlockError("RELEASE_REFUSED");
          selected[field] = value;
        }
        const serialized = JSON.stringify(selected);
        if (new TextEncoder().encode(serialized).length > 16000)
          throw new UnlockError("RELEASE_REFUSED");
        plaintext = SecretBytes.fromUtf8(serialized);
        const sealed = await sealRecipient(recipientPublicKey, plaintext, binding);
        ensureCurrent(expected);
        if (session !== active) throw new UnlockError("RELEASE_REFUSED");
        return sealed;
      } catch {
        throw new UnlockError("RELEASE_REFUSED");
      } finally {
        plaintext?.zeroize();
      }
    },

    get status(): UnlockStatus {
      return current();
    },

    subscribe(listener: (status: UnlockStatus) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Re-exported so page code can branch on the primitives' codes without another import. */
export { BitwardenCryptoError };
