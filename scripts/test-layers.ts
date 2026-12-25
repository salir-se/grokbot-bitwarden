import { basename, resolve } from "node:path";

export const TEST_LAYERS = [
  "unit",
  "contract",
  "protocol",
  "integration",
  "browser",
  "security",
  "chaos",
  "load",
  "tooling",
] as const;
export type TestLayer = (typeof TEST_LAYERS)[number];

/** A suite has one execution home; security assertions also remain at their cheapest useful level. */
export function testLayer(file: string): TestLayer {
  if (/\.(load|soak)\.test\./.test(file)) return "load";
  if (/lifecycle-recovery|native-journey|browser-receiver\/test\/browser\.integration/.test(file))
    return "chaos";
  if (/security-canary|secret-scanners|scan-secrets|browser-host(?:-fill)?\.outcome/.test(file))
    return "security";
  if (/scripts\/test\/(?:run-tests|test-coverage)\.test/.test(file)) return "unit";
  if (file.startsWith("scripts/") || file.endsWith("/artifact-build.test.ts")) return "tooling";
  if (file.startsWith("sites/") && !/\.integration\./.test(file)) return "tooling";
  if (
    /fill-executor\/test\/(?:browser-host|clients|private-ipc)\.test|login-lab\/test\/|discovery-quota\.contract/.test(
      file,
    )
  )
    return "integration";
  if (/\.browser\.|native-(?:fill|discovery)\.integration/.test(file)) return "browser";
  if (
    /protocol\.aac\.|\/repository\/|\/key-authority\/|\.integration\.|\.outcome\.|e2e-smoke/.test(
      file,
    )
  )
    return "integration";
  if (
    /fake-user-client|\/protocol\.test|\/managed-peer\.test|common\/test\/browser\.test|\/(?:sealed-)?receiver\.test/.test(
      file,
    )
  )
    return "protocol";
  if (/\.contract\.|\/(?:schemas|tool-contracts|plugin-package)\.test/.test(file))
    return "contract";
  return "unit";
}

// These integration suites start external services, need extra fixtures or dominate local timing.
const extendedIntegration = new Set([
  "browser-host.test.ts",
  "d1.integration.test.ts",
  "e2e-smoke.test.ts",
  "hosted-journey.outcome.test.ts",
  "pairing-room.outcome.test.ts",
  "pairing-unlock.outcome.test.ts",
  "protocol.aac.integration.test.ts",
  "push.outcome.test.ts",
  "source-behavior.integration.test.ts",
  "unlock.outcome.test.ts",
  "vault-relay.outcome.test.ts",
]);

// Keep the full layer assignment intact. Quick checks reuse the same files and evidence format.
export function isQuickTest(file: string): boolean {
  switch (testLayer(file)) {
    case "unit":
    case "contract":
    case "protocol":
      return true;
    case "integration":
      return !file.startsWith("packages/ap-relay/") && !extendedIntegration.has(basename(file));
    case "tooling":
      return (
        /^sites\/gbb\/(smoke|worker)\.test\./.test(file) ||
        /^scripts\/test\/(assisted-check|closed-sites|ci-workflows|delivery|function-coverage|neutral-form|npm-release-workflow|provision-docker-chromium|release-tag-workflow|review-compatibility|setup-cft|website-recipes|website-smoke|webstore-release)\.test\./.test(
          file,
        )
      );
    default:
      return false;
  }
}

export function discoverTests(root = resolve(import.meta.dir, "..")) {
  return [
    ...new Bun.Glob("{packages,scripts,sites}/**/*.test.{ts,tsx}").scanSync({
      cwd: root,
      onlyFiles: true,
    }),
  ]
    .filter((file) => !/(?:^|\/)(?:node_modules|dist|\.output)\//.test(file))
    .sort();
}

export async function sourceRevision() {
  const child = Bun.spawn(["git", "rev-parse", "HEAD"], { stdout: "pipe", stderr: "ignore" });
  const revision = (await new Response(child.stdout).text()).trim();
  if ((await child.exited) || !/^[a-f0-9]{40}$/.test(revision))
    throw new Error("TEST_REVISION_UNAVAILABLE");
  return revision;
}
