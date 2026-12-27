/**
 * Zero-dependency strict runtime configuration & feature-flag validator
 * (environment-configuration.md, FR-1, SEC-2, Gates A-C).
 *
 * Intentionally avoids third-party schema dependencies (arktype is absent from bun.lock)
 * and is never imported by packages/common/src/browser.ts.
 */

export const APP_ENVS = ["local", "staging", "preview", "production", "ci"] as const;
export type AppEnv = (typeof APP_ENVS)[number];

export const CONFIG_PROFILES = ["local", "staging", "preview", "production"] as const;
export type ConfigProfile = (typeof CONFIG_PROFILES)[number];

export const GROKBOT_ENVS = ["development", "staging", "production"] as const;
export type GrokbotEnv = (typeof GROKBOT_ENVS)[number];

export const TRACK1_ACTIVATION_GATES = [
  "gate_a_platform_baseline",
  "gate_b_security_interop",
  "gate_c_data_recovery",
] as const;

export type Track1ActivationGate = (typeof TRACK1_ACTIVATION_GATES)[number];

export interface Track1GateAttestation {
  readonly gate_a_platform_baseline: boolean;
  readonly gate_b_security_interop: boolean;
  readonly gate_c_data_recovery: boolean;
}

export interface FeatureFlagsConfig {
  readonly hosted_site_approvals: boolean;
  readonly pairing_page_v2: boolean;
  readonly local_cli_source: boolean;
  readonly credential_provider_bitwarden: boolean;
}

export interface RuntimeConfig {
  readonly appEnv: AppEnv;
  readonly configProfile: ConfigProfile;
  readonly grokbotEnv: GrokbotEnv;
  readonly featureFlags: FeatureFlagsConfig;
  readonly axiomDataset: string;
  readonly hasAxiomToken: boolean;
  readonly presenceAudience: string;
  readonly presenceControllersCount: number;
  readonly track1GatesAttested: boolean;
}

export type ConfigValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly code: "INVALID_CONFIG" | "TRACK1_GATES_UNATTESTED";
      readonly message: string;
    };

export interface ParseRuntimeConfigOptions {
  readonly track1Gates?: Partial<Track1GateAttestation>;
  readonly allowProductionTargetFromLocal?: boolean;
}

const APP_ENV_SET: ReadonlySet<string> = new Set(APP_ENVS);
const CONFIG_PROFILE_SET: ReadonlySet<string> = new Set(CONFIG_PROFILES);
const GROKBOT_ENV_SET: ReadonlySet<string> = new Set(GROKBOT_ENVS);
const AXIOM_DATASET_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const CONTROLLER_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;

function configError(
  code: "INVALID_CONFIG" | "TRACK1_GATES_UNATTESTED",
  message: string,
): ConfigValidationResult<never> {
  return { ok: false, code, message };
}

export function areAllTrack1GatesAttested(gates?: Partial<Track1GateAttestation>): boolean {
  if (!gates) {
    return false;
  }
  return (
    gates.gate_a_platform_baseline === true &&
    gates.gate_b_security_interop === true &&
    gates.gate_c_data_recovery === true
  );
}

export function parseStrictBooleanFlag(
  rawValue: string | undefined,
  variableName: string,
  defaultValue: boolean,
): ConfigValidationResult<boolean> {
  if (rawValue === undefined || rawValue === "") {
    return { ok: true, value: defaultValue };
  }
  if (rawValue === "true") {
    return { ok: true, value: true };
  }
  if (rawValue === "false") {
    return { ok: true, value: false };
  }
  return configError(
    "INVALID_CONFIG",
    `${variableName} must be strictly "true" or "false" when set`,
  );
}

function isCanonicalHttpsOrigin(origin: string): boolean {
  if (!origin.startsWith("https://")) {
    return false;
  }
  try {
    const parsed = new URL(origin);
    if (
      parsed.protocol !== "https:" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      !parsed.hostname
    ) {
      return false;
    }
    const normalized = `https://${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`;
    return origin === normalized;
  } catch {
    return false;
  }
}

