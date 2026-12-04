import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scanInstalledLicenses, workspaceInstallRoots } from "../check-licenses.ts";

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

test("license gate accepts only well-formed SPDX combinations of already permitted licenses", async () => {
  // Given: an installed package uses the same dual-license expression as Cloudflare's worker types.
  const directory = await mkdtemp(join(tmpdir(), "gbb-licenses-"));
  const root = join(directory, "node_modules");
  const permitted = [
    "MIT OR Apache-2.0",
    "(MIT OR Apache-2.0) AND BSD-3-Clause",
    "MIT AND ISC",
    "((MIT))",
    "MIT OR (Apache-2.0 AND BSD-2-Clause)",
    " \tMIT\nOR ISC ",
  ];
  const denied = [
    "MIT OR LGPL-3.0",
    "(MIT OR Apache-2.0) AND GPL-3.0",
    "MIT WITH Classpath-exception-2.0",
    "CC0-1.0",
    "MITORApache-2.0",
    "MIT OR",
    "AND MIT",
    "MIT ISC",
    "MIT (ISC)",
    "()",
    "(MIT",
    "MIT)",
    "MIT OR OR ISC",
    "MIT + ISC",
    "",
  ];
  try {
    for (const [index, license] of permitted.entries()) {
      await installManifest(join(root, `permitted-${index}`), `permitted-${index}`, license);
    }
    for (const [index, license] of denied.entries()) {
      await installManifest(join(root, `denied-${index}`), `denied-${index}`, license);
    }

    // When: the real installed-dependency scan evaluates each expression.
    const result = await scanInstalledLicenses(root);

    // Then: operator syntax does not widen the existing six-license permission set.
    expect(result.packages).toHaveLength(permitted.length + denied.length);
    expect(result.violations.map((item) => item.name).sort()).toEqual(
      denied.map((_, index) => `denied-${index}`).sort(),
    );
  } finally {
    // And: no temporary package manifests remain.
    await rm(directory, { recursive: true, force: true });
  }
});

test("license gate covers dependencies installed in each workspace's own node_modules", async () => {
  // Given: a repository whose site workspace installs its packages outside the root node_modules.
  const root = await mkdtemp(join(tmpdir(), "gbb-license-workspaces-"));
  try {
    await writeFile(
      join(root, "package.json"),
      JSON.stringify({ workspaces: ["packages/*", "sites/*"] }),
    );
    await installManifest(join(root, "node_modules", "root-tool"), "root-tool", "ISC");
    await installManifest(join(root, "sites", "gbb", "node_modules", "react"), "react", "MIT");
    await installManifest(
      join(root, "sites", "gbb", "node_modules", "react", "node_modules", "scheduler"),
      "scheduler",
      "MIT",
    );
    await installManifest(
      join(root, "packages", "common", "node_modules", "forbidden"),
      "forbidden",
      "GPL-3.0",
    );
    // And: one workspace has no installed dependencies at all.
    await mkdir(join(root, "sites", "empty"), { recursive: true });

    // When: the gate scans the root install plus every workspace install root it discovers.
    const workspaceRoots = await workspaceInstallRoots(root);
    const result = await scanInstalledLicenses(join(root, "node_modules"), workspaceRoots);

    // Then: site and package workspace dependencies are checked alongside the root tree.
    expect(result.packages.map((pkg) => pkg.name).sort()).toEqual([
      "forbidden",
      "react",
      "root-tool",
      "scheduler",
    ]);
    expect(result.violations.map((item) => item.name)).toEqual(["forbidden"]);
  } finally {
    // And: all temporary repository state is removed.
    await rm(root, { recursive: true, force: true });
  }
});
