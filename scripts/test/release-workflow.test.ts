import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const workflow = await Bun.file(join(root, ".github/workflows/release.yml")).text();
function block(start: string, end: string) {
  const lines = workflow.split("\n");
  const first = lines.findIndex((line) => line.trim() === start);
  const last = lines.findIndex((line) => line.trim() === end);
  if (first < 0 || last <= first) throw new Error("Missing trusted workflow block");
  return lines
    .slice(first + 1, last)
    .map((line) => line.slice(10))
    .join("\n");
}
const python = block("# BEGIN_RELEASE_TOOL_CHECK", "# END_RELEASE_TOOL_CHECK");
const cli = block("// BEGIN_CANDIDATE_CLI", "// END_CANDIDATE_CLI");
async function run(args: string[], env: Record<string, string>, cwd = root) {
  const child = Bun.spawn(args, {
    cwd,
    // A CI runner sets these; each case opts in explicitly so results match on any host.
    env: { ...process.env, GITHUB_ACTIONS: "", GITHUB_STEP_SUMMARY: "", ...env },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 10_000,
  });
  const [code, out, error] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code, text: out + error };
}

test("the actual workflow verifier accepts exact inputs and rejects altered tool material before identity", async () => {
  // Given: the fresh job fetches only the two source-bound external tool inputs
  const directory = await mkdtemp(join(tmpdir(), "gbb-release-verifier-"));
  const inputs = join(directory, "inputs");
  await mkdir(inputs);
  const source = join(directory, "verify.py");
  await Bun.write(source, python);
  const restore = async () => {
    await rm(inputs, { recursive: true, force: true });
    await mkdir(inputs);
    for (const file of ["package.json", "bun.lock"])
      await Bun.write(join(inputs, file), Bun.file(join(root, "tools/release-please", file)));
  };
  const env = { SOURCE_SHA: "a".repeat(40), RELEASE_CANDIDATE: "0.1.0-rc.1" };
  try {
    await restore();
    // When: workflow-controlled validation checks the exact pinned lock and tool manifest
    expect(await run(["python3", source, inputs], env)).toEqual({
      code: 0,
      text: "release-tool-inputs: CLEAN\n",
    });

    // Then: hashes, file types, file set, exact source and candidate grammar all fail closed
    for (const damage of [
      "tampered",
      "extra",
      "symlink",
      "source",
      "stable",
      "leading-zero",
      "overflow",
    ] as const) {
      await restore();
      const changed = { ...env };
      if (damage === "tampered")
        await Bun.write(join(inputs, "bun.lock"), "tampered-private-candidate");
      if (damage === "extra") await Bun.write(join(inputs, "unexpected"), "candidate");
      if (damage === "symlink") {
        await rm(join(inputs, "package.json"));
        await symlink(
          join(root, "tools/release-please/package.json"),
          join(inputs, "package.json"),
        );
      }
      if (damage === "source") changed.SOURCE_SHA = "../main";
      if (damage === "stable") changed.RELEASE_CANDIDATE = "1.0.0";
      if (damage === "leading-zero") changed.RELEASE_CANDIDATE = "0.1.0-rc.01";
      if (damage === "overflow") changed.RELEASE_CANDIDATE = "0.1.0-rc.9007199254740992";
      expect(await run(["python3", source, inputs], changed)).toEqual({
        code: 1,
        text: "release-tool-inputs: ERROR\n",
      });
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);

test("the actual workflow CLI adapter preserves proposal-only arguments and privately rejects failures", async () => {
  // Given: the trusted adapter runs an installed pinned CLI with a synthetic output boundary
  const directory = await mkdtemp(join(tmpdir(), "gbb-release-cli-"));
  const bin = join(directory, "node_modules/release-please/build/src/bin");
  await mkdir(bin, { recursive: true });
  await Bun.write(
    join(directory, "node_modules/release-please/package.json"),
    '{"version":"17.12.0"}',
  );
  const output = join(directory, "args.json");
  await Bun.write(
    join(bin, "release-please.js"),
    `await Bun.write(process.env.FIXTURE_ARGUMENTS, JSON.stringify(process.argv.slice(2))); console.log(process.env.GITHUB_TOKEN); console.error(process.env.GITHUB_TOKEN); if (process.env.FIXTURE_STDERR) console.error(process.env.FIXTURE_STDERR); process.exitCode = Number(process.env.FIXTURE_EXIT || 0);`,
  );
  const preload = join(directory, "preload.ts");
  await Bun.write(
    preload,
    `globalThis.fetch = async (url, init) => {
    if(init.headers.Authorization !== "Bearer private-diagnostic-canary") throw new Error("boundary");
    if(url === "https://api.github.com/repos/owner/repo/git/ref/heads/main") return Response.json({object:{sha:process.env.FIXTURE_REMOTE_SHA || process.env.SOURCE_SHA}}, {status:Number(process.env.FIXTURE_HTTP_STATUS || 200)});
    if(url === "https://api.github.com/repos/owner/repo/contents/.release-please-manifest.json?ref="+process.env.SOURCE_SHA) return Response.json(JSON.parse(process.env.FIXTURE_MANIFEST || "{}"));
    throw new Error("boundary");
  };`,
  );
  const adapter = join(directory, "adapter.ts");
  await Bun.write(adapter, cli);
  const token = "private-diagnostic-canary";
  const env = {
    SOURCE_SHA: "a".repeat(40),
    GITHUB_REPOSITORY: "owner/repo",
    GITHUB_TOKEN: token,
    RELEASE_CANDIDATE: "0.1.0-rc.1",
    RELEASE_TOOL_DIRECTORY: directory,
    PROPOSAL_DRY_RUN: "false",
    FIXTURE_ARGUMENTS: output,
  };
  try {
    // When: the final tool-only step invokes the supported upstream release-pr command
    expect(await run([process.execPath, "--preload", preload, adapter], env)).toEqual({
      code: 0,
      text: "release-proposal: CLEAN\n",
    });
    const args = await Bun.file(output).json();

    // Then: the frozen version overrides metadata, only a draft PR is proposed, and both diagnostic streams stay private
    expect(args).toEqual([
      "release-pr",
      "--repo-url",
      "owner/repo",
      "--target-branch",
      "main",
      "--config-file",
      ".release-please-config.json",
      "--manifest-file",
      ".release-please-manifest.json",
      "--release-as",
      "0.1.0-rc.1",
      "--draft-pull-request",
      "--token",
      token,
    ]);
    expect(
      await run([process.execPath, "--preload", preload, adapter], {
        ...env,
        PROPOSAL_DRY_RUN: "true",
      }),
    ).toEqual({ code: 0, text: "release-proposal: CLEAN\n" });
    expect((await Bun.file(output).json()).at(-1)).toBe("--dry-run");
    expect(
      await run([process.execPath, "--preload", preload, adapter], {
        ...env,
        RELEASE_CANDIDATE: "0.1.0-rc.3",
        FIXTURE_MANIFEST: JSON.stringify({ ".": "0.1.0-rc.2" }),
      }),
    ).toEqual({ code: 0, text: "release-proposal: CLEAN\n" });
    // And: every failure prints one fixed code that says which check stopped the proposal,
    // never the upstream output (which can carry the token)
    const empty = join(directory, "empty-tool-directory");
    await mkdir(empty);
    for (const [changed, code] of [
      [{ FIXTURE_EXIT: "2" }, "CLI"],
      [
        {
          FIXTURE_EXIT: "1",
          FIXTURE_STDERR: "GitHub Actions is not permitted to create or approve pull requests.",
        },
        "CLI_PR_CREATE_FORBIDDEN",
      ],
      [{ FIXTURE_REMOTE_SHA: "b".repeat(40) }, "STALE_SOURCE"],
      [{ FIXTURE_MANIFEST: JSON.stringify({ ".": "0.1.0-rc.2" }) }, "COUNTER"],
      [{ FIXTURE_MANIFEST: JSON.stringify({ ".": "1.0.0" }) }, "MANIFEST"],
      [{ FIXTURE_MANIFEST: "[]" }, "MANIFEST"],
      [{ FIXTURE_MANIFEST: "null" }, "MANIFEST"],
      [{ FIXTURE_MANIFEST: JSON.stringify({ extra: "untrusted" }) }, "MANIFEST"],
      [{ FIXTURE_HTTP_STATUS: "403" }, "GITHUB_API"],
      [{ RELEASE_TOOL_DIRECTORY: empty }, "TOOL"],
      [{ SOURCE_SHA: "main" }, "INPUT"],
      [{ RELEASE_CANDIDATE: "1.0.0" }, "INPUT"],
      [{ RELEASE_CANDIDATE: "0.1.0-rc.9007199254740992" }, "INPUT"],
      [{ GITHUB_REPOSITORY: "../private" }, "INPUT"],
      [{ PROPOSAL_DRY_RUN: "unexpected" }, "INPUT"],
    ] as const)
      expect(
        await run([process.execPath, "--preload", preload, adapter], { ...env, ...changed }),
      ).toEqual({ code: 1, text: `release-proposal: ERROR ${code}\n` });

    // And: a stale pre-upgrade installation cannot receive proposal identity through a still-present CLI.
    const installedManifest = join(directory, "node_modules/release-please/package.json");
    await Bun.write(installedManifest, '{"version":"17.6.0"}');
    await rm(output);
    expect(await run([process.execPath, "--preload", preload, adapter], env)).toEqual({
      code: 1,
      text: "release-proposal: ERROR TOOL\n",
    });
    expect(await Bun.file(output).exists()).toBe(false);
    await Bun.write(installedManifest, '{"version":"17.12.0"}');

    // And: on a runner the code also becomes an annotation and a job-summary line
    const summary = join(directory, "summary.md");
    const annotated = await run([process.execPath, "--preload", preload, adapter], {
      ...env,
      FIXTURE_REMOTE_SHA: "b".repeat(40),
      GITHUB_ACTIONS: "true",
      GITHUB_STEP_SUMMARY: summary,
    });
    expect(annotated.code).toBe(1);
    expect(annotated.text).toContain(
      "::error title=Release proposal failed (STALE_SOURCE)::main moved after this run started",
    );
    expect(annotated.text).not.toContain(token);
    expect(await Bun.file(summary).text()).toContain("STALE_SOURCE");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);

test("write identity is isolated from checkout, project execution and tool installation", () => {
  // Given: the actual workflow separates source qualification from a fresh proposal job
  const parsed = Bun.YAML.parse(workflow) as any;
  const { policy, proposal } = parsed.jobs;
  const steps = proposal.steps;

  // When: the credential and execution boundaries are inspected
  expect(policy.permissions).toEqual({ contents: "read", "pull-requests": "read" });
  expect(proposal.needs).toBe("policy");
  expect(steps.some((step: any) => step.uses?.startsWith("actions/checkout"))).toBe(false);
  expect(steps.at(-1).env.GITHUB_TOKEN).toBe("${{ github.token }}");
  expect(
    steps.slice(0, -1).some((step: any) => step.env?.GITHUB_TOKEN === "${{ github.token }}"),
  ).toBe(false);

  // Then: installation has no lifecycle scripts or cached project state, and the final command is the same qualified proposal-only adapter
  const action = steps.find((step: any) => step.uses?.startsWith("jdx/mise-action"));
  const installation = steps.find((step: any) =>
    step.run?.includes("bun install --frozen-lockfile --production"),
  );
  expect(action.with.cache).toBe(false);
  expect(action.with.env).toBe(false);
  expect(action.with.github_token).toBe("");
  expect(action.with.mise_toml).toBeUndefined();
  expect(installation.run).toContain("--frozen-lockfile --production --ignore-scripts");
  expect(steps.at(-1).run).toBe(policy.steps.at(-1).run);
  expect(steps.at(-1).run).not.toContain('"github-release"');
});

test("trusted tool setup resolves its pin from the tool directory without changing the caller workspace or environment", async () => {
  // Given: the checkout-free job has separate workspace and tool directories and no global mise configuration
  const parsed = Bun.YAML.parse(workflow) as any;
  const setup = parsed.jobs.proposal.steps.find((step: any) => step.id === "toolchain");
  expect(typeof setup?.run).toBe("string");
  const scratch = await mkdtemp(join(tmpdir(), "gbb-release-toolchain-config-"));
  const workspace = join(scratch, "workspace");
  const runner = join(scratch, "runner-temp");
  const toolchain = join(runner, "gbb-release-tools");
  const githubEnv = join(scratch, "own-github-env");
  for (const path of [workspace, toolchain]) await mkdir(path, { recursive: true });
  const global = join(scratch, "global.toml");
  await Bun.write(global, "");
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => ["HOME", "LANG", "PATH", "TMPDIR"].includes(key)),
  );
  Object.assign(env, {
    RUNNER_TEMP: runner,
    GITHUB_WORKSPACE: workspace,
    GITHUB_ENV: githubEnv,
    MISE_GLOBAL_CONFIG_FILE: global,
    MISE_SYSTEM_CONFIG_FILE: global,
    MISE_CONFIG_DIR: join(scratch, "config"),
    MISE_DATA_DIR: join(scratch, "data"),
    MISE_CACHE_DIR: join(scratch, "cache"),
    MISE_STATE_DIR: join(scratch, "state"),
    MISE_PARANOID: "1",
    XDG_CONFIG_HOME: join(scratch, "xdg-config"),
    XDG_CACHE_HOME: join(scratch, "xdg-cache"),
    XDG_STATE_HOME: join(scratch, "xdg-state"),
  });
  async function execute(args: string[], cwd: string) {
    const child = Bun.spawn(args, { cwd, env, stdout: "pipe", stderr: "pipe", timeout: 10_000 });
    const [code, out] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).arrayBuffer(),
    ]);
    if (code !== 0 || child.signalCode) throw new Error("Isolated setup/configuration failed");
    return out;
  }
  try {
    // When: the actual trusted workflow setup runs before the action in the separate workspace
    await execute(["bash", "-e", "-c", setup.run], workspace);
    expect(await Bun.file(join(workspace, "mise.toml")).exists()).toBe(false);
    expect(await Bun.file(githubEnv).text()).toBe(`MISE_TRUSTED_CONFIG_PATHS=${toolchain}\n`);
    env.MISE_TRUSTED_CONFIG_PATHS = toolchain;
    const consumer = parsed.jobs.proposal.steps.at(-1);
    const consumerDirectory =
      consumer["working-directory"]?.replace("${{ runner.temp }}", runner) ?? workspace;
    const tools = JSON.parse(
      await execute([Bun.which("mise")!, "ls", "--json"], consumerDirectory),
    );

    // Then: the real manager discovers the exact Bun pin in the intended directory without a global fallback
    expect(Object.keys(tools)).toEqual(["bun"]);
    expect(tools.bun[0].version).toBe("1.4.5");
    expect(tools.bun[0].source.path).toBe(join(toolchain, "mise.toml"));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}, 30_000);
