/**
 * Release gate: an assembled standalone target must prove it ran without a system Bun on PATH.
 *
 * `scripts/assemble-release.ts` records that smoke run in `artifact-inventory-<target>.json`.
 *
 * Usage: bun scripts/ci/check-native-smoke.ts <assembled-dir> <linux-x64|linux-arm64>
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const NATIVE_TARGETS = ["linux-x64", "linux-arm64"] as const;

export async function checkNativeSmoke(directory: string, target: string): Promise<boolean> {
  try {
    const inventory = JSON.parse(
      await readFile(join(directory, `artifact-inventory-${target}.json`), "utf8"),
    );
    return inventory?.no_system_bun_execution?.verified === true;
  } catch {
    return false;
  }
}

if (import.meta.main) {
  const [directory, target] = process.argv.slice(2);
  if (!directory || !NATIVE_TARGETS.includes(target as (typeof NATIVE_TARGETS)[number])) {
    console.error(`Usage: check-native-smoke.ts <dir> <${NATIVE_TARGETS.join("|")}>`);
    process.exit(2);
  }
  if (!(await checkNativeSmoke(directory, target!))) {
    console.error(`${target}: native no-PATH execution smoke was not verified`);
    process.exit(1);
  }
  console.log(`${target}: native no-PATH execution smoke verified`);
}
