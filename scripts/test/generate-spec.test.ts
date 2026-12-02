import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { generateSpec } from "../generate-spec.ts";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "gbb-spec-"));
  const source = join(root, "docs/spec");
  await mkdir(source, { recursive: true });
  await writeFile(join(source, "README.md"), "# Sources\nDate: 2026-12-02.\n");
  for (let chapter = 13; chapter >= 1; chapter--) {
    await writeFile(
      join(source, `${String(chapter).padStart(2, "0")}-chapter.md`),
      `# Chapter ${chapter}\n`,
    );
  }
  return { root, source, output: join(root, "docs/bitwarden-grokbot-spec.md") };
}

test("bundles numbered sources deterministically and rebases only local Markdown links", async () => {
  // Given: chapters created in reverse order, local links, external destinations and literal examples.
  const { root, source, output } = await fixture();
  const links = [
    "[chapter](02-chapter.md#details)",
    "[query](../guide.md?mode=read#part)",
    '[space](<../my guide.md#part> "title")',
    "![image](../image.svg)",
    "[reference]: ../guide.md#part",
    "[web](https://example.test/a#b) [email](mailto:hello@example.test)",
    "[anchor](#local) [custom](grokbot://connect) [network](//example.test/a)",
    "```markdown\n[literal](02-chapter.md#details)\n```",
  ].join("\n");
  try {
    await writeFile(join(source, "01-chapter.md"), `# Chapter 1\n${links}\n`);
    await writeFile(join(source, "14-future.md"), "NOT INCLUDED");

    // When: the same inputs are generated twice without using the current clock.
    await generateSpec(root);
    const first = await readFile(output, "utf8");
    await generateSpec(root);

    // Then: output is stable, ordered README then 01..13, with valid rebased destinations.
    expect(await readFile(output, "utf8")).toBe(first);
    expect(first).toContain("2026-12-02 (DRAFT v4)");
    const headings = [...first.matchAll(/^# Chapter (\d+)$/gm)].map((match) => Number(match[1]));
    expect(headings).toEqual(Array.from({ length: 13 }, (_, index) => index + 1));
    expect(first.indexOf("# Sources")).toBeLessThan(first.indexOf("# Chapter 1"));
    expect(first).not.toContain("NOT INCLUDED");
    expect(first).toContain("[chapter](spec/02-chapter.md#details)");
    expect(first).toContain("[query](guide.md?mode=read#part)");
    expect(first).toContain('[space](<my guide.md#part> "title")');
    expect(first).toContain("![image](image.svg)");
    expect(first).toContain("[reference]: guide.md#part");
    for (const line of links.split("\n").slice(5)) expect(first).toContain(line);
  } finally {
    // And: no temporary source or generated artifact survives the test.
    await rm(root, { recursive: true, force: true });
  }
});

test("check rejects missing or stale output without writing it", async () => {
  // Given: a complete source pack with no generated bundle yet.
  const { root, source, output } = await fixture();
  try {
    // When: check mode runs before generation and after a source chapter changes.
    await expect(generateSpec(root, true)).rejects.toThrow("Specification bundle is stale");
    await generateSpec(root);
    await generateSpec(root, true);
    const previous = await readFile(output, "utf8");
    await writeFile(join(source, "13-chapter.md"), "# Updated profile\n");
    await expect(generateSpec(root, true)).rejects.toThrow("Specification bundle is stale");

    // Then: check leaves the existing artifact untouched and regeneration clears the mismatch.
    expect(await readFile(output, "utf8")).toBe(previous);
    await generateSpec(root);
    await generateSpec(root, true);
  } finally {
    // And: fixture files are removed even on an assertion failure.
    await rm(root, { recursive: true, force: true });
  }
});

test("refuses incomplete or ambiguous source packs instead of overwriting a bundle", async () => {
  // Given: a previous bundle and an accidentally duplicated chapter.
  const { root, source, output } = await fixture();
  try {
    await generateSpec(root);
    const previous = await readFile(output, "utf8");
    const duplicate = join(source, "01-duplicate.md");
    await writeFile(duplicate, "# Duplicate\n");

    // When: generation sees ambiguous ordering, a missing chapter or a missing revision date.
    await expect(generateSpec(root)).rejects.toThrow("Expected one specification chapter");
    await rm(duplicate);
    await rm(join(source, "13-chapter.md"));
    await expect(generateSpec(root)).rejects.toThrow("Expected one specification chapter");
    await writeFile(join(source, "13-chapter.md"), "# Chapter 13\n");
    await writeFile(join(source, "README.md"), "# Undated\n");
    await expect(generateSpec(root)).rejects.toThrow("README must declare Date:");

    // Then: validation failures preserve the last generated artifact.
    expect(await readFile(output, "utf8")).toBe(previous);
  } finally {
    // And: the temporary source pack is deleted.
    await rm(root, { recursive: true, force: true });
  }
});
