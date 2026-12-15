import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  defaultProbeEndpoint,
  type EndpointProbeResult,
  parseDoctorCliArgs,
  resolveProbeTargets,
  runMcpDoctor,
  runMcpDoctorCli,
} from "../src/doctor.ts";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const SAMPLE_BW_SESSION = `${"A".repeat(86)}==`;

const tempDirs: string[] = [];

function createTempRepoFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "gbb-doctor-test-"));
  tempDirs.push(dir);
  cpSync(resolve(REPO_ROOT, "package.json"), join(dir, "package.json"));
  cpSync(resolve(REPO_ROOT, "plugins/grok-bitwarden"), join(dir, "plugins/grok-bitwarden"), {
    recursive: true,
  });
  cpSync(
    resolve(REPO_ROOT, "packages/mcp-plugin/wrangler.toml"),
    join(dir, "packages/mcp-plugin/wrangler.toml"),
  );
  cpSync(
    resolve(REPO_ROOT, "packages/mcp-plugin/src/worker.ts"),
    join(dir, "packages/mcp-plugin/src/worker.ts"),
  );
  cpSync(
    resolve(REPO_ROOT, "packages/mcp-plugin/src/index.ts"),
    join(dir, "packages/mcp-plugin/src/index.ts"),
  );
  cpSync(
    resolve(REPO_ROOT, "packages/mcp-plugin/src/protocol.ts"),
    join(dir, "packages/mcp-plugin/src/protocol.ts"),
  );
  cpSync(
    resolve(REPO_ROOT, "packages/mcp-plugin/src/tools.ts"),
    join(dir, "packages/mcp-plugin/src/tools.ts"),
  );
  return dir;
}

