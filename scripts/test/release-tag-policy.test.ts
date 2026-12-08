import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  compareVersions,
  decideReleaseTag,
  parseVersion,
  readRepository,
  type ReleaseTagInput,
  runReleaseTagCli,
} from "../release-tag-policy.ts";

/**
 * A small in-memory commit graph. Each commit lists its parents; ancestry is reflexive,
 * like `git merge-base --is-ancestor`.
 */
function graph(parents: Record<string, string[]>) {
  return (ancestor: string, descendant: string): boolean => {
    const seen = new Set<string>();
    const pending = [descendant];
    while (pending.length > 0) {
      const commit = pending.pop()!;
      if (commit === ancestor) return true;
      if (seen.has(commit)) continue;
      seen.add(commit);
      pending.push(...(parents[commit] ?? []));
    }
    return false;
  };
}

/*
 * main:      m1 ── m2 ── m3 ── m4 ── m5
 *                   \
 * hotfix/0.1:        h1 ── h2
 *
 * Default tags: v0.1.0 on m2, v0.2.0 on m4.
 */
const LINES = graph({ m2: ["m1"], m3: ["m2"], m4: ["m3"], m5: ["m4"], h1: ["m2"], h2: ["h1"] });
const TAGS = [
  { name: "v0.1.0", commit: "m2" },
  { name: "v0.2.0", commit: "m4" },
];

function input(overrides: Partial<ReleaseTagInput> & { version: string }): ReleaseTagInput {
  return {
    commit: "m5",
    packageVersion: overrides.version,
    pluginVersion: overrides.version,
    tags: TAGS,
    mainHead: "m5",
    hotfixHeads: ["h2"],
    isAncestor: LINES,
    ...overrides,
  };
}

const codeOf = (decision: ReturnType<typeof decideReleaseTag>) =>
  decision.ok ? "ALLOWED" : decision.code;

test("versions follow SemVer 2.0 precedence, including prerelease identifiers", () => {
  // Given: release versions in the order SemVer 2.0 defines
  const ordered = [
    "0.1.0-alpha",
    "0.1.0-alpha.1",
    "0.1.0-alpha.beta",
    "0.1.0-beta",
    "0.1.0-rc.1",
    "0.1.0-rc.2",
    "0.1.0-rc.10",
    "0.1.0",
    "0.1.1-rc.1",
    "0.1.1",
    "0.2.0",
    "0.10.0",
    "1.0.0",
  ];

  // When: every pair is compared
  for (const [i, left] of ordered.entries()) {
    for (const [j, right] of ordered.entries()) {
      // Then: the comparison agrees with the listed order in both directions
      expect(
        `${left} vs ${right}: ${compareVersions(parseVersion(left)!, parseVersion(right)!)}`,
      ).toBe(`${left} vs ${right}: ${Math.sign(i - j)}`);
    }
  }
});

test("only plain SemVer versions without a leading v or build metadata are accepted", () => {
  // Given: well-formed and malformed version strings
  const valid = ["0.1.0", "0.1.0-rc.1", "1.2.3-alpha-1.0", "10.20.30"];
  const invalid = [
    "v0.1.0",
    "0.1",
    "0.1.0+build.1",
    "01.1.0",
    "0.1.0-rc.01",
    "0.1.0-",
    "0.1.0-rc..1",
    "0.1.0-rc_1",
    "",
    "9007199254740992.0.0",
  ];

  // When: each is parsed
  // Then: only the valid ones yield a version
  for (const version of valid)
    expect(`${version}: ${parseVersion(version) !== null}`).toBe(`${version}: true`);
  for (const version of invalid)
    expect(`${version}: ${parseVersion(version) !== null}`).toBe(`${version}: false`);

  // And: the policy names the problem instead of tagging
  expect(codeOf(decideReleaseTag(input({ version: "v0.3.0" })))).toBe("INVALID_VERSION");
});

