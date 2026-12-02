import { readdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

const ALLOWED_LICENSES = new Set([
  "Apache-2.0",
  "MIT",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "BSD-4-Clause",
  "ISC",
]);
interface PackageLicense {
  name: string;
  license: string;
}

/** Walk installed package boundaries, including Bun's isolated store; never recurse into assets. */
export async function scanInstalledLicenses(nodeModules: string) {
  const packages: PackageLicense[] = [];
  const visitedRoots = new Set<string>();
  const visitedPackages = new Set<string>();
  const roots = [nodeModules];
  const children = async (directory: string) => {
    try {
      return await readdir(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  };
  const inspectPackage = async (path: string) => {
    const resolved = await realpath(path);
    if (visitedPackages.has(resolved)) return;
    visitedPackages.add(resolved);
    const manifest = await Bun.file(join(resolved, "package.json")).json();
    const license =
      typeof manifest.license === "string"
        ? manifest.license
        : (manifest.license?.type ?? "UNKNOWN");
    packages.push({ name: typeof manifest.name === "string" ? manifest.name : "UNKNOWN", license });
    roots.push(join(resolved, "node_modules"));
  };

  while (roots.length > 0) {
    const directory = roots.pop()!;
    const entries = await children(directory);
    if (entries.length === 0) continue;
    const resolved = await realpath(directory);
    if (visitedRoots.has(resolved)) continue;
    visitedRoots.add(resolved);
    for (const entry of entries) {
      if (entry === ".bun") {
        for (const stored of await children(join(directory, entry))) {
          roots.push(join(directory, entry, stored, "node_modules"));
        }
      } else if (entry.startsWith(".")) continue;
      else if (entry.startsWith("@")) {
        for (const scoped of await children(join(directory, entry)))
          await inspectPackage(join(directory, entry, scoped));
      } else await inspectPackage(join(directory, entry));
    }
  }
  packages.sort((a, b) => a.name.localeCompare(b.name));
  return { packages, violations: packages.filter((pkg) => !ALLOWED_LICENSES.has(pkg.license)) };
}

if (import.meta.main) {
  const { packages, violations } = await scanInstalledLicenses(
    resolve(import.meta.dir, "../node_modules"),
  );
  if (violations.length > 0) {
    console.error(`Non-permitted or unknown license(s) detected (${violations.length}):`);
    for (const item of violations) console.error(`  - ${item.name}: ${item.license}`);
    process.exit(1);
  }
  console.log(
    `OK: Checked ${packages.length} installed package(s); only permitted licenses found.`,
  );
}
