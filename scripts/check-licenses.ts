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
/** Conservative SPDX subset: every AND/OR term must itself be permitted; WITH is unsupported. */
function isPermittedExpression(expression: string): boolean {
  const tokens = expression.match(/\(|\)|[^\s()]+/g) ?? [];
  let depth = 0;
  let expectsLicense = true;
  for (const token of tokens) {
    if (token === "(") {
      if (!expectsLicense) return false;
      depth++;
    } else if (token === ")") {
      if (expectsLicense || depth === 0) return false;
      depth--;
    } else if (token === "AND" || token === "OR") {
      if (expectsLicense) return false;
      expectsLicense = true;
    } else {
      if (!expectsLicense || !ALLOWED_LICENSES.has(token)) return false;
      expectsLicense = false;
    }
  }
  return !expectsLicense && depth === 0;
}

interface PackageLicense {
  name: string;
  license: string;
}

/** Workspace manifests whose dependencies Bun installs outside the root node_modules. */
export async function workspaceInstallRoots(root: string) {
  const manifest = await Bun.file(join(root, "package.json")).json();
  const patterns: string[] = Array.isArray(manifest.workspaces) ? manifest.workspaces : [];
  const found: string[] = [];
  for (const pattern of patterns)
    for (const entry of new Bun.Glob(join(pattern, "node_modules")).scanSync({
      cwd: root,
      onlyFiles: false,
    }))
      found.push(join(root, entry));
  return found.sort();
}

/** Walk installed package boundaries, including Bun's isolated store; never recurse into assets. */
export async function scanInstalledLicenses(nodeModules: string, workspaceRoots: string[] = []) {
  const packages: PackageLicense[] = [];
  const visitedRoots = new Set<string>();
  const visitedPackages = new Set<string>();
  const roots = [nodeModules, ...workspaceRoots];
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
    const declared =
      typeof manifest.license === "string" ? manifest.license : manifest.license?.type;
    const license = typeof declared === "string" ? declared : "UNKNOWN";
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
  return { packages, violations: packages.filter((pkg) => !isPermittedExpression(pkg.license)) };
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, "..");
  const { packages, violations } = await scanInstalledLicenses(
    join(root, "node_modules"),
    await workspaceInstallRoots(root),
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
