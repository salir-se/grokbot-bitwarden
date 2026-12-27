import { describe, expect, test } from "bun:test";

import {
  isBitwardenProviderEnabled,
  parseRuntimeConfig,
  parseStrictBooleanFlag,
  validatePresenceConfiguration,
} from "../src/config.ts";

describe("runtime config & feature flag validation (@salir/gbb-common/config)", () => {
  test("defaults CREDENTIAL_PROVIDER_BITWARDEN_ENABLED to false in local and production profiles", () => {
    // Given: empty environment variables representing default deployment state
    // When: parsing local and production configurations without enabling the flag
    const localCfg = parseRuntimeConfig({});
    const prodCfg = parseRuntimeConfig({
      APP_ENV: "production",
      CONFIG_PROFILE: "production",
      GROKBOT_ENV: "production",
    });

    // Then: both resolve with credential_provider_bitwarden strictly disabled
    expect(localCfg.ok).toBe(true);
    expect(prodCfg.ok).toBe(true);
    if (localCfg.ok && prodCfg.ok) {
      expect(localCfg.value.featureFlags.credential_provider_bitwarden).toBe(false);
      expect(prodCfg.value.featureFlags.credential_provider_bitwarden).toBe(false);
      expect(isBitwardenProviderEnabled(localCfg.value)).toBe(false);
      expect(isBitwardenProviderEnabled(prodCfg.value)).toBe(false);
    }
  });

  test("rejects enabling credential_provider_bitwarden in production until Track 1 Gates A-C are attested", () => {
    // Given: a production environment requesting CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=true
    const prodEnv = {
      APP_ENV: "production",
      CONFIG_PROFILE: "production",
      GROKBOT_ENV: "production",
      CREDENTIAL_PROVIDER_BITWARDEN_ENABLED: "true",
    };

    // When: parsing without full Gate A-C attestation and then with partial attestation
    const unattested = parseRuntimeConfig(prodEnv);
    const partial = parseRuntimeConfig(prodEnv, {
      track1Gates: {
        gate_a_platform_baseline: true,
        gate_b_security_interop: true,
        gate_c_data_recovery: false,
      },
    });
    const attested = parseRuntimeConfig(prodEnv, {
      track1Gates: {
        gate_a_platform_baseline: true,
        gate_b_security_interop: true,
        gate_c_data_recovery: true,
      },
    });

    // Then: production activation fails closed unless all three Gates A-C are explicitly attested
    expect(unattested).toEqual({
      ok: false,
      code: "TRACK1_GATES_UNATTESTED",
      message:
        "CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=true is blocked in production until Track 1 Gates A-C (#166, #167, external production KMS, NV-01..04) are attested",
    });
    expect(partial.ok).toBe(false);
    if (!partial.ok) {
      expect(partial.code).toBe("TRACK1_GATES_UNATTESTED");
    }
    expect(attested.ok).toBe(true);
    if (attested.ok) {
      expect(isBitwardenProviderEnabled(attested.value)).toBe(true);
    }
  });

  test("a local operator can enable the sample provider without exposing the Axiom token", () => {
    // Given: a local sample configuration with the flag enabled and an Axiom API token present
    const secretToken = "xaat-local-sample-secret-token";

    // When: the operator loads the runtime configuration for inspection.
    const result = parseRuntimeConfig({
      APP_ENV: "local",
      CONFIG_PROFILE: "local",
      CREDENTIAL_PROVIDER_BITWARDEN_ENABLED: "true",
      AXIOM_API_TOKEN: secretToken,
      AXIOM_DATASET: "grokbot-bitwarden-dev",
    });

    // Then: sample activation is permitted locally and the token value is never returned
    expect(JSON.stringify(result)).not.toContain(secretToken);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(isBitwardenProviderEnabled(result.value)).toBe(true);
      expect(result.value.hasAxiomToken).toBe(true);
      expect(result.value.axiomDataset).toBe("grokbot-bitwarden-dev");
    }
  });

  test("rejects non-strict boolean strings, invalid env enums, and implicit local->production targeting", () => {
    // Given: malformed boolean flags, invalid environment strings, and mismatched local/production profile
    // When: parsing each invalid configuration
    const badBool = parseStrictBooleanFlag("1", "CREDENTIAL_PROVIDER_BITWARDEN_ENABLED", false);
    const badAppEnv = parseRuntimeConfig({ APP_ENV: "qa" });
    const badProfile = parseRuntimeConfig({ CONFIG_PROFILE: "sandbox" });
    const badGrokbotEnv = parseRuntimeConfig({ GROKBOT_ENV: "prod" });
    const implicitProd = parseRuntimeConfig({
      APP_ENV: "local",
      CONFIG_PROFILE: "production",
    });

    // Then: every malformed or unsafe configuration fails closed with INVALID_CONFIG
    expect(badBool.ok).toBe(false);
    expect(badAppEnv.ok).toBe(false);
    expect(badProfile.ok).toBe(false);
    expect(badGrokbotEnv.ok).toBe(false);
    expect(implicitProd.ok).toBe(false);
    if (!implicitProd.ok) {
      expect(implicitProd.code).toBe("INVALID_CONFIG");
    }
  });

  test("validates PRESENCE_AUDIENCE and PRESENCE_CONTROLLERS pairing and rejects private keys", () => {
    // Given: valid paired presence config vs unpaired or private_key-bearing controller roots
    const validControllers = JSON.stringify({
      controllerA: {
        public_key: "11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=",
        cert_sha256: "a".repeat(64),
        users: ["tenantA:owner"],
      },
    });
    const invalidWithPrivateKey = JSON.stringify({
      controllerA: {
        public_key: "11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=",
        cert_sha256: "a".repeat(64),
        users: ["tenantA:owner"],
        private_key: "forbidden",
      },
    });

    // When: validating presence configurations
    const valid = validatePresenceConfiguration("https://relay.example.test", validControllers);
    const unpaired = validatePresenceConfiguration("https://relay.example.test", "{}");
    const httpAudience = validatePresenceConfiguration(
      "http://relay.example.test",
      validControllers,
    );
    const privateKey = validatePresenceConfiguration(
      "https://relay.example.test",
      invalidWithPrivateKey,
    );

    // Then: only canonical HTTPS origin paired with strict controller roots succeeds
    expect(valid).toEqual({
      ok: true,
      value: { audience: "https://relay.example.test", controllersCount: 1 },
    });
    expect(unpaired.ok).toBe(false);
    expect(httpAudience.ok).toBe(false);
    expect(privateKey.ok).toBe(false);
    expect(validatePresenceConfiguration("https://relay.example.test", "{not-json").ok).toBe(false);
    expect(validatePresenceConfiguration("https://relay.example.test", "[]").ok).toBe(false);
    expect(
      validatePresenceConfiguration(
        "https://relay.example.test",
        JSON.stringify({
          "bad name!": { public_key: "x", cert_sha256: "a".repeat(64), users: ["u"] },
        }),
      ).ok,
    ).toBe(false);
    expect(
      validatePresenceConfiguration(
        "https://relay.example.test",
        JSON.stringify({ c1: { public_key: "x", cert_sha256: "bad", users: ["u"] } }),
      ).ok,
    ).toBe(false);
    expect(
      validatePresenceConfiguration(
        "https://relay.example.test",
        JSON.stringify({ c1: { public_key: "x", cert_sha256: "a".repeat(64), users: [""] } }),
      ).ok,
    ).toBe(false);
    expect(parseRuntimeConfig({ AXIOM_DATASET: "bad/dataset!" }).ok).toBe(false);
  });
});

