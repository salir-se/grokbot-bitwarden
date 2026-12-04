/**
 * Token request construction and token failure classification for the
 * Bitwarden identity endpoint.
 *
 * The client identity constants (client id, client name, version, device type,
 * scope) are defined here in exactly one place: this client identifies itself
 * to Bitwarden with the official `cli` client id and its own client name, per
 * the owner-approved decisions of 2026-12-04. Second factors are limited to
 * provider 0 (authenticator app) and provider 1 (e-mail); every other provider
 * is refused with a fixed code.
 *
 * This module is pure: no imports besides the module's own error type, no I/O,
 * no DOM, no host-runtime APIs.
 */

import { BitwardenCryptoError } from "./errors.ts";

/** The official client id this client uses; there is no third-party web id. */
export const BITWARDEN_CLIENT_ID = "cli";

/** This project's own client name, sent in diagnostics-facing fields. */
export const BITWARDEN_CLIENT_NAME = "grokbot-bitwarden";

/** This client's protocol version, sent as the client version. */
export const BITWARDEN_CLIENT_VERSION = "0.1.0";

/** The device type integer matching the official cli client. */
export const BITWARDEN_DEVICE_TYPE = 14;

/** The token scope needed for vault sync plus a refresh token. */
export const BITWARDEN_TOKEN_SCOPE = "api offline_access";

/** Supported two-step-login providers: 0 = authenticator app, 1 = e-mail. */
export const SUPPORTED_SECOND_FACTOR_PROVIDERS = [0, 1] as const;

export type BitwardenSecondFactorProvider = 0 | 1;

/** Input for the identity token request (`POST {identity}/connect/token`). */
export interface BitwardenTokenRequestInput {
  /** The account e-mail (not normalized here; sent as typed by the owner). */
  readonly email: string;
  /** The base64 login credential; itself a bearer credential, never logged. */
  readonly loginCredential: string;
  /** Stable per-browser UUID. */
  readonly deviceIdentifier: string;
  /** Human-readable device name; defaults to BITWARDEN_CLIENT_NAME. */
  readonly deviceName?: string;
  /** Second-factor code when resubmitting after a two-factor challenge. */
  readonly secondFactorToken?: string;
  /** Second-factor provider id; only 0 (authenticator) and 1 (e-mail). */
  readonly secondFactorProvider?: BitwardenSecondFactorProvider;
  /** Remember-me flag for the second-factor session. */
  readonly secondFactorRemember?: boolean;
  /** One-time code when resubmitting after new-device verification. */
  readonly newDeviceOtp?: string;
}

const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]{1,255}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const MAX_DEVICE_NAME_LENGTH = 200;

function isSupportedSecondFactorProvider(value: number): value is BitwardenSecondFactorProvider {
  return value === 0 || value === 1;
}

/** Builds the complete `application/x-www-form-urlencoded` token request body. */
export function buildTokenRequestBody(input: BitwardenTokenRequestInput): string {
  if (typeof input.email !== "string" || !EMAIL_PATTERN.test(input.email)) {
    throw new BitwardenCryptoError("TOKEN_REQUEST_INVALID");
  }
  if (typeof input.loginCredential !== "string" || !BASE64_PATTERN.test(input.loginCredential)) {
    throw new BitwardenCryptoError("TOKEN_REQUEST_INVALID");
  }
  if (typeof input.deviceIdentifier !== "string" || !UUID_PATTERN.test(input.deviceIdentifier)) {
    throw new BitwardenCryptoError("TOKEN_REQUEST_INVALID");
  }
  const deviceName =
    input.deviceName === undefined ? BITWARDEN_CLIENT_NAME : input.deviceName.trim();
  if (deviceName.length === 0 || deviceName.length > MAX_DEVICE_NAME_LENGTH) {
    throw new BitwardenCryptoError("TOKEN_REQUEST_INVALID");
  }
  if ((input.secondFactorToken === undefined) !== (input.secondFactorProvider === undefined)) {
    throw new BitwardenCryptoError("TOKEN_REQUEST_INVALID");
  }
  if (input.newDeviceOtp !== undefined && input.newDeviceOtp.length === 0) {
    throw new BitwardenCryptoError("TOKEN_REQUEST_INVALID");
  }
  if (
    input.secondFactorProvider !== undefined &&
    !isSupportedSecondFactorProvider(input.secondFactorProvider)
  ) {
    throw new BitwardenCryptoError("SECOND_FACTOR_UNSUPPORTED");
  }

  const fields = new URLSearchParams();
  fields.set("grant_type", "password");
  fields.set("username", input.email);
  fields.set("password", input.loginCredential);
  fields.set("scope", BITWARDEN_TOKEN_SCOPE);
  fields.set("client_id", BITWARDEN_CLIENT_ID);
  fields.set("deviceType", String(BITWARDEN_DEVICE_TYPE));
  fields.set("deviceIdentifier", input.deviceIdentifier);
  fields.set("deviceName", deviceName);
  if (input.secondFactorToken !== undefined && input.secondFactorProvider !== undefined) {
    fields.set("twoFactorToken", input.secondFactorToken);
    fields.set("twoFactorProvider", String(input.secondFactorProvider));
    fields.set("twoFactorRemember", input.secondFactorRemember ? "1" : "0");
  }
  if (input.newDeviceOtp !== undefined) {
    fields.set("newDeviceOtp", input.newDeviceOtp);
  }
  return fields.toString();
}