test("the first candidate can be tagged on main when no release tag exists yet", () => {
  // Given: main at the merged release pull request with no tags at all
  const decision = decideReleaseTag(input({ version: "0.1.0-rc.1", tags: [] }));

  // When: the policy decides
  // Then: v0.1.0-rc.1 is allowed from main
  expect(decision).toEqual({
    ok: true,
    tag: "v0.1.0-rc.1",
    version: "0.1.0-rc.1",
    prerelease: true,
    source: "main",
  });
});

test("the tagged version must equal both manifests at the commit", () => {
  // Given: a requested version and the versions recorded at the commit
  const packageDrift = input({ version: "0.3.0", packageVersion: "0.2.1" });
  const pluginDrift = input({ version: "0.3.0", pluginVersion: "0.2.1" });

  // When: either manifest disagrees
  // Then: tagging is refused as a version mismatch
  expect(codeOf(decideReleaseTag(packageDrift))).toBe("VERSION_MISMATCH");
  expect(codeOf(decideReleaseTag(pluginDrift))).toBe("VERSION_MISMATCH");

  // And: matching manifests are accepted
  expect(codeOf(decideReleaseTag(input({ version: "0.3.0" })))).toBe("ALLOWED");
});

test("a tag name is used once and a commit carries at most one release version", () => {
  // Given: existing tags v0.1.0 on m2 and v0.2.0 on m4
  // When: the same tag name is requested on another commit
  const reused = decideReleaseTag(input({ version: "0.2.0", commit: "m5" }));

  // Then: it is refused because the tag already exists
  expect(codeOf(reused)).toBe("TAG_EXISTS");

  // And: a second version on an already tagged commit is refused
  expect(codeOf(decideReleaseTag(input({ version: "0.2.1", commit: "m4" })))).toBe(
    "COMMIT_ALREADY_TAGGED",
  );

  // And: unparseable v* tags still count as tags on that commit
  const odd = [...TAGS, { name: "vnext", commit: "m5" }];
  expect(codeOf(decideReleaseTag(input({ version: "0.3.0", tags: odd })))).toBe(
    "COMMIT_ALREADY_TAGGED",
  );
});

test("a newer commit on a line must carry a higher version than every older tag", () => {
  // Given: v0.2.0 on m4, an ancestor of m5
  // When: m5 asks for a version at or below v0.2.0
  // Then: tagging is refused
  expect(codeOf(decideReleaseTag(input({ version: "0.2.0-rc.9" })))).toBe(
    "NOT_GREATER_THAN_ANCESTOR",
  );
  expect(codeOf(decideReleaseTag(input({ version: "0.1.5" })))).toBe("NOT_GREATER_THAN_ANCESTOR");

  // And: a higher version, including a higher prerelease, is accepted
  expect(codeOf(decideReleaseTag(input({ version: "0.2.1-rc.1" })))).toBe("ALLOWED");
  expect(codeOf(decideReleaseTag(input({ version: "1.0.0" })))).toBe("ALLOWED");
});

test("an older commit can never get a higher version than a newer tagged commit", () => {
  // Given: v0.2.0 on m4 and an untagged older commit m3 on main
  // When: m3 asks for a version at or above v0.2.0
  // Then: tagging is refused
  expect(codeOf(decideReleaseTag(input({ version: "0.2.1", commit: "m3" })))).toBe(
    "OLDER_COMMIT_HIGHER_VERSION",
  );

  // And: a version strictly between its neighbours is accepted
  expect(codeOf(decideReleaseTag(input({ version: "0.2.0-rc.1", commit: "m3" })))).toBe("ALLOWED");
  expect(codeOf(decideReleaseTag(input({ version: "0.1.1", commit: "m3" })))).toBe("ALLOWED");
});

test("only commits on main or on a hotfix branch may be tagged", () => {
  // Given: a commit reachable from neither main nor any hotfix/* branch
  const stray = graph({ m2: ["m1"], x1: ["m1"] });

  // When: it is offered for tagging
  const decision = decideReleaseTag(
    input({ version: "0.3.0", commit: "x1", isAncestor: stray, tags: [] }),
  );

  // Then: it is refused as a disallowed source
  expect(codeOf(decision)).toBe("SOURCE_NOT_ALLOWED");

  // And: without hotfix branches only main counts
  expect(codeOf(decideReleaseTag(input({ version: "0.1.1", commit: "h2", hotfixHeads: [] })))).toBe(
    "SOURCE_NOT_ALLOWED",
  );
});

