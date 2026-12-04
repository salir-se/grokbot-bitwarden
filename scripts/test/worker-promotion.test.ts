import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { promotionVerifier } from "./promotion-verifier.ts";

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

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "gbb-promotion-"));
  const artifact = join(root, "artifact");
  const output = join(root, "config");
  await mkdir(artifact);
  await mkdir(output);
  const files = [];
  for (const name of ["ap-relay.mjs", "mcp-plugin.mjs"]) {
    const code = "export default { fetch() { return new Response('fixture'); } };\n";
    await writeFile(join(artifact, name), code);
    files.push({ name, size: Buffer.byteLength(code), sha256: digest(code) });
  }
  const manifest =
    JSON.stringify({ version: 1, sourceSha, wranglerVersion: "4.170.0", files }) + "\n";
  await writeFile(join(artifact, "manifest.json"), manifest);
  const env = {
    ...process.env,
    ARTIFACT_DIR: artifact,
    CONFIG_DIR: output,
    SOURCE_SHA: sourceSha,
    EXPECTED_MANIFEST_SHA256: digest(manifest),
    CALLER_SHA: sourceSha,
    CALLER_MANIFEST_SHA256: digest(manifest),
    DRY_RUN: "true",
    TARGET_ENV: "staging",
    SOURCE_REF: "refs/heads/main",
    CF_ACCOUNT_ID: "",
    CF_D1_ID: "",
    CF_KV_ID: "",
    CF_PRESENCE_AUDIENCE: "",
    CF_PRESENCE_CONTROLLERS: "",
  };
  return { root, artifact, output, env };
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
] as const) {
  test(`workflow-owned promotion verifier ${mode === "good" || mode === "publish" ? "accepts" : "rejects"} ${mode} artifacts`, async () => {
    // Given: fixed Worker files and a manifest bound to one exact source revision
    const f = await fixture();
    try {
      if (mode === "publish" || mode === "unprotected" || mode === "wrong-caller") {
        f.env.DRY_RUN = "false";
        f.env.CF_ACCOUNT_ID = "1".repeat(32);
        f.env.CF_D1_ID = "11111111-1111-1111-1111-111111111111";
        f.env.CF_KV_ID = "2".repeat(32);
        await writeFile(
          join(f.output, "protection.json"),
          JSON.stringify({
            protection_rules:
              mode === "unprotected"
                ? []
                : [
                    {
                      type: "required_reviewers",
                      prevent_self_review: true,
                      reviewers: [{ id: 1 }],
                    },
                  ],
          }),
        );
      }
      if (mode === "wrong-caller") f.env.CALLER_SHA = "b".repeat(40);
      if (mode === "unsafe-account") f.env.CF_ACCOUNT_ID = "00000000000000000000000000000000";
      if (mode === "unsafe-kv") f.env.CF_KV_ID = "bad\nvalue";
      if (mode === "escaped-entry" || mode === "duplicate-entry" || mode === "size-mismatch") {
        const manifest = JSON.parse(await readFile(join(f.artifact, "manifest.json"), "utf8"));
        if (mode === "escaped-entry") manifest.files[0].name = "../ap-relay.mjs";
        if (mode === "duplicate-entry") manifest.files[1] = manifest.files[0];
        if (mode === "size-mismatch") manifest.files[0].size++;
        const changed = JSON.stringify(manifest) + "\n";
        await writeFile(join(f.artifact, "manifest.json"), changed);
        f.env.EXPECTED_MANIFEST_SHA256 = digest(changed);
        f.env.CALLER_MANIFEST_SHA256 = digest(changed);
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

      // When: the exact Python code used by the fresh promotion job validates the downloaded files
      const result = Bun.spawn(["python3", "-c", await promotionVerifier()], {
        env: f.env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const status = await result.exited;

      // Then: only the verified artifact can produce workflow-controlled configs, without build hooks
      expect(status).toBe(mode === "good" || mode === "publish" ? 0 : 1);
      if (mode === "good" || mode === "publish") {
        const config = JSON.parse(await readFile(join(f.output, "ap-relay.json"), "utf8"));
        expect(config.vars.APP_ENV).toBe("production");
        expect(config.name).toBe("grokbot-bitwarden-ap-relay-staging");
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
        expect(companion.name).toBe("grokbot-bitwarden-mcp-plugin-staging");
        expect(companion.main).toBe(join(f.artifact, "mcp-plugin.mjs"));
        expect(companion.durable_objects).toEqual({
          bindings: [{ name: "PAIRING_SESSIONS", class_name: "PairingSessionDurableObject" }],
        });
        expect(companion.migrations).toEqual([
          { tag: "v1-pairing-sessions", new_sqlite_classes: ["PairingSessionDurableObject"] },
        ]);
        expect(companion.d1_databases).toBeUndefined();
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
    on: { workflow_dispatch: { inputs: { dry_run: { default: boolean } } } };
    jobs: Record<
      string,
      {
        environment?: string;
        if?: string;
        env?: Record<string, string>;
        steps: Array<{ uses?: string; run?: string; env?: Record<string, string> }>;
      }
    >;
  };
  const dryRun = workflow.jobs["dry-run"];
  const publish = workflow.jobs.promote!;

  // When: the default dry-run path is selected independently from real publication
  expect(workflow.on.workflow_dispatch.inputs.dry_run.default).toBe(true);
  expect(dryRun).toBeDefined();
  expect(dryRun!.environment).toBeUndefined();
  expect(dryRun!.if).toBe("${{ inputs.dry_run }}");
  expect(publish.environment).toBe("${{ inputs.environment }}");
  expect(publish.if).toBe("${{ !inputs.dry_run }}");

  // Then: verification has no protected-environment vars/secrets, while publication exposes its token only last
  expect(Object.values(dryRun!.env!)).toEqual(["", "", "", "", ""]);
  expect(JSON.stringify(dryRun)).not.toContain("secrets.");
  const dryCommands = dryRun!.steps
    .flatMap((step) => (step.run ?? "").split("\n"))
    .filter((line) => line.trim().startsWith("wrangler deploy"));
  expect(dryCommands).toHaveLength(2);
  for (const command of dryCommands) {
    expect(command).toContain("--dry-run");
    expect(command).toContain("--no-bundle");
  }
  for (const job of [dryRun!, publish]) {
    expect(JSON.stringify(job.steps)).not.toContain("actions/checkout");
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
    job.steps.find((step) => step.run?.includes("# BEGIN_PROMOTION_VERIFIER"))!.run;
  expect(shared(dryRun!)).toBe(shared(publish));
  expect(publish.env!.CF_PRESENCE_AUDIENCE).toBe("${{ vars.PRESENCE_AUDIENCE }}");
  expect(publish.env!.CF_PRESENCE_CONTROLLERS).toBe("${{ vars.PRESENCE_CONTROLLERS }}");
});

test("prepares required Chromium through the shared action only in the credentialless build", async () => {
  // Given: browser-receiver integration requires the shared pinned Chrome fixture
  const text = await readFile(
    new URL("../../.github/workflows/deploy.yml", import.meta.url),
    "utf8",
  );
  const workflow = Bun.YAML.parse(text) as {
    jobs: Record<string, { steps: Array<{ uses?: string; run?: string; if?: string }> }>;
  };
  const steps = workflow.jobs.build!.steps;

  // When: the full verification job prepares browser tests and eventually exits
  const setup = steps.findIndex((step) => step.uses === "./.github/actions/setup-cft");
  const verify = steps.findIndex((step) => step.run?.includes("bun run verify"));
  const cleanup = steps.findIndex(
    (step) => step.if === "always()" && step.run?.includes('rm -rf -- "$CHROMIUM_FIXTURE_DIR"'),
  );

  // Then: setup precedes verification, cleanup is unconditional and promotion never runs the browser
  expect(setup).toBeGreaterThan(-1);
  expect(verify).toBeGreaterThan(setup);
  expect(cleanup).toBeGreaterThan(verify);
  expect(text).not.toContain("chrome-for-testing-public/");
  expect(JSON.stringify(workflow.jobs.promote)).not.toContain("setup-cft");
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
      await writeFile(
        join(f.output, "protection.json"),
        JSON.stringify({
          protection_rules: [
            { type: "required_reviewers", prevent_self_review: true, reviewers: [{ id: 1 }] },
          ],
        }),
      );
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
      const child = Bun.spawn(["python3", "-c", await promotionVerifier()], {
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
