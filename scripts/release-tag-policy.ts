/**
 * Release tag policy: decides whether version V may be tagged `vV` on commit C.
 *
 * The decision core (`decideReleaseTag`) is pure: it receives the existing `v*` tags, the
 * manifests at C, the heads of `origin/main` and every `origin/hotfix/*` branch, and an
 * `isAncestor(a, b)` relation. The thin CLI gathers those facts from a full-history checkout
 * with Git and prints one plain code. Rules and examples: docs/architecture/release-candidates.md
 * and docs/adr/0049-validated-ci-release-tags.md.
 *
 * Usage: bun scripts/release-tag-policy.ts --ref <main|hotfix/NAME|full SHA> [--version X.Y.Z[-pre]]
 */
import { appendFileSync } from "node:fs";

export interface Version {
  major: string;
  minor: string;
  patch: string;
  prerelease: string[];
}

export interface ExistingTag {
  name: string;
  commit: string;
}

export interface ReleaseTagInput {
  /** Requested version, without the leading `v`. */
  version: string;
  commit: string;
  /** Root package.json `version` at the commit. */
  packageVersion: string;
  /** plugins/grok-bitwarden/.cursor-plugin/plugin.json `version` at the commit. */
  pluginVersion: string;
  tags: readonly ExistingTag[];
  mainHead: string;
  hotfixHeads: readonly string[];
  /** Reflexive, like `git merge-base --is-ancestor`. */
  isAncestor(ancestor: string, descendant: string): boolean;
}

export const FAILURES = {
  INVALID_REF:
    "pass --ref main, --ref hotfix/NAME or a full commit SHA that exists in this checkout",
  INVALID_VERSION:
    "the version is not plain SemVer 2.0 (X.Y.Z or X.Y.Z-prerelease, no v, no build metadata)",
  VERSION_MISMATCH:
    "the version differs from package.json or the Grok companion plugin.json at the commit",
  TAG_EXISTS: "a tag with this name already exists",
  COMMIT_ALREADY_TAGGED: "the commit already carries another v* release tag",
  SOURCE_NOT_ALLOWED:
    "the commit is reachable from neither origin/main nor an origin/hotfix/* branch",
  NOT_GREATER_THAN_ANCESTOR:
    "the version is not higher than a tag on an older commit of the same line",
  OLDER_COMMIT_HIGHER_VERSION:
    "the version is not lower than a tag on a newer commit that contains this one",
  HOTFIX_NO_BASE: "the hotfix commit has no released tag in its history to continue",
  HOTFIX_LEAPFROG: "the hotfix version reaches or passes a tag of a newer release line",
  HOTFIX_LINE: "the hotfix version leaves the major.minor line of the release it starts from",
} as const;

export type FailureCode = keyof typeof FAILURES;

export type ReleaseTagDecision =
  | {
      ok: true;
      tag: string;
      version: string;
      prerelease: boolean;
      source: "main" | "hotfix";
      base?: string;
    }
  | { ok: false; code: FailureCode; message: string };

const NUMBER = "(0|[1-9][0-9]*)";
const IDENTIFIER = "(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)";
const SEMVER = new RegExp(
  `^${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-(${IDENTIFIER}(?:\\.${IDENTIFIER})*))?$`,
);

/** Parses a plain SemVer 2.0 version (no leading `v`, no build metadata). */
export function parseVersion(text: string): Version | null {
  const match = SEMVER.exec(text);
  if (!match) return null;
  const [, major, minor, patch, prerelease] = match;
  if (![major, minor, patch].every((part) => Number.isSafeInteger(Number(part)))) return null;
  return {
    major: major!,
    minor: minor!,
    patch: patch!,
    prerelease: prerelease ? prerelease.split(".") : [],
  };
}

const isNumeric = (identifier: string) => /^[0-9]+$/.test(identifier);

