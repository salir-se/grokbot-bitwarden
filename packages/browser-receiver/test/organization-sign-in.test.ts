import { expect, test } from "bun:test";

import { organizationPortal, organizationSignIn } from "../src/organization-sign-in.ts";

test("the public sign-in portals accept a plain organization host or its HTTPS sign-in URL", () => {
  // Given: an owner is on a public provider page, with a URL from their vault.
  for (const portal of [
    "https://developer.okta.com",
    "https://login.okta.com",
    "https://app.onelogin.com",
  ]) {
    const okta = portal.includes("okta");
    expect(organizationPortal(portal)).toBe(okta ? "Okta" : "OneLogin");
    const domain = okta ? "okta.com" : "onelogin.com";
    // When: they give the receiver their own organization destination.
    const host = "my-team." + domain;
    expect(organizationSignIn(portal, host)).toBe("https://" + host + "/");
    expect(organizationSignIn(portal, "https://" + host.toUpperCase() + "/login")).toBe(
      "https://" + host + "/login",
    );
    // Then: the provider cannot be changed and only the requested direct destination opens.
    for (const raw of [
      "",
      domain,
      "app." + domain,
      "login." + domain,
      "developer." + domain,
      "www." + domain,
      "bad." + host,
      host + ".test",
      "https://user@" + host,
      "http://" + host,
      "//" + host,
      "https://" + host + ":8443",
      host + "/redirect",
      host + "?continue=elsewhere",
      host + "#fragment",
      host + "\\@evil.test",
      "wrong host." + domain,
      "xn--abc." + domain,
      "-company." + domain,
      okta ? "company.onelogin.com" : "company.okta.com",
    ]) {
      expect(organizationSignIn(portal, raw), raw).toBeNull();
    }
  }
  // And: a lookalike or an organization’s own page cannot activate the portal shortcut.
  for (const fake of [
    "https://login.okta.com.example.net",
    "http://app.onelogin.com",
    "https://login.okta.com:8080",
    "https://team.okta.com",
    "https://example.com",
  ]) {
    expect(organizationPortal(fake)).toBeNull();
    expect(organizationSignIn(fake, "team.okta.com")).toBeNull();
  }
  expect(organizationSignIn("https://login.okta.com", "team.okta-emea.com")).toBe(
    "https://team.okta-emea.com/",
  );
});
