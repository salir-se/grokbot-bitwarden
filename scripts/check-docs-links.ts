import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { Glob } from "bun";
import { render as renderMermaid } from "pele";

/** Generated mirror of docs/spec/: its links are rebased copies, checked at their source. */
const GENERATED = new Set(["docs/bitwarden-grokbot-spec.md"]);
/** Maintained Markdown: root files, docs/ and every top-level area that carries READMEs. */
const SCANNED = [
  "*.md",
  "docs/**/*.md",
  "packages/**/*.md",
  "plugins/**/*.md",
  "schemas/**/*.md",
  "sites/**/*.md",
  "tools/**/*.md",
].map((pattern) => new Glob(pattern));
const EXCLUDED_SEGMENTS = new Set(["node_modules", "dist", ".output"]);

const LINK_RE = /\[[^\]]+\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const MERMAID_BLOCK_RE = /```mermaid\n([\s\S]*?)```/g;
const EXTERNAL = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

export interface DocsCheckResult {
  problems: string[];
  filesChecked: number;
  mermaidBlocksChecked: number;
}

/** GitHub's heading slug: lowercase, drop punctuation and symbols, spaces become hyphens. */
export function githubSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replaceAll(" ", "-");
}

/** Visible heading text: inline code, links, images, emphasis and HTML tags reduce to their text. */
function headingText(raw: string): string {
  return raw
    .replace(/\s+#+\s*$/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/\*\*|\*|~~/g, "")
    .trim();
}

/** Calls `visit` for each line outside fenced code blocks. */
function eachProseLine(markdown: string, visit: (line: string, next: string) => void): void {
  const lines = markdown.split("\n");
  let fence: string | undefined;
  lines.forEach((line, index) => {
    const marker = line.match(FENCE)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = undefined;
      return;
    }
    if (!fence) visit(line, lines[index + 1] ?? "");
  });
}

/** Every anchor GitHub renders for a Markdown document, numbering repeated headings. */
export function headingAnchors(markdown: string): Set<string> {
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  const add = (text: string) => {
    const slug = githubSlug(headingText(text));
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    anchors.add(count === 0 ? slug : `${slug}-${count}`);
  };
  eachProseLine(markdown, (line, next) => {
    const atx = line.match(/^ {0,3}#{1,6}\s+(.*)$/);
    if (atx) add(atx[1]!);
    else if (/^ {0,3}(=+|-+)\s*$/.test(next) && /\S/.test(line) && !/^\s*([-*+]\s|>|\|)/.test(line))
      add(line);
    for (const html of line.matchAll(/<a\s+[^>]*(?:id|name)="([^"]+)"/g)) anchors.add(html[1]!);
  });
  return anchors;
}

/** Link destinations outside fenced code and inline code spans, so literal examples are skipped. */
function linkTargets(markdown: string): string[] {
  const targets: string[] = [];
  eachProseLine(markdown, (line) => {
    for (const match of line.replace(/`[^`]*`/g, "").matchAll(LINK_RE)) targets.push(match[1]!);
  });
  return targets;
}

function mermaidProblems(label: string, content: string): { problems: string[]; blocks: number } {
  const problems: string[] = [];
  let blocks = 0;
  for (const match of content.matchAll(MERMAID_BLOCK_RE)) {
    blocks++;
    try {
      renderMermaid(match[1] ?? "");
    } catch (error) {
      const reason =
        error instanceof Error ? (error.message.split("\n")[0] ?? error.message) : String(error);
      problems.push(`Invalid Mermaid diagram: ${label} (diagram #${blocks}): ${reason}`);
    }
  }
  return { problems, blocks };
}

async function markdownFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  for await (const path of new Glob("**/*.md").scan({ cwd: root })) {
    if (path.split("/").some((part) => EXCLUDED_SEGMENTS.has(part))) continue;
    if (SCANNED.some((glob) => glob.match(path))) files.push(path);
  }
  return files.sort();
}

async function packageProblems(root: string): Promise<string[]> {
  const packagesDir = resolve(root, "packages");
  if (!existsSync(packagesDir)) return [];
  const names: string[] = [];
  for await (const path of new Glob("*/package.json").scan({ cwd: packagesDir }))
    names.push(path.split("/")[0]!);
  const problems: string[] = [];
  for (const name of names.sort()) {
    const readme = resolve(packagesDir, name, "README.md");
    if (!existsSync(readme))
      problems.push(`Missing required package README.md: packages/${name}/README.md`);
    else if (!readFileSync(readme, "utf8").includes("```mermaid"))
      problems.push(
        `Package README has no Mermaid architecture diagram: packages/${name}/README.md`,
      );
  }
  return problems;
}

/** Checks local links and anchors, Mermaid diagrams and package README coverage under `root`. */
export async function checkDocs(root: string): Promise<DocsCheckResult> {
  const linkProblems: string[] = [];
  const diagramProblems: string[] = [];
  let mermaidBlocksChecked = 0;
  const anchorCache = new Map<string, Set<string>>();
  const anchorsOf = (absolute: string) => {
    if (!anchorCache.has(absolute))
      anchorCache.set(absolute, headingAnchors(readFileSync(absolute, "utf8")));
    return anchorCache.get(absolute)!;
  };

  const files = await markdownFiles(root);
  for (const path of files) {
    const absolute = resolve(root, path);
    const content = await Bun.file(absolute).text();
    const diagrams = mermaidProblems(path, content);
    mermaidBlocksChecked += diagrams.blocks;
    diagramProblems.push(...diagrams.problems);
    if (GENERATED.has(path)) continue;

    for (const raw of linkTargets(content)) {
      const target = raw.startsWith("<") && raw.endsWith(">") ? raw.slice(1, -1) : raw;
      if (!target || EXTERNAL.test(target)) continue;
      const hash = target.indexOf("#");
      const pathPart = hash === -1 ? target : target.slice(0, hash);
      const filePart = pathPart.split("?")[0]!.split(":")[0]!;
      const resolved = filePart ? resolve(dirname(absolute), decodeURI(filePart)) : absolute;
      if (!existsSync(resolved)) {
        linkProblems.push(`Broken link: ${path} -> ${target}`);
        continue;
      }
      if (hash === -1 || !resolved.endsWith(".md")) continue;
      const fragment = decodeURIComponent(target.slice(hash + 1)).toLowerCase();
      if (!anchorsOf(resolved).has(fragment))
        linkProblems.push(`Broken anchor: ${path} -> ${target}`);
    }
  }

  return {
    problems: [...(await packageProblems(root)), ...linkProblems, ...diagramProblems],
    filesChecked: files.length,
    mermaidBlocksChecked,
  };
}

if (import.meta.main) {
  const { problems, filesChecked, mermaidBlocksChecked } = await checkDocs(
    resolve(import.meta.dir, ".."),
  );
  if (problems.length > 0) {
    console.error(`Found ${problems.length} documentation problem(s):`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(
    `OK: ${filesChecked} Markdown files, 0 broken local links or anchors, ${mermaidBlocksChecked} Mermaid diagram(s) verified via pele, every package README has a Mermaid diagram.`,
  );
}
