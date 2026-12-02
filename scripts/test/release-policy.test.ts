import { expect, test } from "bun:test";

import config from "../../.release-please-config.json";
import manifest from "../../.release-please-manifest.json";
import { evaluateReleasePolicy, mergedOverrideMessages } from "../check-release-policy.ts";

test("the repository accepts only its candidate policy and an empty manifest starts at the first RC", () => {
  // Given: the repository has no published release and its configured candidate window is active
  // When: policy plans a version from the actual checked-in configuration and manifest
  const result = evaluateReleasePolicy(config, manifest, []);

  // Then: it proposes the first release candidate, without a fictional stable baseline
  expect(result.ok).toBe(true);
  expect(evaluateReleasePolicy(config, {}, [])).toEqual({ ok: true, candidate: "0.1.0-rc.1" });
});

test("candidate progress stays in the same version window for every valid positive counter", () => {
  // Given: a prior candidate is explicitly recorded by the release process
  for (const [previous, next] of [
    ["0.1.0-rc.1", "0.1.0-rc.2"],
    ["0.1.0-rc.99", "0.1.0-rc.100"],
  ] as const) {
    // When: another proposal is planned
    const result = evaluateReleasePolicy(config, { ".": previous }, []);

    // Then: only the candidate counter advances
    expect(result).toEqual({ ok: true, candidate: next });
  }
});

test.each([
  "0.1.0",
  "0.1.1",
  "1.0.0",
  "0.1.0-beta.1",
  "0.1.0-rc.0",
  "0.1.0-rc.01",
  "v0.1.0-rc.1",
  "0.1.0-rc.1+build",
  "0.1.0-rc.9007199254740991",
])("rejects an out-of-policy recorded version %s", (version) => {
  // Given: a stable, different-window, noncanonical or overflowing version is recorded
  // When: release policy evaluates the record
  const result = evaluateReleasePolicy(config, { ".": version }, []);

  // Then: it fails closed instead of silently publishing or normalizing the record
  expect(result).toEqual({ ok: false, reason: "MANIFEST_POLICY" });
});

test("human commit and mutable pull-request overrides cannot select even an otherwise valid candidate", () => {
  // Given: external input tries to replace the workflow-owned candidate
  const messages = [
    "feat: change\n\nRelease-As: 1.0.0",
    "feat: change\n\nrelease-as: 0.1.0-rc.8",
    "BEGIN_COMMIT_OVERRIDE\nfeat: change\n\nRelease-As: 0.1.0\nEND_COMMIT_OVERRIDE",
  ];
  for (const message of messages) {
    // When: commit or merged pull-request metadata is checked before proposal creation
    const result = evaluateReleasePolicy(config, {}, [message]);

    // Then: overrides are rejected and no external content appears in the result
    expect(result).toEqual({ ok: false, reason: "OVERRIDE_FORBIDDEN" });
    expect(JSON.stringify(result).includes(message)).toBe(false);
  }
});

test("ordinary discussion is not a footer while both conventional override separators are forbidden", () => {
  // Given: a maintainer describes the policy without issuing a version directive
  const discussion =
    "docs: explain candidate policy\n\nRelease-As is ignored by the former action.";

  // When: full-history policy distinguishes prose from conventional footer syntax
  expect(evaluateReleasePolicy(config, {}, [discussion])).toEqual({
    ok: true,
    candidate: "0.1.0-rc.1",
  });

  // Then: colon and hash footer separators still reject human-controlled versions
  for (const footer of ["Release-As: 1.0.0", "Release-As #1.0.0", "release-as\t#0.1.0-rc.2"])
    expect(evaluateReleasePolicy(config, {}, [`feat: sample\n\n${footer}`])).toEqual({
      ok: false,
      reason: "OVERRIDE_FORBIDDEN",
    });
});

test("stable defaults, human configuration overrides and unsupported package shapes fail closed", () => {
  // Given: a policy-changing configuration must receive separate graduation review
  for (const changed of [
    { ...config, prerelease: false },
    { ...config, draft: false },
    { ...config, "draft-pull-request": false },
    { ...config, "release-as": "0.1.0-rc.1" },
    { ...config, versioning: "default" },
    { ...config, packages: {} },
    null,
    [],
  ]) {
    // When: the current candidate-only gate evaluates that configuration
    const result = evaluateReleasePolicy(changed, {}, []);

    // Then: an explicit policy error prevents a proposal
    expect(result).toEqual({ ok: false, reason: "CONFIG_POLICY" });
  }
});

