#!/usr/bin/env bun
/**
 * Publishes the two staging Workers from this machine.
 * The GitHub promotion workflow remains the CI path. This command is the local path.
 * It never prints the API token.
 */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { buildWorkerArtifacts } from "./build-worker-artifacts.ts";

export const STAGING_WORKER_NAMES = [
  "grokbot-bitwarden-ap-relay-staging",
  "grokbot-bitwarden-mcp-plugin-staging",
] as const;

export type StagingWorkerName = (typeof STAGING_WORKER_NAMES)[number];

export interface StagingConfigInput {
  name: StagingWorkerName;
  accountId: string;
  databaseId: string;
  namespaceId: string;
  bundleDir: string;
  pairingPageV2?: boolean;
  siteApprovals?: boolean;
}

interface CommandResult {
  exitCode: number;
  output: string;
}

export interface PublishStagingOptions {
  repoRoot?: string;
  sourceSha: string;
  env: NodeJS.ProcessEnv;
  prepareBundles?: (output: string) => Promise<void>;
  run?: (args: string[], cwd: string, env: NodeJS.ProcessEnv) => Promise<CommandResult>;
}

export interface StagingPublication {
  workers: StagingWorkerName[];
  summary: string;
  configs: Record<string, unknown>[];
}

function workerId(name: StagingWorkerName): "ap-relay" | "mcp-plugin" {
  return name.endsWith("ap-relay-staging") ? "ap-relay" : "mcp-plugin";
}

/** Deployment JSON for one staging Worker. Closed flags stay unset or empty. */
export function buildStagingWorkerConfig(input: StagingConfigInput): Record<string, unknown> {
  if (!STAGING_WORKER_NAMES.includes(input.name)) {
    throw new Error("staging publication only accepts the two staging worker names");
  }
  const id = workerId(input.name);
  const config: Record<string, unknown> = {
    name: input.name,
    main: join(input.bundleDir, `${id}.mjs`),
    account_id: input.accountId,
    workers_dev: true,
    compatibility_date: id === "ap-relay" ? "2025-07-01" : "2026-12-01",
    compatibility_flags: ["nodejs_compat"],
    // Request URLs of access pages carry secret-bearing tokens: keep console logs, drop invocation logs.
    observability: { enabled: true, logs: { enabled: true, invocation_logs: false } },
    vars: {
      APP_ENV: "staging",
      ...(id === "mcp-plugin"
        ? {
            HOSTED_SITE_APPROVALS_ENABLED: String(input.siteApprovals === true),
            PAIRING_PAGE_V2_ENABLED: String(input.pairingPageV2 === true),
          }
        : {}),
      PRESENCE_AUDIENCE: "",
      PRESENCE_CONTROLLERS: "{}",
    },
  };

  if (id === "mcp-plugin") {
    config.durable_objects = {
      bindings: [{ name: "PAIRING_SESSIONS", class_name: "PairingSessionDurableObject" }],
    };
    config.migrations = [
      { tag: "v1-pairing-sessions", new_sqlite_classes: ["PairingSessionDurableObject"] },
    ];
  }

  if (id === "ap-relay") {
    config.durable_objects = {
      bindings: [
        { name: "PEER_RELAY_DO", class_name: "PeerRelayDurableObject" },
        { name: "CONNECTION_GATEWAY_DO", class_name: "ConnectionGatewayDurableObject" },
        { name: "PRESENCE_BINDING_DO", class_name: "PresenceBindingDurableObject" },
      ],
    };
    config.migrations = [
      { tag: "v1", new_sqlite_classes: ["PeerRelayDurableObject"] },
      { tag: "v2-connection-gateway", new_sqlite_classes: ["ConnectionGatewayDurableObject"] },
      { tag: "v3-presence-binding", new_sqlite_classes: ["PresenceBindingDurableObject"] },
    ];
    config.triggers = { crons: ["0 4 * * *"] };
    config.d1_databases = [
      {
        binding: "DB",
        database_name: "grokbot-bitwarden-db-staging",
        database_id: input.databaseId,
      },
    ];
    config.kv_namespaces = [{ binding: "STATUS_KV", id: input.namespaceId }];
  }

  return config;
}

function requiredEnv(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim() ?? "";
  if (!value) throw new Error(`staging publication requires ${key}`);
  return value;
}

function redact(text: string, secret: string): string {
  return secret ? text.split(secret).join("[redacted]") : text;
}

async function defaultRun(
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<CommandResult> {
  const child = Bun.spawn(args, {
    cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, output: `${stdout}\n${stderr}` };
}

/** Deploys only the two staging Workers. The summary names those Workers and omits the token. */
export async function publishStagingWorkers(
  options: PublishStagingOptions,
): Promise<StagingPublication> {
  const env = options.env;
  const token = requiredEnv(env, "CLOUDFLARE_API_TOKEN");
  const accountId = requiredEnv(env, "CLOUDFLARE_ACCOUNT_ID");
  const databaseId = requiredEnv(env, "CLOUDFLARE_D1_DATABASE_ID");
  const namespaceId = requiredEnv(env, "CLOUDFLARE_STATUS_KV_ID");
  const repoRoot = options.repoRoot ?? resolve(import.meta.dir, "..");
  const scratch = await mkdtemp(join(tmpdir(), "gbb-staging-publish-"));

  try {
    const bundleDir = join(scratch, "bundles");
    await mkdir(bundleDir, { recursive: true });
    if (options.prepareBundles) await options.prepareBundles(bundleDir);
    else await buildWorkerArtifacts(repoRoot, bundleDir, options.sourceSha);

    const configs = STAGING_WORKER_NAMES.map((name) =>
      buildStagingWorkerConfig({
        name,
        accountId,
        databaseId,
        namespaceId,
        bundleDir,
        siteApprovals: env.HOSTED_SITE_APPROVALS_ENABLED === "true",
        pairingPageV2: env.PAIRING_PAGE_V2_ENABLED === "true",
      }),
    );
    const configDir = join(scratch, "config");
    await mkdir(configDir, { recursive: true });
    const run = options.run ?? defaultRun;
    const logs: string[] = [];

    for (const config of configs) {
      const path = join(configDir, `${String(config.name)}.json`);
      await writeFile(path, `${JSON.stringify(config)}\n`);
      const result = await run(
        ["wrangler", "deploy", "--no-bundle", "--config", path],
        repoRoot,
        env,
      );
      logs.push(redact(result.output, token));
      if (result.exitCode !== 0) {
        throw new Error(`staging deploy failed for ${String(config.name)}`);
      }
    }

    const summary = `staging workers: ${STAGING_WORKER_NAMES.join(" ")}`;
    if (summary.includes(token) || logs.some((line) => line.includes(token))) {
      throw new Error("staging summary contained the API token");
    }
    return { workers: [...STAGING_WORKER_NAMES], summary, configs };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function sourceSha(repoRoot: string): Promise<string> {
  const child = Bun.spawn(["git", "rev-parse", "HEAD"], {
    cwd: repoRoot,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout] = await Promise.all([child.exited, new Response(child.stdout).text()]);
  const sha = stdout.trim();
  if (code !== 0 || !/^[0-9a-f]{40}$/.test(sha))
    throw new Error("staging publication needs a git SHA");
  return sha;
}

if (import.meta.main) {
  try {
    const published = await publishStagingWorkers({
      sourceSha: await sourceSha(resolve(import.meta.dir, "..")),
      env: process.env,
    });
    console.log(published.summary);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "staging publication failed");
    process.exitCode = 1;
  }
}
