import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { recordTestPhase } from "../../../scripts/test/performance.ts";
import { buildController } from "../build.ts";

const builds = new Map<string, Promise<string>>();
let directory: string | undefined;
let ownsDirectory = false;

/** Bun test does not emit process exit events; direct runs release their cache from afterAll. */
export function cleanupCompiledFixtures() {
  if (!ownsDirectory || !directory) return;
  rmSync(directory, { recursive: true, force: true });
  directory = undefined;
  ownsDirectory = false;
  builds.clear();
}

/** Only immutable executables are shared; every process still owns its state and empty working directory. */
export function compiledFixture(role: "controller" | "authority"): Promise<string> {
  let built = builds.get(role);
  if (!built) {
    if (!directory) {
      directory = process.env.GBB_TEST_COMPILED_DIR;
      ownsDirectory = !directory;
      directory ||= mkdtempSync(join(tmpdir(), "gbb-compiled-fixture-"));
      mkdirSync(directory, { recursive: true });
    }
    const outfile = join(directory, role);
    built = (async () => {
      const started = performance.now();
      try {
        if (role === "controller") return await buildController(outfile);

        const result = await Bun.build({
          entrypoints: [resolve(import.meta.dir, "../../key-authority/src/cli.ts")],
          target: "bun",
          compile: { outfile },
        });
        if (!result.success) throw new Error("AUTHORITY_FIXTURE_BUILD_FAILED");
        return outfile;
      } finally {
        recordTestPhase(
          role === "controller" ? "compiled.controller.build" : "compiled.authority.build",
          performance.now() - started,
        );
      }
    })();
    builds.set(role, built);
  }
  return built;
}
