import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const script = resolve(import.meta.dir, "../scan-secrets.ts");
const tools = ["gitleaks@8.30.1", "trufflehog@3.100.1"].map((tool) => {
  const result = Bun.spawnSync(["mise", "where", tool], {
    cwd: resolve(import.meta.dir, "../.."),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0)
    throw new Error("Install the pinned secret scanners with mise install");
  return result.stdout.toString().trim();
});
const cleanEnv = () =>
  Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
const scannerEnv = () => ({ ...cleanEnv(), PATH: [...tools, process.env.PATH].join(":") });
async function git(cwd: string, ...args: string[]) {
  const p = Bun.spawn(["git", ...args], { cwd, env: cleanEnv(), stdout: "pipe", stderr: "pipe" });
  const out = await new Response(p.stdout).text();
  if ((await p.exited) !== 0) throw new Error("Fixture Git command failed");
  return out.trim();
}
async function scan(cwd: string, mode: string, input = "", extraEnv: NodeJS.ProcessEnv = {}) {
  const p = Bun.spawn([process.execPath, script, mode], {
    cwd,
    env: { ...scannerEnv(), ...extraEnv },
    stdin: new TextEncoder().encode(input),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
    p.exited,
  ]);
  return { code, text: out + err };
}

test("reviewed synthetic URI allowances cover historical paths without exempting other paths or values", async () => {
  // Given: reviewed non-service userinfo examples appear under old docs and origin-test paths.
  for (const example of [
    {
      path: "docs/well-architected/02-operational-excellence-and-performance.md",
      source: "docs/reviews/well-architected/02-operational-excellence-and-performance.md",
      digest: "ae7c9f95165aff0b836da5283e9c119d1c8d7ad9d169aba95874044b1b03fd55",
    },
    {
      path: "packages/mcp-plugin/test/public-origin.test.ts",
      source: "packages/mcp-plugin/test/public-origin.test.ts",
      digest: "626a5f10243cc2a6056a12a3f3afae0b725d7093d62eadde04983f9d53618d6a",
    },
  ]) {
    const text = await Bun.file(resolve(import.meta.dir, "../..", example.source)).text();
    const candidate = [...text.matchAll(/[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`\\]+/gi)]
      .map((match) => match[0].replace(/[),.;]+$/, ""))
      .find(
        (value) => new Bun.CryptoHasher("sha256").update(value).digest("hex") === example.digest,
      );
    expect(candidate !== undefined).toBe(true);
    const root = await mkdtemp(join(tmpdir(), "gbb-reviewed-uri-"));
    try {
      await git(root, "init", "-q");
      const path = join(root, example.path);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, candidate!);
      await git(root, "add", ".");

      // When: both actual scanners inspect the exact reviewed example at its scoped path.
      const accepted = await scan(root, "pre-commit");

      // Then: the known placeholder is clean, while another path or different value still blocks.
      expect(accepted.code).toBe(0);
      expect(accepted.text).not.toContain(candidate!);
      await writeFile(join(root, "unreviewed.txt"), candidate!);
      await git(root, "add", ".");
      expect((await scan(root, "pre-commit")).code).toBe(1);
      await git(root, "rm", "-f", "unreviewed.txt");
      const different = new URL(candidate!);
      different.password = "another-synthetic-value";
      await writeFile(path, different.href);
      await git(root, "add", ".");
      const refused = await scan(root, "pre-commit");
      expect(refused.code).toBe(1);
      expect(refused.text).not.toContain(different.href);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}, 60000);

test("both real hook scanners reject indexed and outgoing historical credentials without printing them", async () => {
  // Given: an isolated repository contains no real credentials and an untracked synthetic token
  const root = await mkdtemp(join(tmpdir(), "gbb-secret-hooks-"));
  const token = ["gh", "p_", crypto.randomUUID().replaceAll("-", "") + "a1B2"].join("");
  try {
    await git(root, "init", "-q");
    await git(root, "config", "user.name", "Scanner fixture");
    await git(root, "config", "user.email", "scanner@example.test");
    await writeFile(join(root, "safe.txt"), "safe\n");
    await git(root, "add", "safe.txt");
    expect((await scan(root, "pre-commit")).code).toBe(0);
    await git(root, "commit", "-qm", "Initial safe content");
    const base = await git(root, "rev-parse", "HEAD");
    await mkdir(join(root, "folder with spaces"));
    const file = join(root, "folder with spaces", "credential.txt");
    await writeFile(file, `github_token=${token}\n`);
    expect((await scan(root, "pre-commit")).code).toBe(0);

    // When: the token is staged but the working tree is replaced with innocent content
    await git(root, "add", ".");
    await writeFile(file, "innocent working tree\n");
    const staged = await scan(root, "pre-commit");

    // Then: both actual scanners block the index and their captured output never exposes the token
    expect(staged.code).toBe(1);
    expect(staged.text).toContain("gitleaks=1");
    expect(staged.text).toContain("trufflehog=1");
    expect(staged.text).not.toContain(token);

    // And: Git's legitimate temporary index remains authoritative during a partial commit
    const alternate = join(root, ".git/alternate-index");
    await copyFile(join(root, ".git/index"), alternate);
    await git(root, "reset", "-q", "HEAD", "--", "folder with spaces/credential.txt");
    expect((await scan(root, "pre-commit")).code).toBe(0);
    const temporaryIndex = await scan(root, "pre-commit", "", {
      GIT_DIR: join(root, ".git"),
      GIT_WORK_TREE: root,
      GIT_INDEX_FILE: alternate,
    });
    expect(temporaryIndex.code).toBe(1);
    expect(temporaryIndex.text).toContain("gitleaks=1");
    expect(temporaryIndex.text).toContain("trufflehog=1");
    expect(temporaryIndex.text).not.toContain(token);
    await copyFile(alternate, join(root, ".git/index"));

    // And: a later deletion cannot hide a credential in an outgoing intermediate commit or new branch
    await git(root, "commit", "-qm", "Synthetic credential for scanner test");
    await git(root, "rm", "-f", "folder with spaces/credential.txt");
    await git(root, "commit", "-qm", "Remove synthetic credential");
    const tip = await git(root, "rev-parse", "HEAD");
    for (const remote of [base, "0".repeat(40)]) {
      const pushed = await scan(
        root,
        "pre-push",
        `refs/heads/main ${tip} refs/heads/main ${remote}\n`,
      );
      expect(pushed.code).toBe(1);
      expect(pushed.text).toContain("gitleaks=1");
      expect(pushed.text).toContain("trufflehog=1");
      expect(pushed.text).not.toContain(token);
    }
    // And: clean file blobs cannot hide the same synthetic token in an outgoing commit message
    const safeTree = await git(root, "rev-parse", `${base}^{tree}`);
    const message = await git(
      root,
      "commit-tree",
      safeTree,
      "-p",
      base,
      "-m",
      `github_token=${token}`,
    );
    const pushedMessage = await scan(
      root,
      "pre-push",
      `refs/heads/main ${message} refs/heads/main ${base}\n`,
    );
    expect(pushedMessage.code).toBe(1);
    expect(pushedMessage.text).toContain("gitleaks=1");
    expect(pushedMessage.text).toContain("trufflehog=1");
    expect(pushedMessage.text).not.toContain(token);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

test("application hook checks discard both diagnostic streams and reject arbitrary check names", async () => {
  // Given: an existing application check writes a synthetic token heavily to both output streams
  const root = await mkdtemp(join(tmpdir(), "gbb-private-hook-outcome-"));
  const token = ["gh", "p_", crypto.randomUUID().replaceAll("-", "") + "a1B2"].join("");
  const helper = resolve(import.meta.dir, "../run-private-hook-check.ts");
  async function run(check: string) {
    const p = Bun.spawn([process.execPath, helper, check], {
      cwd: root,
      env: cleanEnv(),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, code] = await Promise.all([
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
      p.exited,
    ]);
    return { code, text: out + err };
  }
  try {
    await writeFile(
      join(root, "package.json"),
      JSON.stringify({ scripts: { typecheck: `${process.execPath} diagnostics.ts` } }),
    );
    await writeFile(join(root, "private-input"), token);
    const script = `const value=await Bun.file("private-input").text(); process.stdout.write(value.repeat(65536)); process.stderr.write(value.repeat(65536));`;
    await writeFile(join(root, "diagnostics.ts"), script + "process.exit(1);");

    // When: the allowlisted check fails after emitting credential-bearing diagnostics
    const failed = await run("typecheck");

    // Then: output is bounded fixed metadata on failure, success and rejected arbitrary arguments
    expect(failed.code).toBe(1);
    expect(failed.text).toBe("hook-check: typecheck ERROR\n");
    await writeFile(join(root, "diagnostics.ts"), script);
    expect(await run("typecheck")).toEqual({ code: 0, text: "hook-check: typecheck CLEAN\n" });
    expect(await run(token)).toEqual({ code: 1, text: "hook-check: ERROR\n" });
    await writeFile(join(root, "diagnostics.ts"), "process.kill(process.pid, 'SIGTERM');");
    expect((await run("typecheck")).code).toBe(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("staged formatting keeps configured ignores and cannot follow working-tree symlink escapes", async () => {
  // Given: the index owns safe source while ignored syntax and working-tree symlinks remain private edits
  const root = await mkdtemp(join(tmpdir(), "gbb-staged-format-outcome-"));
  try {
    await git(root, "init", "-q");
    await mkdir(join(root, ".agents"));
    await mkdir(join(root, "directory"));
    await mkdir(join(root, "outside"));
    const ignored = "export const = ;\n";
    const outside = "outside bytes must remain unchanged\n";
    await writeFile(join(root, ".agents/ignored.ts"), ignored);
    await writeFile(join(root, "directory/escape.ts"), "export const safe={ok:true}\n");
    await writeFile(join(root, "link.ts"), "export const safe={ok:true}\n");
    await writeFile(join(root, "--candidate.ts"), "export const safe={ok:true}\n");
    await git(
      root,
      "add",
      "--",
      ".agents/ignored.ts",
      "directory/escape.ts",
      "link.ts",
      "--candidate.ts",
    );
    await rename(join(root, "directory"), join(root, "saved-directory"));
    await writeFile(join(root, "outside/escape.ts"), outside);
    await symlink(join(root, "outside"), join(root, "directory"));
    await unlink(join(root, "link.ts"));
    await symlink(join(root, "outside/escape.ts"), join(root, "link.ts"));

    // When: native Bun formats private staged snapshots using the real repository configuration
    const p = Bun.spawn([process.execPath, resolve(import.meta.dir, "../format-staged.ts")], {
      cwd: root,
      env: cleanEnv(),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, code] = await Promise.all([
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
      p.exited,
    ]);

    // Then: configured ignored bytes and outside working-tree targets stay unchanged while safe index source is formatted
    expect(code).toBe(0);
    expect(out + err).toContain("staged-format: CLEAN");
    expect(await git(root, "show", ":.agents/ignored.ts")).toBe(ignored.trim());
    expect(await Bun.file(join(root, "outside/escape.ts")).text()).toBe(outside);
    expect(await git(root, "show", ":directory/escape.ts")).toContain("ok: true");
    expect(await git(root, "show", ":link.ts")).toContain("ok: true");
    expect(await git(root, "show", ":--candidate.ts")).toContain("ok: true");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("installed hooks keep malformed source private, preserve partial staging and stop after scanner failure", async () => {
  // Given: actual configured hook jobs run in a disposable repository with real pinned scanners
  const root = await mkdtemp(join(tmpdir(), "gbb-installed-secret-hooks-"));
  const token = ["gh", "p_", crypto.randomUUID().replaceAll("-", "") + "a1B2"].join("");
  const project = resolve(import.meta.dir, "../..");
  const config = Bun.YAML.parse(await Bun.file(join(project, ".lefthook.yml")).text()) as any;
  const lefthook = Bun.spawnSync(["mise", "which", "lefthook"], {
    cwd: project,
    stdout: "pipe",
    stderr: "pipe",
  })
    .stdout.toString()
    .trim();
  const pinnedHookVersion = (await Bun.file(join(project, ".mise.toml")).text()).match(
    /^lefthook = "(\d+\.\d+\.\d+)"$/m,
  )?.[1];
  expect(pinnedHookVersion).toBeDefined();
  expect(Bun.spawnSync([lefthook, "version"]).stdout.toString().trim()).toBe(pinnedHookVersion!);
  const env = {
    ...scannerEnv(),
    CI: "true",
    GITHUB_ACTIONS: "true",
    PATH: [dirname(lefthook), ...tools, process.env.PATH].join(":"),
    LEFTHOOK_CONFIG: join(root, ".lefthook.yml"),
  };
  const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
  const resolveCommand = (s: string) =>
    s.replace("bun run scripts/", `${quote(process.execPath)} ${quote(join(project, "scripts"))}/`);
  async function run(args: string[]) {
    const p = Bun.spawn(args, { cwd: root, env, stdout: "pipe", stderr: "pipe" });
    const [out, err, code] = await Promise.all([
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
      p.exited,
    ]);
    return { code, text: out + err };
  }
  try {
    await git(root, "init", "-q");
    await git(root, "config", "user.name", "Installed hook fixture");
    await git(root, "config", "user.email", "fixture@example.test");
    await copyFile(join(project, ".bunfig.toml"), join(root, ".bunfig.toml"));
    await writeFile(
      join(root, "package.json"),
      JSON.stringify({ scripts: { typecheck: "bun check --no-script safe.ts" } }),
    );
    const marker = join(root, "application-check-ran");
    const markerScript = join(root, "application-check.ts");
    await writeFile(markerScript, `await Bun.write(${JSON.stringify(marker)}, "executed");`);
    const jobs: Record<string, any> = {};
    for (const name of ["pre-commit", "pre-push"]) {
      const source = config[name];
      const commands: Record<string, any> = {};
      for (const key of name === "pre-commit"
        ? ["bun-fmt", "secret-scanners", "typecheck"]
        : ["secret-scanners"])
        commands[key] = { ...source.commands[key], run: resolveCommand(source.commands[key].run) };
      commands["application-check"] = {
        priority: 99,
        run: `${quote(process.execPath)} ${quote(markerScript)}`,
      };
      jobs[name] = { parallel: source.parallel, piped: source.piped ?? false, commands };
    }
    await writeFile(join(root, ".lefthook.yml"), Bun.YAML.stringify(jobs));
    expect((await run([lefthook, "install"])).code).toBe(0);
    const filename = `${token}.ts`;
    const file = join(root, filename);
    await writeFile(file, `export const token = { github_token: "${token}";\n`);
    await git(root, "add", filename);

    // When: native formatting rejects malformed staged source with a candidate-bearing filename
    const malformed = await run(["git", "commit", "-m", "Malformed synthetic source"]);

    // Then: raw formatter diagnostics never reach hook output and later application checks do not run
    expect(malformed.code).not.toBe(0);
    expect(malformed.text.includes(token)).toBe(false);
    expect(await Bun.file(marker).exists()).toBe(false);

    // And: valid staged credentials are blocked after formatting and still cannot reach later checks
    await writeFile(file, `export const github_token = "${token}";\n`);
    await git(root, "add", filename);
    const blocked = await run(["git", "commit", "-m", "Synthetic credential"]);
    expect(blocked.code).not.toBe(0);
    expect(blocked.text).toContain("gitleaks=1");
    expect(blocked.text).toContain("trufflehog=1");
    expect(blocked.text.includes(token)).toBe(false);
    expect(await Bun.file(marker).exists()).toBe(false);

    // And: a clean staged file can commit while private unstaged edits remain byte-for-byte unchanged
    await git(root, "rm", "--cached", "-f", filename);
    const safe = join(root, "safe.ts");
    await writeFile(safe, "export const value={safe:true}\n");
    await git(root, "add", "safe.ts");
    const unstaged = `export const github_token = "${token}";\n`;
    await writeFile(safe, unstaged);
    const partial = await run(["git", "commit", "-m", "Commit only staged safe code"]);
    expect(partial.code).toBe(0);
    expect(partial.text.includes(token)).toBe(false);
    expect(await Bun.file(safe).text()).toBe(unstaged);
    expect((await git(root, "show", "HEAD:safe.ts")).includes(token)).toBe(false);
    expect(await Bun.file(marker).exists()).toBe(true);
    await rm(marker);

    // And: a real --only commit honors its temporary index instead of unrelated staged credentials
    await writeFile(join(root, "only.ts"), "export const only={ok:true}\n");
    await git(root, "add", "only.ts");
    await writeFile(safe, `export const value: "safe" = "${token}";\n`);
    const privateError = await run(["git", "commit", "-m", "Keep unstaged diagnostics private"]);
    expect(privateError.code).not.toBe(0);
    expect(privateError.text.includes(token)).toBe(false);
    expect(privateError.text).toContain("hook-check: typecheck ERROR");
    expect(await Bun.file(marker).exists()).toBe(false);
    await writeFile(safe, unstaged);
    await git(root, "add", "safe.ts", "only.ts");
    const only = await run([
      "git",
      "commit",
      "--only",
      "only.ts",
      "-m",
      "Commit only a safe selected file",
    ]);
    expect(only.code).toBe(0);
    expect(only.text.includes(token)).toBe(false);
    expect((await git(root, "show", "HEAD:only.ts")).includes("ok: true")).toBe(true);
    expect((await git(root, "diff", "--cached", "--name-only")).includes("safe.ts")).toBe(true);
    await rm(marker);

    // And: an actual push refuses unsafe historical content before any application-check marker executes
    await writeFile(safe, `export const github_token = "${token}";\n`);
    await git(root, "add", "safe.ts");
    const tree = await git(root, "write-tree");
    const unsafe = await git(
      root,
      "commit-tree",
      tree,
      "-p",
      "HEAD",
      "-m",
      "Synthetic unsafe history",
    );
    await git(root, "update-ref", "refs/heads/scanner-fixture", unsafe);
    const remote = join(root, "remote.git");
    await git(root, "init", "--bare", "-q", remote);
    const push = await run([
      "git",
      "push",
      remote,
      "refs/heads/scanner-fixture:refs/heads/scanner-fixture",
    ]);
    expect(push.code).not.toBe(0);
    expect(push.text).toContain("gitleaks=1");
    expect(push.text).toContain("trufflehog=1");
    expect(push.text.includes(token)).toBe(false);
    expect(await Bun.file(marker).exists()).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
