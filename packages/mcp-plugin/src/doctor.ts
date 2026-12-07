import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { redactLeakedTokens } from "@salir/gbb-common";

import {
  type PluginBundleValidationResult,
  validatePluginBundle,
} from "../../../scripts/check-plugin-bundle.ts";
import { configuredPublicOrigin } from "./public-origin.ts";

export const SUPPORTED_DOCTOR_PROTOCOL_VERSIONS = new Set<string>([
  "2025-03-26",
  "2025-06-18",
  "2026-07-28",
]);

const FORBIDDEN_NATIVE_TOOL_NAMES = new Set<string>([
  "RequestBitwardenLogins",
  "FillCredential",
  "RequestBitwardenSaveLogin",
  "SearchBitwardenItems",
  "RequestBitwardenConnect",
  "SetBitwardenPreference",
]);

const LOOPBACK_HOSTS = new Set<string>(["127.0.0.1", "::1", "[::1]", "localhost"]);
const ALLOWED_LOCAL_BIND_HOSTS = new Set<string>(["127.0.0.1", "::1", "[::1]"]);
const SENSITIVE_QUERY_KEYS = new Set<string>([
  "token",
  "access_token",
  "refresh_token",
  "code",
  "secret",
  "key",
  "api_key",
  "auth",
  "authorization",
  "password",
  "bw_session",
  "psk",
]);

const SENSITIVE_ENV_KEYS = [
  "MCP_ADMIN_TOKEN",
  "MCP_LOCAL_ADAPTER_TOKEN",
  "MCP_OAUTH_PUBLIC_KEY_JWK",
  "BW_SESSION",
  "CLOUDFLARE_API_TOKEN",
  "OAUTH_CLIENT_SECRET",
] as const;

export interface ProbedHttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

export interface EndpointProbeResult {
  readonly health: ProbedHttpResponse;
  readonly initialize: ProbedHttpResponse;
  readonly toolsList: ProbedHttpResponse;
}

export interface EndpointProbeTargets {
  readonly endpointUrl: string;
  readonly healthUrl: string;
  readonly mcpUrl: string;
}

export type EndpointProbeFn = (targets: EndpointProbeTargets) => Promise<EndpointProbeResult>;

export interface McpDoctorOptions {
  readonly endpoint?: string;
  readonly pluginDir?: string;
  readonly localAdapter?: boolean;
  readonly json?: boolean;
}

export interface McpDoctorDeps {
  readonly repoRoot?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly probeEndpoint?: EndpointProbeFn;
  readonly validateBundle?: (pluginDir?: string) => Promise<PluginBundleValidationResult>;
}

export type DoctorCheckStatus = "pass" | "warn" | "fail" | "skip";

export interface DoctorCheckResult {
  readonly name: "plugin_bundle" | "worker_config" | "env_config" | "endpoint_probe";
  readonly status: DoctorCheckStatus;
  readonly summary: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface McpDoctorReport {
  readonly ok: boolean;
  readonly track: "track2_public_mcp_companion";
  readonly checks: ReadonlyArray<DoctorCheckResult>;
  readonly summary: {
    readonly passed: number;
    readonly warned: number;
    readonly failed: number;
    readonly skipped: number;
  };
}

export type ParsedDoctorCli =
  | { readonly ok: true; readonly options: McpDoctorOptions }
  | { readonly ok: false; readonly message: string; readonly exitCode: 0 | 2 };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function scrubDiagnosticText(
  text: string,
  env: Readonly<Record<string, string | undefined>>,
): string {
  let cleaned = redactLeakedTokens(text, { connectCardActive: true }).redacted;
  cleaned = cleaned.replace(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi, "Bearer [REDACTED]");

  for (const key of SENSITIVE_ENV_KEYS) {
    const secretVal = env[key];
    if (typeof secretVal === "string" && secretVal.length >= 6) {
      cleaned = cleaned.split(secretVal).join(`[REDACTED_${key}]`);
    }
  }

  return cleaned;
}

function getHeaderCaseInsensitive(
  headers: Readonly<Record<string, string>>,
  targetName: string,
): string | undefined {
  const lower = targetName.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return value;
    }
  }
  return undefined;
}

function normalizeHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

async function fetchJsonProbe(url: string, init: RequestInit): Promise<ProbedHttpResponse> {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  let body: unknown = null;
  if (text.length > 0) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = { rawNonJson: true };
    }
  }
  return {
    status: response.status,
    headers: normalizeHeaders(response.headers),
    body,
  };
}

export const defaultProbeEndpoint: EndpointProbeFn = async (targets) => {
  const health = await fetchJsonProbe(targets.healthUrl, { method: "GET" });

  const initialize = await fetchJsonProbe(targets.mcpUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "gbb-mcp-doctor", version: "0.1.0" },
      },
    }),
  });

  const toolsList = await fetchJsonProbe(targets.mcpUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    }),
  });

  return { health, initialize, toolsList };
};

export function resolveProbeTargets(
  rawEndpoint: string,
):
  | { readonly ok: true; readonly targets: EndpointProbeTargets }
  | { readonly ok: false; readonly reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawEndpoint);
  } catch {
    return { ok: false, reason: "Endpoint must be a valid URL." };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return { ok: false, reason: "Endpoint URL must not contain embedded userinfo." };
  }

  for (const key of parsed.searchParams.keys()) {
    if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
      return {
        ok: false,
        reason: `Endpoint URL must not embed sensitive query parameter "${key}".`,
      };
    }
  }

  const isLoopback = LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    return {
      ok: false,
      reason: "Endpoint URL must use https: (http: is permitted for loopback hosts only).",
    };
  }

  const mcpUrlObj = new URL(parsed.toString());
  const normalizedPath = mcpUrlObj.pathname.replace(/\/+$/, "");
  if (normalizedPath === "" || normalizedPath === "/") {
    mcpUrlObj.pathname = "/mcp";
  }

  const healthUrlObj = new URL(mcpUrlObj.toString());
  healthUrlObj.search = "";
  if (healthUrlObj.pathname.endsWith("/mcp")) {
    healthUrlObj.pathname = `${healthUrlObj.pathname.slice(0, -4)}/health`;
  } else {
    healthUrlObj.pathname = "/health";
  }

  return {
    ok: true,
    targets: {
      endpointUrl: rawEndpoint,
      healthUrl: healthUrlObj.toString(),
      mcpUrl: mcpUrlObj.toString(),
    },
  };
}

async function checkPluginBundleStep(
  repoRoot: string,
  options: McpDoctorOptions,
  deps: McpDoctorDeps,
): Promise<DoctorCheckResult> {
  const pluginDir = resolve(repoRoot, options.pluginDir ?? "plugins/grok-bitwarden");
  const validator =
    deps.validateBundle ??
    ((dir?: string) =>
      validatePluginBundle(dir, {
        rootPackageJsonPath: resolve(repoRoot, "package.json"),
      }));

  const result = await validator(pluginDir);

  if (result.ok) {
    return {
      name: "plugin_bundle",
      status: "pass",
      summary: `Plugin bundle valid (v${result.manifestVersion}, ${result.skillLineCount} SKILL.md lines, ${result.checkedFiles.length} files).`,
      details: {
        version: result.manifestVersion,
        skillLineCount: result.skillLineCount,
        fileCount: result.checkedFiles.length,
      },
    };
  }

  return {
    name: "plugin_bundle",
    status: "fail",
    summary: `Plugin bundle failed validation with ${result.issues.length} issue(s).`,
    details: {
      issues: result.issues.map((issue) => ({
        code: issue.code,
        file: issue.file,
        message: scrubDiagnosticText(issue.message, deps.env ?? {}),
      })),
    },
  };
}