test("a hotfix branch continues the patch line it started from", () => {
  // Given: hotfix/0.1 branched from v0.1.0 while main moved on to v0.2.0
  // When: the hotfix head asks for the next patch or a patch candidate
  const patch = decideReleaseTag(input({ version: "0.1.1", commit: "h2" }));
  const candidate = decideReleaseTag(input({ version: "0.1.1-rc.1", commit: "h1" }));

  // Then: both are allowed and name the line they continue
  expect(patch).toEqual({
    ok: true,
    tag: "v0.1.1",
    version: "0.1.1",
    prerelease: false,
    source: "hotfix",
    base: "v0.1.0",
  });
  expect(codeOf(candidate)).toBe("ALLOWED");
});

test("a hotfix may not leapfrog the next line or leave its own line", () => {
  // Given: hotfix/0.1 from v0.1.0 and v0.2.0 on main, not an ancestor of the hotfix
  // When: the hotfix asks for a version at or above the next line
  // Then: tagging is refused as a leapfrog
  expect(codeOf(decideReleaseTag(input({ version: "0.2.1", commit: "h2" })))).toBe(
    "HOTFIX_LEAPFROG",
  );
  expect(codeOf(decideReleaseTag(input({ version: "0.3.0", commit: "h2" })))).toBe(
    "HOTFIX_LEAPFROG",
  );

  // And: a version outside the base line that does not reach the next tag is refused as off-line
  const onlyBase = [{ name: "v0.1.0", commit: "m2" }];
  expect(
    codeOf(decideReleaseTag(input({ version: "0.2.0-rc.1", commit: "h2", tags: onlyBase }))),
  ).toBe("HOTFIX_LINE");

  // And: a version not above the base is refused by the ancestry rule first
  expect(codeOf(decideReleaseTag(input({ version: "0.1.0-rc.5", commit: "h2" })))).toBe(
    "NOT_GREATER_THAN_ANCESTOR",
  );
});

test("a hotfix needs a released base and is checked against diverged hotfix tags", () => {
  // Given: a hotfix branch whose history has no release tag
  const early = [{ name: "v0.2.0", commit: "m4" }];

  // When: it asks for a version
  // Then: tagging is refused because there is no line to continue
  expect(codeOf(decideReleaseTag(input({ version: "0.1.1", commit: "h2", tags: early })))).toBe(
    "HOTFIX_NO_BASE",
  );

  // And: once v0.1.1 is tagged on h1, h2 must go higher and h1's ancestor m2 cannot be retagged
  const withPatch = [...TAGS, { name: "v0.1.1", commit: "h1" }];
  expect(codeOf(decideReleaseTag(input({ version: "0.1.2", commit: "h2", tags: withPatch })))).toBe(
    "ALLOWED",
  );
  expect(
    codeOf(decideReleaseTag(input({ version: "0.1.1-rc.2", commit: "h2", tags: withPatch }))),
  ).toBe("NOT_GREATER_THAN_ANCESTOR");

  // And: main cannot take a version above the diverged hotfix's newer tag if main is its ancestor
  expect(
    codeOf(
      decideReleaseTag(
        input({ version: "0.1.2", commit: "m2", tags: [{ name: "v0.1.1", commit: "h1" }] }),
      ),
    ),
  ).toBe("OLDER_COMMIT_HIGHER_VERSION");
});

test("a commit on main is treated as main even when a hotfix branch also contains it", () => {
  // Given: m2 is on main and in the history of hotfix/0.1
  // When: it is tagged
  const decision = decideReleaseTag(input({ version: "0.1.0-rc.1", commit: "m1" }));

  // Then: the main rules apply
  expect(decision).toMatchObject({ ok: true, source: "main" });
});

// ---------------------------------------------------------------------------------------------
// CLI against a real Git repository
// ---------------------------------------------------------------------------------------------