export function validatePresenceConfiguration(
  audienceRaw: string | undefined,
  controllersRaw: string | undefined,
): ConfigValidationResult<{ readonly audience: string; readonly controllersCount: number }> {
  const audience = audienceRaw ?? "";
  const controllersText =
    controllersRaw === undefined || controllersRaw === "" ? "{}" : controllersRaw;

  let parsedControllers: unknown;
  try {
    parsedControllers = JSON.parse(controllersText);
  } catch {
    return configError("INVALID_CONFIG", "PRESENCE_CONTROLLERS must be valid JSON");
  }

  if (
    typeof parsedControllers !== "object" ||
    parsedControllers === null ||
    Array.isArray(parsedControllers)
  ) {
    return configError("INVALID_CONFIG", "PRESENCE_CONTROLLERS must be a JSON object");
  }

  const entries = Object.entries(parsedControllers as Record<string, unknown>);
  if (audience.length > 0 && !isCanonicalHttpsOrigin(audience)) {
    return configError(
      "INVALID_CONFIG",
      "PRESENCE_AUDIENCE must be empty or a canonical https:// origin without path/query",
    );
  }

  if (Boolean(audience) !== entries.length > 0) {
    return configError(
      "INVALID_CONFIG",
      "PRESENCE_AUDIENCE and PRESENCE_CONTROLLERS must both be configured together or both empty",
    );
  }

  for (const [name, root] of entries) {
    if (!CONTROLLER_NAME_RE.test(name)) {
      return configError("INVALID_CONFIG", `Invalid presence controller name: ${name}`);
    }
    if (typeof root !== "object" || root === null || Array.isArray(root)) {
      return configError("INVALID_CONFIG", `Presence controller ${name} must be an object`);
    }
    const record = root as Record<string, unknown>;
    const keys = Object.keys(record);
    if (
      keys.length !== 3 ||
      !Object.hasOwn(record, "public_key") ||
      !Object.hasOwn(record, "cert_sha256") ||
      !Object.hasOwn(record, "users")
    ) {
      return configError(
        "INVALID_CONFIG",
        `Presence controller ${name} must define only public_key, cert_sha256, and users`,
      );
    }
    if (typeof record.public_key !== "string" || record.public_key.length === 0) {
      return configError("INVALID_CONFIG", `Presence controller ${name} requires public_key`);
    }
    if (typeof record.cert_sha256 !== "string" || !HEX64_RE.test(record.cert_sha256)) {
      return configError(
        "INVALID_CONFIG",
        `Presence controller ${name} cert_sha256 must be 64 lowercase hex characters`,
      );
    }
    if (
      !Array.isArray(record.users) ||
      !record.users.every((u) => typeof u === "string" && u.length > 0 && u.length <= 256)
    ) {
      return configError(
        "INVALID_CONFIG",
        `Presence controller ${name} users must be an array of non-empty strings`,
      );
    }
  }

  return { ok: true, value: { audience, controllersCount: entries.length } };
}

/**
 * Parses and validates runtime configuration from environment variables.
 *
 * Enforces:
 * - `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED` defaults strictly to `false` (FR-1).
 * - Local runtime (`APP_ENV=local`) cannot silently target `CONFIG_PROFILE=production`.
 * - Enabling `credential_provider_bitwarden` in production fails closed unless all Track 1
 *   Activation Gates A-C (`#166`, `#167`, external production KMS, `NV-01..04`) are attested.
 * - Secret values (`AXIOM_API_TOKEN`, `CLOUDFLARE_API_TOKEN`) are never echoed in the returned config.
 */
