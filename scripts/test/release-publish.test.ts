import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { packageReleaseAssets, publishedAssetNames } from "../ci/package-release-assets.ts";
import { releaseNotes, releaseTitle } from "../ci/release-notes.ts";

const root = resolve(import.meta.dir, "../..");
const VERSION = "0.1.0-rc.3";
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "gbb-release-publish-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The flat bundle merge-release-bundle.ts writes: one file per build output. */
async function mergedBundle(extra: string[] = []) {
  const merged = join(dir, "merged");
  await mkdir(merged);
  const names = [
    "gbb-controller-linux-x64",
    "gbb-authority-linux-x64",
    "gbb-controller-linux-arm64",
    "gbb-authority-linux-arm64",
    "gbb-browser-receiver-mv3.zip",
    "grok-bitwarden-plugin.zip",
    "artifact-inventory-linux-x64.json",
    "sbom-linux-x64.spdx.json",
    "THIRD_PARTY_NOTICES.txt",
    "relink-retention-manifest.json",
    "CHECKSUMS.sha256",
    "provenance.intoto.jsonl",
    ...extra,
  ];
  for (const name of names) await writeFile(join(merged, name), name);
  for (const name of names.filter((name) => name.startsWith("gbb-") && !name.endsWith(".zip")))
    await chmod(join(merged, name), 0o755);
  await writeFile(
    join(merged, "provenance.intoto.jsonl"),
    JSON.stringify({
      _type: "https://in-toto.io/Statement/v1",
      subject: [{ name: "gbb-controller-linux-x64", digest: { sha256: "0".repeat(64) } }],
      predicateType: "https://slsa.dev/provenance/v1",
      predicate: { buildDefinition: { externalParameters: { sourceSha: "a".repeat(40) } } },
    }) + "\n",
  );
  return merged;
}

const run = (cmd: string[], cwd: string) => {
  const result = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: result.exitCode, out: result.stdout.toString() + result.stderr.toString() };
};

test("a release publishes one download per audience plus checksums and provenance", async () => {
  // Given: the merged build bundle with binaries, ZIPs and compliance records side by side
  const merged = await mergedBundle();

  // When: the release assets are packaged for version 0.1.0-rc.3
  const out = join(dir, "publish");
  await packageReleaseAssets({
    merged,
    out,
    version: VERSION,
    license: join(root, "LICENSE"),
  });

  // Then: the release holds exactly seven files, each named for its version
  expect((await readdir(out)).sort()).toEqual(publishedAssetNames(VERSION).sort());
  expect(publishedAssetNames(VERSION)).toEqual([
    "gbb-0.1.0-rc.3-linux-x64.zip",
    "gbb-0.1.0-rc.3-linux-arm64.zip",
    "gbb-browser-receiver-0.1.0-rc.3.zip",
    "grok-bitwarden-plugin-0.1.0-rc.3.zip",
    "gbb-0.1.0-rc.3-compliance.zip",
    "gbb-0.1.0-rc.3.intoto.jsonl",
    "SHA256SUMS",
  ]);

  // And: each Linux ZIP unpacks into one versioned folder with both executables, license and notices
  const arm64 = join(out, "gbb-0.1.0-rc.3-linux-arm64.zip");
  expect(run(["unzip", "-Z1", arm64], out).out.trim().split("\n").sort()).toEqual([
    "gbb-0.1.0-rc.3-linux-arm64/LICENSE",
    "gbb-0.1.0-rc.3-linux-arm64/THIRD_PARTY_NOTICES.txt",
    "gbb-0.1.0-rc.3-linux-arm64/gbb-authority",
    "gbb-0.1.0-rc.3-linux-arm64/gbb-controller",
  ]);
  await mkdir(join(dir, "unpacked"));
  expect(run(["unzip", "-q", arm64], join(dir, "unpacked")).code).toBe(0);
  const controller = join(dir, "unpacked/gbb-0.1.0-rc.3-linux-arm64/gbb-controller");
  expect(await readFile(controller, "utf8")).toBe("gbb-controller-linux-arm64");
  // And: the executables stay executable after unzip on Linux
  expect((await stat(controller)).mode & 0o777).toBe(0o755);
  expect((await stat(join(dir, "unpacked/gbb-0.1.0-rc.3-linux-arm64/LICENSE"))).mode & 0o111).toBe(
    0,
  );

  // And: the compliance ZIP carries every record that is not a download of its own
  const compliance = run(["unzip", "-Z1", join(out, "gbb-0.1.0-rc.3-compliance.zip")], out);
  expect(compliance.out.trim().split("\n").sort()).toEqual([
    "gbb-0.1.0-rc.3-compliance/CHECKSUMS.sha256",
    "gbb-0.1.0-rc.3-compliance/THIRD_PARTY_NOTICES.txt",
    "gbb-0.1.0-rc.3-compliance/artifact-inventory-linux-x64.json",
    "gbb-0.1.0-rc.3-compliance/provenance.intoto.jsonl",
    "gbb-0.1.0-rc.3-compliance/relink-retention-manifest.json",
    "gbb-0.1.0-rc.3-compliance/sbom-linux-x64.spdx.json",
  ]);

  // And: SHA256SUMS verifies a folder of downloaded assets and covers all but itself
  expect(run(["sha256sum", "--check", "--quiet", "SHA256SUMS"], out).code).toBe(0);
  const listed = (await readFile(join(out, "SHA256SUMS"), "utf8"))
    .trim()
    .split("\n")
    .map((line) => line.split("  ")[1]);
  expect(listed.sort()).toEqual(
    publishedAssetNames(VERSION)
      .filter((n) => n !== "SHA256SUMS")
      .sort(),
  );

  // And: provenance keeps the build parameters and names exactly the downloads as its subjects
  const provenance = JSON.parse(await readFile(join(out, "gbb-0.1.0-rc.3.intoto.jsonl"), "utf8"));
  expect(provenance.predicate.buildDefinition.externalParameters.sourceSha).toBe("a".repeat(40));
  expect(provenance.subject.map((subject: { name: string }) => subject.name).sort()).toEqual(
    publishedAssetNames(VERSION)
      .filter((name) => name !== "SHA256SUMS" && !name.endsWith(".intoto.jsonl"))
      .sort(),
  );
});

