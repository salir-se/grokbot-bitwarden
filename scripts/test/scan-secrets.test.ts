import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { scanSecrets } from "../scan-secrets.ts";

// These contracts launch Git/scanner subprocesses; allow bounded CI scheduling latency.
// Hooks export their caller's absolute Git directory/index. Fixture children must never inherit it.
const cleanEnv = () =>
  Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
async function git(cwd: string, ...args: string[]) {
  const p = Bun.spawn(["git", ...args], { cwd, env: cleanEnv(), stdout: "pipe", stderr: "pipe" });
  const out = await new Response(p.stdout).text();
  if ((await p.exited) !== 0) throw new Error("Fixture Git failed");
  return out.trim();
}
async function fixture() {
  const cwd = await mkdtemp(join(tmpdir(), "gbb-secret-unit-"));
  await git(cwd, "init", "-q");
  await git(cwd, "config", "user.name", "Fixture");
  await git(cwd, "config", "user.email", "fixture@example.test");
  await writeFile(join(cwd, "safe.txt"), "safe");
  await git(cwd, "add", ".");
  const tools = { gitleaks: join(cwd, "gitleaks"), trufflehog: join(cwd, "trufflehog") };
  for (const [scanner, file] of Object.entries(tools)) {
    await writeFile(
      file,
      `#!${process.execPath}
const args = process.argv.slice(2);
if (args.includes("version") || args.includes("--version")) { console.log(${JSON.stringify(scanner === "gitleaks" ? "8.30.1" : "trufflehog 3.100.1")}); process.exit(0); }
const settings = await Bun.file(${JSON.stringify(join(cwd, "settings.json"))}).json();
if (settings.failure) { console.error(settings.candidate); process.exit(2); }
if (settings.malformed) { console.log(settings.candidate); process.exit(0); }
if (${JSON.stringify(scanner)} === "trufflehog") {
  const required = ["--no-verification","--no-update","--no-verification-cache","--no-ignore-tag","--results=verified,unverified,unknown","--fail-on-scan-errors"];
  if (required.some(x => !args.includes(x))) process.exit(2);
  if (settings.truffleFinding) {
    const root = args[1];
    const paths = [...new Bun.Glob("**/*").scanSync({cwd:root,onlyFiles:true,dot:true})];
    for (const path of paths) if ((await Bun.file(root+"/"+path).text()).includes(settings.candidate)) {
      console.log(JSON.stringify({ DetectorName:"URI", Raw:settings.candidate, SourceMetadata:{Data:{Filesystem:{file:root+"/"+path}}} }));
    }
    process.exit(183);
  }
  process.exit(0);
}
if (!args.includes("--ignore-gitleaks-allow")) process.exit(2);
const config = await Bun.file(args[args.indexOf("--config")+1]).text();
if (config !== "[extend]\\nuseDefault = true\\n") process.exit(2);
const root = args[1];
const paths = [...new Bun.Glob("**/*").scanSync({cwd:root,onlyFiles:true,dot:true})];
const hits = [];
for (const path of paths) {
  const text = await Bun.file(root+"/"+path).text();
  if (text.includes(settings.candidate)) hits.push({ RuleID: settings.rule ?? "generic-api-key", Secret: settings.candidate, File: settings.escape ? "/outside-report" : root+"/"+path });
}
console.log(JSON.stringify(hits)); process.exit(hits.length ? 1 : 0);
`,
    );
    await chmod(file, 0o700);
  }
  await writeFile(join(cwd, "settings.json"), JSON.stringify({ candidate: "no-match" }));
  return {
    cwd,
    environment: cleanEnv(),
    tools,
    settings: (value: object) => writeFile(join(cwd, "settings.json"), JSON.stringify(value)),
    cleanup: () => rm(cwd, { recursive: true, force: true }),
  };
}

test("precise public-vector allowances retain path, rule and candidate boundaries", async () => {
  // Given: the published deterministic vector is staged at its reviewed repository path
  const f = await fixture();
  const path = "packages/common/test/fixtures/protocol-v0-vectors.json";
  const vector = await Bun.file(resolve(import.meta.dir, "../../", path)).json();
  try {
    await mkdir(join(f.cwd, "packages/common/test/fixtures"), { recursive: true });
    await writeFile(join(f.cwd, path), JSON.stringify(vector));
    await git(f.cwd, "add", path);
    await f.settings({ candidate: vector.rekeyed.key });

    // When: both scanners run with their provider rules and offline flags intact
    expect((await scanSecrets({ ...f, mode: "pre-commit" })).status).toBe("clean");

    // Then: the same public bytes elsewhere and another detector rule still block
    await writeFile(join(f.cwd, "other-test.json"), JSON.stringify(vector));
    await git(f.cwd, "add", "other-test.json");
    expect((await scanSecrets({ ...f, mode: "pre-commit" })).counts.gitleaks).toBe(1);
    await f.settings({ candidate: vector.rekeyed.key, rule: "unreviewed-rule" });
    expect((await scanSecrets({ ...f, mode: "pre-commit" })).counts.gitleaks).toBe(2);

    // And: replacing the value at the allowed path never grants a file-wide exemption
    await writeFile(join(f.cwd, path), "different-candidate");
    await git(f.cwd, "add", path);
    await f.settings({ candidate: "different-candidate" });
    expect((await scanSecrets({ ...f, mode: "pre-commit" })).counts.gitleaks).toBe(1);
  } finally {
    await f.cleanup();
  }
}, 30_000);

