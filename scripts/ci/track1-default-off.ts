/**
 * Release gate: Track 1 (native Bitwarden credential provider) must ship switched off.
 *
 * Checks that the documented default is `false`, that the runtime defaults keep the provider
 * off and unattested, that a production profile cannot switch it on without Gates A-C
 * attestation, and that the provider helper agrees.
 *
 * Usage: bun scripts/ci/track1-default-off.ts
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  isBitwardenProviderEnabled,
  parseRuntimeConfig,
} from "../../packages/common/src/config.ts";

export const FEATURE_FLAGS_FILE = ".env.example.d/20-feature-flags.env";

/** Returns one plain-language message per broken guarantee; empty means the gate passes. */
export function track1DefaultOffViolations(featureFlagsDocument: string): string[] {
  const violations: string[] = [];

  if (!/^CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=false$/m.test(featureFlagsDocument))
    violations.push(
      `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED must default to false in ${FEATURE_FLAGS_FILE}`,
    );

  const defaults = parseRuntimeConfig({});
  if (
    !defaults.ok ||
    defaults.value.featureFlags.credential_provider_bitwarden !== false ||
    defaults.value.track1GatesAttested !== false
  )
    violations.push(
      "Default runtime config must keep credential_provider_bitwarden=false and track1GatesAttested=false",
    );
  else if (isBitwardenProviderEnabled(defaults.value))
    violations.push("isBitwardenProviderEnabled must be false by default");

  const production = parseRuntimeConfig({
    APP_ENV: "production",
    CONFIG_PROFILE: "production",
    GROKBOT_ENV: "production",
    CREDENTIAL_PROVIDER_BITWARDEN_ENABLED: "true",
  });
  if (production.ok || production.code !== "TRACK1_GATES_UNATTESTED")
    violations.push(
      "Track 1 Gates A-C (#166, #167, external KMS, NV-01..04) must block production activation without attestation",
    );

  return violations;
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, "../..");
  const violations = track1DefaultOffViolations(
    readFileSync(join(root, FEATURE_FLAGS_FILE), "utf8"),
  );
  for (const violation of violations) console.error(`::error title=Track 1 gate::${violation}`);
  if (violations.length) process.exit(1);
  console.log("Track 1 default-off and Gates A-C attestation check: PASS");
}
