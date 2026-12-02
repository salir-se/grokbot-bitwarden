import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scanInstalledLicenses } from "../check-licenses.ts";

async function installManifest(path: string, name: string, license: string | undefined) {
  await mkdir(path, { recursive: true });
  await writeFile(join(path, "package.json"), JSON.stringify({ name, license }));
}

test("license gate visits Bun's isolated runtime store once and ignores package fixture manifests", async () => {
  // Given: a runtime dependency is installed only in Bun's hidden isolated store.
  const directory = await mkdtemp(join(tmpdir(), "gbb-licenses-"));
  const root = join(directory, "node_modules");
  const dependency = join(root, ".bun", "noble@fixture", "node_modules", "@noble", "curves");
  await installManifest(dependency, "@noble/curves", "MIT");
  await installManifest(
    join(dependency, "tests", "fixtures", "forbidden"),
    "not-installed",
    "GPL-3.0",
  );
  await mkdir(join(root, "@noble"));
  await symlink(dependency, join(root, "@noble", "curves"));
  await mkdir(join(dependency, "node_modules"));
  await symlink(dependency, join(dependency, "node_modules", "cycle"));
  try {
    // When: the same package is reached via its public link, store, and a dependency cycle.
    const result = await scanInstalledLicenses(root);

    // Then: installed runtime packages are checked exactly once and test assets do not count.
    expect(result.packages).toEqual([{ name: "@noble/curves", license: "MIT" }]);
    expect(result.violations).toEqual([]);
  } finally {
    // And: all test filesystem state is removed.
    await rm(directory, { recursive: true, force: true });
  }
});

test("license gate rejects forbidden and missing licenses in nested runtime dependencies", async () => {
  // Given: permissive and disallowed packages share a nested dependency tree.
  const directory = await mkdtemp(join(tmpdir(), "gbb-licenses-"));
  const root = join(directory, "node_modules");
  await installManifest(join(root, "allowed"), "allowed", "Apache-2.0");
  await installManifest(
    join(root, "allowed", "node_modules", "forbidden"),
    "forbidden",
    "AGPL-3.0",
  );
  await installManifest(join(root, "unknown"), "unknown", undefined);
  try {
    // When: every installed package is inspected rather than only top-level development tools.
    const result = await scanInstalledLicenses(root);

    // Then: both disallowed and unknown licensing prevent a clean gate.
    expect(result.packages).toHaveLength(3);
    expect(result.violations.map((item) => item.name).sort()).toEqual(["forbidden", "unknown"]);
  } finally {
    // And: the temporary dependency tree is removed.
    await rm(directory, { recursive: true, force: true });
  }
});