/** Compares canonical (no leading zero) decimal strings of any length. */
function compareNumbers(left: string, right: string): number {
  if (left.length !== right.length) return Math.sign(left.length - right.length);
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareIdentifiers(left: string, right: string): number {
  const leftNumeric = isNumeric(left);
  const rightNumeric = isNumeric(right);
  if (leftNumeric && rightNumeric) return compareNumbers(left, right);
  if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
  return left < right ? -1 : left > right ? 1 : 0;
}

/** SemVer 2.0 precedence: -1, 0 or 1. */
export function compareVersions(left: Version, right: Version): number {
  for (const part of ["major", "minor", "patch"] as const) {
    const order = compareNumbers(left[part], right[part]);
    if (order !== 0) return order;
  }
  if (left.prerelease.length === 0 || right.prerelease.length === 0)
    return Math.sign(right.prerelease.length - left.prerelease.length);
  const length = Math.min(left.prerelease.length, right.prerelease.length);
  for (let index = 0; index < length; index++) {
    const order = compareIdentifiers(left.prerelease[index]!, right.prerelease[index]!);
    if (order !== 0) return order;
  }
  return Math.sign(left.prerelease.length - right.prerelease.length);
}

const sameLine = (left: Version, right: Version) =>
  left.major === right.major && left.minor === right.minor;

const refuse = (code: FailureCode, detail?: string): ReleaseTagDecision => ({
  ok: false,
  code,
  message: detail ? `${FAILURES[code]} (${detail})` : FAILURES[code],
});

/**
 * Decides one tag request. Checks run in a fixed order and the first failure wins:
 * version form, manifests, tag name, one version per commit, source, ancestry, hotfix line.
 */
export function decideReleaseTag(input: ReleaseTagInput): ReleaseTagDecision {
  const version = parseVersion(input.version);
  if (!version) return refuse("INVALID_VERSION");
  if (input.packageVersion !== input.version || input.pluginVersion !== input.version)
    return refuse("VERSION_MISMATCH");

  const tag = `v${input.version}`;
  if (input.tags.some((existing) => existing.name === tag)) return refuse("TAG_EXISTS", tag);
  const sameCommit = input.tags.find((existing) => existing.commit === input.commit);
  if (sameCommit) return refuse("COMMIT_ALREADY_TAGGED", sameCommit.name);

  const onMain = input.isAncestor(input.commit, input.mainHead);
  const onHotfix = input.hotfixHeads.some((head) => input.isAncestor(input.commit, head));
  if (!onMain && !onHotfix) return refuse("SOURCE_NOT_ALLOWED");

  // Tags that are not SemVer still block reuse above, but cannot be ordered.
  const releases = input.tags.flatMap((existing) => {
    const parsed = parseVersion(existing.name.slice(1));
    return parsed ? [{ ...existing, version: parsed }] : [];
  });
  const ancestors = releases.filter((release) => input.isAncestor(release.commit, input.commit));
  const descendants = releases.filter((release) => input.isAncestor(input.commit, release.commit));

  const notHigher = ancestors.find((release) => compareVersions(version, release.version) <= 0);
  if (notHigher) return refuse("NOT_GREATER_THAN_ANCESTOR", notHigher.name);
  const notLower = descendants.find((release) => compareVersions(version, release.version) >= 0);
  if (notLower) return refuse("OLDER_COMMIT_HIGHER_VERSION", notLower.name);

  const prerelease = version.prerelease.length > 0;
  if (onMain) return { ok: true, tag, version: input.version, prerelease, source: "main" };

  const base = ancestors.reduce<(typeof ancestors)[number] | undefined>(
    (best, release) =>
      !best || compareVersions(release.version, best.version) > 0 ? release : best,
    undefined,
  );
  if (!base) return refuse("HOTFIX_NO_BASE");
  const nextLine = releases.find(
    (release) =>
      !input.isAncestor(release.commit, input.commit) &&
      !sameLine(release.version, base.version) &&
      compareVersions(release.version, base.version) > 0 &&
      compareVersions(version, release.version) >= 0,
  );
  if (nextLine) return refuse("HOTFIX_LEAPFROG", nextLine.name);
  if (!sameLine(version, base.version)) return refuse("HOTFIX_LINE", base.name);
  return { ok: true, tag, version: input.version, prerelease, source: "hotfix", base: base.name };
}

// ---------------------------------------------------------------------------------------------
// Thin CLI: gather facts with Git, decide, print one line and write step outputs.
// ---------------------------------------------------------------------------------------------

class CliFailure extends Error {
  constructor(readonly code: FailureCode) {
    super(code);
  }
}

function git(cwd: string, args: string[]): { code: number; out: string } {
  // Hooks export repository overrides; this reader must honor its explicit checkout.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const child = Bun.spawnSync(["git", ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
  return { code: child.exitCode, out: child.stdout.toString().trim() };
}

function gitOut(cwd: string, args: string[], failure: FailureCode = "INVALID_REF"): string {
  const result = git(cwd, args);
  if (result.code !== 0) throw new CliFailure(failure);
  return result.out;
}

const PLUGIN_MANIFEST = "plugins/grok-bitwarden/.cursor-plugin/plugin.json";

function manifestVersion(cwd: string, commit: string, path: string): string {
  const result = git(cwd, ["show", `${commit}:${path}`]);
  if (result.code !== 0) return "";
  try {
    const version = (JSON.parse(result.out) as { version?: unknown }).version;
    return typeof version === "string" ? version : "";
  } catch {
    return "";
  }
}

export interface RepositoryFacts extends Omit<ReleaseTagInput, "version"> {}

/** Reads every fact the policy needs from a checkout whose remote-tracking refs and tags are complete. */
export async function readRepository(options: {
  cwd: string;
  ref: string;
  remote: string;
}): Promise<RepositoryFacts> {
  const { cwd, ref, remote } = options;
  let commit: string;
  if (/^[0-9a-f]{40}$/.test(ref)) {
    commit = gitOut(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  } else if (/^(main|hotfix\/[A-Za-z0-9._-]+)$/.test(ref) && !ref.includes("..")) {
    commit = gitOut(cwd, [
      "rev-parse",
      "--verify",
      "--quiet",
      `refs/remotes/${remote}/${ref}^{commit}`,
    ]);
  } else {
    throw new CliFailure("INVALID_REF");
  }

  // %(*objectname) is the peeled commit of an annotated tag; lightweight tags leave it empty.
  const tags = gitOut(cwd, [
    "for-each-ref",
    "--format=%(refname:strip=2) %(objectname) %(*objectname)",
    "refs/tags/v*",
  ])
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [name, object, peeled] = line.split(" ");
      return { name: name!, commit: peeled || object! };
    });
  const mainHead = gitOut(cwd, [
    "rev-parse",
    "--verify",
    "--quiet",
    `refs/remotes/${remote}/main^{commit}`,
  ]);
  const hotfixHeads = gitOut(cwd, [
    "for-each-ref",
    "--format=%(objectname)",
    `refs/remotes/${remote}/hotfix/`,
  ])
    .split("\n")
    .filter(Boolean);

  const cache = new Map<string, boolean>();
  const isAncestor = (ancestor: string, descendant: string) => {
    const key = `${ancestor} ${descendant}`;
    if (!cache.has(key))
      cache.set(key, git(cwd, ["merge-base", "--is-ancestor", ancestor, descendant]).code === 0);
    return cache.get(key)!;
  };

  return {
    commit,
    packageVersion: manifestVersion(cwd, commit, "package.json"),
    pluginVersion: manifestVersion(cwd, commit, PLUGIN_MANIFEST),
    tags,
    mainHead,
    hotfixHeads,
    isAncestor,
  };
}

