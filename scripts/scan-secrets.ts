import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

import allowances from "./secret-scanner-allowlist.json";

type Scanner = "gitleaks" | "trufflehog";
type Mode = "pre-commit" | "pre-push";
interface Allowance {
  scanner: string;
  rule: string;
  path: string;
  candidateSha256: string;
  reason: string;
}
export interface ScanResult {
  status: "clean" | "blocked" | "error";
  files: number;
  counts: Record<Scanner, number>;
}
interface Options {
  cwd: string;
  mode: Mode;
  input?: string;
  tools?: Record<Scanner, string>;
  environment?: NodeJS.ProcessEnv;
}

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const objectId = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const zero = /^0+$/;

/** Capture every byte privately. Neither scanner diagnostics nor Git-controlled text reaches hook output. */
async function command(
  argv: string[],
  cwd: string,
  input = "",
  timeout = 60_000,
  environment?: NodeJS.ProcessEnv,
) {
  const child = Bun.spawn(argv, {
    cwd,
    env: environment ?? process.env,
    stdin: new TextEncoder().encode(input),
    stdout: "pipe",
    stderr: "pipe",
    timeout,
  });
  const [out, , code] = await Promise.all([
    new Response(child.stdout).arrayBuffer(),
    new Response(child.stderr).arrayBuffer(),
    child.exited,
  ]);
  if (child.signalCode) throw new Error("PROCESS_FAILED");
  return {
    bytes: new Uint8Array(out),
    out: new TextDecoder("utf-8", { fatal: true }).decode(out),
    code,
  };
}
async function git(cwd: string, args: string[], input = "", environment?: NodeJS.ProcessEnv) {
  const result = await command(
    ["git", "--no-replace-objects", ...args],
    cwd,
    input,
    60_000,
    environment,
  );
  if (result.code !== 0) throw new Error("GIT_FAILED");
  return result;
}

