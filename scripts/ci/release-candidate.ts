// Reviewed proposal-only adapter. Run only this file from the workflow commit in privileged jobs.
// Upstream diagnostics can carry the token; emit only fixed failure codes.
import { appendFileSync } from "node:fs";
import { join } from "node:path";
const FAILURES = {
  INPUT: "workflow inputs failed validation (candidate, source SHA, repository or dry-run flag)",
  TOOL: "the installed release-please is missing or is not the pinned 17.12.0",
  GITHUB_API: "a GitHub API read failed (main ref or .release-please-manifest.json)",
  STALE_SOURCE: "main moved after this run started; the newer run proposes instead",
  MANIFEST: ".release-please-manifest.json is not {} or a single 0.1.0-rc.N entry",
  COUNTER: "the frozen candidate is not the next RC after the manifest",
  CLI_PR_CREATE_FORBIDDEN:
    "GitHub refused to let Actions open the pull request; enable 'Allow GitHub Actions to create and approve pull requests' (branch may already be pushed)",
  CLI: "release-please exited with an error",
  UNEXPECTED: "an unexpected error occurred before or during the CLI call",
} as const;
type FailureCode = keyof typeof FAILURES;
const FORBIDDEN_PR = "not permitted to create or approve pull requests";
class Failure extends Error {
  constructor(readonly code: FailureCode) {
    super(code);
  }
}
function fail(code: FailureCode): never {
  throw new Failure(code);
}

async function drain(stream: ReadableStream<Uint8Array>, seen: { text: string }) {
  const decoder = new TextDecoder();
  for await (const chunk of stream)
    seen.text = (seen.text + decoder.decode(chunk, { stream: true })).slice(-65_536);
}
const summary = (line: string) => {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + "\n");
};
const candidate = process.env.RELEASE_CANDIDATE ?? "";
const dryRun = process.env.PROPOSAL_DRY_RUN;
try {
  // 1. Validate inputs.
  const match = /^0\.1\.0-rc\.([1-9][0-9]*)$/.exec(candidate);
  const repository = process.env.GITHUB_REPOSITORY ?? "";
  const directory = process.env.RELEASE_TOOL_DIRECTORY ?? "";
  const token = process.env.GITHUB_TOKEN ?? "";
  const source = process.env.SOURCE_SHA ?? "";
  if (
    !match ||
    !Number.isSafeInteger(Number(match[1])) ||
    !token ||
    !directory ||
    !/^[0-9a-f]{40}$/.test(source) ||
    !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repository) ||
    !["true", "false"].includes(dryRun ?? "")
  )
    fail("INPUT");
  // 2. Confirm the pinned tool.
  const version = await Bun.file(join(directory, "node_modules/release-please/package.json"))
    .json()
    .catch(() => fail("TOOL"));
  if (version.version !== "17.12.0") fail("TOOL");
  // 3. main must still point at the source this run qualified.
  const api = (path: string, accept: string) =>
    fetch(`https://api.github.com/repos/${repository}/${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: accept,
        "X-GitHub-Api-Version": "2022-11-28",
      },
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
  const response = await api("git/ref/heads/main", "application/vnd.github+json");
  if (!response.ok) fail("GITHUB_API");
  if ((await response.json()).object?.sha !== source) fail("STALE_SOURCE");
  // 4. Re-derive the next RC from the manifest at that source; it must equal the candidate.
  const recorded = await api(
    `contents/.release-please-manifest.json?ref=${source}`,
    "application/vnd.github.raw+json",
  );
  if (!recorded.ok) fail("GITHUB_API");
  const manifest = await recorded.json().catch(() => fail("MANIFEST"));
  if (
    !manifest ||
    typeof manifest !== "object" ||
    Array.isArray(manifest) ||
    Object.keys(manifest).some((key) => key !== ".")
  )
    fail("MANIFEST");
  let next = 1;
  if (Object.hasOwn(manifest, ".")) {
    const previous =
      typeof manifest["."] === "string" && /^0\.1\.0-rc\.([1-9][0-9]*)$/.exec(manifest["."]);
    if (
      !previous ||
      !Number.isSafeInteger(Number(previous[1])) ||
      Number(previous[1]) >= Number.MAX_SAFE_INTEGER
    )
      fail("MANIFEST");
    next = Number(previous[1]) + 1;
  }
  if (candidate !== `0.1.0-rc.${next}`) fail("COUNTER");
  // 5. Run the proposal-only release-pr command (never the tag/release command).
  const args = [
    process.execPath,
    "--no-install",
    "--no-env-file",
    join(directory, "node_modules/release-please/build/src/bin/release-please.js"),
    "release-pr",
    "--repo-url",
    repository,
    "--target-branch",
    "main",
    "--config-file",
    ".release-please-config.json",
    "--manifest-file",
    ".release-please-manifest.json",
    "--release-as",
    candidate,
    "--draft-pull-request",
    "--token",
    token,
  ];
  if (dryRun === "true") args.push("--dry-run");
  const child = Bun.spawn(args, { stdout: "pipe", stderr: "pipe", timeout: 300_000 });
  const seen = { text: "" };
  const [code] = await Promise.all([
    child.exited,
    drain(child.stdout, seen),
    drain(child.stderr, seen),
  ]);
  if (code !== 0 || child.signalCode)
    fail(seen.text.includes(FORBIDDEN_PR) ? "CLI_PR_CREATE_FORBIDDEN" : "CLI");
  console.log("release-proposal: CLEAN");
  summary(`Release proposal for \`${candidate}\` (dry run: ${dryRun}): ✅ done`);
} catch (error) {
  const code = error instanceof Failure ? error.code : "UNEXPECTED";
  console.error(`release-proposal: ERROR ${code}`);
  if (process.env.GITHUB_ACTIONS === "true")
    console.error(
      `::error title=Release proposal failed (${code})::${FAILURES[code]}. See docs/architecture/release-candidates.md#failure-codes`,
    );
  summary(
    `Release proposal for \`${/^[0-9a-z.-]{1,40}$/.test(candidate) ? candidate : "?"}\` (dry run: ${dryRun === "true"}): ❌ \`${code}\` — ${FAILURES[code]}`,
  );
  process.exitCode = 1;
}
