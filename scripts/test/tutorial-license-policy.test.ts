import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { scanInstalledLicenses } from "../check-licenses.ts";
import {
  installedTutorialLicenses,
  tutorialInventoryViolations,
  tutorialLicenseViolations,
} from "../check-tutorial-licenses.ts";

const digest = "a".repeat(64);
const policy = {
  scope: "tools/tutorials",
  development_only: true,
  lockfile_sha256: digest,
  approved_on: "2026-12-08",
  exceptions: [{ name: "gsap", version: "3.15.1", license: "Example reviewed license" }],
};

test("the owner-approved exception applies only to the exact isolated tool lock and inventory", () => {
  // Given: one explicitly reviewed non-production dependency.
  const packages = [{ name: "gsap", version: "3.15.1", license: "Example reviewed license" }];

  // When: the same package and pinned tool lock are checked.
  expect(tutorialLicenseViolations(packages, policy, digest)).toEqual([]);

  // Then: upgrades, new licenses and new packages require renewed qualification.
  expect(
    tutorialLicenseViolations([{ ...packages[0]!, version: "4.0.0" }], policy, digest),
  ).not.toEqual([]);
  expect(
    tutorialLicenseViolations([{ ...packages[0]!, license: "Unreviewed license" }], policy, digest),
  ).not.toEqual([]);
  expect(
    tutorialLicenseViolations([{ ...packages[0]!, name: "another-package" }], policy, digest),
  ).not.toEqual([]);
  expect(tutorialLicenseViolations(packages, policy, "b".repeat(64))).toContain(
    "TUTORIAL_LICENSE_LOCK_CHANGED",
  );
});

test("the isolated exception cannot be promoted into application policy", () => {
  // Given: the narrow tool approval is altered to cover production or lacks owner approval.
  const packages = [{ name: "gsap", version: "3.15.1", license: "Example reviewed license" }];

  // When: that broader policy is checked.
  for (const changed of [
    { ...policy, scope: "packages/*" },
    { ...policy, development_only: false },
    { ...policy, approved_on: "" },
  ]) {
    // Then: the video-tool checker refuses the broadened exception.
    expect(tutorialLicenseViolations(packages, changed, digest)).toContain(
      "TUTORIAL_LICENSE_SCOPE_INVALID",
    );
  }
});

test("nested versions stay distinct while the production scanner still rejects both", async () => {
  // Given: a package tree with a reviewed root dependency, an unreviewed nested version and Bun aliases.
  const root = await mkdtemp(join(tmpdir(), "gbb-video-license-"));
  try {
    const nodeModules = join(root, "node_modules");
    const manifests = [
      ["gsap", { name: "gsap", version: "3.15.1", license: "Example reviewed license" }],
      ["parent", { name: "parent", version: "1", license: { type: "MIT" } }],
      [
        "parent/node_modules/gsap",
        { name: "gsap", version: "4", license: "Example reviewed license" },
      ],
      ["@scope/tool", { name: "@scope/tool", version: "1", license: "MIT" }],
      [".bun/helper@1/node_modules/helper", { name: "helper", version: "1", license: "MIT" }],
    ] as const;
    for (const [file, manifest] of manifests) {
      const path = join(nodeModules, file, "package.json");
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, JSON.stringify(manifest));
    }
    await symlink(
      join(nodeModules, ".bun/helper@1/node_modules/helper"),
      join(nodeModules, "helper"),
    );

    // When: the isolated inventory is collected and the unchanged production scanner runs.
    const packages = await installedTutorialLicenses(nodeModules);
    const strict = await scanInstalledLicenses(nodeModules);
    expect(packages).toHaveLength(5);
    expect(packages.filter((item) => item.name === "gsap").map((item) => item.version)).toEqual([
      "3.15.1",
      "4",
    ]);
    expect(await installedTutorialLicenses(join(root, "missing"))).toEqual([]);

    // Then: production still rejects both, and the isolated approval never covers the nested upgrade.
    expect(strict.violations).toHaveLength(2);
    const violations = packages.filter((item) =>
      strict.violations.some((bad) => bad.name === item.name && bad.license === item.license),
    );
    expect(tutorialLicenseViolations(violations, policy, digest)).toEqual([
      "TUTORIAL_LICENSE_UNREVIEWED: gsap@4",
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the complete qualified inventory rejects missing packages and permissive nested version drift", () => {
  // Given: two qualified nested versions, both with otherwise permitted licenses.
  const packages = [
    { name: "nested", version: "1", license: "MIT" },
    { name: "nested", version: "2", license: "MIT" },
  ];
  const inventory = {
    scope: "tools/tutorials",
    platform: "linux-x64",
    lockfile_sha256: digest,
    packages,
  };

  // When: inventory is compared independently of the general license allowlist.
  expect(
    tutorialInventoryViolations([...packages].reverse(), inventory, digest, "linux-x64"),
  ).toEqual([]);

  // Then: incomplete installations, version drift and unqualified hosts fail closed.
  expect(
    tutorialInventoryViolations(packages.slice(0, 1), inventory, digest, "linux-x64"),
  ).toContain("TUTORIAL_LICENSE_INVENTORY_CHANGED");
  expect(
    tutorialInventoryViolations(
      [{ ...packages[0]!, version: "3" }, packages[1]!],
      inventory,
      digest,
      "linux-x64",
    ),
  ).toContain("TUTORIAL_LICENSE_INVENTORY_CHANGED");
  expect(tutorialInventoryViolations(packages, inventory, digest, "darwin-arm64")).toContain(
    "TUTORIAL_LICENSE_INVENTORY_SCOPE_INVALID",
  );
});
