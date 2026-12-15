import { describe, expect, test } from "bun:test";

import {
  BITWARDEN_CLIENT_ID,
  BITWARDEN_CLIENT_NAME,
  BITWARDEN_CLIENT_VERSION,
  BITWARDEN_DEVICE_TYPE,
  BITWARDEN_TOKEN_SCOPE,
  BitwardenCryptoError,
  type BitwardenSecondFactorProvider,
  type BitwardenTokenRequestInput,
  buildTokenRequestBody,
  classifyTokenFailure,
  SUPPORTED_SECOND_FACTOR_PROVIDERS,
} from "../../src/bitwarden/index.ts";

const DEVICE_ID = "6f4e1b18-5d0a-4d3e-9c2f-1a2b3c4d5e6f";

function input(overrides: Partial<BitwardenTokenRequestInput> = {}): BitwardenTokenRequestInput {
  return {
    email: "owner@example.invalid",
    loginCredential: "QUJDREVGRw==",
    deviceIdentifier: DEVICE_ID,
    ...overrides,
  };
}

describe("Bitwarden client constants", () => {
  test("defines the owner-approved client identity in exactly one place", () => {
    // Given: the owner-approved decisions on 2026-12-04
    // When: the constants are read
    // Then: they match the official cli client id, our own client name, the pinned version and device type
    expect(BITWARDEN_CLIENT_ID).toBe("cli");
    expect(BITWARDEN_CLIENT_NAME).toBe("grokbot-bitwarden");
    expect(BITWARDEN_CLIENT_VERSION).toBe("0.1.0");
    expect(BITWARDEN_DEVICE_TYPE).toBe(14);
    expect(BITWARDEN_TOKEN_SCOPE).toBe("api offline_access");
    expect(SUPPORTED_SECOND_FACTOR_PROVIDERS).toEqual([0, 1]);
  });
});