test("packaging the same bundle twice produces byte-identical archives", async () => {
  // Given: one merged bundle
  const merged = await mergedBundle();
  const options = { merged, version: VERSION, license: join(root, "LICENSE") };

  // When: it is packaged into two folders
  await packageReleaseAssets({ ...options, out: join(dir, "a") });
  await packageReleaseAssets({ ...options, out: join(dir, "b") });

  // Then: the checksum lists match, so a rebuild can be compared with the release
  expect(await readFile(join(dir, "a", "SHA256SUMS"), "utf8")).toBe(
    await readFile(join(dir, "b", "SHA256SUMS"), "utf8"),
  );
});

test("packaging refuses a malformed version, a missing download and a non-empty output", async () => {
  // Given: a merged bundle
  const merged = await mergedBundle();
  const options = { merged, license: join(root, "LICENSE") };

  // When / Then: a version that is not SemVer never names a release file
  expect(
    packageReleaseAssets({ ...options, version: "v0.1.0", out: join(dir, "x") }),
  ).rejects.toThrow("Invalid release version");
  expect(
    packageReleaseAssets({ ...options, version: "0.1.0/../x", out: join(dir, "x") }),
  ).rejects.toThrow("Invalid release version");

  // And: an existing output folder is never overwritten
  await mkdir(join(dir, "taken"));
  await writeFile(join(dir, "taken", "stale"), "stale");
  expect(
    packageReleaseAssets({ ...options, version: VERSION, out: join(dir, "taken") }),
  ).rejects.toThrow();

  // And: a bundle that lost an executable stops the release
  await rm(join(merged, "gbb-authority-linux-arm64"));
  expect(
    packageReleaseAssets({ ...options, version: VERSION, out: join(dir, "y") }),
  ).rejects.toThrow("Missing release file gbb-authority-linux-arm64");
});

test("release notes lead with what changed, then say which file to download and how to verify it", async () => {
  // Given: a changelog whose newest section is the release candidate
  const changelog = [
    "# Changelog",
    "",
    "## [0.1.0-rc.3](https://github.com/salir-se/grokbot-bitwarden/compare/v0.1.0-rc.2...v0.1.0-rc.3) (2026-12-07)",
    "",
    "### Bug Fixes",
    "",
    "- **release:** clearer release page ([abc1234](https://example.test))",
    "",
    "## [0.1.0-rc.2](https://github.com/salir-se/grokbot-bitwarden/compare/v0.1.0-rc.1...v0.1.0-rc.2) (2026-12-07)",
    "",
    "### Features",
    "",
    "- older entry",
    "",
  ].join("\n");

  // When: the notes and title are generated for that candidate
  const notes = releaseNotes({
    version: VERSION,
    changelog,
    repository: "salir-se/grokbot-bitwarden",
  });

  // Then: the title is the product name and version, without internal decision numbers
  expect(releaseTitle(VERSION)).toBe("Grok Bot Bitwarden v0.1.0-rc.3");

  // And: a prerelease says so first, in plain words
  expect(notes.split("\n")[0]).toStartWith("> [!WARNING]");
  expect(notes).toContain("Release candidate");

  // And: only this version's changes appear, under a heading
  expect(notes).toContain("## What's changed");
  expect(notes).toContain("clearer release page");
  expect(notes).not.toContain("older entry");

  // And: every published file is explained in the downloads table
  for (const name of publishedAssetNames(VERSION)) expect(notes).toContain(`\`${name}\``);

  // And: the verification command and the full comparison link are present
  expect(notes).toContain("sha256sum --check --ignore-missing SHA256SUMS");
  expect(notes).toContain(
    "https://github.com/salir-se/grokbot-bitwarden/compare/v0.1.0-rc.2...v0.1.0-rc.3",
  );
  expect(notes).not.toMatch(/ADR-0022|Gates A-C|Qualification Assembly/);
});

