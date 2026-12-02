import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Glob } from "bun";

const DOCS_DIR = resolve(import.meta.dir, "../docs");
const SKIP_FILES = new Set([resolve(DOCS_DIR, "bitwarden-grokbot-spec.md")]);

const LINK_RE = /\[[^\]]+\]\(([^)]+)\)/g;
const IGNORED_PREFIXES = ["http://", "https://", "mailto:", "#", "grokbot://", "file://"];

const broken: Array<{ file: string; target: string }> = [];
const glob = new Glob("**/*.md");

for await (const relPath of glob.scan({ cwd: DOCS_DIR })) {
  const absFile = resolve(DOCS_DIR, relPath);
  if (SKIP_FILES.has(absFile)) {
    continue;
  }

  const content = await Bun.file(absFile).text();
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
      broken.push({ file: `docs/${relPath}`, target: rawTarget });
    }
  }
}

if (broken.length > 0) {
  console.error(`Found ${broken.length} broken local documentation link(s):`);
  for (const item of broken) {
    console.error(`  - ${item.file} -> ${item.target}`);
  }
  process.exit(1);
}

console.log("OK: 0 broken local links across docs/");