describe("token request body builder", () => {
  test("builds the complete form body with the fixed client identity and device fields", () => {
    // Given: the owner has supplied credentials and has not received a challenge.
    // When: the access page prepares the first Bitwarden sign-in request.
    const fields = new URLSearchParams(buildTokenRequestBody(input()));

    // Then: every documented mandatory field is present with the constant values
    expect(fields.get("grant_type")).toBe("password");
    expect(fields.get("username")).toBe("owner@example.invalid");
    expect(fields.get("password")).toBe("QUJDREVGRw==");
    expect(fields.get("scope")).toBe("api offline_access");
    expect(fields.get("client_id")).toBe("cli");
    expect(fields.get("deviceType")).toBe("14");
    expect(fields.get("deviceIdentifier")).toBe(DEVICE_ID);
    expect(fields.get("deviceName")).toBe("grokbot-bitwarden");

    // And: the request never invents a second factor or opts the owner into remembering it.
    for (const key of ["twoFactorToken", "twoFactorProvider", "twoFactorRemember", "newDeviceOtp"])
      expect(fields.has(key)).toBe(false);
  });

  test("encodes special characters in the e-mail and credential for form transmission", () => {
    // Given: an e-mail containing a plus sign and an at sign
    const body = buildTokenRequestBody(input({ email: "owner+tag@example.invalid" }));

    // When: the body is transmitted and re-parsed as form-urlencoded data
    // Then: the values round-trip exactly and the wire encoding is percent-encoded
    const fields = new URLSearchParams(body);
    expect(fields.get("username")).toBe("owner+tag@example.invalid");
    expect(body).toContain("username=owner%2Btag%40example.invalid");
    expect(fields.get("password")).toBe("QUJDREVGRw==");
  });

  test("includes second-factor fields when the owner resubmits after a two-factor challenge", () => {
    // Given: the owner chooses to remember this device.
    // When: they answer an authenticator challenge.
    const fields = new URLSearchParams(
      buildTokenRequestBody(
        input({ secondFactorToken: "123456", secondFactorProvider: 0, secondFactorRemember: true }),
      ),
    );

    // Then: the code, provider number and remember flag are present in their wire form
    expect(fields.get("twoFactorToken")).toBe("123456");
    expect(fields.get("twoFactorProvider")).toBe("0");
    expect(fields.get("twoFactorRemember")).toBe("1");
    expect(fields.has("newDeviceOtp")).toBe(false);
  });

  test("emits twoFactorRemember as 0 when the owner does not want to be remembered", () => {
    // Given: the owner declines to remember this device.
    // When: they answer an email challenge.
    const fields = new URLSearchParams(
      buildTokenRequestBody(
        input({
          secondFactorToken: "654321",
          secondFactorProvider: 1,
          secondFactorRemember: false,
        }),
      ),
    );

    // Then: Bitwarden receives the email code with an explicit refusal to remember it.
    expect(fields.get("twoFactorProvider")).toBe("1");
    expect(fields.get("twoFactorToken")).toBe("654321");
    expect(fields.get("twoFactorRemember")).toBe("0");
  });

  test("includes the new-device OTP when the owner resubmits after new-device verification", () => {
    // Given: Bitwarden asks only for new-device verification.
    // When: the owner enters the emailed code.
    const fields = new URLSearchParams(buildTokenRequestBody(input({ newDeviceOtp: "987654" })));

    // Then: the code is never reused as a second factor.
    expect(fields.has("twoFactorToken")).toBe(false);
    expect(fields.has("twoFactorProvider")).toBe(false);
    expect(fields.get("newDeviceOtp")).toBe("987654");
  });

  test("refuses malformed input with fixed codes and never echoes the credential", () => {
    // Given: inputs with a bad e-mail, bad credential, bad device identifier, or unpaired second-factor fields
    const bad: BitwardenTokenRequestInput[] = [
      input({ email: "not-an-email" }),
      input({ loginCredential: "not base64!" }),
      input({ loginCredential: "" }),
      input({ deviceIdentifier: "not-a-uuid" }),
      input({ secondFactorToken: "123456" }),
      input({ secondFactorProvider: 1 }),
      input({ newDeviceOtp: "" }),
      input({ deviceName: "" }),
      input({ deviceName: "   " }),
      input({ deviceName: "x".repeat(201) }),
    ];

    // When: each body is built
    // Then: the fixed invalid-request code is thrown without the offending value in the message
    for (const value of bad) {
      try {
        buildTokenRequestBody(value);
        throw new Error("expected refusal");
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe("TOKEN_REQUEST_INVALID");
        expect(error).toBeInstanceOf(BitwardenCryptoError);
        if (value.loginCredential.length > 0) {
          expect((error as Error).message).not.toContain(value.loginCredential);
        }
      }
    }
  });

  test("refuses unsupported second-factor providers with a fixed code", () => {
    // Given: a resubmission naming the Duo provider, which we do not support
    const attempt = {
      secondFactorToken: "123456",
      secondFactorProvider: 2 as unknown as BitwardenSecondFactorProvider,
    } as Partial<BitwardenTokenRequestInput>;

    // When: the body is built
    // Then: the fixed unsupported-provider code is thrown
    try {
      buildTokenRequestBody(input(attempt));
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("SECOND_FACTOR_UNSUPPORTED");
    }
  });
});