/** One classified token failure, ready for page-level flow decisions. */
export type BitwardenTokenFailure =
  | {
      readonly kind: "second_factor_required";
      /** Offered providers this client supports (subset of 0 and 1), ascending. */
      readonly providers: readonly BitwardenSecondFactorProvider[];
      /** Offered providers this client refuses, ascending. */
      readonly unsupportedProviders: readonly number[];
    }
  | { readonly kind: "new_device_verification_required" }
  | { readonly kind: "sso_required" }
  | { readonly kind: "invalid_credentials" }
  | { readonly kind: "other"; readonly status: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function offeredProviderIds(record: Record<string, unknown>): number[] {
  const challenge = record.TwoFactorProviders2;
  if (isRecord(challenge)) {
    return Object.keys(challenge)
      .map((key) => Number(key))
      .filter((value) => Number.isSafeInteger(value) && value >= 0);
  }
  const array = record.TwoFactorProviders;
  if (Array.isArray(array)) {
    return array
      .filter(isRecord)
      .map((entry) => entry.Type)
      .filter((value): value is number => Number.isSafeInteger(value) && (value as number) >= 0);
  }
  return [];
}

/**
 * Classifies a failed token response body into the flows the page must handle,
 * in the same precedence order as the official clients: second factor, then
 * new-device verification, then SSO, then invalid credentials, then other.
 * A challenge that offers no supported provider is refused with a fixed code.
 */
export function classifyTokenFailure(status: number, body: unknown): BitwardenTokenFailure {
  const record = isRecord(body) ? body : {};

  const offered = offeredProviderIds(record);
  if (offered.length > 0) {
    const providers = SUPPORTED_SECOND_FACTOR_PROVIDERS.filter((provider) =>
      offered.includes(provider),
    );
    const unsupportedProviders = offered
      .filter((provider) => !isSupportedSecondFactorProvider(provider))
      .sort((first, second) => first - second);
    if (providers.length === 0) {
      throw new BitwardenCryptoError("SECOND_FACTOR_UNSUPPORTED");
    }
    return { kind: "second_factor_required", providers, unsupportedProviders };
  }

  const errorModel = isRecord(record.ErrorModel) ? record.ErrorModel : {};
  const message =
    typeof errorModel.Message === "string"
      ? errorModel.Message
      : typeof record.error_description === "string"
        ? record.error_description
        : "";

  if (message.trim().toLowerCase() === "new device verification required") {
    return { kind: "new_device_verification_required" };
  }
  if (
    typeof record.SsoOrganizationIdentifier === "string" &&
    record.SsoOrganizationIdentifier.length > 0
  ) {
    return { kind: "sso_required" };
  }
  const invalidCredentials =
    typeof record.error_description === "string" &&
    record.error_description === "invalid_username_or_password";
  if (invalidCredentials || /username or password is incorrect/i.test(message)) {
    return { kind: "invalid_credentials" };
  }
  const normalizedStatus =
    typeof status === "number" && Number.isSafeInteger(status) && status >= 0 ? status : 0;
  return { kind: "other", status: normalizedStatus };
}