export function parseRuntimeConfig(
  env: Readonly<Record<string, string | undefined>>,
  options: ParseRuntimeConfigOptions = {},
): ConfigValidationResult<RuntimeConfig> {
  const rawAppEnv = env.APP_ENV === undefined || env.APP_ENV === "" ? "local" : env.APP_ENV;
  if (!APP_ENV_SET.has(rawAppEnv)) {
    return configError("INVALID_CONFIG", `Invalid APP_ENV: ${rawAppEnv}`);
  }
  const appEnv = rawAppEnv as AppEnv;

  const rawConfigProfile =
    env.CONFIG_PROFILE === undefined || env.CONFIG_PROFILE === "" ? "local" : env.CONFIG_PROFILE;
  if (!CONFIG_PROFILE_SET.has(rawConfigProfile)) {
    return configError("INVALID_CONFIG", `Invalid CONFIG_PROFILE: ${rawConfigProfile}`);
  }
  const configProfile = rawConfigProfile as ConfigProfile;

  const rawGrokbotEnv =
    env.GROKBOT_ENV === undefined || env.GROKBOT_ENV === "" ? "development" : env.GROKBOT_ENV;
  if (!GROKBOT_ENV_SET.has(rawGrokbotEnv)) {
    return configError("INVALID_CONFIG", `Invalid GROKBOT_ENV: ${rawGrokbotEnv}`);
  }
  const grokbotEnv = rawGrokbotEnv as GrokbotEnv;

  if (
    appEnv === "local" &&
    configProfile === "production" &&
    options.allowProductionTargetFromLocal !== true
  ) {
    return configError(
      "INVALID_CONFIG",
      "APP_ENV=local cannot target CONFIG_PROFILE=production without explicit override",
    );
  }

  const flagResult = parseStrictBooleanFlag(
    env.CREDENTIAL_PROVIDER_BITWARDEN_ENABLED,
    "CREDENTIAL_PROVIDER_BITWARDEN_ENABLED",
    false,
  );
  if (!flagResult.ok) {
    return flagResult;
  }

  const cliFlag = parseStrictBooleanFlag(
    env.LOCAL_CLI_SOURCE_ENABLED,
    "LOCAL_CLI_SOURCE_ENABLED",
    false,
  );
  if (!cliFlag.ok) return cliFlag;
  const mobile = parseStrictBooleanFlag(
    env.PAIRING_PAGE_V2_ENABLED,
    "PAIRING_PAGE_V2_ENABLED",
    false,
  );
  if (!mobile.ok) return mobile;
  const sites = parseStrictBooleanFlag(
    env.HOSTED_SITE_APPROVALS_ENABLED,
    "HOSTED_SITE_APPROVALS_ENABLED",
    false,
  );
  if (!sites.ok) return sites;
  const track1GatesAttested = areAllTrack1GatesAttested(options.track1Gates);
  const isProductionContext =
    appEnv === "production" || configProfile === "production" || grokbotEnv === "production";

  if (flagResult.value && isProductionContext && !track1GatesAttested) {
    return configError(
      "TRACK1_GATES_UNATTESTED",
      "CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=true is blocked in production until Track 1 Gates A-C (#166, #167, external production KMS, NV-01..04) are attested",
    );
  }

  const axiomDataset =
    env.AXIOM_DATASET === undefined || env.AXIOM_DATASET === ""
      ? "grokbot-bitwarden"
      : env.AXIOM_DATASET;
  if (!AXIOM_DATASET_RE.test(axiomDataset)) {
    return configError("INVALID_CONFIG", "AXIOM_DATASET must match [a-zA-Z0-9._-]{1,64}");
  }

  const presenceResult = validatePresenceConfiguration(
    env.PRESENCE_AUDIENCE,
    env.PRESENCE_CONTROLLERS,
  );
  if (!presenceResult.ok) {
    return presenceResult;
  }

  return {
    ok: true,
    value: {
      appEnv,
      configProfile,
      grokbotEnv,
      featureFlags: {
        credential_provider_bitwarden: flagResult.value,
        hosted_site_approvals: sites.value,
        pairing_page_v2: mobile.value,
        local_cli_source: cliFlag.value,
      },
      axiomDataset,
      hasAxiomToken: Boolean(env.AXIOM_API_TOKEN && env.AXIOM_API_TOKEN.trim().length > 0),
      presenceAudience: presenceResult.value.audience,
      presenceControllersCount: presenceResult.value.controllersCount,
      track1GatesAttested,
    },
  };
}

/**
 * Runtime gate check for Track 1 Bitwarden native provider dispatch.
 * Fails closed whenever the flag is false or production Gates A-C are unattested.
 */
export function isBitwardenProviderEnabled(
  config: RuntimeConfig,
  gates?: Partial<Track1GateAttestation>,
): boolean {
  if (!config.featureFlags.credential_provider_bitwarden) {
    return false;
  }
  const isProductionContext =
    config.appEnv === "production" ||
    config.configProfile === "production" ||
    config.grokbotEnv === "production";
  if (!isProductionContext) {
    return true;
  }
  return config.track1GatesAttested && (gates ? areAllTrack1GatesAttested(gates) : true);
}