describe("token failure classification", () => {
  test("classifies a second-factor challenge and reports the supported providers", () => {
    // Given: the documented HTTP 400 shape with an authenticator and e-mail challenge
    const body = {
      TwoFactorProviders: [{ Type: 0 }, { Type: 1 }],
      TwoFactorProviders2: { "0": {}, "1": { Email: "o@x.invalid" } },
    };

    // When: the failure is classified
    const failure = classifyTokenFailure(400, body);

    // Then: the kind is second-factor and both supported providers are reported
    expect(failure).toEqual({
      kind: "second_factor_required",
      providers: [0, 1],
      unsupportedProviders: [],
    });
  });

  test("splits a mixed challenge into supported and unsupported providers", () => {
    // Given: a challenge that also offers Duo and YubiKey
    const body = { TwoFactorProviders2: { "1": {}, "2": {}, "3": {} } };

    // When: the failure is classified
    const failure = classifyTokenFailure(400, body);

    // Then: only the e-mail provider is supported and the rest are listed as unsupported
    expect(failure).toEqual({
      kind: "second_factor_required",
      providers: [1],
      unsupportedProviders: [2, 3],
    });
  });

  test("refuses a challenge that offers no supported provider with a fixed code", () => {
    // Given: an account whose only second factor is WebAuthn
    const body = { TwoFactorProviders2: { "7": {} } };

    // When: the failure is classified
    // Then: the fixed unsupported-provider code is thrown
    try {
      classifyTokenFailure(400, body);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("SECOND_FACTOR_UNSUPPORTED");
    }
  });

  test("falls back to the provider array when the detailed challenge object is absent", () => {
    // Given: a response carrying only the provider type array
    const body = { TwoFactorProviders: [{ Type: 0 }] };

    // When: the failure is classified
    const failure = classifyTokenFailure(400, body);

    // Then: the authenticator provider is reported as supported
    expect(failure).toEqual({
      kind: "second_factor_required",
      providers: [0],
      unsupportedProviders: [],
    });
  });

  test("classifies new-device verification from the documented error message", () => {
    // Given: the exact server message and its Vaultwarden error_description variant
    const bodies = [
      { ErrorModel: { Message: "new device verification required", Object: "error" } },
      { error: "invalid_grant", error_description: "new device verification required" },
    ];

    // When: each failure is classified
    // Then: both are the new-device-verification kind
    for (const body of bodies) {
      expect(classifyTokenFailure(400, body)).toEqual({ kind: "new_device_verification_required" });
    }
  });

  test("classifies SSO-only accounts", () => {
    // Given: a response naming an SSO organization
    const body = { SsoOrganizationIdentifier: "acme-org", ErrorModel: { Message: "SSO required" } };

    // When: the failure is classified
    // Then: the kind is sso_required
    expect(classifyTokenFailure(400, body)).toEqual({ kind: "sso_required" });
  });

  test("classifies invalid credentials for both the official and Vaultwarden wire shapes", () => {
    // Given: the official message text and the Vaultwarden error_description token
    const bodies = [
      {
        error: "invalid_grant",
        error_description: "invalid_username_or_password",
        ErrorModel: { Message: "Username or password is incorrect. Try again." },
      },
      { error: "invalid_grant", error_description: "invalid_username_or_password" },
    ];

    // When: each failure is classified
    // Then: both are the invalid-credentials kind
    for (const body of bodies) {
      expect(classifyTokenFailure(400, body)).toEqual({ kind: "invalid_credentials" });
    }
  });

  test("classifies anything else as other and keeps the status code", () => {
    // Given: a server-side failure and an unknown 400 shape
    const failures = [
      classifyTokenFailure(500, { error: "server_error" }),
      classifyTokenFailure(400, { error: "unknown_shape" }),
    ];

    // When: the kinds are inspected
    // Then: both are the other kind with their HTTP status preserved
    expect(failures[0]).toEqual({ kind: "other", status: 500 });
    expect(failures[1]).toEqual({ kind: "other", status: 400 });
  });

  test("second factor wins over a concurrent new-device message, matching official client order", () => {
    // Given: a response carrying both a challenge object and the new-device message
    const body = {
      TwoFactorProviders2: { "0": {} },
      ErrorModel: { Message: "new device verification required" },
    };

    // When: the failure is classified
    // Then: the second-factor challenge is reported
    expect(classifyTokenFailure(400, body)).toEqual({
      kind: "second_factor_required",
      providers: [0],
      unsupportedProviders: [],
    });
  });
});
