import { expect, test } from "bun:test";

import { neutral, neutralAddress } from "../website-smoke/neutral.ts";

test("a saved form cannot carry a visitor's identifiers into the repository", () => {
  // Given: ids and tokens that a website generates for each visit.
  const generated = [
    ["susi_email6087791589381563", "susi_email0"],
    ["auto-8da215fa-f425-48a7-b799-9d04842940d9", "auto-0"],
    ["field_9f86d081884c7d659a2feaa0c55ad015", "field_0"],
  ];

  // Then: only their stable part remains, while meaningful names stay readable.
  for (const [raw, kept] of generated) expect(neutral(raw!)).toBe(kept!);
  for (const name of ["session[password]", "login_field", "facade", "2facode", "Deadbeef"])
    expect(neutral(name)).toBe(name);
  expect(neutral("x".repeat(500))).toHaveLength(120);
});

test("a saved form keeps where it posts but never the query", () => {
  // Given: a form on a sign-in page.
  const page = "https://login.example/start?state=secret";

  // Then: the path decides eligibility, so it stays. Tokens in a query do not.
  expect(neutralAddress("/session?token=abc#frag", page)).toBe("/session");
  expect(neutralAddress("https://other.example/in?code=1", page)).toBe("https://other.example/in");

  // And: an empty or fragment action has its own meaning and survives.
  expect(neutralAddress("", page)).toBe("");
  expect(neutralAddress("#", page)).toBe("#");
  expect(neutralAddress("https://[", page)).toBe("#");
});
