import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

function rebaseLinks(markdown: string, source: string, output: string): string {
  const target = (raw: string) => {
    const angled = raw.startsWith("<");
    const value = angled ? raw.slice(1, -1) : raw;
    if (!value || /^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(value)) return raw;
    const [, path, suffix] = value.match(/^([^?#]*)(.*)$/)!;
    if (!path) return raw;
    const rebased = relative(dirname(output), resolve(dirname(source), path)).replaceAll("\\", "/");
    return angled ? `<${rebased}${suffix}>` : rebased + suffix;
  };
  let fence: string | undefined;
  return markdown
    .split("\n")
    .map((line) => {
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (marker) {
        if (!fence) fence = marker[1];
        else if (marker[1]![0] === fence[0] && marker[1]!.length >= fence.length) fence = undefined;
        return line;
      }
      if (fence) return line;
      return line
        .replace(
          /(\[[^\]\n]+\]\()(<[^>\n]+>|[^\s)]+)(?=[\s)])/g,
          (_, prefix, value) => prefix + target(value),
        )
        .replace(
          /^( {0,3}\[[^\]]+\]:\s*)(<[^>]+>|\S+)/,
          (_, prefix, value) => prefix + target(value),
        );
    })
    .join("\n");
}

/** Chapter files listed in the README's Files table, in the order the table gives them. */
function listedChapters(readme: string): string[] {
  return [...readme.matchAll(/^\|\s*\d+\s*\|\s*`?(\d{2}-[^|`\s]+\.md)`?\s*\|/gm)].map(
    (match) => match[1]!,
  );
}

/** Every `Date:` or `Revision: DRAFT vN, <date>` stamp declared in a source. */
function declaredDates(markdown: string): string[] {
  return [
    ...markdown.matchAll(/\b(?:Date|Revision):\**\s*(?:DRAFT v\d+,\s*)?(\d{4}-\d{2}-\d{2})\b/g),
  ].map((match) => match[1]!);
}

/**
 * The README's Files table selects and orders the chapters; its `Status: DRAFT vN` names the
 * version. The header date is the newest declared date across the README and chapters, so a
 * chapter revision moves it forward while regeneration stays independent of the current clock.
 */
export async function generateSpec(
  root = resolve(import.meta.dir, ".."),
  check = false,
): Promise<void> {
  const source = join(root, "docs/spec");
  const output = join(root, "docs/bitwarden-grokbot-spec.md");
  const available = await readdir(source);
  const readme = await readFile(join(source, "README.md"), "utf8");
  const chapters = listedChapters(readme);
  for (const name of available.filter((file) => /^\d{2}-.*\.md$/.test(file)))
    if (!chapters.includes(name))
      throw new Error(`Specification chapter ${name} is not listed in docs/spec/README.md`);
  for (const name of chapters)
    if (!available.includes(name))
      throw new Error(`Specification chapter ${name} is listed but missing`);
  const files = ["README.md", ...chapters];
  const contents = await Promise.all(files.map((file) => readFile(join(source, file), "utf8")));
  if (declaredDates(readme).length === 0)
    throw new Error("Specification README must declare Date: YYYY-MM-DD");
  const version = readme.match(/\bStatus:\**\s*(DRAFT v\d+)\b/)?.[1];
  if (!version) throw new Error("Specification README must declare Status: DRAFT vN");
  const date = contents.flatMap(declaredDates).sort().at(-1)!;
  const header = `# Bitwarden native credential-provider integration for Grok Bot: full spec (single file)\n\n_Generated from docs/spec/ on ${date} (${version}). Relative file links are rebased for this location; split files are the editable sources._`;
  const sections = files.map((file, index) => {
    const content = rebaseLinks(contents[index]!, join(source, file), output).trimEnd();
    return `<!-- ===== docs/spec/${file} ===== -->\n\n${content}`;
  });
  const result = [header, ...sections].join("\n\n") + "\n";
  if (check) {
    const previous = await readFile(output, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (previous !== result)
      throw new Error("Specification bundle is stale; run bun run generate:spec");
  } else await writeFile(output, result);
}

if (import.meta.main) {
  try {
    const args = Bun.argv.slice(2);
    if (args.some((arg) => arg !== "--check"))
      throw new Error("Usage: bun run scripts/generate-spec.ts [--check]");
    await generateSpec(undefined, args.includes("--check"));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Specification generation failed");
    process.exitCode = 1;
  }
}