async function materialize(options: Options, directory: string) {
  const readGit = (args: string[]) => git(options.cwd, args, "", options.environment);
  const files = new Map<string, string>();
  const seen = new Set<string>();
  let sequence = 0;
  async function message(content: Uint8Array, path: string) {
    const target = join(directory, String(sequence++), "message.txt");
    await mkdir(dirname(target), { mode: 0o700 });
    await Bun.write(target, content);
    await chmod(target, 0o600);
    files.set(target, path);
  }
  async function blob(path: string, id: string, mode: string) {
    if (!["100644", "100755", "120000"].includes(mode) || !objectId.test(id))
      throw new Error("UNSUPPORTED_INDEX");
    if (!path || path.split("/").some((part) => !part || part === "." || part === ".."))
      throw new Error("UNSAFE_PATH");
    const key = `${id}\0${path}`;
    if (seen.has(key)) return;
    seen.add(key);
    const target = resolve(directory, String(sequence++), path);
    if (!target.startsWith(directory + sep)) throw new Error("UNSAFE_PATH");
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    // Stream arbitrary binary blobs instead of decoding them or retaining full copies in memory.
    const blobProcess = Bun.spawn(["git", "--no-replace-objects", "cat-file", "blob", id], {
      cwd: options.cwd,
      env: options.environment ?? process.env,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 60_000,
    });
    const [, , code] = await Promise.all([
      Bun.write(target, new Response(blobProcess.stdout)),
      new Response(blobProcess.stderr).arrayBuffer(),
      blobProcess.exited,
    ]);
    if (code !== 0 || blobProcess.signalCode) throw new Error("GIT_BLOB_FAILED");
    await chmod(target, 0o600);
    files.set(target, path);
  }
  if (options.mode === "pre-commit") {
    const changed = new Set(
      (
        await readGit([
          "diff",
          "--cached",
          "--name-only",
          "-z",
          "--diff-filter=ACMT",
          "--no-renames",
        ])
      ).out
        .split("\0")
        .filter(Boolean),
    );
    const entries = (await readGit(["ls-files", "--stage", "-z"])).out.split("\0").filter(Boolean);
    for (const entry of entries) {
      const tab = entry.indexOf("\t");
      const [mode, id, stage] = entry.slice(0, tab).split(" ");
      if (tab < 0 || stage !== "0") throw new Error("UNMERGED_INDEX");
      if (!changed.has(entry.slice(tab + 1))) continue;
      await blob(entry.slice(tab + 1), id!, mode!);
    }
  } else {
    const lines = options.input?.trim().split("\n").filter(Boolean);
    if (!lines?.length) throw new Error("MISSING_PUSH_REFS");
    const commits = new Set<string>();
    const tags = new Set<string>();
    for (const line of lines) {
      const refs = line.trim().split(/\s+/);
      if (refs.length !== 4 || !objectId.test(refs[1]!) || !objectId.test(refs[3]!))
        throw new Error("INVALID_PUSH_REFS");
      if (zero.test(refs[1]!)) continue; // Deleting a remote ref publishes no content.
      if ((await readGit(["rev-parse", "--is-shallow-repository"])).out.trim() !== "false")
        throw new Error("INCOMPLETE_HISTORY");
      const local = refs[1]!;
      const remote = refs[3]!;
      // Tags publish their annotations even if the pointed-to commit already exists remotely.
      let target = local;
      while (true) {
        const type = (await readGit(["cat-file", "-t", target])).out.trim();
        if (type === "commit") break;
        if (type !== "tag") throw new Error("UNSUPPORTED_REF_TARGET");
        const tag = await readGit(["cat-file", "-p", target]);
        if (!tags.has(target)) {
          await message(tag.bytes, "@tag-annotation");
          tags.add(target);
        }
        const next = /^object ([a-f0-9]{40}(?:[a-f0-9]{24})?)\n/.exec(tag.out)?.[1];
        if (!next) throw new Error("INVALID_TAG");
        target = next;
      }
      const args = ["rev-list", local, ...(zero.test(remote) ? [] : [`^${remote}`])];
      for (const commit of (await readGit(args)).out.trim().split("\n").filter(Boolean))
        commits.add(commit);
    }
    for (const commit of commits) {
      if (!objectId.test(commit)) throw new Error("INVALID_COMMIT");
      // -m compares every merge parent, including content introduced only by merge resolution.
      const changed = (
        await readGit([
          "diff-tree",
          "--root",
          "-r",
          "-m",
          "--no-commit-id",
          "--name-only",
          "-z",
          commit,
        ])
      ).out
        .split("\0")
        .filter(Boolean);
      for (const path of new Set(changed)) {
        const entries = (
          await readGit(["ls-tree", "-rz", "--full-tree", commit, "--", `:(literal)${path}`])
        ).out
          .split("\0")
          .filter(Boolean);
        for (const entry of entries) {
          const tab = entry.indexOf("\t");
          const [mode, type, id] = entry.slice(0, tab).split(" ");
          if (tab < 0 || type !== "blob") throw new Error("UNSUPPORTED_TREE");
          await blob(entry.slice(tab + 1), id!, mode!);
        }
      }
      await message(
        (await readGit(["show", "-s", "--format=%B", commit])).bytes,
        "@commit-message",
      );
    }
  }
  return files;
}

function findingAllowed(
  scanner: Scanner,
  rule: unknown,
  candidate: unknown,
  file: unknown,
  files: Map<string, string>,
) {
  if (
    typeof rule !== "string" ||
    typeof candidate !== "string" ||
    !candidate ||
    typeof file !== "string"
  )
    throw new Error("INVALID_REPORT");
  const path = files.get(resolve(file));
  if (!path) throw new Error("INVALID_REPORT_PATH");
  return (allowances as Allowance[]).some(
    (a) =>
      a.scanner === scanner &&
      a.rule === rule &&
      a.path === path &&
      a.candidateSha256 === sha(candidate),
  );
}

