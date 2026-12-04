import { expect, test } from "bun:test";
import { join } from "node:path";

test("install site smoke covers the shipped Bun React page", async () => {
  // Given: the public install site and its Bun React smoke test
  const cwd = join(import.meta.dir, "../../sites/gbb");

  // When: that smoke test builds the page and reads the shipped HTML
  const child = Bun.spawn(["bun", "test", "smoke.test.tsx", "worker.test.ts"], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = await new Response(child.stdout).text();
  const stderr = await new Response(child.stderr).text();
  const code = await child.exited;

  // Then: the Grok Bot instructions, CLI instructions, SEO facts and host routing all pass together
  const report = `${stdout}\n${stderr}`;
  if (code !== 0) throw new Error(report.slice(-1500));
  expect(code).toBe(0);

  // And: every test of the site passed, however many it has
  expect(Number(/\b(\d+) pass\b/.exec(report)?.[1])).toBeGreaterThanOrEqual(2);
  expect(report).toContain("0 fail");
});