function parseArguments(argv: string[]): { ref: string; version: string | undefined } {
  const values: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if ((flag !== "--ref" && flag !== "--version") || value === undefined)
      throw new CliFailure("INVALID_REF");
    values[flag.slice(2)] = value;
  }
  if (!values.ref) throw new CliFailure("INVALID_REF");
  return { ref: values.ref, version: values.version || undefined };
}

/** Runs the policy against a checkout. Returns the process exit code. */
export async function runReleaseTagCli(
  argv: string[],
  options: { cwd: string; env: Record<string, string | undefined>; log: (line: string) => void },
): Promise<number> {
  const { cwd, env, log } = options;
  let decision: ReleaseTagDecision;
  let commit = "";
  try {
    const args = parseArguments(argv);
    const facts = await readRepository({ cwd, ref: args.ref, remote: "origin" });
    commit = facts.commit;
    decision = decideReleaseTag({ ...facts, version: args.version ?? facts.packageVersion });
  } catch (error) {
    if (!(error instanceof CliFailure)) throw error;
    decision = refuse(error.code);
  }

  if (!decision.ok) {
    log(`release-tag-policy: ERROR ${decision.code}`);
    if (env.GITHUB_ACTIONS === "true")
      log(
        `::error title=Release tag refused (${decision.code})::${decision.message}. See docs/architecture/release-candidates.md#release-tag-codes`,
      );
    return 1;
  }

  const from = decision.source === "main" ? "main" : `hotfix (base ${decision.base})`;
  if (env.GITHUB_OUTPUT)
    appendFileSync(
      env.GITHUB_OUTPUT,
      `sha=${commit}\nversion=${decision.version}\ntag=${decision.tag}\nprerelease=${decision.prerelease}\n`,
    );
  log(`release-tag-policy: ALLOWED ${decision.tag} at ${commit} from ${from}`);
  return 0;
}

if (import.meta.main) {
  process.exitCode = await runReleaseTagCli(process.argv.slice(2), {
    cwd: process.cwd(),
    env: process.env,
    log: (line) => console.log(line),
  });
}