test("release notes for a stable version carry no prerelease warning, and a missing changelog entry stops the release", () => {
  // Given: a changelog with a stable entry in the plain release-please heading form
  const changelog = "# Changelog\n\n## 0.2.0 (2027-01-01)\n\n### Features\n\n- stable entry\n";

  // When: notes are generated for that version
  const notes = releaseNotes({
    version: "0.2.0",
    changelog,
    repository: "salir-se/grokbot-bitwarden",
  });

  // Then: there is no warning and the entry is present
  expect(notes).not.toContain("[!WARNING]");
  expect(notes).toContain("stable entry");
  expect(notes).toContain("local synthetic");
  expect(notes).not.toContain("receives approved fills");
  expect(notes).toContain("reserved `.example`");

  // And: a version without its own changelog section is refused
  expect(() =>
    releaseNotes({ version: "0.3.0", changelog, repository: "salir-se/grokbot-bitwarden" }),
  ).toThrow("No changelog section for 0.3.0");
});

test("a draft requires an existing release tag for the exact assembled version and commit", async () => {
  // Given: a build of a candidate with a disposable release folder and a simulated GitHub client.
  const workflow = Bun.YAML.parse(
    await readFile(join(root, ".github/workflows/release-assembly.yml"), "utf8"),
  ) as any;
  const draft = workflow.jobs.assemble.steps.find((step: any) => step.id === "draft");
  await writeFile(join(dir, "package.json"), JSON.stringify({ version: VERSION }));
  await writeFile(join(dir, "release-title.txt"), "Test draft");
  const sha = "a".repeat(40);
  const run = (tag: string, remote: string) =>
    Bun.spawnSync(
      [
        "bash",
        "-e",
        "-c",
        `
    gh() {
      if [[ "$1" == api ]]; then
        [[ "$2" == "repos/owner/project/commits/refs/tags/$TAG_NAME" && -n "$REMOTE" ]] || return 1
        echo "$REMOTE"
      else
        echo "$@"
      fi
    }
    ${draft.run}
  `,
      ],
      {
        cwd: dir,
        env: {
          TAG_NAME: tag,
          REMOTE: remote,
          GITHUB_SHA: sha,
          GITHUB_REPOSITORY: "owner/project",
          RUNNER_TEMP: dir,
          PATH: process.env.PATH,
        },
      },
    );

  // When: a maintainer requests a draft with no tag, a missing tag or a tag on other bytes.
  for (const [tag, remote] of [
    ["", sha],
    ["v" + VERSION, ""],
    ["v" + VERSION, "b".repeat(40)],
    ["v0.1.0", sha],
  ] as const) {
    const result = run(tag, remote);
    // Then: no release is created, even if the request supplied a seemingly valid version.
    expect(result.stdout.toString()).not.toContain("release create");
    expect(result.exitCode).not.toBe(0);
  }

  // And: a matched candidate remains a verified prerelease draft, while dry assembly defaults to source.
  const valid = run("v" + VERSION, sha);
  expect(valid.exitCode).toBe(0);
  expect(valid.stdout.toString()).toContain("release create v" + VERSION);
  expect(valid.stdout.toString()).toContain("--verify-tag");
  expect(valid.stdout.toString()).toContain("--draft");
  expect(valid.stdout.toString()).toContain("--prerelease");
  expect(workflow.on.workflow_dispatch.inputs.release_tag.default).toBe("");
});

test("the release workflow publishes the packaged folder with generated title and notes", async () => {
  // Given: the release assembly workflow
  const workflow = await readFile(join(root, ".github/workflows/release-assembly.yml"), "utf8");

  // When: its draft step is read
  const draft = workflow.slice(workflow.indexOf("gh release create"));

  // Then: it uploads the packaged folder, with the generated title and a notes file
  expect(draft).toContain('"$publish"/*');
  expect(draft).toContain("--notes-file");
  expect(draft).toContain('--title "$title"');
  expect(draft).not.toContain('"$merged"/*');
  expect(workflow).toContain("scripts/ci/package-release-assets.ts");
  expect(workflow).toContain("scripts/ci/release-notes.ts");
  expect(workflow).toContain("sha256sum --check --quiet SHA256SUMS");
});