test("CLI source configuration defaults off and accepts only strict booleans", () => {
  // Given: deployment configuration for an independently gated CLI source.
  // When: the operator leaves it unset, explicitly enables it, or supplies malformed text.
  const off = parseRuntimeConfig({});
  const on = parseRuntimeConfig({ LOCAL_CLI_SOURCE_ENABLED: "true" });
  // Then: only explicit true enables it and malformed configuration refuses.
  expect(off.ok && off.value.featureFlags.local_cli_source).toBe(false);
  expect(on.ok && on.value.featureFlags.local_cli_source).toBe(true);
  expect(parseRuntimeConfig({ LOCAL_CLI_SOURCE_ENABLED: "yes" }).ok).toBe(false);
});

test("mobile pairing v2 requires an explicit operator opt-in", () => {
  // Given: an operator configures the access page independently of credential release.
  // When: the switch is omitted, enabled or malformed.
  const initial = parseRuntimeConfig({});
  const enabled = parseRuntimeConfig({ PAIRING_PAGE_V2_ENABLED: "true" });

  // Then: only explicit opt-in selects v2.
  expect(initial.ok && initial.value.featureFlags.pairing_page_v2).toBe(false);
  expect(enabled.ok && enabled.value.featureFlags.pairing_page_v2).toBe(true);
  expect(parseRuntimeConfig({ PAIRING_PAGE_V2_ENABLED: "yes" }).ok).toBe(false);
});

test("hosted site approvals require an explicit boolean", () => {
  // Given: an operator configures per-site access.
  // When: the flag is omitted, explicitly enabled or misspelled.
  const off = parseRuntimeConfig({});
  const on = parseRuntimeConfig({ HOSTED_SITE_APPROVALS_ENABLED: "true" });
  // Then: it defaults off and rejects malformed configuration.
  expect(off.ok && off.value.featureFlags.hosted_site_approvals).toBe(false);
  expect(on.ok && on.value.featureFlags.hosted_site_approvals).toBe(true);
  expect(parseRuntimeConfig({ HOSTED_SITE_APPROVALS_ENABLED: "yes" }).ok).toBe(false);
});
