import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { promotionVerifierCommand } from "./promotion-verifier.ts";

const sourceSha = "a".repeat(40);
const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

test("fresh promotion setup selects pinned tools from the actual execution directory", async () => {
  // Given: a fresh runner has separate empty workspace and toolchain directories.
  const root = await mkdtemp(join(tmpdir(), "gbb-promotion-tools-"));
  const workspace = join(root, "workspace");
  await mkdir(workspace);
  const workflow = Bun.YAML.parse(
    await readFile(new URL("../../.github/workflows/deploy.yml", import.meta.url), "utf8"),
  ) as any;
  try {
    for (const name of ["dry-run", "promote"]) {
      const runner = join(root, name);
      await mkdir(runner);
      const steps = workflow.jobs[name].steps;
      const toolchain = join(runner, "gbb-toolchain");
      const setup = Bun.spawn(["bash", "-e", "-c", steps[0].run], {
        cwd: workspace,
        env: { ...process.env, RUNNER_TEMP: runner, GITHUB_ENV: join(runner, "github-env") },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [, , setupExit] = await Promise.all([
        new Response(setup.stdout).text(),
        new Response(setup.stderr).text(),
        setup.exited,
      ]);
      expect(setupExit).toBe(0);

      // When: Mise reads the same directory used by installation and final Wrangler execution.
      expect(await Bun.file(join(toolchain, "mise.toml")).exists()).toBe(true);
      expect(await readFile(join(runner, "github-env"), "utf8")).toBe(
        `MISE_TRUSTED_CONFIG_PATHS=${toolchain}\n`,
      );
      const globalConfig = join(runner, "empty-global.toml");
      await writeFile(globalConfig, "");
      const env = Object.fromEntries(
        Object.entries(process.env).filter(
          ([key]) => !/^(?:MISE_|GIT_|GH_TOKEN$|GITHUB_TOKEN$|CLOUDFLARE_API_TOKEN$)/.test(key),
        ),
      );
      const selected = Bun.spawn(["mise", "ls", "--json", "--current"], {
        cwd: toolchain,
        env: {
          ...env,
          MISE_GLOBAL_CONFIG_FILE: globalConfig,
          MISE_DATA_DIR: join(runner, "data"),
          MISE_CACHE_DIR: join(runner, "cache"),
          MISE_STATE_DIR: join(runner, "state"),
          MISE_TRUSTED_CONFIG_PATHS: toolchain,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [out, , exit] = await Promise.all([
        new Response(selected.stdout).text(),
        new Response(selected.stderr).text(),
        selected.exited,
      ]);

      // Then: tools resolve without loading repository configuration or exporting project environment.
      expect(exit).toBe(0);
      const tools = JSON.parse(out);
      expect(tools.node[0].version).toBe("26.14.0");
      expect(tools["npm:wrangler"][0].version).toBe("4.170.0");
      expect(tools.bun[0].version).toBe("1.4.5");
      const action = steps.find((step: any) => step.uses?.startsWith("jdx/mise-action@"));
      expect(action.with.mise_toml).toBeUndefined();
      expect(action.with.env).toBe(false);
      expect(action.with.working_directory).toBe("${{ runner.temp }}/gbb-toolchain");
      expect(steps.at(-1)["working-directory"]).toBe(action.with.working_directory);
    }
  } finally {
    // And: isolated configuration, cache and workspace state is removed.
    await rm(root, { recursive: true, force: true });
  }
}, 10000);

/** Install-site assets in sorted path order, as the credentialless build records them. */
const SITE_ASSETS = [
  ["404.html", "<!doctype html><title>Not found</title>\n"],
  ["fonts/text.woff2", "fixture-font"],
  ["index.html", "<!doctype html><title>Install</title>\n"],
] as const;

async function writeManifest(artifact: string, manifest: unknown) {
  const text = JSON.stringify(manifest) + "\n";
  await writeFile(join(artifact, "manifest.json"), text);
  return digest(text);
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "gbb-promotion-"));
  const artifact = join(root, "artifact");
  const output = join(root, "config");
  await mkdir(artifact);
  await mkdir(output);
  const files = [];
  for (const name of ["ap-relay.mjs", "mcp-plugin.mjs", "install-site.mjs"]) {
    const code = "export default { fetch() { return new Response('fixture'); } };\n";
    await writeFile(join(artifact, name), code);
    files.push({ name, size: Buffer.byteLength(code), sha256: digest(code) });
  }
  const assets: Array<{ path: string; size: number; sha256: string }> = [];
  await mkdir(join(artifact, "install-assets", "fonts"), { recursive: true });
  for (const [path, content] of SITE_ASSETS) {
    await writeFile(join(artifact, "install-assets", path), content);
    assets.push({ path, size: Buffer.byteLength(content), sha256: digest(content) });
  }
  const manifest = { version: 2, sourceSha, wranglerVersion: "4.170.0", files, assets };
  const manifestDigest = await writeManifest(artifact, manifest);
  const env = {
    ...process.env,
    ARTIFACT_DIR: artifact,
    CONFIG_DIR: output,
    SOURCE_SHA: sourceSha,
    EXPECTED_MANIFEST_SHA256: manifestDigest,
    CALLER_SHA: sourceSha,
    CALLER_MANIFEST_SHA256: manifestDigest,
    DRY_RUN: "true",
    TARGET_ENV: "staging",
    SOURCE_REF: "refs/heads/main",
    CF_ACCOUNT_ID: "",
    CF_D1_ID: "",
    CF_KV_ID: "",
    CF_PRESENCE_AUDIENCE: "",
    CF_PRESENCE_CONTROLLERS: "",
    PAIRING_PAGE_V2_ENABLED: "",
    HOSTED_SITE_APPROVALS_ENABLED: "",
  };
  return { root, artifact, output, env, manifest };
}

/** Rewrites the manifest and re-binds both reviewed digests, so only the changed rule can reject it. */
async function rebind(f: Awaited<ReturnType<typeof fixture>>, manifest: unknown) {
  const changed = await writeManifest(f.artifact, manifest);
  f.env.EXPECTED_MANIFEST_SHA256 = changed;
  f.env.CALLER_MANIFEST_SHA256 = changed;
}

for (const mode of [
  "good",
  "tampered",
  "wrong-sha",
  "extra-file",
  "symlink",
  "unsafe-id",
  "unsafe-env",
  "bad-digest",
  "unreviewed-publish",
  "unsafe-ref",
  "publish",
  "unprotected",
  "wrong-caller",
  "unsafe-account",
  "unsafe-kv",
  "escaped-entry",
  "duplicate-entry",
  "size-mismatch",
  "production",
  "previous-manifest",
  "asset-missing",
  "asset-extra",
  "asset-hidden",
  "asset-tampered",
  "asset-symlink",
  "asset-directory-symlink",
  "asset-empty-directory",
  "assets-not-directory",
  "asset-traversal",
  "asset-duplicate",
  "asset-unsorted",
  "asset-without-404",
] as const) {
  const accepted = mode === "good" || mode === "publish" || mode === "production";
  test(`workflow-owned promotion verifier ${accepted ? "accepts" : "rejects"} ${mode} artifacts`, async () => {
    // Given: fixed Worker files, an exact install-site asset inventory and a manifest bound to one source
    const f = await fixture();
    const assets = join(f.artifact, "install-assets");
    try {
      if (mode === "publish" || mode === "unprotected" || mode === "wrong-caller") {
        f.env.DRY_RUN = "false";
        f.env.CF_ACCOUNT_ID = "1".repeat(32);
        f.env.CF_D1_ID = "11111111-1111-1111-1111-111111111111";
        f.env.CF_KV_ID = "2".repeat(32);
        await writeFile(
          join(f.output, "protection.json"),
          mode === "unprotected" ? protectionWith("[]") : mainOnly,
        );
      }
      if (mode === "wrong-caller") f.env.CALLER_SHA = "b".repeat(40);
      if (mode === "unsafe-account") f.env.CF_ACCOUNT_ID = "00000000000000000000000000000000";
      if (mode === "unsafe-kv") f.env.CF_KV_ID = "bad\nvalue";
      if (mode === "escaped-entry" || mode === "duplicate-entry" || mode === "size-mismatch") {
        const manifest = structuredClone(f.manifest);
        if (mode === "escaped-entry") manifest.files[0]!.name = "../ap-relay.mjs";
        if (mode === "duplicate-entry") manifest.files[1] = manifest.files[0]!;
        if (mode === "size-mismatch") manifest.files[0]!.size++;
        await rebind(f, manifest);
      }
      if (mode === "production") f.env.TARGET_ENV = "production";
      if (mode === "previous-manifest") {
        const { assets: _assets, ...previous } = f.manifest;
        await rebind(f, { ...previous, version: 1 });
      }
      if (mode === "asset-missing") await rm(join(assets, "404.html"));
      if (mode === "asset-extra") await writeFile(join(assets, "unreviewed.js"), "alert(1)");
      if (mode === "asset-hidden") {
        // A listed, correctly hashed control file is still refused by name alone.
        await writeFile(join(assets, ".assetsignore"), "index.html\n");
        const manifest = structuredClone(f.manifest);
        manifest.assets.unshift({
          path: ".assetsignore",
          size: Buffer.byteLength("index.html\n"),
          sha256: digest("index.html\n"),
        });
        await rebind(f, manifest);
      }
      if (mode === "asset-tampered") await writeFile(join(assets, "index.html"), "tampered");
      if (mode === "asset-symlink") {
        await rm(join(assets, "fonts", "text.woff2"));
        await symlink("/etc/hosts", join(assets, "fonts", "text.woff2"));
      }
      if (mode === "asset-directory-symlink") {
        const outside = join(f.root, "outside-fonts");
        await mkdir(outside);
        await writeFile(join(outside, "text.woff2"), "fixture-font");
        await rm(join(assets, "fonts"), { recursive: true });
        await symlink(outside, join(assets, "fonts"));
      }
      if (mode === "asset-empty-directory") await mkdir(join(assets, "unlisted"));
      if (mode === "assets-not-directory") {
        await rm(assets, { recursive: true });
        await writeFile(assets, "not a directory");
      }
      if (mode === "asset-traversal" || mode === "asset-duplicate" || mode === "asset-unsorted") {
        const manifest = structuredClone(f.manifest);
        if (mode === "asset-traversal") manifest.assets[0]!.path = "../manifest.json";
        if (mode === "asset-duplicate") manifest.assets.splice(1, 0, manifest.assets[0]!);
        if (mode === "asset-unsorted") manifest.assets.reverse();
        await rebind(f, manifest);
      }
      if (mode === "asset-without-404") {
        await rm(join(assets, "404.html"));
        const manifest = structuredClone(f.manifest);
        manifest.assets = manifest.assets.filter((entry) => entry.path !== "404.html");
        await rebind(f, manifest);
      }
      if (mode === "tampered") await writeFile(join(f.artifact, "ap-relay.mjs"), "tampered");
      if (mode === "wrong-sha") f.env.SOURCE_SHA = "b".repeat(40);
      if (mode === "extra-file")
        await writeFile(join(f.artifact, "package.json"), '{"scripts":{"deploy":"malicious"}}');
      if (mode === "symlink") {
        await rm(join(f.artifact, "ap-relay.mjs"));
        await symlink("/etc/hosts", join(f.artifact, "ap-relay.mjs"));
      }
      if (mode === "unsafe-id") f.env.CF_D1_ID = '../escape"';
      if (mode === "unsafe-env") f.env.TARGET_ENV = "preview";
      if (mode === "bad-digest") f.env.EXPECTED_MANIFEST_SHA256 = "f".repeat(64);
      if (mode === "unreviewed-publish") {
        f.env.DRY_RUN = "false";
        f.env.CALLER_MANIFEST_SHA256 = "";
      }
      if (mode === "unsafe-ref") {
        f.env.DRY_RUN = "false";
        f.env.SOURCE_REF = "refs/heads/unreviewed";
      }

      if (mode === "publish" || mode === "production") f.env.HOSTED_SITE_APPROVALS_ENABLED = "true";
      if (mode === "publish") f.env.PAIRING_PAGE_V2_ENABLED = "true";

      // When: the exact verifier the fresh promotion job runs validates the downloaded files
      const result = Bun.spawn(promotionVerifierCommand, {
        env: f.env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [summary, , status] = await Promise.all([
        new Response(result.stdout).text(),
        new Response(result.stderr).text(),
        result.exited,
      ]);

      // Then: only the verified artifact can produce workflow-controlled configs, without build hooks
      expect(status).toBe(accepted ? 0 : 1);
      if (accepted) {
        const target = mode === "production" ? "production" : "staging";
        const config = JSON.parse(await readFile(join(f.output, "ap-relay.json"), "utf8"));
        expect(config.vars.APP_ENV).toBe("production");
        expect(config.name).toBe(`grokbot-bitwarden-ap-relay-${target}`);
        expect(config.build).toBeUndefined();
        expect(config.main).toBe(join(f.artifact, "ap-relay.mjs"));
        expect(config.d1_databases[0].database_id).toMatch(/^[a-f0-9-]+$/);
        expect(config.durable_objects.bindings).toEqual([
          { name: "PEER_RELAY_DO", class_name: "PeerRelayDurableObject" },
          { name: "CONNECTION_GATEWAY_DO", class_name: "ConnectionGatewayDurableObject" },
          { name: "PRESENCE_BINDING_DO", class_name: "PresenceBindingDurableObject" },
        ]);
        expect(config.migrations).toEqual([
          { tag: "v1", new_sqlite_classes: ["PeerRelayDurableObject"] },
          { tag: "v2-connection-gateway", new_sqlite_classes: ["ConnectionGatewayDurableObject"] },
          { tag: "v3-presence-binding", new_sqlite_classes: ["PresenceBindingDurableObject"] },
        ]);
        expect(config.triggers).toEqual({ crons: ["0 4 * * *"] });
        expect(config.vars.PRESENCE_AUDIENCE).toBe("");
        expect(config.vars.PRESENCE_CONTROLLERS).toBe("{}");

        // And: the companion config binds the access page Durable Object with its migration
        const companion = JSON.parse(await readFile(join(f.output, "mcp-plugin.json"), "utf8"));
        expect(companion.name).toBe(`grokbot-bitwarden-mcp-plugin-${target}`);
        expect(companion.main).toBe(join(f.artifact, "mcp-plugin.mjs"));
        expect(companion.durable_objects).toEqual({
          bindings: [{ name: "PAIRING_SESSIONS", class_name: "PairingSessionDurableObject" }],
        });
        expect(companion.migrations).toEqual([
          { tag: "v1-pairing-sessions", new_sqlite_classes: ["PairingSessionDurableObject"] },
        ]);
        expect(companion.d1_databases).toBeUndefined();

        // And: the companion learns its own target so staging keeps its staging-only tools
        expect(companion.vars.APP_ENV).toBe(target);
        // And: only the companion can receive the mobile opt-in.
        expect(companion.vars.PAIRING_PAGE_V2_ENABLED).toBe(mode === "publish" ? "true" : "false");
        expect(config.vars.PAIRING_PAGE_V2_ENABLED).toBeUndefined();
        expect(companion.vars.HOSTED_SITE_APPROVALS_ENABLED).toBe(
          mode === "publish" ? "true" : "false",
        );
        expect(config.vars.HOSTED_SITE_APPROVALS_ENABLED).toBeUndefined();

        // And: neither Worker records request URLs, which carry secret-bearing access-page tokens
        for (const settings of [config, companion])
          expect(settings.observability).toEqual({
            enabled: true,
            logs: { enabled: true, invocation_logs: false },
          });

        // And: the install site is configured only for staging, whose reviewed domain is gbb.salir.one
        const site = Bun.file(join(f.output, "install-site.json"));
        if (target === "production") {
          expect(await site.exists()).toBe(false);
          expect(summary).toContain("install site not published: staging only");
        } else {
          const settings = await site.json();
          const reviewed = Bun.TOML.parse(
            await readFile(new URL("../../sites/gbb/wrangler.toml", import.meta.url), "utf8"),
          ) as Record<string, any>;
          expect(settings).toEqual({
            name: reviewed.name,
            main: join(f.artifact, "install-site.mjs"),
            account_id: "1".repeat(32),
            compatibility_date: reviewed.compatibility_date,
            workers_dev: reviewed.workers_dev,
            assets: { ...reviewed.assets, directory: join(f.artifact, "install-assets") },
            analytics_engine_datasets: reviewed.analytics_engine_datasets,
            services: [{ binding: "MCP", service: companion.name }],
            routes: reviewed.routes,
          });
          expect(reviewed.services).toEqual(settings.services);
          expect(summary).toContain("install site grokbot-bitwarden-install-staging");
        }
      }
    } finally {
      // And: no untrusted artifact or temporary configuration survives the scenario
      await rm(f.root, { recursive: true, force: true });
    }
  });
}

test("keeps default verification outside protected environments and gives only publication a deployment token", async () => {
  // Given: the parsed actual workflow, including shared YAML anchor steps
  const text = await readFile(
    new URL("../../.github/workflows/deploy.yml", import.meta.url),
    "utf8",
  );
  const workflow = Bun.YAML.parse(text) as {
    on: { workflow_dispatch: null; workflow_run: { workflows: string[]; types: string[] } };
    jobs: Record<
      string,
      {
        needs?: string | string[];
        environment?: string;
        if?: string;
        env?: Record<string, string>;
        steps: Array<{ uses?: string; run?: string; env?: Record<string, string> }>;
      }
    >;
  };
  const dryRun = workflow.jobs["dry-run"];
  const publish = workflow.jobs.promote!;

  // When: an operator requests staging, there is no target, source or policy override.
  expect(Object.keys(workflow.on).sort()).toEqual(["workflow_dispatch", "workflow_run"]);
  expect(workflow.on.workflow_dispatch).toBeNull();
  expect(workflow.jobs.route!.if).toMatch(
    /^github.ref == 'refs\/heads\/main' &&\s*\(github.event_name == 'workflow_dispatch' \|\|/,
  );
  // And: the existing automatic triggers remain available.
  expect(workflow.on.workflow_run).toEqual({
    workflows: ["CI · Checks", "Release · 2a Assemble binaries"],
    types: ["completed"],
  });
  expect(workflow.jobs.verify!.needs).toEqual("route");
  expect(dryRun!.environment).toBeUndefined();
  expect(dryRun!.if).toBeUndefined();
  expect(publish.environment).toBe("${{ needs.build.outputs.target }}");
  expect(publish.needs).toEqual(["build", "dry-run"]);
  expect(JSON.stringify(publish)).toContain("needs.dry-run.outputs.manifest_sha256");
  expect(JSON.stringify(publish)).toContain("deployment-branch-policies");
  expect(JSON.stringify(workflow.jobs.smoke)).toContain("test:docker-hosted");
  expect(JSON.stringify(workflow.jobs.smoke)).toContain("install-layout.browser.test.ts");

  // Then: verification has no protected-environment vars/secrets, while publication exposes its token only last
  expect(dryRun!.env!.DRY_RUN).toBe("true");
  expect(publish.env!.DRY_RUN).toBe("false");
  expect(JSON.stringify(dryRun)).not.toContain("secrets.");
  const dryCommands = dryRun!.steps
    .flatMap((step) => (step.run ?? "").split("\n"))
    .filter((line) => line.trim().startsWith("wrangler deploy"));
  expect(dryCommands).toHaveLength(3);
  for (const command of dryCommands) {
    expect(command).toContain("--dry-run");
    expect(command).toContain("--no-bundle");
  }
  for (const job of [dryRun!, publish]) {
    const checkouts = job.steps.filter((step) => step.uses?.startsWith("actions/checkout@"));
    expect(checkouts).toHaveLength(1);
    const commands = job.steps.map((step) => step.run ?? "").join("\n");
    expect(commands).not.toContain("bun install");
    expect(commands).not.toContain("bun run test");
    expect(commands).not.toContain("migrations apply");
  }
  const tokenSteps = publish.steps.filter((step) =>
    JSON.stringify(step).includes("secrets.CLOUDFLARE_API_TOKEN"),
  );
  expect(tokenSteps).toEqual([publish.steps.at(-1)!]);
  const shared = (job: typeof publish) =>
    job.steps.find((step) => step.run?.includes("promotion-verifier.ts"));
  expect(shared(dryRun!)).toBeDefined();
  expect(shared(dryRun!)).toEqual(shared(publish));
  expect(shared(publish)?.env?.CALLER_SHA).toBe(
    "${{ github.event_name == 'workflow_dispatch' && github.sha || github.event.workflow_run.head_sha }}",
  );
  expect(publish.env!.CF_PRESENCE_AUDIENCE).toBe("${{ vars.PRESENCE_AUDIENCE }}");
  expect(publish.env!.CF_PRESENCE_CONTROLLERS).toBe("${{ vars.PRESENCE_CONTROLLERS }}");
});

test("promotion runs only the reviewed verifier file from the workflow's own commit with pinned Bun", async () => {
  // Given: the dry-run and promote jobs of the actual deploy workflow
  const text = await readFile(
    new URL("../../.github/workflows/deploy.yml", import.meta.url),
    "utf8",
  );
  const workflow = Bun.YAML.parse(text) as any;
  const verifier = "scripts/ci/promotion-verifier.ts";
  const pinnedBun = /^bun = "([^"]+)"$/m.exec(
    await readFile(new URL("../../.mise.toml", import.meta.url), "utf8"),
  )![1];

  for (const name of ["dry-run", "promote"]) {
    const steps: Array<{
      uses?: string;
      with?: Record<string, unknown>;
      run?: string;
      "working-directory"?: string;
    }> = workflow.jobs[name].steps;

    // When: the job's tool setup, repository checkouts and commands are listed
    const toolsIndex = steps.findIndex((step) => step.uses?.startsWith("jdx/mise-action@"));
    const checkouts = steps.filter((step) => step.uses?.startsWith("actions/checkout@"));
    const verifyIndex = steps.findIndex((step) => step.run?.includes(verifier));
    const commands = steps.map((step) => step.run ?? "").join("\n");

    // Then: the isolated toolchain pins the repository's exact Bun version next to Node and Wrangler
    expect(steps[0]!.run).toContain(`bun = "${pinnedBun}"`);

    // And: the only checkout is that one file, at the workflow's own commit, without a stored token
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0]!.uses).toBe("actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1");
    expect(checkouts[0]!.with).toEqual({
      ref: "${{ github.sha }}",
      "persist-credentials": false,
      "sparse-checkout": `/${verifier}`,
      "sparse-checkout-cone-mode": false,
      path: "gbb-promotion-verifier",
    });

    // And: tools are installed first, then the file is checked out, verified, and Wrangler runs last
    expect(toolsIndex).toBeGreaterThan(0);
    expect(steps.indexOf(checkouts[0]!)).toBe(toolsIndex + 1);
    expect(verifyIndex).toBeGreaterThan(toolsIndex + 1);
    expect(steps.at(-1)!.run).toContain("wrangler deploy");

    // And: Bun runs it from the tool directory without auto-installing packages or loading a .env file
    expect(steps[verifyIndex]!.run!.trim()).toBe(
      `bun --no-install --no-env-file "$GITHUB_WORKSPACE/gbb-promotion-verifier/${verifier}"`,
    );
    expect(steps[verifyIndex]!["working-directory"]).toBe("${{ runner.temp }}/gbb-toolchain");

    // And: no other repository code, shared setup, dependency install or package runner is used
    expect(JSON.stringify(steps)).not.toContain("setup-bun-workspace");
    expect(commands).not.toMatch(
      /\bbunx\b|\bbun (install|add|run|x)\b|^\s*(npm|npx|pnpm|yarn|mise)\s/m,
    );
    expect(commands.match(/promotion-verifier\.ts/g)).toHaveLength(1);
  }

  // And: the workflow carries no inline verifier and no Python at all
  expect(text).not.toContain("BEGIN_PROMOTION_VERIFIER");
  expect(text).not.toMatch(/python/i);
});

test("the promotion verifier imports only Node built-ins, so Bun never resolves or installs a package", async () => {
  // Given: the reviewed verifier file the deploy jobs check out on their own
  const code = await readFile(new URL("../ci/promotion-verifier.ts", import.meta.url), "utf8");

  // When: every static and dynamic import it makes is listed
  const imports = new Bun.Transpiler({ loader: "ts" }).scanImports(code);

  // Then: each one is a `node:` built-in, never an npm package, repository module or relative path
  expect(imports.length).toBeGreaterThan(0);
  for (const { path } of imports) expect(path).toMatch(/^node:[a-z/_]+$/);

  // And: it does not reach for a package any other way
  expect(code).not.toMatch(/\brequire\(\s*["'`]|\bimport\(/);
});

for (const scenario of [
  { job: "dry-run", target: "staging", strayConfig: false },
  { job: "promote", target: "staging", strayConfig: false },
  { job: "dry-run", target: "production", strayConfig: false },
  { job: "promote", target: "production", strayConfig: false },
  { job: "promote", target: "production", strayConfig: true },
] as const)
  test(`${scenario.job} deploys in dependency order for ${scenario.target}${scenario.strayConfig ? " and refuses a stray site config before publishing anything" : ""}`, async () => {
    // Given: the actual final deployment step and a recording stand-in for the pinned Wrangler
    const workflow = Bun.YAML.parse(
      await readFile(new URL("../../.github/workflows/deploy.yml", import.meta.url), "utf8"),
    ) as any;
    const step = workflow.jobs[scenario.job].steps.at(-1);
    expect(step.env.TARGET_ENV).toBe("${{ needs.build.outputs.target }}");
    const runner = await mkdtemp(join(tmpdir(), "gbb-deploy-order-"));
    const bin = join(runner, "bin");
    const log = join(runner, "wrangler.log");
    await mkdir(bin);
    await mkdir(join(runner, "gbb-config"));
    await mkdir(join(runner, "worker-artifact"));
    await writeFile(join(runner, "worker-artifact", "manifest.json"), "{}");
    await writeFile(join(bin, "wrangler"), `#!/bin/sh\necho "$*" >> "${log}"\n`, { mode: 0o755 });
    if (scenario.strayConfig)
      await writeFile(join(runner, "gbb-config", "install-site.json"), "{}");
    try {
      // When: the step runs for the selected environment
      const child = Bun.spawn(["bash", "-e", "-c", step.run], {
        cwd: runner,
        env: {
          PATH: `${bin}:${process.env.PATH}`,
          RUNNER_TEMP: runner,
          GITHUB_OUTPUT: join(runner, "output"),
          TARGET_ENV: scenario.target,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, , exit] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      const recorded = (await Bun.file(log).exists()) ? await Bun.file(log).text() : "";
      const calls = recorded.split("\n").filter(Boolean);
      const configs = calls.map((call) => /gbb-config\/([a-z-]+)\.json/.exec(call)?.[1]);

      // Then: the relay and companion deploy first, and the site follows because it binds the companion
      const staging = scenario.target === "staging";
      expect(exit).toBe(scenario.strayConfig ? 1 : 0);
      if (scenario.job === "dry-run")
        expect(await readFile(join(runner, "output"), "utf8")).toBe(
          `manifest_sha256=${digest("{}")}\n`,
        );
      expect(configs).toEqual(
        scenario.strayConfig
          ? []
          : staging
            ? ["ap-relay", "mcp-plugin", "install-site"]
            : ["ap-relay", "mcp-plugin"],
      );
      for (const call of calls) {
        expect(call).toContain("--no-bundle");
        expect(call.includes("--dry-run")).toBe(scenario.job === "dry-run");
      }

      // And: production says plainly why the site is skipped instead of publishing it silently
      if (!staging && !scenario.strayConfig) expect(stdout).toContain("staging only");
    } finally {
      // And: the temporary runner directory is removed
      await rm(runner, { recursive: true, force: true });
    }
  });

test("verifies the deployed source through the shared full gate before the credentialless build", async () => {
  // Given: the shared verify workflow owns every fixture the full local gate needs
  const text = await readFile(
    new URL("../../.github/workflows/deploy.yml", import.meta.url),
    "utf8",
  );
  const workflow = Bun.YAML.parse(text) as {
    jobs: Record<
      string,
      {
        uses?: string;
        with?: Record<string, string>;
        needs?: string | string[];
        outputs?: Record<string, string>;
        steps?: Array<{
          uses?: string;
          run?: string;
          with?: Record<string, string>;
          env?: Record<string, string>;
        }>;
      }
    >;
  };

  // When: the deploy workflow verifies the source it is about to bundle
  const verify = workflow.jobs.verify!;
  const build = workflow.jobs.build!;

  // Then: verification is the shared gate at the exact deployed commit
  expect(verify.uses).toBe("./.github/workflows/verify-source.yml");
  const source = "${{ needs.route.outputs.source_sha }}";
  expect(workflow.jobs.route!.outputs?.source_sha).toBe("${{ steps.route.outputs.source_sha }}");
  expect(verify.with?.ref).toBe(source);
  expect(build.steps!.find((step) => step.uses?.startsWith("actions/checkout@"))?.with?.ref).toBe(
    source,
  );
  expect(
    build.steps!.find((step) => step.run?.includes("build-worker-artifacts.ts"))?.env?.SOURCE_SHA,
  ).toBe(source);
  expect(build.outputs?.source_sha).toBe(source);

  // And: bundling waits for it and never runs a second, drifting copy of the gate or its fixtures
  expect(build.needs).toEqual(["route", "verify"]);
  expect(build.steps!.some((step) => step.run?.includes("bun run verify"))).toBe(false);
  expect(build.steps!.some((step) => step.run?.includes("bun audit"))).toBe(true);
  expect(JSON.stringify(build)).not.toContain("setup-cft");
  expect(JSON.stringify(workflow.jobs.promote)).not.toContain("setup-cft");
  expect(text).not.toContain("chrome-for-testing-public/");
});

for (const mode of [
  "selected",
  "dry",
  "missing-audience",
  "missing-roots",
  "http",
  "url-path",
  "numeric-user",
  "empty-user",
  "private-key",
  "bad-cert",
  "bad-key",
  "duplicate-key",
] as const)
  test(`promotion ${mode === "selected" || mode === "dry" ? "validates" : "rejects"} ${mode} presence authority`, async () => {
    // Given: deployment authority is provisioned only in the selected environment, never the artifact
    const f = await fixture();
    const root: Record<string, unknown> = {
      public_key: "11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=",
      cert_sha256: "a".repeat(64),
      users: ["tenantA:owner"],
    };
    try {
      f.env.DRY_RUN = mode === "dry" ? "true" : "false";
      f.env.CF_ACCOUNT_ID = "1".repeat(32);
      f.env.CF_D1_ID = "11111111-1111-1111-1111-111111111111";
      f.env.CF_KV_ID = "2".repeat(32);
      await writeFile(join(f.output, "protection.json"), mainOnly);
      f.env.CF_PRESENCE_AUDIENCE =
        mode === "http"
          ? "http://relay.example.test"
          : mode === "url-path"
            ? "https://relay.example.test/control"
            : mode === "missing-audience"
              ? ""
              : "https://relay.example.test";
      if (mode === "numeric-user") root.users = [7];
      if (mode === "empty-user") root.users = [""];
      if (mode === "private-key") root.private_key = "not-a-permitted-config-field";
      if (mode === "bad-cert") root.cert_sha256 = "invalid";
      if (mode === "bad-key") root.public_key = "AQ==";
      f.env.CF_PRESENCE_CONTROLLERS =
        mode === "missing-roots" ? "" : JSON.stringify({ controllerA: root });
      if (mode === "duplicate-key")
        f.env.CF_PRESENCE_CONTROLLERS =
          '{"controllerA":{},"controllerA":' + JSON.stringify(root) + "}";

      // When: the actual trusted workflow verifier constructs publication configuration
      const child = Bun.spawn(promotionVerifierCommand, {
        env: f.env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const status = await child.exited;

      // Then: only selected valid roots authorize presence; dry-run always emits no authority
      expect(status).toBe(mode === "selected" || mode === "dry" ? 0 : 1);
      if (status === 0) {
        const config = JSON.parse(await readFile(join(f.output, "ap-relay.json"), "utf8"));
        expect(config.vars.PRESENCE_AUDIENCE).toBe(
          mode === "dry" ? "" : "https://relay.example.test",
        );
        expect(JSON.parse(config.vars.PRESENCE_CONTROLLERS)).toEqual(
          mode === "dry" ? {} : { controllerA: root },
        );
        expect(config.vars.APP_ENV).toBe("production");
      }
    } finally {
      // And: no generated authority or artifact survives the scenario
      await rm(f.root, { recursive: true, force: true });
    }
  });

function protectionWith(policies: string) {
  return `{"total_count":1,"branch_policies":${policies}}`;
}
const mainOnly = protectionWith('[{"name":"main","type":"branch"}]');

for (const scenario of [
  {
    name: "an integer written as 2.0 for the manifest version",
    accepted: false,
    manifest: (text: string) => text.replace('"version":2', '"version":2.0'),
  },
  {
    name: "a duplicate manifest key",
    accepted: false,
    manifest: (text: string) => text.replace('{"version":2', '{"version":2,"version":2'),
  },
  {
    name: "a manifest with one UTF-8 byte-order mark",
    accepted: true,
    manifest: (text: string) => `﻿${text}`,
  },
  {
    name: "a manifest with two UTF-8 byte-order marks",
    accepted: false,
    manifest: (text: string) => `﻿﻿${text}`,
  },
  { name: "only main", accepted: true, protection: mainOnly },
  {
    name: "a tag named main",
    accepted: false,
    protection: mainOnly.replace(':"branch"', ':"tag"'),
  },
  { name: "a wildcard", accepted: false, protection: mainOnly.replace("main", "*") },
  { name: "incomplete policy evidence", accepted: false, protection: mainOnly.replace(":1", ":2") },
  { name: "a malformed branch list", accepted: false, protection: protectionWith("NaN") },
  {
    name: "an integer longer than 4300 digits",
    accepted: false,
    protection: protectionWith("9".repeat(4301)),
  },
  {
    name: "an audience with a custom port",
    accepted: true,
    audience: "https://relay.example.test:8443",
  },
  {
    name: "an audience spelling out the default port",
    accepted: false,
    audience: "https://relay.example.test:443",
  },
  {
    name: "a public key without base64 padding",
    accepted: false,
    publicKey: "11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo",
  },
] as const)
  test(`promotion ${scenario.accepted ? "accepts" : "refuses"} ${scenario.name}`, async () => {
    // Given: a valid publication request whose one input is changed as the scenario describes
    const f = await fixture();
    try {
      if ("manifest" in scenario) {
        const text = scenario.manifest(JSON.stringify(f.manifest));
        await writeFile(join(f.artifact, "manifest.json"), text);
        f.env.EXPECTED_MANIFEST_SHA256 = f.env.CALLER_MANIFEST_SHA256 = digest(text);
      }
      f.env.DRY_RUN = "false";
      f.env.CF_ACCOUNT_ID = "1".repeat(32);
      f.env.CF_D1_ID = "11111111-1111-1111-1111-111111111111";
      f.env.CF_KV_ID = "2".repeat(32);
      f.env.CF_PRESENCE_AUDIENCE =
        "audience" in scenario ? scenario.audience : "https://relay.example.test";
      f.env.CF_PRESENCE_CONTROLLERS = JSON.stringify({
        controllerA: {
          public_key:
            "publicKey" in scenario
              ? scenario.publicKey
              : "11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=",
          cert_sha256: "a".repeat(64),
          users: ["tenantA:owner"],
        },
      });
      await writeFile(
        join(f.output, "protection.json"),
        "protection" in scenario ? scenario.protection : mainOnly,
      );

      // When: the actual verifier checks the request
      const child = Bun.spawn(promotionVerifierCommand, {
        env: f.env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [, stderr, status] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);

      // Then: it decides exactly as the reviewed rules say, with only the generic refusal message
      expect(status).toBe(scenario.accepted ? 0 : 1);
      expect(stderr).toBe(scenario.accepted ? "" : "Promotion validation failed\n");
    } finally {
      // And: the temporary artifact is removed
      await rm(f.root, { recursive: true, force: true });
    }
  });

test("promotion appends its one-line result to the job summary when the runner provides one", async () => {
  // Given: a valid dry-run and a job summary file that already has content
  const f = await fixture();
  const summary = join(f.root, "summary.md");
  await writeFile(summary, "earlier\n");
  try {
    // When: the actual verifier accepts the artifact
    const child = Bun.spawn(promotionVerifierCommand, {
      env: { ...f.env, GITHUB_STEP_SUMMARY: summary },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, , status] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);

    // Then: the same line goes to the log and is appended after the existing summary
    expect(status).toBe(0);
    expect(stdout).toStartWith(`Verified source ${sourceSha}; manifest `);
    expect(await readFile(summary, "utf8")).toBe(`earlier\n${stdout}`);
  } finally {
    // And: the temporary artifact is removed
    await rm(f.root, { recursive: true, force: true });
  }
});