test("missing tools, scanner failures, malformed reports and escaped report paths fail closed", async () => {
  // Given: scanners may fail without producing a trustworthy complete result
  const f = await fixture();
  try {
    expect(
      (
        await scanSecrets({
          ...f,
          mode: "pre-commit",
          tools: { ...f.tools, gitleaks: join(f.cwd, "missing") },
        })
      ).status,
    ).toBe("error");
    for (const value of [{ failure: true }, { malformed: true }, { escape: true }]) {
      await f.settings({ ...value, candidate: "safe" });

      // When: a tool reports failure, invalid JSON, or a path outside the Git snapshot
      const result = await scanSecrets({ ...f, mode: "pre-commit" });

      // Then: the hook receives only a fixed error with no candidate in any returned metadata
      expect(result.status).toBe("error");
      expect(JSON.stringify(result)).not.toContain("safe");
    }
    // And: unverified TruffleHog results are retained rather than dropped or mistaken for scanner errors
    await f.settings({ candidate: "safe", truffleFinding: true });
    const unverified = await scanSecrets({ ...f, mode: "pre-commit" });
    expect(unverified.status).toBe("blocked");
    expect(unverified.counts.trufflehog).toBe(1);
  } finally {
    await f.cleanup();
  }
}, 30_000);

test("symlink target text is scanned without reading its external target or changing the index", async () => {
  // Given: a staged symlink points at an untracked private fixture file
  const f = await fixture();
  try {
    await writeFile(join(f.cwd, "private-target"), "untracked-fixture-candidate");
    await symlink(join(f.cwd, "private-target"), join(f.cwd, "link"));
    await git(f.cwd, "add", "link");
    const before = await git(f.cwd, "write-tree");
    await f.settings({ candidate: "untracked-fixture-candidate" });

    // When: the actual indexed blob is scanned as regular text instead of following the symlink
    expect((await scanSecrets({ ...f, mode: "pre-commit" })).status).toBe("clean");
    await f.settings({ candidate: "private-target" });

    // Then: target-name content is scanned, target-file content is untouched, and the index is unchanged
    expect((await scanSecrets({ ...f, mode: "pre-commit" })).counts.gitleaks).toBe(1);
    expect(await git(f.cwd, "write-tree")).toBe(before);
  } finally {
    await f.cleanup();
  }
}, 30_000);

test("pre-commit scans only modified index blobs, treating renames as additions and excluding deletion", async () => {
  // Given: an unchanged tracked fixture contains a finding and an unrelated safe file is newly staged
  const f = await fixture();
  try {
    await writeFile(join(f.cwd, "tracked.txt"), "tracked-candidate");
    await git(f.cwd, "add", "tracked.txt");
    await git(f.cwd, "commit", "-qm", "Initial tracked fixture");
    await writeFile(join(f.cwd, "safe.txt"), "new safe content");
    await git(f.cwd, "add", "safe.txt");
    await f.settings({ candidate: "tracked-candidate" });

    // When: the hook selects only modified/added/typechanged index entries
    const unrelated = await scanSecrets({ ...f, mode: "pre-commit" });

    // Then: unchanged tracked content is not scanned, while a renamed staged path is scanned as an addition
    expect(unrelated.status).toBe("clean");
    expect(unrelated.files).toBe(1);
    await git(f.cwd, "mv", "tracked.txt", "renamed with spaces.txt");
    expect((await scanSecrets({ ...f, mode: "pre-commit" })).counts.gitleaks).toBe(1);
    await git(f.cwd, "rm", "-f", "renamed with spaces.txt");
    expect((await scanSecrets({ ...f, mode: "pre-commit" })).files).toBe(1);
  } finally {
    await f.cleanup();
  }
}, 30_000);