/** The only result crossing this module boundary is fixed status and counts, never candidate values. */
export async function scanSecrets(options: Options): Promise<ScanResult> {
  const counts = { gitleaks: 0, trufflehog: 0 };
  const outcome: ScanResult = { status: "error", files: 0, counts };
  let directory: string | undefined;
  let size = 0;
  try {
    const tools = options.tools ?? { gitleaks: "gitleaks", trufflehog: "trufflehog" };
    for (const [scanner, version] of [
      ["gitleaks", "8.30.1"],
      ["trufflehog", "3.100.1"],
    ] as const) {
      const result = await command(
        [tools[scanner], scanner === "gitleaks" ? "version" : "--version"],
        options.cwd,
        "",
        60_000,
        options.environment,
      );
      if (
        result.code !== 0 ||
        !new RegExp(`(^|[^0-9.])${version.replaceAll(".", "\\.")}([^0-9.]|$)`).test(result.out)
      )
        throw new Error("SCANNER_VERSION");
    }
    directory = await mkdtemp(join(tmpdir(), "gbb-secret-scan-"));
    await chmod(directory, 0o700);
    const snapshot = join(directory, "snapshot");
    await mkdir(snapshot, { mode: 0o700 });
    const files = await materialize(options, snapshot);
    size = files.size;
    const config = join(directory, "gitleaks.toml");
    const ignore = join(directory, "empty.ignore");
    await Bun.write(config, "[extend]\nuseDefault = true\n");
    await Bun.write(ignore, "");
    const reports = await Promise.all([
      command(
        [
          tools.gitleaks,
          "dir",
          snapshot,
          "--config",
          config,
          "--gitleaks-ignore-path",
          ignore,
          "--ignore-gitleaks-allow",
          "--no-banner",
          "--no-color",
          "--log-level",
          "error",
          "--report-format",
          "json",
          "--report-path",
          "-",
          "--exit-code",
          "1",
        ],
        options.cwd,
        "",
        60_000,
        options.environment,
      ),
      command(
        [
          tools.trufflehog,
          "filesystem",
          snapshot,
          "--json",
          "--no-verification",
          "--no-update",
          "--no-verification-cache",
          "--no-ignore-tag",
          "--results=verified,unverified,unknown",
          "--fail",
          "--fail-on-scan-errors",
          "--log-level=-1",
          "--concurrency=2",
        ],
        options.cwd,
        "",
        60_000,
        options.environment,
      ),
    ]);
    for (const [index, scanner] of (["gitleaks", "trufflehog"] as const).entries()) {
      const result = reports[index]!;
      if (![0, scanner === "gitleaks" ? 1 : 183].includes(result.code))
        throw new Error("SCANNER_FAILED");
      const findings =
        scanner === "gitleaks"
          ? JSON.parse(result.out || "[]")
          : result.out
              .trim()
              .split("\n")
              .filter(Boolean)
              .map((line) => JSON.parse(line));
      if (!Array.isArray(findings) || (result.code !== 0 && !findings.length))
        throw new Error("INVALID_REPORT");
      for (const item of findings) {
        const allowed =
          scanner === "gitleaks"
            ? findingAllowed(scanner, item.RuleID, item.Secret, item.File, files)
            : findingAllowed(
                scanner,
                item.DetectorName,
                item.Raw,
                item.SourceMetadata?.Data?.Filesystem?.file,
                files,
              );
        if (!allowed) counts[scanner]++;
      }
    }
    outcome.status = counts.gitleaks || counts.trufflehog ? "blocked" : "clean";
  } catch {
    outcome.status = "error";
  } finally {
    if (directory)
      await rm(directory, { recursive: true, force: true }).catch(() => {
        outcome.status = "error";
      });
  }
  outcome.files = size;
  return outcome;
}

if (import.meta.main) {
  const mode = process.argv[2];
  if (mode !== "pre-commit" && mode !== "pre-push") {
    console.error("secret-scan: ERROR (expected pre-commit or pre-push)");
    process.exitCode = 1;
  } else {
    const result = await scanSecrets({
      cwd: process.cwd(),
      mode,
      input: mode === "pre-push" ? await Bun.stdin.text() : "",
    });
    console.log(
      `secret-scan: ${result.status.toUpperCase()} (files=${result.files}, gitleaks=${result.counts.gitleaks}, trufflehog=${result.counts.trufflehog})`,
    );
    if (result.status !== "clean") process.exitCode = 1;
  }
}