async function git(cwd: string, ...args: string[]) {
  const child = Bun.spawn(["git", ...args], {
    cwd,
    env: {
      PATH: process.env.PATH ?? "",
      HOME: cwd,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_DATE: "2026-12-07T00:00:00Z",
      GIT_COMMITTER_DATE: "2026-12-07T00:00:00Z",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const out = await new Response(child.stdout).text();
  const err = await new Response(child.stderr).text();
  if ((await child.exited) !== 0) throw new Error(`Fixture Git failed: ${args[0]} ${err}`);
  return out.trim();
}

async function commit(cwd: string, version: string, message: string) {
  await writeFile(join(cwd, "package.json"), JSON.stringify({ version }));
  await writeFile(
    join(cwd, "plugins/grok-bitwarden/.cursor-plugin/plugin.json"),
    JSON.stringify({ version }),
  );
  await git(cwd, "add", ".");
  await git(cwd, "commit", "-q", "--allow-empty", "-m", message);
  return git(cwd, "rev-parse", "HEAD");
}

/** A repository whose `origin/*` remote-tracking refs mirror a full-history CI checkout. */
async function repository() {
  const cwd = await mkdtemp(join(tmpdir(), "gbb-release-tag-"));
  await git(cwd, "init", "-q", "-b", "work");
  await git(cwd, "config", "user.name", "Fixture");
  await git(cwd, "config", "user.email", "fixture@example.test");
  await git(cwd, "config", "commit.gpgsign", "false");
  await git(cwd, "config", "tag.gpgsign", "false");
  await Bun.write(join(cwd, "plugins/grok-bitwarden/.cursor-plugin/.keep"), "");
  const base = await commit(cwd, "0.1.0", "base");
  await git(cwd, "tag", "-a", "v0.1.0", "-m", "v0.1.0");
  const fix = await commit(cwd, "0.1.1", "fix");
  await git(cwd, "update-ref", "refs/remotes/origin/hotfix/0.1", fix);
  await git(cwd, "checkout", "-q", base);
  const next = await commit(cwd, "0.2.0", "next");
  await git(cwd, "tag", "v0.2.0-rc.1");
  const head = await commit(cwd, "0.2.0", "release");
  await git(cwd, "update-ref", "refs/remotes/origin/main", head);
  return { cwd, base, fix, next, head };
}

test("an outer Git hook cannot redirect the release reader away from its checkout", async () => {
  // Given: a fixture checkout and repository variables inherited from an outer Git hook.
  const repo = await repository();
  const outer = resolve(import.meta.dir, "../..");
  const directory = await git(outer, "rev-parse", "--absolute-git-dir");
  try {
    // When: the real CLI reads the explicitly selected checkout under that hook environment.
    const child = Bun.spawn(
      [process.execPath, join(outer, "scripts/release-tag-policy.ts"), "--ref", repo.head],
      {
        cwd: repo.cwd,
        env: {
          PATH: process.env.PATH,
          HOME: repo.cwd,
          GIT_DIR: directory,
          GIT_WORK_TREE: outer,
          GIT_INDEX_FILE: join(directory, "index"),
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const output = await new Response(child.stdout).text();
    await new Response(child.stderr).text();

    // Then: the policy evaluates the fixture's release without reading the outer repository.
    expect(await child.exited).toBe(0);
    expect(output).toContain(`release-tag-policy: ALLOWED v0.2.0 at ${repo.head}`);
  } finally {
    await rm(repo.cwd, { recursive: true, force: true });
  }
});

test("the CLI reads peeled tags, manifests and ancestry from a full-history checkout", async () => {
  // Given: a repository with an annotated and a lightweight tag and a diverged hotfix branch
  const repo = await repository();
  try {
    // When: the repository facts for the main head are read
    const facts = await readRepository({ cwd: repo.cwd, ref: "main", remote: "origin" });

    // Then: annotated tags resolve to their commits and both manifests are read at the commit
    expect(facts.commit).toBe(repo.head);
    expect(facts.packageVersion).toBe("0.2.0");
    expect(facts.pluginVersion).toBe("0.2.0");
    expect([...facts.tags].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: "v0.1.0", commit: repo.base },
      { name: "v0.2.0-rc.1", commit: repo.next },
    ]);
    expect(facts.mainHead).toBe(repo.head);
    expect(facts.hotfixHeads).toEqual([repo.fix]);

    // And: ancestry follows Git, reflexively
    expect(facts.isAncestor(repo.base, repo.fix)).toBe(true);
    expect(facts.isAncestor(repo.fix, repo.head)).toBe(false);
    expect(facts.isAncestor(repo.head, repo.head)).toBe(true);
  } finally {
    await rm(repo.cwd, { recursive: true, force: true });
  }
});

test("the CLI allows a valid tag, writes step outputs and refuses with one plain code", async () => {
  // Given: the fixture repository and a GitHub step-output file
  const repo = await repository();
  const outputs = join(repo.cwd, "github-output");
  await writeFile(outputs, "");
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  try {
    // When: main is tagged with its package.json version (no explicit version)
    const allowed = await runReleaseTagCli(["--ref", "main"], {
      cwd: repo.cwd,
      env: { GITHUB_OUTPUT: outputs },
      log,
    });

    // Then: it succeeds and records the exact SHA, version and tag for the next job
    expect(allowed).toBe(0);
    expect(await Bun.file(outputs).text()).toBe(
      `sha=${repo.head}\nversion=0.2.0\ntag=v0.2.0\nprerelease=false\n`,
    );
    expect(lines.at(-1)).toBe(`release-tag-policy: ALLOWED v0.2.0 at ${repo.head} from main`);

    // And: the hotfix branch head is allowed by full SHA as the next patch
    expect(
      await runReleaseTagCli(["--ref", repo.fix, "--version", "0.1.1"], {
        cwd: repo.cwd,
        env: {},
        log,
      }),
    ).toBe(0);
    expect(lines.at(-1)).toBe(
      `release-tag-policy: ALLOWED v0.1.1 at ${repo.fix} from hotfix (base v0.1.0)`,
    );

    // And: a hotfix branch name resolves through origin, and an empty version means package.json
    expect(
      await runReleaseTagCli(["--ref", "hotfix/0.1", "--version", ""], {
        cwd: repo.cwd,
        env: {},
        log,
      }),
    ).toBe(0);
    expect(lines.at(-1)).toBe(
      `release-tag-policy: ALLOWED v0.1.1 at ${repo.fix} from hotfix (base v0.1.0)`,
    );

    // And: a refused tag prints one code with a GitHub annotation and writes no outputs
    await writeFile(outputs, "");
    const refused = await runReleaseTagCli(["--ref", "main", "--version", "0.1.9"], {
      cwd: repo.cwd,
      env: { GITHUB_OUTPUT: outputs, GITHUB_ACTIONS: "true" },
      log,
    });
    expect(refused).toBe(1);
    expect(await Bun.file(outputs).text()).toBe("");
    expect(lines.at(-2)).toBe("release-tag-policy: ERROR VERSION_MISMATCH");
    expect(lines.at(-1)).toStartWith("::error title=Release tag refused (VERSION_MISMATCH)::");
  } finally {
    await rm(repo.cwd, { recursive: true, force: true });
  }
});

test("the CLI refuses refs that are neither main, a hotfix branch nor a full commit SHA", async () => {
  // Given: the fixture repository
  const repo = await repository();
  const lines: string[] = [];
  const run = (...argv: string[]) =>
    runReleaseTagCli(argv, { cwd: repo.cwd, env: {}, log: (line) => lines.push(line) });
  try {
    // When: unsupported or unknown refs are offered
    for (const argv of [
      ["--ref", "feature/x"],
      ["--ref", "v0.1.0"],
      ["--ref", "hotfix/missing"],
      ["--ref", "f".repeat(40)],
      ["--ref", "main", "--unknown"],
      [],
    ]) {
      // Then: each run fails with the INVALID_REF code
      expect(`${argv.join(" ")}: ${await run(...argv)} ${lines.at(-1)}`).toBe(
        `${argv.join(" ")}: 1 release-tag-policy: ERROR INVALID_REF`,
      );
    }
  } finally {
    await rm(repo.cwd, { recursive: true, force: true });
  }
});