test("push ranges include merge-only content and messages while deletion and malformed refs are safe", async () => {
  // Given: two safe parents have a merge result containing a synthetic finding
  const f = await fixture();
  try {
    await git(f.cwd, "commit", "-qm", "Base");
    const base = await git(f.cwd, "rev-parse", "HEAD");
    const safeTree = await git(f.cwd, "write-tree");
    const parent = await git(f.cwd, "commit-tree", safeTree, "-p", base, "-m", "Other parent");
    await writeFile(join(f.cwd, "merge-only.txt"), "merge-candidate");
    await git(f.cwd, "add", "merge-only.txt");
    const tree = await git(f.cwd, "write-tree");
    const merge = await git(f.cwd, "commit-tree", tree, "-p", base, "-p", parent, "-m", "Merge");
    const line = (local: string, remote = base) =>
      `refs/heads/main ${local} refs/heads/main ${remote}\n`;
    await f.settings({ candidate: "merge-candidate" });

    // When: a merge commit is outgoing, every parent's result is considered
    expect(
      (await scanSecrets({ ...f, mode: "pre-push", input: line(merge) })).counts.gitleaks,
    ).toBe(1);
    const message = await git(
      f.cwd,
      "commit-tree",
      safeTree,
      "-p",
      base,
      "-m",
      "message-candidate",
    );
    await f.settings({ candidate: "message-candidate" });

    // Then: commit messages are scanned even without file changes, and deleted refs publish nothing
    expect(
      (await scanSecrets({ ...f, mode: "pre-push", input: line(message) })).counts.gitleaks,
    ).toBe(1);
    expect((await scanSecrets({ ...f, mode: "pre-push", input: line("0".repeat(40)) })).files).toBe(
      0,
    );
    // And: an annotation is outgoing content even when its target commit is already remote
    await git(f.cwd, "tag", "-a", "scanner-tag", base, "-m", "message-candidate");
    const tag = await git(f.cwd, "rev-parse", "refs/tags/scanner-tag");
    expect((await scanSecrets({ ...f, mode: "pre-push", input: line(tag) })).counts.gitleaks).toBe(
      1,
    );
    for (const input of ["", "not refs", line(base, "f".repeat(40))])
      expect((await scanSecrets({ ...f, mode: "pre-push", input })).status).toBe("error");
  } finally {
    await f.cleanup();
  }
}, 30_000);

test("incomplete history and unsupported index entries cannot silently pass", async () => {
  // Given: a shallow checkout cannot prove the complete outgoing history
  const f = await fixture();
  try {
    await git(f.cwd, "commit", "-qm", "Base");
    const tip = await git(f.cwd, "rev-parse", "HEAD");
    await writeFile(join(f.cwd, ".git/shallow"), tip + "\n");

    // When: a new branch attempts to publish its reachable history
    expect(
      (
        await scanSecrets({
          ...f,
          mode: "pre-push",
          input: `refs/heads/main ${tip} refs/heads/main ${"0".repeat(40)}\n`,
        })
      ).status,
    ).toBe("error");
    await rm(join(f.cwd, ".git/shallow"));
    await git(f.cwd, "update-index", "--add", "--cacheinfo", `160000,${tip},submodule`);

    // Then: unsupported submodule contents also fail closed instead of being omitted from a clean result
    expect((await scanSecrets({ ...f, mode: "pre-commit" })).status).toBe("error");
  } finally {
    await f.cleanup();
  }
}, 30_000);

test("Git fixtures never inherit the caller's absolute index during hooks", async () => {
  // Given: a hook caller exports its own Git directory and absolute index path
  const caller = await fixture();
  try {
    const before = await git(caller.cwd, "write-tree");
    const indexPath = join(caller.cwd, ".git/index");
    const indexHash = () =>
      Bun.file(indexPath)
        .arrayBuffer()
        .then((bytes) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex"));
    const beforeHash = await indexHash();
    const stagedPaths = await git(caller.cwd, "diff", "--cached", "--name-only", "-z");
    const child = Bun.spawn(
      [process.execPath, "test", import.meta.path, "--test-name-pattern", "precise public-vector"],
      {
        cwd: resolve(import.meta.dir, "../.."),
        env: {
          ...process.env,
          GIT_DIR: join(caller.cwd, ".git"),
          GIT_WORK_TREE: caller.cwd,
          GIT_INDEX_FILE: join(caller.cwd, ".git/index"),
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    // When: an imported scanner contract test creates and scans its own isolated Git fixture
    const [, , code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);

    // Then: its results remain correct and the caller's actual staged tree is unchanged
    expect(code).toBe(0);
    expect(await indexHash()).toBe(beforeHash);
    expect(await git(caller.cwd, "diff", "--cached", "--name-only", "-z")).toBe(stagedPaths);
    expect(await git(caller.cwd, "write-tree")).toBe(before);
  } finally {
    await caller.cleanup();
  }
}, 30_000);
