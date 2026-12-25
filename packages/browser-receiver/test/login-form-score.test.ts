import { expect, test } from "bun:test";

import { type FormEntry, indexProblems, mistakes, type ScannedField } from "./login-form-score.ts";

const field = (change: Partial<ScannedField>): ScannedField => ({
  input: "email",
  expect: "username",
  state: null,
  role: "username",
  found: "selectable",
  ...change,
});
const scan = (...fields: ScannedField[]) => mistakes({ refused: false, fields });

test("a form counts as correct only when every input matches its label", () => {
  // Given: a login with a decoy that must stay empty.
  const login = [
    field({}),
    field({ input: "search", expect: "none", role: "none", found: null }),
    field({ input: "account", state: "owner_get", found: "owner_get" }),
  ];

  // Then: the correct form has no mistakes.
  expect(scan(...login)).toEqual([]);

  // And: a missed field, a filled decoy and a field that became unavailable are each named.
  expect(scan(field({ role: "none", found: null }))).toEqual([
    "email: expected username, found none",
  ]);
  expect(scan(field({ input: "search", expect: "none" }))).toEqual([
    "search: expected none, found username",
  ]);
  expect(scan(field({ found: "covered" }))).toEqual(["email: expected selectable, found covered"]);
});

test("a detected field nobody labelled is reported instead of ignored", () => {
  // Given: inputs a reviewer forgot, one of which the extension would offer for filling.
  // Then: neither can pass silently, and an unread page is a failure as well.
  expect(scan(field({ expect: null }), field({ expect: "review" }))).toEqual([
    "email: has no reviewed label",
    "email: has no reviewed label",
  ]);
  expect(scan()).toEqual(["no text input was found"]);
  expect(mistakes({ refused: true, fields: [] })).toEqual(["the whole page was refused"]);
});

test("every saved form runs exactly once", () => {
  // Given: a list that forgot one file, repeats another and names one that is gone.
  const entry = (file: string, change = {}): FormEntry => ({
    file,
    site: file,
    url: "https://example.test/login",
    observed: "2026-12-22",
    ...change,
  });

  // Then: each mismatch is reported.
  expect(indexProblems([entry("a.html"), entry("b.html")], ["a.html", "b.html"])).toEqual([]);
  expect(
    indexProblems([entry("a.html"), entry("a.html"), entry("gone.html")], ["a.html", "new.html"]),
  ).toEqual(["new.html: not listed", "gone.html: missing", "a.html: listed twice"]);

  // And: an address with a query could carry a private token into the repository.
  expect(
    indexProblems([entry("a.html", { url: "https://example.test/login?token=1" })], ["a.html"]),
  ).toEqual(["a.html: needs a plain HTTPS address and a date"]);
});