/** Durable Object classes wrangler.toml binds, and the classes a migration creates. */
function durableObjects(parsed: Record<string, unknown>): {
  bindings: Array<{ name: string; className: string }>;
  created: Set<string>;
} {
  const section = parsed.durable_objects;
  const rawBindings =
    isPlainObject(section) && Array.isArray(section.bindings) ? section.bindings : [];
  const bindings: Array<{ name: string; className: string }> = [];
  for (const raw of rawBindings) {
    if (!isPlainObject(raw)) continue;
    if (typeof raw.name === "string" && typeof raw.class_name === "string") {
      bindings.push({ name: raw.name, className: raw.class_name });
    }
  }

  const created = new Set<string>();
  for (const raw of Array.isArray(parsed.migrations) ? parsed.migrations : []) {
    if (!isPlainObject(raw)) continue;
    for (const key of ["new_sqlite_classes", "new_classes"]) {
      const classes = raw[key];
      if (!Array.isArray(classes)) continue;
      for (const className of classes) {
        if (typeof className === "string") created.add(className);
      }
    }
  }
  return { bindings, created };
}

async function checkWorkerConfigStep(
  repoRoot: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<DoctorCheckResult> {
  const mcpPkgDir = resolve(repoRoot, "packages/mcp-plugin");
  const wranglerPath = resolve(mcpPkgDir, "wrangler.toml");

  if (!existsSync(wranglerPath)) {
    return {
      name: "worker_config",
      status: "fail",
      summary: "packages/mcp-plugin/wrangler.toml is missing.",
    };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = Bun.TOML.parse(readFileSync(wranglerPath, "utf8")) as Record<string, unknown>;
  } catch (error) {
    return {
      name: "worker_config",
      status: "fail",
      summary: `Failed to parse wrangler.toml: ${scrubDiagnosticText(error instanceof Error ? error.message : String(error), env)}`,
    };
  }

  if (
    typeof parsed.name !== "string" ||
    parsed.name.length === 0 ||
    typeof parsed.main !== "string" ||
    parsed.main.length === 0 ||
    typeof parsed.compatibility_date !== "string" ||
    parsed.compatibility_date.length === 0
  ) {
    return {
      name: "worker_config",
      status: "fail",
      summary: "wrangler.toml must define non-empty name, main, and compatibility_date.",
    };
  }

  const entryPath = resolve(mcpPkgDir, parsed.main);
  if (!existsSync(entryPath)) {
    return {
      name: "worker_config",
      status: "fail",
      summary: `Configured Worker entrypoint "${parsed.main}" does not exist.`,
    };
  }

  const objects = durableObjects(parsed);
  if (
    isPlainObject(parsed.durable_objects) &&
    (!Array.isArray(parsed.durable_objects.bindings) ||
      objects.bindings.length !== parsed.durable_objects.bindings.length)
  ) {
    return {
      name: "worker_config",
      status: "fail",
      summary: "Every wrangler.toml durable_objects binding needs a name and a class_name.",
    };
  }

  try {
    const entryModule = (await import(pathToFileURL(entryPath).href)) as Record<string, unknown>;
    const exportKeys = Object.keys(entryModule);
    const defaultExport = entryModule.default as { fetch?: unknown } | undefined;
    const boundClasses = new Set(objects.bindings.map((binding) => binding.className));

    // Cloudflare treats every named export as part of the service, so the entry may expose
    // the request handler and exactly the Durable Object classes the configuration binds.
    const unbound = exportKeys.filter((key) => key !== "default" && !boundClasses.has(key));
    if (typeof defaultExport?.fetch !== "function" || unbound.length > 0) {
      return {
        name: "worker_config",
        status: "fail",
        summary:
          "Worker entrypoint may export only the default handler object with a fetch() method and the Durable Object classes bound in wrangler.toml.",
        details: { exportKeys, unbound },
      };
    }

    for (const binding of objects.bindings) {
      if (typeof entryModule[binding.className] !== "function") {
        return {
          name: "worker_config",
          status: "fail",
          summary: `Durable Object "${binding.className}" is bound in wrangler.toml but is not exported by the Worker entrypoint.`,
        };
      }
      if (!objects.created.has(binding.className)) {
        return {
          name: "worker_config",
          status: "fail",
          summary: `Durable Object "${binding.className}" is bound in wrangler.toml but no migration creates it.`,
        };
      }
    }

    return {
      name: "worker_config",
      status: "pass",
      summary: `Worker "${parsed.name}" entrypoint "${parsed.main}" verified (default fetch handler, ${objects.bindings.length} bound Durable Object class).`,
      details: {
        name: parsed.name,
        main: parsed.main,
        compatibilityDate: parsed.compatibility_date,
        durableObjects: objects.bindings.map((binding) => binding.name),
      },
    };
  } catch (error) {
    return {
      name: "worker_config",
      status: "fail",
      summary: `Failed to load Worker entrypoint: ${scrubDiagnosticText(error instanceof Error ? error.message : String(error), env)}`,
    };
  }
}

function validateHttpsUrlWithoutUserinfo(
  rawUrl: string,
): { readonly ok: true; readonly origin: string } | { readonly ok: false } {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") {
      return { ok: false };
    }
    return { ok: true, origin: parsed.origin };
  } catch {
    return { ok: false };
  }
}

