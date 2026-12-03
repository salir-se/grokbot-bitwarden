/**
 * Copies OpenTofu-created Cloudflare API token values into the root SOPS files
 * mise and Wrangler already load. The command prints only file names.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const TOKEN_OUTPUT_KEY = "CLOUDFLARE_API_TOKEN";

/** Deployment name in OpenTofu -> root SOPS file Wrangler loads for that environment. */
export const DEPLOYMENT_FILES = {
  "grokbot-staging": ".env.staging.enc.json",
  "grokbot-production": ".env.production.enc.json",
} as const;

export type TokenDeployment = keyof typeof DEPLOYMENT_FILES;

export interface PlannedSeal {
  deployment: TokenDeployment;
  file: (typeof DEPLOYMENT_FILES)[TokenDeployment];
  token: string;
}

export interface SealIo {
  read: (file: string) => Promise<Record<string, unknown>>;
  write: (file: string, body: Record<string, string>) => Promise<void>;
}

/** Turns `tofu output -json token_values` into seal instructions. Errors name keys, never values. */
export function planSeals(raw: unknown): PlannedSeal[] {
  const record = decodeTokenOutput(raw);
  const plans: PlannedSeal[] = [];

  for (const [key, value] of Object.entries(record)) {
    if (!isDeployment(key)) {
      throw new Error(`unexpected token output key: ${key}`);
    }
    if (value === null || value === "") {
      continue;
    }
    if (typeof value !== "string") {
      throw new Error(`token value for ${key} is not a string`);
    }
    plans.push({ deployment: key, file: DEPLOYMENT_FILES[key], token: value });
  }

  return plans;
}

/** Merges each new token into that environment file. Existing non-token keys stay. */
export async function applySeals(plans: readonly PlannedSeal[], io: SealIo): Promise<string[]> {
  if (plans.length === 0) {
    return ["no new token values"];
  }

  const lines: string[] = [];
  for (const plan of plans) {
    const current = await io.read(plan.file);
    const body: Record<string, string> = {};
    for (const [key, value] of Object.entries(current)) {
      if (key === "sops" || typeof value !== "string") {
        continue;
      }
      body[key] = value;
    }
    body[TOKEN_OUTPUT_KEY] = plan.token;
    await io.write(plan.file, body);
    lines.push(`sealed ${plan.file}`);
  }
  return lines;
}

/** Reads a tofu JSON file and seals it with sops. Plaintext stays in a temporary directory. */
export async function sealOutputFile(outputPath: string, repoRoot: string): Promise<string[]> {
  const raw = JSON.parse(await Bun.file(outputPath).text()) as unknown;
  const plans = planSeals(raw);
  return applySeals(plans, {
    read: (file) => readEncrypted(repoRoot, file),
    write: (file, body) => writeEncrypted(repoRoot, file, body),
  });
}

function decodeTokenOutput(raw: unknown): Record<string, unknown> {
  const parsed = typeof raw === "string" ? parseJson(raw) : raw;
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("token output is not an object");
  }
  return parsed as Record<string, unknown>;
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Error("token output is not json");
  }
}

function isDeployment(key: string): key is TokenDeployment {
  return Object.hasOwn(DEPLOYMENT_FILES, key);
}

async function readEncrypted(repoRoot: string, file: string): Promise<Record<string, unknown>> {
  const dest = join(repoRoot, file);
  if (!(await Bun.file(dest).exists())) {
    return {};
  }
  const dir = mkdtempSync(join(tmpdir(), "gbb-token-read-"));
  const plain = join(dir, "plain.json");
  try {
    runSops(repoRoot, ["decrypt", "--output", plain, dest]);
    return JSON.parse(await Bun.file(plain).text()) as Record<string, unknown>;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function writeEncrypted(
  repoRoot: string,
  file: string,
  body: Record<string, string>,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "gbb-token-write-"));
  const plain = join(dir, "plain.json");
  try {
    await Bun.write(plain, JSON.stringify(body, null, 2));
    runSops(repoRoot, [
      "encrypt",
      "--filename-override",
      file,
      "--output",
      join(repoRoot, file),
      plain,
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runSops(repoRoot: string, args: string[]): void {
  const result = spawnSync("sops", args, {
    cwd: repoRoot,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.status !== 0) {
    throw new Error(`sops ${args[0]} failed`);
  }
}

if (import.meta.main) {
  const outputPath = process.argv[2];
  if (!outputPath) {
    console.error("usage: bun scripts/cf-token-seal.ts <tofu-output.json>");
    process.exit(1);
  }
  try {
    const lines = await sealOutputFile(outputPath, resolve(import.meta.dir, ".."));
    for (const line of lines) {
      console.log(line);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "seal failed");
    process.exit(1);
  }
}
