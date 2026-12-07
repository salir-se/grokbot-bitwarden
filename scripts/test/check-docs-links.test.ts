import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { checkDocs, githubSlug, headingAnchors } from "../check-docs-links.ts";

const DIAGRAM = "```mermaid\nflowchart LR\n  A --> B\n```\n";

async function repository(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "gbb-docs-links-"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

test("heading anchors follow GitHub's slug rules", () => {
  // Given: headings with punctuation, dashes, inline code, links, emphasis and repeats
  const markdown = [
    "# US-34 Relay the page's vault calls through our own Worker [M]",
    "## Archive — historical, not maintained",
    "## The `docs/` [hub](README.md) is **here**",
    "## Repeat",
    "## Repeat",
    "```markdown",
    "## Not a heading inside a fence",
    "```",
    "Setext heading",
    "--------------",
    '<a id="custom-target"></a>',
  ].join("\n");

  // When: the document's anchors are collected
  const anchors = headingAnchors(markdown);

  // Then: each heading gets the slug GitHub renders, including the bracketed size marker
  expect(anchors.has("us-34-relay-the-pages-vault-calls-through-our-own-worker-m")).toBe(true);

  // And: an em dash between spaces becomes a double hyphen
  expect(anchors.has("archive--historical-not-maintained")).toBe(true);

  // And: inline code, link text and emphasis contribute only their visible text
  expect(anchors.has("the-docs-hub-is-here")).toBe(true);

  // And: repeated headings are numbered, fenced lines are ignored, setext and HTML ids count
  expect(anchors.has("repeat") && anchors.has("repeat-1")).toBe(true);
  expect(anchors.has("not-a-heading-inside-a-fence")).toBe(false);
  expect(anchors.has("setext-heading")).toBe(true);
  expect(anchors.has("custom-target")).toBe(true);
  expect(githubSlug("Café & Ünïcode_names 2.0")).toBe("café--ünïcode_names-20");
});

test("a healthy documentation set passes and reports what it verified", async () => {
  // Given: root, docs, schema, tool, plugin, site and package Markdown with valid links and anchors
  const root = await repository({
    "README.md": "# Product\n\nSee [the guide](docs/guide.md#getting-started).\n",
    "docs/guide.md":
      "# Guide\n\n## Getting started\n\nBack to [top](#guide) and [schemas](../schemas/README.md).\n",
    "schemas/README.md": "# Schemas\n",
    "tools/release/README.md": "# Tool\n",
    "plugins/companion/README.md": "# Plugin\n",
    "sites/web/README.md": "# Site\n",
    "packages/relay/package.json": "{}",
    "packages/relay/README.md": `# Relay\n\n${DIAGRAM}`,
  });
  try {
    // When: the documentation check runs over the repository
    const result = await checkDocs(root);

    // Then: nothing is reported and every scanned area was included
    expect(result.problems).toEqual([]);
    expect(result.filesChecked).toBe(7);
    expect(result.mermaidBlocksChecked).toBe(1);
  } finally {
    // And: the temporary repository is removed
    await rm(root, { recursive: true, force: true });
  }
});

test("broken files, broken anchors, invalid diagrams and undocumented packages are all reported", async () => {
  // Given: links to a missing file and to missing anchors in root, tool and site Markdown
  const root = await repository({
    "README.md": "# Product\n\n[gone](docs/missing.md) and [stale](docs/guide.md#old-title)\n",
    "docs/guide.md": "# Guide\n\n[self](#nowhere)\n",
    "tools/release/README.md": "# Tool\n\n[spec](../../docs/guide.md#guide)\n",
    "sites/web/README.md": "# Site\n\n```mermaid\nflowchart LR\n  A -->\n```\n",
    "packages/relay/package.json": "{}",
    "packages/relay/README.md": "# Relay without a diagram\n",
    "packages/worker/package.json": "{}",
  });
  try {
    // When: the documentation check runs
    const { problems } = await checkDocs(root);

    // Then: each defect is reported once, naming the file and the target
    expect(problems).toEqual([
      "Package README has no Mermaid architecture diagram: packages/relay/README.md",
      "Missing required package README.md: packages/worker/README.md",
      "Broken link: README.md -> docs/missing.md",
      "Broken anchor: README.md -> docs/guide.md#old-title",
      "Broken anchor: docs/guide.md -> #nowhere",
      expect.stringMatching(/^Invalid Mermaid diagram: sites\/web\/README\.md \(diagram #1\): /),
    ]);
  } finally {
    // And: the temporary repository is removed
    await rm(root, { recursive: true, force: true });
  }
});

test("generated, dependency and external targets are not treated as local documentation", async () => {
  // Given: a generated bundle with stale links, installed dependencies and external or custom URLs
  const root = await repository({
    "docs/bitwarden-grokbot-spec.md": "# Bundle\n\n[stale](nowhere.md#gone)\n",
    "docs/guide.md": [
      "# Guide",
      "[web](https://example.test/a#b) [mail](mailto:a@example.test) [app](grokbot://connect)",
      "[bundle](bitwarden-grokbot-spec.md#bundle) [line](guide.md:12) [code](../scripts/tool.ts#L3)",
    ].join("\n"),
    "scripts/tool.ts": "export {};\n",
    "packages/relay/node_modules/dependency/README.md": "[broken](missing.md)\n",
    "packages/relay/package.json": "{}",
    "packages/relay/README.md": `# Relay\n\n${DIAGRAM}`,
  });
  try {
    // When: the documentation check runs
    const { problems } = await checkDocs(root);

    // Then: only maintained Markdown is checked and non-Markdown anchors are not validated
    expect(problems).toEqual([]);
  } finally {
    // And: the temporary repository is removed
    await rm(root, { recursive: true, force: true });
  }
});
