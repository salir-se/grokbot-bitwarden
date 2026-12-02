import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { Glob } from "bun";

const DOCS_DIR = resolve(import.meta.dir, "../docs");
const PACKAGES_DIR = resolve(import.meta.dir, "../packages");
const SKIP_FILES = new Set([resolve(DOCS_DIR, "bitwarden-grokbot-spec.md")]);

const LINK_RE = /\[[^\]]+\]\(([^)]+)\)/g;
const MERMAID_BLOCK_RE = /```mermaid\n([\s\S]*?)```/g;
const SUPPORTED_MERMAID_HEADERS = [
  "flowchart ",
  "graph ",
  "sequenceDiagram",
  "stateDiagram-v2",
  "stateDiagram",
  "classDiagram",
  "erDiagram",
  "xychart-beta",
];
const IGNORED_PREFIXES = ["http://", "https://", "mailto:", "#", "grokbot://", "file://"];

const broken: Array<{ file: string; target: string }> = [];
const mermaidErrors: Array<{ file: string; block: number; reason: string }> = [];
const missingReadmes: string[] = [];

function checkMermaidBlocks(fileLabel: string, content: string): void {
  let blockIndex = 0;
  for (const match of content.matchAll(MERMAID_BLOCK_RE)) {
    blockIndex++;
    const body = match[1] ?? "";
    const lines = body
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("%%"));

    const header = lines[0] ?? "";
    if (!SUPPORTED_MERMAID_HEADERS.some((prefix) => header.startsWith(prefix))) {
      mermaidErrors.push({
        file: fileLabel,
        block: blockIndex,
        reason: `unsupported or missing Mermaid header "${header}"`,
      });
      continue;
    }

    if (header.startsWith("sequenceDiagram")) {
      for (const line of lines.slice(1)) {
        if (line.includes(";") && !line.startsWith("Note ")) {
          mermaidErrors.push({
            file: fileLabel,
            block: blockIndex,
            reason: `semicolon in sequenceDiagram message breaks Mermaid parser: "${line}"`,
          });
        }
      }
    }

    if (header.startsWith("flowchart ") || header.startsWith("graph ")) {
      let subgraphDepth = 0;
      for (const line of lines.slice(1)) {
        if (line.startsWith("subgraph ")) {
          subgraphDepth++;
        } else if (line === "end") {
          subgraphDepth--;
        }
        if (/\|"[^"]*"\s+\.->/.test(line) || /\|[^|\n]+\s+\.->/.test(line)) {
          mermaidErrors.push({
            file: fileLabel,
            block: blockIndex,
            reason: `malformed edge label (missing closing '|'): "${line}"`,
          });
        }
      }
      if (subgraphDepth !== 0) {
        mermaidErrors.push({
          file: fileLabel,
          block: blockIndex,
          reason: `unbalanced subgraph/end blocks (delta=${subgraphDepth})`,
        });
      }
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

console.log("OK: 0 broken local links, all Mermaid diagrams valid, all packages have README.md.");