function checkEnvConfigStep(
  options: McpDoctorOptions,
  env: Readonly<Record<string, string | undefined>>,
): DoctorCheckResult {
  const problems: string[] = [];

  const issuer = env.MCP_OAUTH_ISSUER?.trim();
  const resourceOrigin = env.MCP_RESOURCE_ORIGIN?.trim();
  const jwksUrl = env.MCP_OAUTH_JWKS_URL?.trim();
  const publicKeyJwk = env.MCP_OAUTH_PUBLIC_KEY_JWK?.trim();

  const anyOauthProvided = Boolean(issuer || resourceOrigin || jwksUrl || publicKeyJwk);
  let oauthConfigured = false;

  if (anyOauthProvided) {
    if (!issuer) {
      problems.push("MCP_OAUTH_ISSUER is missing.");
    } else if (!validateHttpsUrlWithoutUserinfo(issuer).ok) {
      problems.push("MCP_OAUTH_ISSUER must be a valid https: URL without userinfo.");
    }

    if (!resourceOrigin) {
      problems.push("MCP_RESOURCE_ORIGIN is missing.");
    } else if (!validateHttpsUrlWithoutUserinfo(resourceOrigin).ok) {
      problems.push("MCP_RESOURCE_ORIGIN must be a valid https: URL without userinfo.");
    }

    if (!jwksUrl && !publicKeyJwk) {
      problems.push("Configure either MCP_OAUTH_JWKS_URL or MCP_OAUTH_PUBLIC_KEY_JWK.");
    }

    if (jwksUrl && !validateHttpsUrlWithoutUserinfo(jwksUrl).ok) {
      problems.push("MCP_OAUTH_JWKS_URL must be a valid https: URL without userinfo.");
    }

    if (publicKeyJwk) {
      try {
        const parsedJwk = JSON.parse(publicKeyJwk) as unknown;
        if (!isPlainObject(parsedJwk) || typeof parsedJwk.kty !== "string") {
          problems.push("MCP_OAUTH_PUBLIC_KEY_JWK must be a valid JSON JWK object with `kty`.");
        }
      } catch {
        problems.push("MCP_OAUTH_PUBLIC_KEY_JWK must be valid JSON.");
      }
    }

    oauthConfigured = problems.length === 0;
  }

  if (configuredPublicOrigin(env) === null) {
    problems.push(
      "PUBLIC_ORIGIN must be a bare https: origin (http: only on loopback) without userinfo, path, query or fragment.",
    );
  }

  const localAdapterEnabled = env.MCP_LOCAL_ADAPTER_ENABLED === "true";
  const checkLocalAdapter = Boolean(options.localAdapter) || localAdapterEnabled;
  let localAdapterReady = false;

  if (checkLocalAdapter) {
    if (!localAdapterEnabled) {
      problems.push('MCP_LOCAL_ADAPTER_ENABLED must be "true" when --local-adapter is selected.');
    }

    const host = env.MCP_LOCAL_ADAPTER_HOST?.trim();
    if (!host || !ALLOWED_LOCAL_BIND_HOSTS.has(host)) {
      problems.push("MCP_LOCAL_ADAPTER_HOST must be strictly loopback (127.0.0.1 or ::1).");
    }

    const rawPort = env.MCP_LOCAL_ADAPTER_PORT?.trim();
    const portNum = rawPort ? Number(rawPort) : Number.NaN;
    if (!rawPort || !Number.isInteger(portNum) || portNum < 1 || portNum > 65_535) {
      problems.push("MCP_LOCAL_ADAPTER_PORT must be an integer between 1 and 65535.");
    }

    const token = env.MCP_LOCAL_ADAPTER_TOKEN?.trim();
    if (!token || token.length < 16) {
      problems.push("MCP_LOCAL_ADAPTER_TOKEN must be configured (minimum 16 characters).");
    }

    const ownerId = env.MCP_LOCAL_ADAPTER_OWNER_ID?.trim();
    if (!ownerId) {
      problems.push("MCP_LOCAL_ADAPTER_OWNER_ID must be configured.");
    }

    localAdapterReady = problems.length === 0;
  }

  const details: Record<string, unknown> = {
    oauthConfigured,
    jwksConfigured: Boolean(jwksUrl),
    publicKeyJwkConfigured: Boolean(publicKeyJwk),
    localAdapterChecked: checkLocalAdapter,
    localAdapterEnabled,
    localAdapterReady,
    tokenPresent: Boolean(env.MCP_LOCAL_ADAPTER_TOKEN && env.MCP_LOCAL_ADAPTER_TOKEN.length > 0),
  };

  if (problems.length > 0) {
    return {
      name: "env_config",
      status: "fail",
      summary: `Configuration validation failed: ${scrubDiagnosticText(problems.join(" "), env)}`,
      details,
    };
  }

  if (!oauthConfigured && !checkLocalAdapter) {
    return {
      name: "env_config",
      status: "warn",
      summary:
        "OAuth and local-adapter variables are unset; companion runs in fail-closed guidance-only mode.",
      details,
    };
  }

  return {
    name: "env_config",
    status: "pass",
    summary: "Environment and authentication configuration is valid (secrets redacted).",
    details,
  };
}