function buildHealthyProbeResult(
  overrides: Partial<EndpointProbeResult> = {},
): EndpointProbeResult {
  const secHeaders = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };

  return {
    health: overrides.health ?? {
      status: 200,
      headers: secHeaders,
      body: {
        ok: true,
        service: "mcp-plugin",
        track: "track2_public_mcp_companion",
        secretHandling: "none",
      },
    },
    initialize: overrides.initialize ?? {
      status: 200,
      headers: secHeaders,
      body: {
        jsonrpc: "2.0",
        id: 1,
        result: {
          protocolVersion: "2026-07-28",
          capabilities: { tools: {} },
          serverInfo: { name: "grokbot-bitwarden-mcp-plugin", version: "0.1.0" },
          instructions:
            "Track 2 non-secret Bitwarden companion. Never paste pairing tokens or BW_SESSION keys into chat.",
        },
      },
    },
    toolsList: overrides.toolsList ?? {
      status: 200,
      headers: secHeaders,
      body: {
        jsonrpc: "2.0",
        id: 2,
        result: {
          tools: [
            {
              name: "bitwarden_connection_status",
              title: "Bitwarden Connection Status",
              description: "Non-secret status guidance.",
              annotations: {
                readOnlyHint: true,
                destructiveHint: false,
                idempotentHint: true,
                openWorldHint: false,
              },
              inputSchema: {
                type: "object",
                properties: {},
                additionalProperties: false,
              },
            },
          ],
        },
      },
    },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("mcp:doctor preflight diagnostics", () => {
  test("passes default repo check in fail-closed guidance-only mode without live endpoint", async () => {
    // Given: a clean repository checkout without OAuth secrets or an endpoint flag
    // When: runMcpDoctor executes all preflight checks
    const report = await runMcpDoctor({}, { repoRoot: REPO_ROOT, env: {} });

    // Then: plugin bundle and worker config pass, env config warns guidance-only, endpoint skips
    expect(report.ok).toBe(true);
    expect(report.track).toBe("track2_public_mcp_companion");
    expect(report.summary).toEqual({ passed: 2, warned: 1, failed: 0, skipped: 1 });
    expect(report.checks.map((c) => [c.name, c.status])).toEqual([
      ["plugin_bundle", "pass"],
      ["worker_config", "pass"],
      ["env_config", "warn"],
      ["endpoint_probe", "skip"],
    ]);
  });

  test("operators can specify the same diagnostic target with either CLI syntax", () => {
    // Given: an operator wants to check a particular endpoint and plugin directory
    const endpoint = "https://mcp.example.com/mcp";
    const pluginDir = "plugins/grok-bitwarden";

    // When: they mix space-separated and equals-sign options
    const valid = parseDoctorCliArgs([
      "--endpoint",
      endpoint,
      `--plugin-dir=${pluginDir}`,
      "--local-adapter",
      "--json",
    ]);
    const validEquals = parseDoctorCliArgs([`--endpoint=${endpoint}`, "--plugin-dir", pluginDir]);

    // Then: both checks use the exact target and only the first opts into JSON and local mode
    expect(valid).toEqual({
      ok: true,
      options: { endpoint, pluginDir, localAdapter: true, json: true },
    });
    expect(validEquals).toEqual({
      ok: true,
      options: { endpoint, pluginDir, localAdapter: false, json: false },
    });
  });

  test("the doctor distinguishes a help request from incorrect usage", () => {
    // Given: a diagnostic invocation with a missing value, an unknown option or a help request
    // When: the doctor checks the invocation before contacting an endpoint
    const emptyEquals = parseDoctorCliArgs(["--endpoint="]);
    const emptyPluginEquals = parseDoctorCliArgs(["--plugin-dir="]);
    const missingEndpoint = parseDoctorCliArgs(["--endpoint"]);
    const missingPluginDir = parseDoctorCliArgs(["--plugin-dir"]);
    const unknownFlag = parseDoctorCliArgs(["--bogus"]);
    const helpFlag = parseDoctorCliArgs(["--help"]);

    // Then: all malformed invocations signal a usage error
    expect(emptyEquals).toMatchObject({ ok: false, exitCode: 2 });
    expect(emptyPluginEquals).toMatchObject({ ok: false, exitCode: 2 });
    expect(missingEndpoint).toEqual({
      ok: false,
      message: "--endpoint requires a URL argument.",
      exitCode: 2,
    });
    expect(missingPluginDir).toEqual({
      ok: false,
      message: "--plugin-dir requires a path argument.",
      exitCode: 2,
    });
    expect(unknownFlag).toEqual({
      ok: false,
      message: "Unknown argument: --bogus",
      exitCode: 2,
    });
    // And: requesting help exits successfully without running diagnostics
    expect(helpFlag).toMatchObject({ ok: false, exitCode: 0 });
  });

  test("validates OAuth and local-adapter config without ever leaking secret values (SEC-1)", async () => {
    // Given: fully configured OAuth and loopback local-adapter environment variables with secrets
    const secretToken = "local-dev-private-bearer-token-987654321";
    const secretJwk = JSON.stringify({ kty: "OKP", crv: "Ed25519", x: "secret-jwk-x-material" });

    // When: runMcpDoctor inspects the environment with --local-adapter
    const report = await runMcpDoctor(
      { localAdapter: true },
      {
        repoRoot: REPO_ROOT,
        env: {
          MCP_OAUTH_ISSUER: "https://auth.example.com",
          MCP_RESOURCE_ORIGIN: "https://mcp.example.com",
          MCP_OAUTH_JWKS_URL: "https://auth.example.com/.well-known/jwks.json",
          MCP_OAUTH_PUBLIC_KEY_JWK: secretJwk,
          MCP_LOCAL_ADAPTER_ENABLED: "true",
          MCP_LOCAL_ADAPTER_HOST: "127.0.0.1",
          MCP_LOCAL_ADAPTER_PORT: "8789",
          MCP_LOCAL_ADAPTER_TOKEN: secretToken,
          MCP_LOCAL_ADAPTER_OWNER_ID: "owner_01",
        },
      },
    );

    // Then: env_config passes and zero secret values appear anywhere in the serialized report
    expect(report.ok).toBe(true);
    const envCheck = report.checks.find((c) => c.name === "env_config");
    expect(envCheck?.status).toBe("pass");
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain(secretToken);
    expect(serialized).not.toContain("secret-jwk-x-material");
  });

  test("fails env_config on missing/malformed OAuth fields or non-loopback/disabled local adapter", async () => {
    // Given: environments with incomplete/malformed OAuth and disabled/non-loopback local adapter
    const secretToken = "short";

    // When: runMcpDoctor evaluates both misconfigured environments
    const partialReport = await runMcpDoctor(
      { localAdapter: true },
      {
        repoRoot: REPO_ROOT,
        env: {
          MCP_OAUTH_ISSUER: "http://insecure.example.com",
          MCP_OAUTH_JWKS_URL: "http://insecure.example.com/jwks.json",
          MCP_OAUTH_PUBLIC_KEY_JWK: "{bad-json",
          MCP_LOCAL_ADAPTER_ENABLED: "false",
          MCP_LOCAL_ADAPTER_HOST: "0.0.0.0",
          MCP_LOCAL_ADAPTER_PORT: "99999",
          MCP_LOCAL_ADAPTER_TOKEN: secretToken,
        },
      },
    );

    const missingKeysReport = await runMcpDoctor(
      {},
      {
        repoRoot: REPO_ROOT,
        env: {
          MCP_RESOURCE_ORIGIN: "https://mcp.example.com",
        },
      },
    );

    // Then: env_config fails with actionable non-secret diagnostics
    expect(partialReport.ok).toBe(false);
    const envCheck = partialReport.checks.find((c) => c.name === "env_config");
    expect(envCheck?.status).toBe("fail");
    expect(envCheck?.summary).toContain("MCP_LOCAL_ADAPTER_ENABLED");
    expect(envCheck?.summary).toContain("127.0.0.1 or ::1");
    expect(envCheck?.summary).toContain("MCP_OAUTH_PUBLIC_KEY_JWK");
    expect(JSON.stringify(partialReport)).not.toContain(secretToken);

    expect(missingKeysReport.ok).toBe(false);
    expect(missingKeysReport.checks.find((c) => c.name === "env_config")?.summary).toContain(
      "MCP_OAUTH_ISSUER",
    );
  });

  test("fails env_config when the access-page origin is not a bare https origin", async () => {
    // Given: a self-hosting operator who set the public origin with a path, and one who set it correctly
    const report = (value: string) =>
      runMcpDoctor({}, { repoRoot: REPO_ROOT, env: { PUBLIC_ORIGIN: value } });

    // When: the doctor checks both configurations
    const invalid = await report("https://vault.example.com/pair");
    const valid = await report("https://vault.example.com");

    // Then: only the invalid origin fails, with the variable named so the operator can fix it
    const invalidCheck = invalid.checks.find((c) => c.name === "env_config");
    expect(invalidCheck?.status).toBe("fail");
    expect(invalidCheck?.summary).toContain("PUBLIC_ORIGIN");
    expect(valid.checks.find((c) => c.name === "env_config")?.status).toBe("warn");
  });

  test("fails plugin_bundle and worker_config on broken bundle, missing/invalid wrangler.toml, or bad entrypoint", async () => {
    // Given: broken temporary repo fixtures for manifest, wrangler.toml, and worker entrypoint
    const repoBadEntry = createTempRepoFixture();
    writeFileSync(
      join(repoBadEntry, "packages/mcp-plugin/src/worker.ts"),
      "export const extra = 1;\nexport default { fetch() { return new Response('ok'); } };\n",
    );
    writeFileSync(join(repoBadEntry, "plugins/grok-bitwarden/mcp.json"), "{}");

    const repoBadToml = createTempRepoFixture();
    writeFileSync(join(repoBadToml, "packages/mcp-plugin/wrangler.toml"), "name = [invalid");

    const repoMissingEntry = createTempRepoFixture();
    writeFileSync(
      join(repoMissingEntry, "packages/mcp-plugin/wrangler.toml"),
      'name = "x"\nmain = "src/does-not-exist.ts"\ncompatibility_date = "2026-12-01"\n',
    );

    const repoIncompleteToml = createTempRepoFixture();
    writeFileSync(join(repoIncompleteToml, "packages/mcp-plugin/wrangler.toml"), 'name = ""\n');

    const repoThrowingEntry = createTempRepoFixture();
    writeFileSync(
      join(repoThrowingEntry, "packages/mcp-plugin/src/worker.ts"),
      'throw new Error("boom loading worker");\n',
    );

    const repoMissingToml = createTempRepoFixture();
    rmSync(join(repoMissingToml, "packages/mcp-plugin/wrangler.toml"));

    // When: runMcpDoctor checks each broken fixture
    const resBadEntry = await runMcpDoctor({}, { repoRoot: repoBadEntry, env: {} });
    const resBadToml = await runMcpDoctor({}, { repoRoot: repoBadToml, env: {} });
    const resMissingEntry = await runMcpDoctor({}, { repoRoot: repoMissingEntry, env: {} });
    const resIncompleteToml = await runMcpDoctor({}, { repoRoot: repoIncompleteToml, env: {} });
    const resThrowingEntry = await runMcpDoctor({}, { repoRoot: repoThrowingEntry, env: {} });
    const resMissingToml = await runMcpDoctor({}, { repoRoot: repoMissingToml, env: {} });

    // Then: plugin_bundle and worker_config fail with clear non-secret reasons
    expect(resBadEntry.checks.find((c) => c.name === "plugin_bundle")?.status).toBe("fail");
    expect(resBadEntry.checks.find((c) => c.name === "worker_config")?.status).toBe("fail");
    expect(resBadToml.checks.find((c) => c.name === "worker_config")?.status).toBe("fail");
    expect(resMissingEntry.checks.find((c) => c.name === "worker_config")?.status).toBe("fail");
    expect(resIncompleteToml.checks.find((c) => c.name === "worker_config")?.status).toBe("fail");
    expect(resThrowingEntry.checks.find((c) => c.name === "worker_config")?.status).toBe("fail");
    expect(resMissingToml.checks.find((c) => c.name === "worker_config")?.status).toBe("fail");
  });

  test("accepts a bound Durable Object class and refuses unbound, missing or unmigrated ones", async () => {
    // Given: five repositories whose Worker entry and Wrangler configuration disagree differently
    const entry = (classes: string) =>
      `${classes}export default { fetch() { return new Response("ok"); } };\n`;
    const toml = (objects: string) =>
      `name = "fixture"\nmain = "src/worker.ts"\ncompatibility_date = "2026-12-01"\n\n${objects}`;
    const binding =
      '[[durable_objects.bindings]]\nname = "PAIRING_SESSIONS"\nclass_name = "PairingSessionDurableObject"\n\n';
    const migration =
      '[[migrations]]\ntag = "v1"\nnew_sqlite_classes = ["PairingSessionDurableObject"]\n';
    const class_ = "export class PairingSessionDurableObject {}\n";

    const agreed = createTempRepoFixture();
    writeFileSync(join(agreed, "packages/mcp-plugin/wrangler.toml"), toml(binding + migration));
    writeFileSync(join(agreed, "packages/mcp-plugin/src/worker.ts"), entry(class_));

    const unboundClass = createTempRepoFixture();
    writeFileSync(join(unboundClass, "packages/mcp-plugin/wrangler.toml"), toml(""));
    writeFileSync(join(unboundClass, "packages/mcp-plugin/src/worker.ts"), entry(class_));

    const missingClass = createTempRepoFixture();
    writeFileSync(
      join(missingClass, "packages/mcp-plugin/wrangler.toml"),
      toml(binding + migration),
    );
    writeFileSync(join(missingClass, "packages/mcp-plugin/src/worker.ts"), entry(""));

    const unmigrated = createTempRepoFixture();
    writeFileSync(join(unmigrated, "packages/mcp-plugin/wrangler.toml"), toml(binding));
    writeFileSync(join(unmigrated, "packages/mcp-plugin/src/worker.ts"), entry(class_));

    const malformed = createTempRepoFixture();
    writeFileSync(
      join(malformed, "packages/mcp-plugin/wrangler.toml"),
      toml('[[durable_objects.bindings]]\nname = "PAIRING_SESSIONS"\n'),
    );
    writeFileSync(join(malformed, "packages/mcp-plugin/src/worker.ts"), entry(""));

    // When: the doctor checks each repository's worker configuration
    const checks = [];
    for (const repo of [agreed, unboundClass, missingClass, unmigrated, malformed]) {
      const report = await runMcpDoctor({}, { repoRoot: repo, env: {} });
      checks.push(report.checks.find((check) => check.name === "worker_config"));
    }

    // Then: only the agreeing repository passes, and each disagreement is named
    expect(checks[0]?.status).toBe("pass");
    expect(checks[0]?.details?.durableObjects).toEqual(["PAIRING_SESSIONS"]);
    expect(checks.slice(1).map((check) => check?.status)).toEqual(["fail", "fail", "fail", "fail"]);
    expect(checks[1]?.summary).toContain("may export only");
    expect(checks[2]?.summary).toContain("not exported");
    expect(checks[3]?.summary).toContain("no migration");
    expect(checks[4]?.summary).toContain("name and a class_name");
  });

  test("passes live endpoint_probe with injected probeEndpoint returning security headers and tool annotations", async () => {
    // Given: an injectable endpoint probe returning compliant /health, initialize, and tools/list responses
    let capturedTargets: { endpointUrl: string; healthUrl: string; mcpUrl: string } | undefined;

    // When: runMcpDoctor probes https://mcp.grokbot-bitwarden.example/mcp?client=grokbot
    const report = await runMcpDoctor(
      { endpoint: "https://mcp.grokbot-bitwarden.example/mcp?client=grokbot" },
      {
        repoRoot: REPO_ROOT,
        env: {},
        probeEndpoint: async (targets) => {
          capturedTargets = targets;
          return buildHealthyProbeResult();
        },
      },
    );

    // Then: endpoint_probe passes and derives the matching /health URL without query leakage
    expect(report.ok).toBe(true);
    expect(capturedTargets).toEqual({
      endpointUrl: "https://mcp.grokbot-bitwarden.example/mcp?client=grokbot",
      healthUrl: "https://mcp.grokbot-bitwarden.example/health",
      mcpUrl: "https://mcp.grokbot-bitwarden.example/mcp?client=grokbot",
    });
    const probeCheck = report.checks.find((c) => c.name === "endpoint_probe");
    expect(probeCheck?.status).toBe("pass");
    expect(probeCheck?.details?.protocolVersion).toBe("2026-07-28");
  });

  test("fails endpoint_probe when security headers, instructions, annotations, or Track 2 boundaries are violated", async () => {
    // Given: an endpoint response missing Cache-Control, nosniff, instructions, annotations, and exposing a native tool
    const badResult = buildHealthyProbeResult({
      health: {
        status: 503,
        headers: { "content-type": "application/json" },
        body: { ok: false, service: "wrong", secretHandling: "plaintext" },
      },
      initialize: {
        status: 200,
        headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
        body: {
          jsonrpc: "2.0",
          id: 1,
          result: {
            protocolVersion: "1999-01-01",
            capabilities: {},
          },
        },
      },
      toolsList: {
        status: 200,
        headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
        body: {
          jsonrpc: "2.0",
          id: 2,
          result: {
            tools: [
              {
                name: "RequestBitwardenLogins",
                title: "",
                description: "",
                annotations: {
                  readOnlyHint: "yes",
                },
                inputSchema: { type: "object", properties: {} },
              },
            ],
          },
        },
      },
    });

    // When: runMcpDoctor runs the probe against this non-compliant endpoint and a throwing probe
    const report = await runMcpDoctor(
      { endpoint: "https://mcp.grokbot-bitwarden.example/mcp" },
      {
        repoRoot: REPO_ROOT,
        env: {},
        probeEndpoint: async () => badResult,
      },
    );

    const secretInEnv = "super-secret-local-token-abcdef";
    const nonJsonProbeResult = buildHealthyProbeResult({
      health: {
        status: 200,
        headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
        body: { ok: true, service: "other", secretHandling: "yes" },
      },
      initialize: {
        status: 500,
        headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
        body: null,
      },
      toolsList: {
        status: 500,
        headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
        body: null,
      },
    });
    const nonJsonReport = await runMcpDoctor(
      { endpoint: "https://mcp.grokbot-bitwarden.example/mcp" },
      { repoRoot: REPO_ROOT, env: {}, probeEndpoint: async () => nonJsonProbeResult },
    );

    const errorReport = await runMcpDoctor(
      { endpoint: "https://mcp.grokbot-bitwarden.example/mcp" },
      {
        repoRoot: REPO_ROOT,
        env: { MCP_LOCAL_ADAPTER_TOKEN: secretInEnv },
        probeEndpoint: async () => {
          throw new Error(`network failure carrying ${secretInEnv}`);
        },
      },
    );

    // Then: endpoint_probe fails, enumerates defects, and scrubs any leaked secret in errors
    expect(report.ok).toBe(false);
    const probeCheck = report.checks.find((c) => c.name === "endpoint_probe");
    expect(probeCheck?.status).toBe("fail");
    const failures = (probeCheck?.details?.failures ?? []) as string[];
    expect(failures.some((f) => f.includes("Cache-Control: no-store"))).toBe(true);
    expect(failures.some((f) => f.includes("X-Content-Type-Options: nosniff"))).toBe(true);
    expect(failures.some((f) => f.includes("protocolVersion"))).toBe(true);
    expect(failures.some((f) => f.includes("instructions"))).toBe(true);
    expect(failures.some((f) => f.includes("RequestBitwardenLogins"))).toBe(true);
    expect(failures.some((f) => f.includes("additionalProperties: false"))).toBe(true);

    expect(nonJsonReport.ok).toBe(false);
    expect(nonJsonReport.checks.find((c) => c.name === "endpoint_probe")?.status).toBe("fail");

    expect(errorReport.ok).toBe(false);
    expect(JSON.stringify(errorReport)).not.toContain(secretInEnv);
  });

  test("rejects malformed endpoint URLs, userinfo, query tokens, and leaked tokens in probe payloads", async () => {
    // Given: malformed/insecure endpoint URLs and an endpoint probe that leaks BW_SESSION
    const leakedResult = buildHealthyProbeResult({
      health: {
        status: 200,
        headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
        body: {
          ok: true,
          service: "mcp-plugin",
          secretHandling: "none",
          debugLeak: SAMPLE_BW_SESSION,
        },
      },
    });

    // When: resolving invalid URLs and probing an endpoint that leaks a token
    const badSyntax = resolveProbeTargets("not-a-url");
    const userinfoUrl = resolveProbeTargets("https://user:pass@mcp.example.com/mcp");
    const insecureUrlReport = await runMcpDoctor(
      { endpoint: "http://remote.example.com/mcp?token=abc" },
      { repoRoot: REPO_ROOT, env: {} },
    );
    const leakedReport = await runMcpDoctor(
      { endpoint: "http://127.0.0.1:8787/mcp" },
      {
        repoRoot: REPO_ROOT,
        env: {},
        probeEndpoint: async () => leakedResult,
      },
    );

    // Then: invalid URLs fail before probing and leaked tokens are caught without echo
    expect(badSyntax.ok).toBe(false);
    expect(userinfoUrl.ok).toBe(false);
    expect(insecureUrlReport.ok).toBe(false);
    expect(insecureUrlReport.checks.find((c) => c.name === "endpoint_probe")?.status).toBe("fail");

    expect(leakedReport.ok).toBe(false);
    const leakedSerialized = JSON.stringify(leakedReport);
    expect(leakedSerialized).toContain("bw_session");
    expect(leakedSerialized).not.toContain(SAMPLE_BW_SESSION);
  });

  test("defaultProbeEndpoint executes real HTTP requests against a local loopback server", async () => {
    // Given: a local loopback HTTP server serving /health and /mcp JSON-RPC responses
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        const headers = {
          "content-type": "application/json",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        };
        if (url.pathname === "/health") {
          return Response.json(
            { ok: true, service: "mcp-plugin", secretHandling: "none" },
            { headers },
          );
        }
        const body = (await req.json()) as { id: number; method: string };
        if (body.method === "initialize") {
          return Response.json(
            {
              jsonrpc: "2.0",
              id: body.id,
              result: {
                protocolVersion: "2025-03-26",
                capabilities: { tools: {} },
                instructions: "Track 2 non-secret companion.",
              },
            },
            { headers },
          );
        }
        return Response.json(
          {
            jsonrpc: "2.0",
            id: body.id,
            result: {
              tools: [
                {
                  name: "bitwarden_scrub_text",
                  title: "Scrub Text",
                  description: "Scrubs leaked tokens.",
                  annotations: {
                    readOnlyHint: true,
                    destructiveHint: false,
                    idempotentHint: true,
                    openWorldHint: false,
                  },
                  inputSchema: { type: "object", properties: {}, additionalProperties: false },
                },
              ],
            },
          },
          { headers },
        );
      },
    });

    try {
      const targetResolution = resolveProbeTargets(`http://127.0.0.1:${server.port}/mcp`);
      expect(targetResolution.ok).toBe(true);
      if (!targetResolution.ok) throw new Error("unreachable");

      // When: defaultProbeEndpoint runs against the live loopback server via runMcpDoctor
      const report = await runMcpDoctor(
        { endpoint: `http://127.0.0.1:${server.port}` },
        { repoRoot: REPO_ROOT, env: {}, probeEndpoint: defaultProbeEndpoint },
      );

      // Then: all endpoint checks succeed end-to-end
      expect(report.ok).toBe(true);
      expect(report.checks.find((c) => c.name === "endpoint_probe")?.status).toBe("pass");
    } finally {
      await server.stop(true);
    }
  });

  test("runMcpDoctorCli formats text, help and error outputs", async () => {
    // Given: captured CLI streams for in-process testing
    const logs: string[] = [];
    const errors: string[] = [];

    // When: executing runMcpDoctorCli in text, help, and error modes
    const okText = await runMcpDoctorCli(
      [],
      { repoRoot: REPO_ROOT, env: {} },
      { log: (l) => logs.push(l), error: (e) => errors.push(e) },
    );
    const okHelp = await runMcpDoctorCli(
      ["--help"],
      { repoRoot: REPO_ROOT, env: {} },
      { log: (l) => logs.push(l), error: (e) => errors.push(e) },
    );
    const badFlag = await runMcpDoctorCli(
      ["--bad"],
      { repoRoot: REPO_ROOT, env: {} },
      { log: (l) => logs.push(l), error: (e) => errors.push(e) },
    );

    // Then: all CLI modes behave deterministically with zero secret leakage
    expect(okText).toBe(0);
    expect(logs.some((l) => l.includes("[PASS] plugin_bundle:"))).toBe(true);
    expect(okHelp).toBe(0);
    expect(badFlag).toBe(2);
    expect(errors[0]).toContain("Unknown argument");
  });
});

test("doctor diagnostics redact the dedicated operator admin credential", async () => {
  // Given: the operator's environment contains its admin token.
  const token = "synthetic-admin-" + "a".repeat(32);

  // When: an endpoint probe accidentally includes that value in an error.
  const report = await runMcpDoctor(
    { endpoint: "https://gbb.salir.one/mcp" },
    {
      repoRoot: REPO_ROOT,
      env: { MCP_ADMIN_TOKEN: token },
      probeEndpoint: async () => {
        throw new Error("probe failed: " + token);
      },
    },
  );

  // Then: the printable diagnostic report cannot expose the operator capability.
  expect(report.checks.find((check) => check.name === "endpoint_probe")?.status).toBe("fail");
  expect(JSON.stringify(report)).not.toContain(token);
});
