/**
 * Release assembly: the title and Markdown notes of a GitHub release.
 *
 * The notes lead with what changed (this version's CHANGELOG.md section, written by
 * release-please), then explain every published file and how to verify a download. A version
 * without its own changelog section is refused, so a release never ships with empty notes.
 *
 * Usage: bun scripts/ci/release-notes.ts <version> <changelog> <owner/repo> > notes.md
 *        bun scripts/ci/release-notes.ts --title <version>
 */
import { readFile } from "node:fs/promises";

import { publishedAssetNames } from "./package-release-assets.ts";

export const releaseTitle = (version: string) => `Grok Bot Bitwarden v${version}`;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The body of `## [version](...)` or `## version`, without the heading, trimmed. */
function changelogSection(changelog: string, version: string) {
  const heading = new RegExp(
    `^## (?:\\[${escape(version)}\\]\\(([^)]*)\\)|${escape(version)})(?: .*)?$`,
    "m",
  );
  const match = heading.exec(changelog);
  if (!match) throw new Error(`No changelog section for ${version}`);
  const rest = changelog.slice(match.index + match[0].length);
  const next = rest.search(/^## /m);
  const body = (next === -1 ? rest : rest.slice(0, next)).trim();
  if (!body) throw new Error(`No changelog section for ${version}`);
  // release-please writes ### group headings; one level below the notes' own ## sections.
  return { body: body.replace(/^### /gm, "#### "), compare: match[1] };
}

export function releaseNotes(options: { version: string; changelog: string; repository: string }) {
  const { version, changelog, repository } = options;
  const { body, compare } = changelogSection(changelog, version);
  const [linuxX64, linuxArm64, receiver, plugin, compliance, provenance, sums] =
    publishedAssetNames(version);
  const lines: string[] = [];
  if (version.includes("-"))
    lines.push(
      "> [!WARNING]",
      "> **Release candidate.** For testing with non-production vaults. Native credential fill on the host stays off by default.",
      "",
    );
  lines.push(
    "## What's changed",
    "",
    body,
    "",
    "## Downloads",
    "",
    "| File | What it is |",
    "| --- | --- |",
    `| \`${linuxX64}\` | Fill Controller (\`gbb-controller\`) and key authority (\`gbb-authority\`) for Linux x64, with license and third-party notices |`,
    `| \`${linuxArm64}\` | The same for Linux arm64 |`,
    `| \`${receiver}\` | Chromium Manifest V3 receiver for local synthetic tests only. Credential filling is disabled. |`,
    `| \`${plugin}\` | Grok Bot companion plugin. Replace the reserved \`.example\` address in \`mcp.json\` with your trusted HTTPS companion endpoint before connecting. |`,
    `| \`${compliance}\` | Software bills of materials (SPDX and CycloneDX), artifact inventories and the Bun runtime source and relink records |`,
    `| \`${provenance}\` | Build provenance (in-toto, SLSA v1) for the files above |`,
    `| \`${sums}\` | SHA-256 checksums of every file above |`,
    "",
    "The executables run without a separate Bun or Node.js install.",
    "",
    "## Verify a download",
    "",
    "In the folder that holds the files you downloaded:",
    "",
    "```bash",
    "sha256sum --check --ignore-missing SHA256SUMS",
    "```",
    "",
    "Source: [`" + repository + "`](https://github.com/" + repository + ")",
  );
  if (compare) lines.push("", `**Full changelog:** ${compare}`);
  return lines.join("\n") + "\n";
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args[0] === "--title" && args[1]) {
    console.log(releaseTitle(args[1]));
  } else {
    const [version, file, repository] = args;
    if (!version || !file || !repository) {
      console.error(
        "Usage: release-notes.ts <version> <changelog> <owner/repo> | --title <version>",
      );
      process.exit(2);
    }
    process.stdout.write(
      releaseNotes({ version, changelog: await readFile(file, "utf8"), repository }),
    );
  }
}