function validateSecurityHeaders(
  label: string,
  response: ProbedHttpResponse,
  failures: string[],
): void {
  const cacheControl = getHeaderCaseInsensitive(response.headers, "cache-control");
  const nosniff = getHeaderCaseInsensitive(response.headers, "x-content-type-options");

  if (!cacheControl || !cacheControl.toLowerCase().includes("no-store")) {
    failures.push(`${label} missing Cache-Control: no-store header.`);
  }

  if (!nosniff || nosniff.toLowerCase().trim() !== "nosniff") {
    failures.push(`${label} missing X-Content-Type-Options: nosniff header.`);
  }
}

function validateToolEntry(tool: unknown, index: number, failures: string[]): void {
  if (!isPlainObject(tool)) {
    failures.push(`tools/list[${index}] must be an object.`);
    return;
  }

  const name = typeof tool.name === "string" ? tool.name : `index_${index}`;
  if (typeof tool.name !== "string" || tool.name.length === 0) {
    failures.push(`tools/list[${index}] missing string name.`);
  } else if (FORBIDDEN_NATIVE_TOOL_NAMES.has(tool.name)) {
    failures.push(`tools/list exposes forbidden Track 1 native tool "${tool.name}".`);
  }

  if (typeof tool.title !== "string" || tool.title.length === 0) {
    failures.push(`Tool "${name}" missing non-empty title.`);
  }

  if (typeof tool.description !== "string" || tool.description.length === 0) {
    failures.push(`Tool "${name}" missing non-empty description.`);
  }

  if (!isPlainObject(tool.annotations)) {
    failures.push(`Tool "${name}" missing annotations object.`);
  } else {
    for (const hint of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"]) {
      if (typeof tool.annotations[hint] !== "boolean") {
        failures.push(`Tool "${name}" annotations.${hint} must be a boolean.`);
      }
    }
  }

  if (!isPlainObject(tool.inputSchema) || tool.inputSchema.additionalProperties !== false) {
    failures.push(`Tool "${name}" inputSchema must set additionalProperties: false.`);
  }
}

