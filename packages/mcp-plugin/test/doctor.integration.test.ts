import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "../../..");

describe("mcp doctor command", () => {
  test("the real doctor command exits 0 and prints four passing JSON checks", async () => {
    // Given: the doctor entrypoint run as its own process from the repository root
    const proc = Bun.spawn(
      ["bun", "run", resolve(REPO_ROOT, "packages/mcp-plugin/src/doctor.ts"), "--json"],
      { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" },
    );

    // When: it finishes
    const stdout = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;

    // Then: it exits cleanly with every repository check passing
    expect(exitCode).toBe(0);
    const parsed = JSON.parse(stdout) as { ok: boolean; checks: unknown[] };
    expect(parsed.ok).toBe(true);
    expect(parsed.checks).toHaveLength(4);
  });
});
