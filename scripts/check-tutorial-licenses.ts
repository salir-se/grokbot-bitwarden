import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { scanInstalledLicenses } from "./check-licenses.ts";

interface ToolLicense {
  name: string;
  version: string;
  license: string;
}

interface TutorialLicensePolicy {
  scope: string;
  development_only: boolean;
  lockfile_sha256: string;
  approved_on: string;
  exceptions: ToolLicense[];
}

interface TutorialInventory {
  scope: string;
  lockfile_sha256: string;
  platform: string;
  packages: ToolLicense[];
}

export function tutorialInventoryViolations(
  installed: ToolLicense[],
  inventory: TutorialInventory,
  lockHash: string,
  platform: string,
) {
  if (
    inventory.scope !== "tools/tutorials" ||
    inventory.lockfile_sha256 !== lockHash ||
    inventory.platform !== platform
  )
    return ["TUTORIAL_LICENSE_INVENTORY_SCOPE_INVALID"];
  const identities = (packages: ToolLicense[]) =>
    packages
      .map((item) => JSON.stringify([item.name, item.version, item.license]))
      .sort()
      .join("\n");
  return identities(installed) === identities(inventory.packages)
    ? []
    : ["TUTORIAL_LICENSE_INVENTORY_CHANGED"];
}

/** Preserve nested versions; a top-level package must not authorize its nested namesake. */
export async function installedTutorialLicenses(nodeModules: string) {
  const pending = [nodeModules],
    seen = new Set<string>(),
    packages: ToolLicense[] = [];
  while (pending.length) {
    const directory = pending.pop()!;
    if (!existsSync(directory)) continue;
    for (const pattern of [
      "*/package.json",
      "@*/*/package.json",
      ".bun/*/node_modules/*/package.json",
      ".bun/*/node_modules/@*/*/package.json",
    ]) {
      for await (const file of new Bun.Glob(pattern).scan({
        cwd: directory,
        onlyFiles: true,
        followSymlinks: true,
      })) {
        const path = await realpath(join(directory, file));
        if (seen.has(path)) continue;
        seen.add(path);
        const manifest = await Bun.file(path).json();
        packages.push({
          name: manifest.name ?? "UNKNOWN",
          version: manifest.version ?? "UNKNOWN",
          license:
            typeof manifest.license === "string"
              ? manifest.license
              : (manifest.license?.type ?? "UNKNOWN"),
        });
        pending.push(join(dirname(path), "node_modules"));
      }
    }
  }
  return packages.sort((a, b) =>
    (a.name + "@" + a.version).localeCompare(b.name + "@" + b.version),
  );
}

/** This does not change the application's permissive-license checker. */
export function tutorialLicenseViolations(
  violations: ToolLicense[],
  policy: TutorialLicensePolicy,
  lockfileSha256: string,
) {
  if (
    policy.scope !== "tools/tutorials" ||
    !policy.development_only ||
    !/^\d{4}-\d{2}-\d{2}$/.test(policy.approved_on)
  )
    return ["TUTORIAL_LICENSE_SCOPE_INVALID"];
  if (!/^[a-f0-9]{64}$/.test(lockfileSha256) || lockfileSha256 !== policy.lockfile_sha256)
    return ["TUTORIAL_LICENSE_LOCK_CHANGED"];
  return violations
    .filter(
      (item) =>
        !policy.exceptions.some(
          (approved) =>
            approved.name === item.name &&
            approved.version === item.version &&
            approved.license === item.license,
        ),
    )
    .map((item) => "TUTORIAL_LICENSE_UNREVIEWED: " + item.name + "@" + item.version);
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, "../tools/tutorials");
  const manifest = await Bun.file(join(root, "package.json")).json();
  if (manifest.private !== true) throw new Error("TUTORIAL_TOOL_MUST_REMAIN_PRIVATE");
  const policy = await Bun.file(join(root, "license-policy.json")).json();
  const lockHash = createHash("sha256")
    .update(await Bun.file(join(root, "bun.lock")).bytes())
    .digest("hex");
  const scan = await scanInstalledLicenses(join(root, "node_modules"));
  if (!scan.packages.length) throw new Error("TUTORIAL_FROZEN_INSTALL_REQUIRED");
  const packages = await installedTutorialLicenses(join(root, "node_modules"));
  const inventory = await Bun.file(join(root, "dependency-licenses.json")).json();
  const inventoryErrors = tutorialInventoryViolations(
    packages,
    inventory,
    lockHash,
    process.platform + "-" + process.arch,
  );
  if (inventoryErrors.length) throw new Error(inventoryErrors.join(";"));
  const identities = (items: Array<{ name: string; license: string }>) =>
    items
      .map((p) => p.name + ":" + p.license)
      .sort()
      .join("\n");
  if (identities(packages) !== identities(scan.packages))
    throw new Error("TUTORIAL_LICENSE_INVENTORY_MISMATCH");
  const violations = packages.filter((item) =>
    scan.violations.some((bad) => bad.name === item.name && bad.license === item.license),
  );
  const errors = tutorialLicenseViolations(violations, policy, lockHash);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else
    console.log(
      `OK: ${scan.packages.length} isolated video-tool packages; ${violations.length} exact owner-approved exceptions. Production policy unchanged.`,
    );
}