async function checkEndpointProbeStep(
  options: McpDoctorOptions,
  deps: McpDoctorDeps,
  env: Readonly<Record<string, string | undefined>>,
): Promise<DoctorCheckResult> {
  if (!options.endpoint) {
    return {
      name: "endpoint_probe",
      status: "skip",
      summary: "No --endpoint provided; live endpoint probe skipped.",
    };
  }

  const resolved = resolveProbeTargets(options.endpoint);
  if (!resolved.ok) {
    return {
      name: "endpoint_probe",
      status: "fail",
      summary: scrubDiagnosticText(resolved.reason, env),
    };
  }

  const probe = deps.probeEndpoint ?? defaultProbeEndpoint;
  let result: EndpointProbeResult;

  try {
    result = await probe(resolved.targets);
  } catch (error) {
    return {
      name: "endpoint_probe",
      status: "fail",
      summary: `Endpoint probe failed: ${scrubDiagnosticText(error instanceof Error ? error.message : String(error), env)}`,
    };
  }

  const failures: string[] = [];

  validateSecurityHeaders("/health", result.health, failures);
  validateSecurityHeaders("initialize", result.initialize, failures);
  validateSecurityHeaders("tools/list", result.toolsList, failures);

  if (result.health.status !== 200 || !isPlainObject(result.health.body)) {
    failures.push(`/health returned status ${result.health.status} instead of 200 JSON.`);
  } else {
    if (result.health.body.ok !== true) failures.push("/health ok must be true.");
    if (result.health.body.service !== "mcp-plugin") {
      failures.push('/health service must be "mcp-plugin".');
    }
    if (result.health.body.secretHandling !== "none") {
      failures.push('/health secretHandling must be "none".');
    }
  }

  let negotiatedProtocolVersion: string | undefined;
  if (result.initialize.status !== 200 || !isPlainObject(result.initialize.body)) {
    failures.push(`initialize returned status ${result.initialize.status} instead of 200 JSON.`);
  } else {
    const initResult = result.initialize.body.result;
    if (!isPlainObject(initResult)) {
      failures.push("initialize response missing JSON-RPC result object.");
    } else {
      if (
        typeof initResult.protocolVersion !== "string" ||
        !SUPPORTED_DOCTOR_PROTOCOL_VERSIONS.has(initResult.protocolVersion)
      ) {
        failures.push("initialize returned unsupported or missing protocolVersion.");
      } else {
        negotiatedProtocolVersion = initResult.protocolVersion;
      }

      if (
        typeof initResult.instructions !== "string" ||
        initResult.instructions.trim().length === 0
      ) {
        failures.push("initialize response missing non-empty instructions.");
      }

      if (
        !isPlainObject(initResult.capabilities) ||
        !isPlainObject(initResult.capabilities.tools)
      ) {
        failures.push("initialize response missing capabilities.tools.");
      }
    }
  }

  let toolCount = 0;
  if (result.toolsList.status !== 200 || !isPlainObject(result.toolsList.body)) {
    failures.push(`tools/list returned status ${result.toolsList.status} instead of 200 JSON.`);
  } else {
    const listResult = result.toolsList.body.result;
    if (
      !isPlainObject(listResult) ||
      !Array.isArray(listResult.tools) ||
      listResult.tools.length === 0
    ) {
      failures.push("tools/list response missing non-empty tools array.");
    } else {
      toolCount = listResult.tools.length;
      listResult.tools.forEach((tool, idx) => validateToolEntry(tool, idx, failures));
    }
  }

  const serializedResponses = JSON.stringify({
    health: result.health.body,
    initialize: result.initialize.body,
    toolsList: result.toolsList.body,
  });
  const secretLeak = redactLeakedTokens(serializedResponses, { connectCardActive: true });
  if (secretLeak.matched) {
    failures.push(
      `Probed endpoint response leaked sensitive token patterns (${secretLeak.matchedKinds.join(", ")}).`,
    );
  }

  const safeTargets = {
    healthUrl: resolved.targets.healthUrl,
    mcpUrl: resolved.targets.mcpUrl,
  };

  if (failures.length > 0) {
    return {
      name: "endpoint_probe",
      status: "fail",
      summary: `Live endpoint probe failed (${failures.length} check(s)).`,
      details: {
        ...safeTargets,
        failures: failures.map((f) => scrubDiagnosticText(f, env)),
      },
    };
  }

  return {
    name: "endpoint_probe",
    status: "pass",
    summary: `Live endpoint probe passed (protocolVersion=${negotiatedProtocolVersion}, tools=${toolCount}).`,
    details: {
      ...safeTargets,
      protocolVersion: negotiatedProtocolVersion,
      toolCount,
    },
  };
}

