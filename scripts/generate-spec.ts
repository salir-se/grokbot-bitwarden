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

/** The source README date makes regeneration independent of the current clock. */
export async function generateSpec(
  root = resolve(import.meta.dir, ".."),
  check = false,
): Promise<void> {
  const source = join(root, "docs/spec");
  const output = join(root, "docs/bitwarden-grokbot-spec.md");
  const available = await readdir(source);
  const files = ["README.md"];
  for (let chapter = 1; chapter <= 13; chapter++) {
    const prefix = `${String(chapter).padStart(2, "0")}-`;
    const matches = available.filter((name) => name.startsWith(prefix) && name.endsWith(".md"));
    if (matches.length !== 1)
      throw new Error(`Expected one specification chapter with prefix ${prefix}`);
    files.push(matches[0]!);
  }
  const contents = await Promise.all(files.map((file) => readFile(join(source, file), "utf8")));
  const date = contents[0]!.match(/\bDate:\s*(\d{4}-\d{2}-\d{2})\b/)?.[1];
  if (!date) throw new Error("Specification README must declare Date: YYYY-MM-DD");
  const header = `# Bitwarden native credential-provider integration for Grok Bot: full spec (single file)\n\n_Generated from docs/spec/ on ${date} (DRAFT v4). Relative file links are rebased for this location; split files are the editable sources._`;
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
