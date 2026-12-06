import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";

/** Explicit offline qualification against the real pinned CLI/library, with synthetic SCM boundaries only. */
export async function qualifyReleasePlease(
  toolDirectory: string,
  project = resolve(import.meta.dir, ".."),
) {
  const require = createRequire(resolve(toolDirectory, "package.json"));
  const release = require("release-please");
  const { parser } = require("release-please/build/src/bin/release-please.js");
  const Ajv = require("ajv");
  const addFormats = require("ajv-formats");
  assert.equal(release.VERSION, "17.12.0");
  const config = await Bun.file(resolve(project, ".release-please-config.json")).json();
  const manifest = await Bun.file(resolve(project, ".release-please-manifest.json")).json();
  const packageJson = await Bun.file(resolve(project, "package.json")).text();
  const validator = new Ajv({ strict: false });
  addFormats(validator);
  assert.equal(validator.compile(release.configSchema)(config), true);
  assert.equal(validator.compile(release.manifestSchema)(manifest), true);
  release.setLogger({ info() {}, debug() {}, warn() {}, error() {}, trace() {}, success() {} });

  function scm(versions: object, message = "feat: synthetic qualification", body = "") {
    const proposals: any[] = [];
    const target = {
      repository: { owner: "fixture", repo: "qualification", defaultBranch: "main" },
      getFileJson: async (path: string) => (path.includes("config") ? config : versions),
      getFileContentsOnBranch: async () => ({
        parsedContent: packageJson,
        content: Buffer.from(packageJson).toString("base64"),
        sha: "a".repeat(40),
      }),
      async *releaseIterator() {},
      async *tagIterator() {},
      async *mergeCommitIterator() {
        yield {
          sha: "b".repeat(40),
          message,
          files: ["package.json"],
          ...(body ? { pullRequest: { body } } : {}),
        };
      },
      async *pullRequestIterator() {},
      buildChangeSet: async () => new Map(),
      createPullRequest: async (...args: any[]) => {
        proposals.push(args);
        return 42;
      },
    };
    return {
      proposals,
      github: new Proxy(target, {
        get(value, key) {
          if (key === "then") return undefined;
          if (!(key in value)) throw new Error("Unexpected offline SCM operation");
          return (value as any)[key];
        },
      }),
    };
  }

  const first = scm({});
  const firstManifest = await release.Manifest.fromManifest(
    first.github,
    "main",
    ".release-please-config.json",
    ".release-please-manifest.json",
  );
  const firstProposals = await firstManifest.buildPullRequests();
  assert.equal(firstProposals[0]?.version?.toString(), "0.1.0-rc.1");
  assert.equal(firstProposals[0]?.draft, true);

  for (const message of [
    "fix: synthetic",
    "feat: synthetic",
    "feat!: synthetic\n\nBREAKING CHANGE: synthetic",
  ]) {
    const fixture = scm({ ".": "0.1.0-rc.1" }, message);
    const state = await release.Manifest.fromManifest(
      fixture.github,
      "main",
      ".release-please-config.json",
      ".release-please-manifest.json",
    );
    assert.equal((await state.buildPullRequests())[0]?.version?.toString(), "0.1.0-rc.2");
  }

  // The actual supported CLI handler must forward the frozen version over both override sources.
  const originalCreate = release.GitHub.create;
  const originalLog = console.log;
  try {
    for (const metadata of ["commit", "pull-request"] as const) {
      for (const footer of ["Release-As: 1.0.0", "Release-As #1.0.0"]) {
        for (const dryRun of [false, true]) {
          const override = `feat: synthetic\n\n${footer}`;
          const fixture = scm(
            {},
            metadata === "commit" ? override : "feat: synthetic",
            metadata === "pull-request"
              ? `BEGIN_COMMIT_OVERRIDE\n${override}\nEND_COMMIT_OVERRIDE`
              : "",
          );
          release.GitHub.create = async () => fixture.github;
          console.log = () => {};
          await parser.parseAsync([
            "release-pr",
            "--repo-url",
            "fixture/qualification",
            "--target-branch",
            "main",
            "--config-file",
            ".release-please-config.json",
            "--manifest-file",
            ".release-please-manifest.json",
            "--release-as",
            "0.1.0-rc.1",
            "--draft-pull-request",
            ...(dryRun ? ["--dry-run"] : []),
          ]);
          if (dryRun) {
            assert.equal(fixture.proposals.length, 0);
            continue;
          }
          assert.equal(fixture.proposals.length, 1);
          assert.match(fixture.proposals[0][0].title, /0\.1\.0-rc\.1/);
          assert.equal(fixture.proposals[0][4].draft, true);
          const update = fixture.proposals[0][3].find((item: any) => item.path === "package.json");
          assert.equal(JSON.parse(update.updater.updateContent(packageJson)).version, "0.1.0-rc.1");
        }
      }
    }
  } finally {
    release.GitHub.create = originalCreate;
    console.log = originalLog;
  }
  return {
    version: release.VERSION,
    first: "0.1.0-rc.1",
    next: "0.1.0-rc.2",
    cli: "release-pr",
    overrideSourcesBound: 2,
    overrideSeparatorsBound: 2,
    dryRunWrites: 0,
    networkWrites: 0,
  };
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 3) throw new Error("Expected tool directory");
    console.log(JSON.stringify(await qualifyReleasePlease(resolve(process.argv[2]!))));
  } catch {
    console.error("release-qualification: FAILED");
    process.exitCode = 1;
  }
}