export async function runMcpDoctor(
  options: McpDoctorOptions = {},
  deps: McpDoctorDeps = {},
): Promise<McpDoctorReport> {
  const repoRoot = resolve(deps.repoRoot ?? resolve(import.meta.dir, "../../.."));
  const env = deps.env ?? process.env;

  const checks: DoctorCheckResult[] = [
    await checkPluginBundleStep(repoRoot, options, deps),
    await checkWorkerConfigStep(repoRoot, env),
    checkEnvConfigStep(options, env),
    await checkEndpointProbeStep(options, deps, env),
  ];

  let passed = 0;
  let warned = 0;
  let failed = 0;
  let skipped = 0;

  for (const check of checks) {
    if (check.status === "pass") passed += 1;
    else if (check.status === "warn") warned += 1;
    else if (check.status === "fail") failed += 1;
    else skipped += 1;
  }

  return {
    ok: failed === 0,
    track: "track2_public_mcp_companion",
    checks,
    summary: { passed, warned, failed, skipped },
  };
}

export function parseDoctorCliArgs(argv: ReadonlyArray<string>): ParsedDoctorCli {
  let endpoint: string | undefined;
  let pluginDir: string | undefined;
  let localAdapter = false;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--json") {
      json = true;
    } else if (arg === "--local-adapter") {
      localAdapter = true;
    } else if (arg === "--endpoint") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        return { ok: false, message: "--endpoint requires a URL argument.", exitCode: 2 };
      }
      endpoint = value;
      i += 1;
    } else if (arg.startsWith("--endpoint=")) {
      endpoint = arg.slice("--endpoint=".length);
      if (!endpoint) {
        return { ok: false, message: "--endpoint requires a non-empty URL.", exitCode: 2 };
      }
    } else if (arg === "--plugin-dir") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        return { ok: false, message: "--plugin-dir requires a path argument.", exitCode: 2 };
      }
      pluginDir = value;
      i += 1;
    } else if (arg.startsWith("--plugin-dir=")) {
      pluginDir = arg.slice("--plugin-dir=".length);
      if (!pluginDir) {
        return { ok: false, message: "--plugin-dir requires a non-empty path.", exitCode: 2 };
      }
    } else if (arg === "--help" || arg === "-h") {
      return {
        ok: false,
        message:
          "Usage: bun run packages/mcp-plugin/src/doctor.ts [--endpoint <url>] [--plugin-dir <path>] [--local-adapter] [--json]",
        exitCode: 0,
      };
    } else {
      return { ok: false, message: `Unknown argument: ${arg}`, exitCode: 2 };
    }
  }

  return {
    ok: true,
    options: {
      ...(endpoint !== undefined ? { endpoint } : {}),
      ...(pluginDir !== undefined ? { pluginDir } : {}),
      localAdapter,
      json,
    },
  };
}

export interface DoctorCliStreams {
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
}

export async function runMcpDoctorCli(
  argv: ReadonlyArray<string>,
  deps: McpDoctorDeps = {},
  streams: DoctorCliStreams = {},
): Promise<number> {
  const log = streams.log ?? console.log;
  const error = streams.error ?? console.error;
  const parsed = parseDoctorCliArgs(argv);

  if (!parsed.ok) {
    if (parsed.exitCode === 0) {
      log(parsed.message);
    } else {
      error(parsed.message);
    }
    return parsed.exitCode;
  }

  const report = await runMcpDoctor(parsed.options, deps);

  if (parsed.options.json) {
    log(JSON.stringify(report, null, 2));
  } else {
    for (const check of report.checks) {
      const tag = check.status.toUpperCase();
      log(`[${tag}] ${check.name}: ${check.summary}`);
    }
  }

  return report.ok ? 0 : 1;
}

if (import.meta.main) {
  process.exit(await runMcpDoctorCli(process.argv.slice(2)));
}