test("only source-reachable merged-main override bodies can replace release commit input", async () => {
  // Given: the service returns ordinary PR text, an applicable override and unrelated branch metadata
  const sha = "a".repeat(40);
  const override = "feat: sample\n\nRelease-As: 1.0.0";
  const entry = { base: { ref: "main" }, merged_at: "2026-12-02T00:00:00Z", merge_commit_sha: sha };
  let requests = 0;
  const request = async (_input: string, options?: RequestInit) => {
    requests++;
    expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer read-only-fixture");
    return Response.json([
      { ...entry, body: "Release-As: documentation without an override block" },
      { ...entry, body: `BEGIN_COMMIT_OVERRIDE\n${override}\nEND_COMMIT_OVERRIDE` },
      { ...entry, base: { ref: "other" }, body: `BEGIN_COMMIT_OVERRIDE\n${override}` },
      { ...entry, merge_commit_sha: "b".repeat(40), body: `BEGIN_COMMIT_OVERRIDE\n${override}` },
    ]);
  };

  // When: read-only metadata qualification runs for this exact source history
  const messages = await mergedOverrideMessages(
    "owner/fixture",
    "read-only-fixture",
    new Set([sha]),
    request,
  );

  // Then: relevant mutable overrides are rejected and ordinary/unrelated descriptions do not become version directives
  expect(messages).toEqual([override]);
  expect(requests).toBe(1);
  expect(evaluateReleasePolicy(config, {}, messages)).toEqual({
    ok: false,
    reason: "OVERRIDE_FORBIDDEN",
  });
});

test("metadata qualification paginates completely and fails closed on service or shape failures", async () => {
  // Given: a complete first page may be followed by more merged pull requests
  let calls = 0;
  const empty = { base: { ref: "main" }, merged_at: null, body: null };
  const request = async () =>
    Response.json(++calls === 1 ? Array.from({ length: 100 }, () => empty) : []);

  // When: all pages are qualified without truncating the service response
  expect(
    await mergedOverrideMessages("owner/fixture", "read-only-fixture", new Set(), request),
  ).toEqual([]);

  // Then: pagination is complete and untrusted or unavailable input cannot produce a clean plan
  expect(calls).toBe(2);
  for (const response of [
    new Response(null, { status: 403 }),
    Response.json({ error: "fixture" }),
    Response.json([{ ...empty, body: 7 }]),
  ])
    await expect(
      mergedOverrideMessages("owner/fixture", "read-only-fixture", new Set(), async () => response),
    ).rejects.toThrow("REMOTE_INPUT");
  await expect(
    mergedOverrideMessages("../outside", "read-only-fixture", new Set(), request),
  ).rejects.toThrow("REMOTE_INPUT");
});

test("the public history gate rejects shallow or overridden history and writes only a validated candidate", async () => {
  // Given: an isolated repository has a complete history and the actual candidate configuration
  const { mkdtemp, mkdir, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join, resolve } = await import("node:path");
  const { pathToFileURL } = await import("node:url");
  const directory = await mkdtemp(join(tmpdir(), "gbb-release-history-"));
  const repository = join(directory, "source");
  await mkdir(repository);
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  environment.GITHUB_TOKEN = "";
  environment.GH_TOKEN = "";
  const output = join(directory, "candidate-output");
  async function execute(args: string[], cwd = repository) {
    const child = Bun.spawn(args, {
      cwd,
      env: { ...environment, GITHUB_OUTPUT: output },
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
  async function git(...args: string[]) {
    if ((await execute(["git", ...args])).code !== 0)
      throw new Error("Isolated history setup failed");
  }
  const script = resolve(import.meta.dir, "../check-release-policy.ts");
  try {
    await git("init", "-q");
    await git("config", "user.name", "Policy fixture");
    await git("config", "user.email", "policy@example.test");
    await git("config", "commit.gpgsign", "false");
    await Bun.write(join(repository, ".release-please-config.json"), JSON.stringify(config));
    await Bun.write(join(repository, ".release-please-manifest.json"), "{}");
    await git("add", ".");
    await git("commit", "-qm", "feat: synthetic history");

    // When: the real CLI evaluates all reachable commit messages without network identity
    expect(await execute([process.execPath, script])).toEqual({
      code: 0,
      text: "release-policy: CLEAN (0.1.0-rc.1)\n",
    });

    // Then: only a canonical next candidate reaches the workflow output
    expect(await Bun.file(output).text()).toBe("candidate=0.1.0-rc.1\n");
    const shallow = join(directory, "shallow");
    await git("clone", "--quiet", "--depth", "1", pathToFileURL(repository).href, shallow);
    expect(await execute([process.execPath, script], shallow)).toEqual({
      code: 1,
      text: "release-policy: ERROR\n",
    });
    const privateText = "synthetic-private-override-description";
    await git("commit", "--allow-empty", "-qm", `feat: ${privateText}\n\nRelease-As: 1.0.0`);
    expect(await execute([process.execPath, script])).toEqual({
      code: 1,
      text: "release-policy: ERROR\n",
    });
    expect(await execute([process.execPath, script, "--unsupported"])).toEqual({
      code: 1,
      text: "release-policy: ERROR\n",
    });
    await Bun.write(join(repository, ".release-please-manifest.json"), "{malformed-private-json");
    expect(await execute([process.execPath, script])).toEqual({
      code: 1,
      text: "release-policy: ERROR\n",
    });
    expect(await Bun.file(output).text()).toBe("candidate=0.1.0-rc.1\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);
