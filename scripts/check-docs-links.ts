import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { Glob } from "bun";
import { render as renderMermaid } from "pele";

const DOCS_DIR = resolve(import.meta.dir, "../docs");
const PACKAGES_DIR = resolve(import.meta.dir, "../packages");
const SKIP_FILES = new Set([resolve(DOCS_DIR, "bitwarden-grokbot-spec.md")]);

const LINK_RE = /\[[^\]]+\]\(([^)]+)\)/g;
const MERMAID_BLOCK_RE = /```mermaid\n([\s\S]*?)```/g;
const IGNORED_PREFIXES = ["http://", "https://", "mailto:", "#", "grokbot://", "file://"];

const broken: Array<{ file: string; target: string }> = [];
const mermaidErrors: Array<{ file: string; block: number; reason: string }> = [];
const missingReadmes: string[] = [];
let mermaidBlocksChecked = 0;

function checkMermaidBlocks(fileLabel: string, content: string): void {
  let blockIndex = 0;
  for (const match of content.matchAll(MERMAID_BLOCK_RE)) {
    blockIndex++;
    mermaidBlocksChecked++;
    const body = match[1] ?? "";
    try {
      renderMermaid(body);
    } catch (error) {
      const reason =
        error instanceof Error ? (error.message.split("\n")[0] ?? error.message) : String(error);
      mermaidErrors.push({ file: fileLabel, block: blockIndex, reason });
    }
  }
}

async function scanMarkdownDir(baseDir: string, labelPrefix: string): Promise<void> {
  const glob = new Glob("**/*.md");
  for await (const relPath of glob.scan({ cwd: baseDir })) {
    const absFile = resolve(baseDir, relPath);
    const content = await Bun.file(absFile).text();
    const fileLabel = `${labelPrefix}/${relPath}`;

    checkMermaidBlocks(fileLabel, content);

    if (SKIP_FILES.has(absFile)) {
      continue;
    }

    for (const match of content.matchAll(LINK_RE)) {
      const rawTarget = match[1]?.trim();
      if (!rawTarget || IGNORED_PREFIXES.some((prefix) => rawTarget.startsWith(prefix))) {
        continue;
      }

      const pathPart = rawTarget.split("#")[0]?.split(":")[0] ?? "";
      if (!pathPart) {
        continue;
      }

      const resolvedTarget = resolve(dirname(absFile), pathPart);
      if (!existsSync(resolvedTarget)) {
        broken.push({ file: fileLabel, target: rawTarget });
      }
    }
  }
}

const rootReadme = resolve(import.meta.dir, "../README.md");
if (existsSync(rootReadme)) {
  checkMermaidBlocks("README.md", await Bun.file(rootReadme).text());
}

await scanMarkdownDir(DOCS_DIR, "docs");

if (existsSync(PACKAGES_DIR)) {
  const pkgGlob = new Glob("*/package.json");
  for await (const relPkg of pkgGlob.scan({ cwd: PACKAGES_DIR })) {
    const pkgDir = dirname(resolve(PACKAGES_DIR, relPkg));
    const pkgName = relPkg.split("/")[0] ?? relPkg;
    if (!existsSync(resolve(pkgDir, "README.md"))) {
      missingReadmes.push(`packages/${pkgName}/README.md`);
    }
  }
  await scanMarkdownDir(PACKAGES_DIR, "packages");
}

if (missingReadmes.length > 0) {
  console.error(`Missing required package README.md file(s) (${missingReadmes.length}):`);
  for (const file of missingReadmes) {
    console.error(`  - ${file}`);
  }
  process.exit(1);
}

if (broken.length > 0) {
  console.error(`Found ${broken.length} broken local documentation link(s):`);
  for (const item of broken) {
    console.error(`  - ${item.file} -> ${item.target}`);
  }
  process.exit(1);
}

if (mermaidErrors.length > 0) {
  console.error(`Found ${mermaidErrors.length} invalid Mermaid diagram(s):`);
  for (const item of mermaidErrors) {
    console.error(`  - ${item.file} (diagram #${item.block}): ${item.reason}`);
  }
  process.exit(1);
}

console.log(
  `OK: 0 broken local links, ${mermaidBlocksChecked} Mermaid diagram(s) verified via pele, all packages have README.md.`,
);
