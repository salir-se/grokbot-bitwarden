import { resolve } from "node:path";

import { Glob } from "bun";

const FORBIDDEN_LICENSE_RE = /\b(A?GPL|LGPL|SSPL|CPAL|EUPL|OSL)\b/i;
const NODE_MODULES = resolve(import.meta.dir, "../node_modules");

const violations: Array<{ pkg: string; license: string }> = [];
const glob = new Glob("**/package.json");

let checked = 0;
for await (const relPath of glob.scan({ cwd: NODE_MODULES, followSymlinks: true })) {
  // Skip test/fixture package.json files nested inside packages
  if (relPath.includes("/test/") || relPath.includes("/tests/") || relPath.includes("/fixtures/")) {
    continue;
  }
  const absPath = resolve(NODE_MODULES, relPath);
  try {
    const pkg = (await Bun.file(absPath).json()) as {
      name?: string;
      license?: string | { type?: string };
    };
    if (!pkg.name) {
      continue;
    }
    checked += 1;
    const licenseStr =
      typeof pkg.license === "string"
        ? pkg.license
        : typeof pkg.license === "object" && pkg.license?.type
          ? pkg.license.type
          : "UNKNOWN";

    if (FORBIDDEN_LICENSE_RE.test(licenseStr)) {
      violations.push({ pkg: pkg.name, license: licenseStr });
    }
  } catch {
    // Ignore malformed non-package JSON files
  }
}

if (violations.length > 0) {
  console.error(`Forbidden copyleft license(s) detected (${violations.length}):`);
  for (const v of violations) {
    console.error(`  - ${v.pkg}: ${v.license}`);
  }
  process.exit(1);
}

console.log(`OK: Checked ${checked} installed package(s); 0 forbidden copyleft licenses.`);
