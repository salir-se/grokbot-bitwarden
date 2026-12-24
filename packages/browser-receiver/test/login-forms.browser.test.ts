import { expect, test } from "bun:test";
import { join } from "node:path";

import { withOfflineForms } from "./login-form-browser.ts";
import { type FormEntry, indexProblems, mistakes } from "./login-form-score.ts";

const folder = join(import.meta.dir, "login-forms");

test("the extension finds the sign-in fields a person labelled on real websites", async () => {
  // Given: every saved form is listed once, with its public address and the day it was read.
  const forms: FormEntry[] = await Bun.file(join(folder, "index.json")).json();
  const files = [...new Bun.Glob("*.html").scanSync(folder)].sort();
  expect(indexProblems(forms, files)).toEqual([]);

  const found: Record<string, string[]> = {};
  await withOfflineForms(async (scan) => {
    // When: the production scan reads each form at its own address, with the network cut off.
    for (const { file, site, url } of forms)
      found[site] = mistakes(await scan(url, await Bun.file(join(folder, file)).text()));
  });

  // Then: it gives every labelled field its role, leaves decoys alone and makes no new mistake.
  expect(found).toEqual(
    Object.fromEntries(forms.map(({ site, known }) => [site, [...(known ?? [])]])),
  );
}, 60000);

test("a sign-in page built from many small components still offers its fields", async () => {
  // Given: Reddit's page nests 65 components, while an extreme page could exhaust the browser.
  const component = (inside: string) =>
    `<span><template shadowrootmode="open">${inside}</template></span>`;
  const page = (components: number) =>
    component("<i></i>").repeat(components - 2) +
    component('<input name="username" autocomplete="username webauthn" data-expect="username">') +
    component(
      '<input type="password" name="password" autocomplete="current-password" data-expect="password">',
    );

  await withOfflineForms(async (scan) => {
    // When: the same two fields sit behind an ordinary, a large and an excessive number of them.
    const ordinary = await scan("https://login.example.test/small", page(65));
    const large = await scan("https://login.example.test/large", page(255));
    const excessive = await scan("https://login.example.test/excessive", page(300));

    // Then: real component pages work and the scan stays bounded.
    expect(mistakes(ordinary)).toEqual([]);
    expect(mistakes(large)).toEqual([]);
    expect(mistakes(excessive)).toEqual(["the whole page was refused"]);

    // And: many components cannot be combined with many elements to avoid the total limit.
    const heavy = component("<i></i>".repeat(4000)).repeat(40) + page(20);
    expect(mistakes(await scan("https://login.example.test/heavy", heavy))).toEqual([
      "the whole page was refused",
    ]);
  });
}, 60000);
