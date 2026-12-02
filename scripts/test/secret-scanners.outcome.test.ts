import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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

test("installed Lefthook scans formatter-restaged content and forwards actual Git pre-push stdin", async () => {
  // Given: actual Lefthook jobs are copied from repository configuration into an isolated repository
  const root = await mkdtemp(join(tmpdir(), "gbb-installed-secret-hooks-"));
  const token = ["gh", "p_", crypto.randomUUID().replaceAll("-", "") + "a1B2"].join("");
  const config = Bun.YAML.parse(
    await Bun.file(resolve(import.meta.dir, "../../.lefthook.yml")).text(),
  ) as {
    "pre-commit": { parallel: boolean; commands: Record<string, object> };
    "pre-push": { commands: Record<string, object> };
  };
  const lefthook = Bun.spawnSync(["mise", "which", "lefthook"], {
    cwd: resolve(import.meta.dir, "../.."),
    stdout: "pipe",
    stderr: "pipe",
  })
    .stdout.toString()
    .trim();
  const env = {
    ...scannerEnv(),
    PATH: [dirname(lefthook), ...tools, process.env.PATH].join(":"),
    LEFTHOOK_CONFIG: join(root, ".lefthook.yml"),
  };
  const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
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
    const formatter = join(root, "format-fixture.ts");
    await writeFile(
      formatter,
      `await Bun.sleep(2000); await Bun.write("safe.txt", ${JSON.stringify(`github_token=${token}\n`)});`,
    );
    const hook = `${quote(process.execPath)} ${quote(script)}`;
    await writeFile(
      join(root, ".lefthook.yml"),
      Bun.YAML.stringify({
        "pre-commit": {
          parallel: config["pre-commit"].parallel,
          commands: {
            "bun-fmt": {
              ...config["pre-commit"].commands["bun-fmt"],
              glob: "*.txt",
              run: `${quote(process.execPath)} ${quote(formatter)}`,
            },
            "secret-scanners": {
              ...config["pre-commit"].commands["secret-scanners"],
              run: `${hook} pre-commit`,
            },
          },
        },
        "pre-push": {
          commands: {
            "secret-scanners": {
              ...config["pre-push"].commands["secret-scanners"],
              run: `${hook} pre-push`,
            },
          },
        },
      }),
    );
    expect((await run([lefthook, "install"])).code).toBe(0);
    await writeFile(join(root, "safe.txt"), "safe\n");
    await git(root, "add", "safe.txt");

    // When: normal git commit runs a formatter that adds a synthetic token and stages its fix
    const commit = await run(["git", "commit", "-m", "Hook test"]);

    // Then: both scanners see the final index after formatting and prevent that normal commit
    expect(commit.code).not.toBe(0);
    expect(commit.text).toContain("gitleaks=1");
    expect(commit.text).toContain("trufflehog=1");
    expect(commit.text).not.toContain(token);

    // And: plumbing constructs intentionally unsafe synthetic history, without invoking or bypassing any commit hook
    const tree = await git(root, "write-tree");
    const unsafe = await git(root, "commit-tree", tree, "-m", "Synthetic unsafe history");
    await git(root, "update-ref", "refs/heads/scanner-fixture", unsafe);
    await git(root, "symbolic-ref", "HEAD", "refs/heads/scanner-fixture");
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
    expect(push.text).not.toContain(token);

    // And: a token appearing in a filename cannot escape through metadata-only hook output
    await writeFile(join(root, `${token}.txt`), `github_token=${token}\n`);
    await git(root, "add", `${token}.txt`);
    const name = await scan(root, "pre-commit");
    expect(name.code).toBe(1);
    expect(name.text).not.toContain(token);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
