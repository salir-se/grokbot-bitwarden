import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { tutorialLicenseViolations } from "../check-tutorial-licenses.ts";

const root = resolve(import.meta.dir, "../..");
const tools = resolve(root, "tools/tutorials");

test("the committed private tool policy and complete inventory are bound to the current lockfile", async () => {
  // Given: CI has a source checkout without needing installed video dependencies.
  const policy = await Bun.file(resolve(tools, "license-policy.json")).json();
  const inventory = await Bun.file(resolve(tools, "dependency-licenses.json")).json();
  const manifest = await Bun.file(resolve(tools, "package.json")).json();
  const digest = createHash("sha256")
    .update(await Bun.file(resolve(tools, "bun.lock")).bytes())
    .digest("hex");

  // When: the committed approval is checked before a developer installation.
  expect(tutorialLicenseViolations([], policy, digest)).toEqual([]);
  expect(inventory.scope).toBe("tools/tutorials");
  expect(inventory.lockfile_sha256).toBe(digest);

  // Then: the package stays private and every exception identifies an inventory entry.
  expect(manifest.private).toBe(true);
  for (const exception of policy.exceptions) expect(inventory.packages).toContainEqual(exception);
});

test("both approved films and their voice settings are recoverable from GBB", async () => {
  // Given: a maintainer has only this repository's versioned recipes.
  const expected = [
    ["ask-every-time", 13],
    ["emergency-reaction", 21],
  ] as const;
  for (const [film, count] of expected) {
    const scenes = await Bun.file(resolve(tools, "recipes", film, "scenes.json")).json();
    const profile = await Bun.file(resolve(tools, "recipes", film, "profile.json")).json();

    // When: narration and the selected production profile are inspected.
    expect(scenes).toHaveLength(count);
    expect(new Set(scenes.map((x: any) => x.scene)).size).toBe(count);
    expect(profile).toMatchObject({
      voice: "ERYeNqTplW8htIcCth1H",
      model: "eleven_v4",
      stability: 0.65,
      similarity_boost: 0.75,
      speed: 1,
    });

    // Then: each original story includes a project introduction and three progress milestones.
    expect(scenes.some((x: any) => x.scene === "bridge-project" && x.text.includes("GBB"))).toBe(
      true,
    );
    expect(scenes.filter((x: any) => x.scene.startsWith("milestone-"))).toHaveLength(3);
  }
});

test("source recipes contain no private checkout imports or ignored-run dependencies", async () => {
  // Given: source and configuration are intended to travel with GBB.
  const files = [
    ...new Bun.Glob("recipes/**/*.{ts,mjs,py,json,html}").scanSync({ cwd: tools, onlyFiles: true }),
  ];
  expect(files.length).toBeGreaterThan(15);

  // When: every recipe's source dependencies are checked.
  for (const file of files) {
    const text = await Bun.file(resolve(tools, file)).text();

    // Then: another developer never needs this host or a Salir worktree.
    expect(text).not.toMatch(
      /\/home\/developer|tutorial-video-rework|\.output\/tutorials\/(?:skill-install|rules-audit)/,
    );
    expect(text).not.toMatch(/from\s+["']\//);
  }
});

test("immutable video assets and reusable music match their provenance hashes", async () => {
  // Given: clean source assets are versioned independently from rendered videos.
  const manifest = await Bun.file(resolve(tools, "assets/manifest.json")).json();
  const musicRoot = resolve(root, "docs/tutorials/assets/audio/salir-instrumental-v1");
  const music = await Bun.file(resolve(musicRoot, "provenance.json")).json();

  // When: all archived source bytes are checked.
  for (const asset of manifest.assets)
    expect(
      createHash("sha256")
        .update(await readFile(resolve(tools, "assets", asset.file)))
        .digest("hex"),
    ).toBe(asset.sha256);
  for (const name of ["master", "preview", "generator"])
    expect(
      createHash("sha256")
        .update(await readFile(resolve(musicRoot, music[name + "_file"])))
        .digest("hex"),
    ).toBe(music[name + "_sha256"]);

  // Then: the archive contains source and no generated provider audio or recordings.
  const files = [...new Bun.Glob("recipes/**/*").scanSync({ cwd: tools, onlyFiles: true })];
  expect(files.some((x) => /\.(wav|mp3|f32|mp4)$/.test(x))).toBe(false);
});
