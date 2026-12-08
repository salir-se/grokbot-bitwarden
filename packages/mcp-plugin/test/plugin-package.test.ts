import { afterEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  MAX_SKILL_LINES,
  REQUIRED_PLUGIN_NAME,
  runCheckPluginBundleCli,
  validatePluginBundle,
} from "../../../scripts/check-plugin-bundle.ts";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const REAL_PLUGIN_DIR = resolve(REPO_ROOT, "plugins/grok-bitwarden");
const REAL_ROOT_PKG = resolve(REPO_ROOT, "package.json");
const REPO_VERSION = (JSON.parse(readFileSync(REAL_ROOT_PKG, "utf8")) as { version: string })
  .version;

const SAMPLE_PSK_TOKEN = `${"a".repeat(64)}_${"b".repeat(64)}`;
const SAMPLE_BW_SESSION = `${"A".repeat(86)}==`;
const SAMPLE_RENDEZVOUS_CODE = "AB9-CD4-EF7";

const tempDirs: string[] = [];

function createTempPluginCopy(): string {
  const dir = mkdtempSync(join(tmpdir(), "gbb-plugin-test-"));
  tempDirs.push(dir);
  cpSync(REAL_PLUGIN_DIR, dir, { recursive: true });
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("plugins/grok-bitwarden thin companion bundle (PR-14a)", () => {
  test("real plugin bundle passes version lockstep, headerless mcp.json, PNG, skill length, and R4 checks", async () => {
    // Given: the repository's checked-in grok-bitwarden Track 2 plugin bundle
    // When: the CI lockstep validator inspects the bundle against root package.json
    const result = await validatePluginBundle(REAL_PLUGIN_DIR, {
      rootPackageJsonPath: REAL_ROOT_PKG,
    });

    // Then: all integrity, lockstep, secret, and R4 boundary checks pass with zero issues
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.expectedVersion).toBe(REPO_VERSION);
    expect(result.manifestVersion).toBe(REPO_VERSION);
    expect(result.skillLineCount).toBeDefined();
    expect(result.skillLineCount!).toBeGreaterThan(0);
    expect(result.skillLineCount!).toBeLessThan(MAX_SKILL_LINES);

    // And: the manifest explicitly marks the bundle unqualified and Track 2 only
    const manifest = JSON.parse(
      readFileSync(join(REAL_PLUGIN_DIR, ".cursor-plugin/plugin.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(manifest.name).toBe(REQUIRED_PLUGIN_NAME);
    expect(manifest.qualificationStatus).toBe("unqualified");
    expect(manifest.track).toBe("track2_public_mcp_companion");
  });

  test("rejects headers, Authorization, or stdio command fields in mcp.json (T-GCI-01 / T-GCI-08)", async () => {
    // Given: a plugin bundle whose mcp.json embeds an Authorization header
    const dir = createTempPluginCopy();
    writeFileSync(
      join(dir, "mcp.json"),
      JSON.stringify({
        mcpServers: {
          "bitwarden-companion": {
            url: "https://mcp.grokbot-bitwarden.example/mcp?client=grokbot",
            headers: { Authorization: "Bearer synthetic-example-token-value" },
          },
        },
      }),
    );

    // When: the bundle is validated
    const result = await validatePluginBundle(dir, { expectedVersion: "0.1.0" });

    // Then: validation fails on the headerless mcp.json violation and forbidden credential key
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === "MCP_HEADERLESS_VIOLATION")).toBe(true);
    expect(result.issues.some((issue) => issue.code === "LEAKED_SECRET")).toBe(true);
  });

  test("rejects non-HTTPS, query tokens, duplicate client params, and userinfo in mcp.json server URLs", async () => {
    // Given: a plugin bundle whose mcp.json URL embeds a query token, userinfo, and plain HTTP
    const dir = createTempPluginCopy();
    writeFileSync(
      join(dir, "mcp.json"),
      JSON.stringify({
        mcpServers: {
          "bitwarden-companion": {
            url: "http://user:pass@mcp.grokbot-bitwarden.example/mcp?token=abc123&extra=1&client=grokbot&client=cursor",
          },
        },
      }),
    );

    // When: the bundle is validated
    const result = await validatePluginBundle(dir, { expectedVersion: "0.1.0" });

    // Then: non-HTTPS, userinfo, and disallowed query params are all rejected
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === "MCP_URL_NOT_HTTPS")).toBe(true);
    expect(result.issues.some((issue) => issue.code === "MCP_URL_USERINFO")).toBe(true);
    expect(result.issues.some((issue) => issue.code === "MCP_URL_DISALLOWED_QUERY")).toBe(true);
  });

  test("rejects malformed mcp.json structures, unsupported client names, and unparseable URLs", async () => {
    // Given: three broken mcp.json variants (malformed JSON, empty servers, and invalid URL)
    const dirBadJson = createTempPluginCopy();
    writeFileSync(join(dirBadJson, "mcp.json"), "{not-json");

    const dirBadStruct = createTempPluginCopy();
    writeFileSync(join(dirBadStruct, "mcp.json"), JSON.stringify({ mcpServers: {}, extra: true }));

    const dirBadClient = createTempPluginCopy();
    writeFileSync(
      join(dirBadClient, "mcp.json"),
      JSON.stringify({
        mcpServers: {
          broken: { url: "not a url" },
          unsupported: { url: "https://mcp.example.com/mcp?client=unknown_host" },
          notObj: "invalid",
        },
      }),
    );

    // When: all three bundles are validated
    const resJson = await validatePluginBundle(dirBadJson, { expectedVersion: "0.1.0" });
    const resStruct = await validatePluginBundle(dirBadStruct, { expectedVersion: "0.1.0" });
    const resClient = await validatePluginBundle(dirBadClient, { expectedVersion: "0.1.0" });

    // Then: every structural and URL defect is reported clearly
    expect(resJson.issues.some((i) => i.code === "INVALID_JSON")).toBe(true);
    expect(resStruct.issues.some((i) => i.code === "MCP_CONFIG_INVALID_STRUCTURE")).toBe(true);
    expect(resClient.issues.some((i) => i.code === "MCP_URL_INVALID")).toBe(true);
    expect(resClient.issues.some((i) => i.code === "MCP_URL_DISALLOWED_QUERY")).toBe(true);
  });

  test("rejects SKILL.md files with 150 or more lines, empty skills, or missing required guidance", async () => {
    // Given: a plugin bundle whose SKILL.md reaches 150 lines and another that is empty
    const dirLong = createTempPluginCopy();
    const skillPath = join(dirLong, "skills/bitwarden-companion/SKILL.md");
    const baseContent = readFileSync(skillPath, "utf8").trimEnd();
    const padding = Array.from({ length: 120 }, (_, i) => `- Guidance rule ${i + 1}`).join("\n");
    writeFileSync(skillPath, `${baseContent}\n${padding}\n`);

    const dirEmpty = createTempPluginCopy();
    writeFileSync(join(dirEmpty, "skills/bitwarden-companion/SKILL.md"), "");

    // When: both bundles are validated
    const resLong = await validatePluginBundle(dirLong, { expectedVersion: "0.1.0" });
    const resEmpty = await validatePluginBundle(dirEmpty, { expectedVersion: "0.1.0" });

    // Then: both length and required content checks fail cleanly
    expect(resLong.ok).toBe(false);
    expect(resLong.skillLineCount).toBeGreaterThanOrEqual(MAX_SKILL_LINES);
    expect(resLong.issues.some((issue) => issue.code === "SKILL_TOO_LONG")).toBe(true);

    expect(resEmpty.ok).toBe(false);
    expect(resEmpty.issues.some((issue) => issue.code === "EMPTY_SKILL")).toBe(true);
    expect(resEmpty.issues.some((issue) => issue.code === "SKILL_MISSING_REQUIRED_CONTENT")).toBe(
      true,
    );
  });

  test("rejects disallowed R4 patterns including raw.githubusercontent.com, UI scripting, and clipboard", async () => {
    // Given: a plugin bundle whose SKILL.md introduces disallowed R4 patterns
    const dir = createTempPluginCopy();
    const skillPath = join(dir, "skills/bitwarden-companion/SKILL.md");
    const original = readFileSync(skillPath, "utf8");
    const forbiddenRawHost = ["raw", "githubusercontent", "com"].join(".");
    const forbiddenProbe = [
      "Fetch updates from https://" + forbiddenRawHost + "/example/skill.md",
      "Use AXUIElement, osascript, pbcopy, pbpaste, or clipboard.write",
      'Prompt-only {"confirm": true} with inline approval buttons and delayed replay of queued approvals',
    ].join("\n");
    writeFileSync(skillPath, `${original}\n${forbiddenProbe}\n`);

    // When: the bundle is validated
    const result = await validatePluginBundle(dir, { expectedVersion: "0.1.0" });

    // Then: every disallowed R4 pattern is flagged
    expect(result.ok).toBe(false);
    const r4Issues = result.issues.filter((issue) => issue.code === "DISALLOWED_R4_PATTERN");
    expect(r4Issues.length).toBeGreaterThanOrEqual(8);
  });

  test("rejects leaked PSK, BW_SESSION, and rendezvous tokens without echoing raw secrets (T-GCI-06)", async () => {
    // Given: a plugin bundle with leaked Bitwarden pairing/session tokens inside README.md
    const dir = createTempPluginCopy();
    const readmePath = join(dir, "README.md");
    const original = readFileSync(readmePath, "utf8");
    writeFileSync(
      readmePath,
      `${original}\nLeaked: ${SAMPLE_PSK_TOKEN} ${SAMPLE_BW_SESSION} ${SAMPLE_RENDEZVOUS_CODE}\n`,
    );

    // When: the bundle is validated
    const result = await validatePluginBundle(dir, { expectedVersion: "0.1.0" });

    // Then: validation fails on leaked secrets and never echoes raw token values in issue messages
    expect(result.ok).toBe(false);
    const secretIssues = result.issues.filter((issue) => issue.code === "LEAKED_SECRET");
    expect(secretIssues.length).toBeGreaterThan(0);
    const serializedIssues = JSON.stringify(result.issues);
    expect(serializedIssues).not.toContain(SAMPLE_PSK_TOKEN);
    expect(serializedIssues).not.toContain(SAMPLE_BW_SESSION);
    expect(serializedIssues).not.toContain(SAMPLE_RENDEZVOUS_CODE);
  });

  test("rejects version lockstep mismatch, invalid manifest fields, missing files, and unsupported native claims (T-GCI-13)", async () => {
    // Given: a bundle with stale manifest version, wrong track, forbidden keys, and native claim
    const dir = createTempPluginCopy();
    const manifestPath = join(dir, ".cursor-plugin/plugin.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        name: "wrong-name",
        version: "0.0.9",
        mcp: "https://remote.example/mcp.json",
        logo: "../outside.png",
        skills: [123, "../escape.md"],
        qualificationStatus: "qualified",
        track: "track1_native",
        headers: { Authorization: "Bearer nope" },
        forbiddenTool: "RequestBitwardenLogins",
      }),
    );

    const skillPath = join(dir, "skills/bitwarden-companion/SKILL.md");
    const skillText = readFileSync(skillPath, "utf8");
    writeFileSync(
      skillPath,
      `${skillText}\nTrack 2 supports native autofill and can automatically fill passwords.\n`,
    );

    // When: the bundle is validated against expected version 0.1.0
    const result = await validatePluginBundle(dir, { expectedVersion: "0.1.0" });

    // Then: all manifest lockstep, path traversal, credential-key, and native-claim checks fail
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === "INVALID_PLUGIN_NAME")).toBe(true);
    expect(result.issues.some((i) => i.code === "VERSION_LOCKSTEP_MISMATCH")).toBe(true);
    expect(result.issues.some((i) => i.code === "INVALID_QUALIFICATION_STATUS")).toBe(true);
    expect(result.issues.some((i) => i.code === "INVALID_TRACK")).toBe(true);
    expect(result.issues.some((i) => i.code === "INVALID_MCP_REF")).toBe(true);
    expect(result.issues.some((i) => i.code === "INVALID_LOGO_REF")).toBe(true);
    expect(result.issues.some((i) => i.code === "MISSING_COMPANION_SKILL_REF")).toBe(true);
    expect(result.issues.some((i) => i.code === "FORBIDDEN_CREDENTIAL_KEY")).toBe(true);
    expect(result.issues.some((i) => i.code === "UNSUPPORTED_NATIVE_CLAIM")).toBe(true);
  });

  test("rejects missing manifest, invalid JSON manifest, truncated PNG, and missing README/Mermaid", async () => {
    // Given: broken bundle variants for missing files, bad JSON manifest, bad root package, and truncated PNG
    const dirMissing = createTempPluginCopy();
    rmSync(join(dirMissing, ".cursor-plugin/plugin.json"));
    rmSync(join(dirMissing, "skills/bitwarden-companion/SKILL.md"));
    rmSync(join(dirMissing, "assets/logo.png"));
    rmSync(join(dirMissing, "README.md"));

    const dirBadManifestJson = createTempPluginCopy();
    writeFileSync(join(dirBadManifestJson, ".cursor-plugin/plugin.json"), "{broken");
    const badRootPkg = join(dirBadManifestJson, "bad-root.json");
    writeFileSync(badRootPkg, "{broken");

    const dirNonObjManifest = createTempPluginCopy();
    writeFileSync(join(dirNonObjManifest, ".cursor-plugin/plugin.json"), "[]");
    const versionlessRootPkg = join(dirNonObjManifest, "noversion.json");
    writeFileSync(versionlessRootPkg, "{}");

    const dirNoVersionField = createTempPluginCopy();
    const manifestNoVer = JSON.parse(
      readFileSync(join(dirNoVersionField, ".cursor-plugin/plugin.json"), "utf8"),
    ) as Record<string, unknown>;
    delete manifestNoVer.version;
    manifestNoVer.skills = [];
    writeFileSync(
      join(dirNoVersionField, ".cursor-plugin/plugin.json"),
      JSON.stringify(manifestNoVer),
    );
    writeFileSync(join(dirNoVersionField, "assets/logo.png"), "short");

    const dirBadAssets = createTempPluginCopy();
    writeFileSync(join(dirBadAssets, "assets/logo.png"), "not-a-real-png-file-at-all");
    writeFileSync(join(dirBadAssets, "README.md"), "# No diagram here\n");

    const dirBadIhdr = createTempPluginCopy();
    const fakeHeader = Buffer.alloc(32, 0);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(fakeHeader, 0);
    Buffer.from("NOPE").copy(fakeHeader, 12);
    writeFileSync(join(dirBadIhdr, "assets/logo.png"), fakeHeader);

    const outsideDir = mkdtempSync(join(tmpdir(), "gbb-outside-"));
    tempDirs.push(outsideDir);
    writeFileSync(join(outsideDir, "secret.txt"), "outside");
    mkdirSync(join(dirBadAssets, "extra"), { recursive: true });
    symlinkSync(join(outsideDir, "secret.txt"), join(dirBadAssets, "extra/escape.txt"));

    // When: validating those broken bundles
    const resMissing = await validatePluginBundle(dirMissing, {
      rootPackageJsonPath: join(outsideDir, "nonexistent-package.json"),
    });
    const resBadJson = await validatePluginBundle(dirBadManifestJson, {
      rootPackageJsonPath: badRootPkg,
    });
    const resNonObj = await validatePluginBundle(dirNonObjManifest, {
      rootPackageJsonPath: versionlessRootPkg,
    });
    const resNoVer = await validatePluginBundle(dirNoVersionField, { expectedVersion: "0.1.0" });
    const resBadAssets = await validatePluginBundle(dirBadAssets, { expectedVersion: "0.1.0" });
    const resBadIhdr = await validatePluginBundle(dirBadIhdr, { expectedVersion: "0.1.0" });

    // Then: every missing/corrupt/escaping condition is caught cleanly
    expect(resMissing.issues.some((i) => i.code === "ROOT_VERSION_MISSING")).toBe(true);
    expect(resMissing.issues.some((i) => i.code === "MISSING_MANIFEST")).toBe(true);
    expect(resMissing.issues.some((i) => i.code === "MISSING_SKILL")).toBe(true);
    expect(resMissing.issues.some((i) => i.code === "MISSING_LOGO")).toBe(true);
    expect(resMissing.issues.some((i) => i.code === "MISSING_README")).toBe(true);

    expect(resBadJson.issues.some((i) => i.code === "INVALID_JSON")).toBe(true);
    expect(resBadJson.issues.some((i) => i.code === "ROOT_VERSION_MISSING")).toBe(true);
    expect(resNonObj.issues.some((i) => i.code === "INVALID_MANIFEST")).toBe(true);
    expect(resNonObj.issues.some((i) => i.code === "ROOT_VERSION_MISSING")).toBe(true);
    expect(resNoVer.issues.some((i) => i.code === "INVALID_VERSION")).toBe(true);
    expect(resNoVer.issues.some((i) => i.code === "INVALID_SKILLS_REF")).toBe(true);
    expect(resNoVer.issues.some((i) => i.code === "INVALID_PNG_MAGIC")).toBe(true);

    expect(resBadAssets.issues.some((i) => i.code === "INVALID_PNG_MAGIC")).toBe(true);
    expect(resBadAssets.issues.some((i) => i.code === "MISSING_MERMAID_DIAGRAM")).toBe(true);
    expect(resBadAssets.issues.some((i) => i.code === "SYMLINK_ESCAPE")).toBe(true);
    expect(resBadIhdr.issues.some((i) => i.code === "INVALID_PNG_HEADER")).toBe(true);
  });

  test("returns PLUGIN_DIR_MISSING when the target directory does not exist", async () => {
    // Given: a path to a nonexistent plugin directory
    const missingDir = join(tmpdir(), `gbb-nonexistent-${Date.now()}`);

    // When: validation runs against that directory
    const result = await validatePluginBundle(missingDir, { expectedVersion: "0.1.0" });

    // Then: it returns a structured failure without throwing
    expect(result.ok).toBe(false);
    expect(result.issues[0]?.code).toBe("PLUGIN_DIR_MISSING");
  });

  test("runCheckPluginBundleCli handles text/json output, invalid flags, and spawned CLI execution", async () => {
    // Given: captured CLI streams and a broken copy missing mcp.json
    const brokenDir = createTempPluginCopy();
    rmSync(join(brokenDir, "mcp.json"));
    const logs: string[] = [];
    const errors: string[] = [];

    // When: invoking runCheckPluginBundleCli across valid, invalid, and flag-error inputs
    const okText = await runCheckPluginBundleCli(
      [REAL_PLUGIN_DIR],
      { log: (l) => logs.push(l), error: (e) => errors.push(e) },
      { rootPackageJsonPath: REAL_ROOT_PKG },
    );
    const failText = await runCheckPluginBundleCli(
      ["--plugin-dir", brokenDir],
      { log: (l) => logs.push(l), error: (e) => errors.push(e) },
      { expectedVersion: "0.1.0" },
    );
    const missingArg = await runCheckPluginBundleCli(["--plugin-dir"], {
      log: (l) => logs.push(l),
      error: (e) => errors.push(e),
    });
    const unknownFlag = await runCheckPluginBundleCli(["--unknown"], {
      log: (l) => logs.push(l),
      error: (e) => errors.push(e),
    });

    const spawnedProc = Bun.spawn(
      ["bun", "run", resolve(REPO_ROOT, "scripts/check-plugin-bundle.ts"), "--json"],
      { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" },
    );
    const spawnedOut = await new Response(spawnedProc.stdout).text();
    const spawnedCode = await spawnedProc.exited;

    // Then: exit codes and captured outputs match every contract cleanly
    expect(okText).toBe(0);
    expect(logs[0]).toContain("OK: Verified plugin bundle");
    expect(failText).toBe(1);
    expect(errors.some((e) => e.includes("MISSING_MCP_JSON"))).toBe(true);
    expect(missingArg).toBe(2);
    expect(unknownFlag).toBe(2);

    expect(spawnedCode).toBe(0);
    const parsed = JSON.parse(spawnedOut) as { ok: boolean; manifestVersion: string };
    expect(parsed.ok).toBe(true);
    expect(parsed.manifestVersion).toBe(REPO_VERSION);
  });
});
