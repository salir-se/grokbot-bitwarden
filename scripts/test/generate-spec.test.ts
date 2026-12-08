import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { generateSpec } from "../generate-spec.ts";

/** A spec README whose Files table lists chapters 01..13 (or the given chapter file names). */
function readme(chapters = chapterNames(), stamp = "Status: DRAFT v4 (target). Date: 2026-12-02.") {
  const rows = chapters.map((file, index) => `| ${index + 1} | ${file} | Chapter |`);
  return ["# Sources", "", stamp, "", "| # | File | Contents |", "|---|---|---|", ...rows, ""].join(
    "\n",
  );
}

function chapterNames(count = 13) {
  return Array.from({ length: count }, (_, i) => `${String(i + 1).padStart(2, "0")}-chapter.md`);
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "gbb-spec-"));
  const source = join(root, "docs/spec");
  await mkdir(source, { recursive: true });
  await writeFile(join(source, "README.md"), readme());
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
    await writeFile(join(source, "notes.txt"), "NOT INCLUDED");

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

    // When: generation sees an unlisted chapter, a missing chapter, or a missing date or version.
    await expect(generateSpec(root)).rejects.toThrow("01-duplicate.md is not listed");
    await rm(duplicate);
    await rm(join(source, "13-chapter.md"));
    await expect(generateSpec(root)).rejects.toThrow("13-chapter.md is listed but missing");
    await writeFile(join(source, "13-chapter.md"), "# Chapter 13\n");
    await writeFile(join(source, "README.md"), readme(chapterNames(), "Status: DRAFT v4."));
    await expect(generateSpec(root)).rejects.toThrow("README must declare Date:");
    await writeFile(join(source, "README.md"), readme(chapterNames(), "Date: 2026-12-02."));
    await expect(generateSpec(root)).rejects.toThrow("README must declare Status: DRAFT v");

    // Then: validation failures preserve the last generated artifact.
    expect(await readFile(output, "utf8")).toBe(previous);
  } finally {
    // And: the temporary source pack is deleted.
    await rm(root, { recursive: true, force: true });
  }
});

test("the header takes its version from the README and its date from the newest chapter stamp", async () => {
  // Given: a README declaring DRAFT v5 and an older date, and a chapter revised later
  const { root, source, output } = await fixture();
  try {
    await writeFile(
      join(source, "README.md"),
      readme(chapterNames(), "Status: DRAFT v5 (next). Date: 2026-12-02."),
    );
    await writeFile(join(source, "07-chapter.md"), "# Chapter 7\n\nDate: 2026-12-09.\n");
    await writeFile(
      join(source, "13-chapter.md"),
      "# Chapter 13\n\n**Revision:** DRAFT v5, 2026-12-05.\n",
    );

    // When: the bundle is generated
    await generateSpec(root);
    const header = (await readFile(output, "utf8")).split("\n")[2];

    // Then: the header names the README's draft version and the newest declared date
    expect(header).toContain("on 2026-12-09 (DRAFT v5)");
  } finally {
    // And: the fixture is removed
    await rm(root, { recursive: true, force: true });
  }
});

test("the chapter list and order come from the README's Files table", async () => {
  // Given: a pack whose README lists three chapters, one of them in a later position
  const { root, source, output } = await fixture();
  try {
    for (let chapter = 4; chapter <= 13; chapter++)
      await rm(join(source, `${String(chapter).padStart(2, "0")}-chapter.md`));
    await writeFile(
      join(source, "README.md"),
      readme(["01-chapter.md", "03-chapter.md", "02-chapter.md"]),
    );

    // When: the bundle is generated
    await generateSpec(root);
    const result = await readFile(output, "utf8");

    // Then: exactly the listed chapters appear, in the README's order
    const headings = [...result.matchAll(/^# Chapter (\d+)$/gm)].map((match) => Number(match[1]));
    expect(headings).toEqual([1, 3, 2]);
  } finally {
    // And: the fixture is removed
    await rm(root, { recursive: true, force: true });
  }
});
