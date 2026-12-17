import { expect, test } from "bun:test";

import { permitsHandoff, preparationFor } from "../website-smoke/prepared-navigation.ts";

test("the prepared review is limited to the two exact signed-out entry URLs", () => {
  // Given: a public directory, a tenant or a lookalike could all point at login pages.
  const entry = "https://app.terraform.io/login";
  // When: an operator requests a prepared check.
  // Then: only Terraform may attempt a handoff and Hetzner must stop at verification.
  expect(preparationFor(entry)).toBe("terraform");
  expect(preparationFor("https://console.hetzner.com/")).toBe("verification");
  for (const other of [
    entry + "?other",
    entry + "/",
    entry.replace(".io", ".io.example"),
    "https://accounts.hetzner.com/",
    "https://login.example.test/login",
  ])
    expect(() => preparationFor(other)).toThrow();
});

test("only the site's empty-account silent session check qualifies", () => {
  // Given: a top-level form navigation from the exact entry document in an isolated profile.
  const origin = "https://app.terraform.io";
  const request = {
    method: "POST",
    url: origin + "/users/auth/hcp?silent_auth=true",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: origin },
    postData: "_method=post&authenticity_token=fixture",
  };
  // When: the destination, initiator or form changes.
  // Then: a login submission, override, duplicate or uninspectable body cannot be sent.
  expect(permitsHandoff(origin, request)).toBe(true);
  for (const change of [
    { url: request.url + "&login_hint=example" },
    { url: request.url.replace("true", "false") },
    { method: "PUT" },
    { headers: { ...request.headers, Origin: "https://other.example.test" } },
    { headers: { ...request.headers, "Content-Type": "multipart/form-data" } },
    { postData: undefined },
    { postData: "_method=delete&authenticity_token=fixture" },
    { postData: request.postData + "&password=" },
    { postData: request.postData + "&email=" },
    { postData: request.postData + "&_method=post" },
    { postData: request.postData + "&authenticity_token=x" },
    { postData: "_method=post&authenticity_token=" },
  ])
    expect(permitsHandoff(origin, { ...request, ...change })).toBe(false);
});

test("the private comparison retains failures and separates actual setup from default discovery", async () => {
  // Given: Chrome stopped at the verification page and only the other site permitted setup.
  const { gallery } = await import("../review-compatibility.ts");
  // When: the reviewer opens both captures offline.
  const html = gallery([
    {
      site: "Hetzner Cloud",
      state: "failed",
      fields: [],
      file: "before.jpg",
      navigation: "Standard",
    },
    {
      site: "HCP Terraform",
      state: "selectable",
      fields: [{ role: "username", state: "selectable" }],
      file: "after.jpg",
      navigation: "Prepared",
      handoff: true,
    },
  ]);
  // Then: each label stays with its own image and the comparison reports no account entry.
  expect(html).toContain("HCP Terraform · Prepared");
  expect(html).toContain("Hetzner Cloud · Standard");
  expect(html).toContain("No account data");
  expect(html).toContain("Session check allowed once");
  expect(html).not.toContain("Cookie setup only");
});
