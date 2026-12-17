import { describe, expect, test } from "bun:test";

import { type BitwardenUriRule, matchesBitwardenUri } from "../../src/bitwarden/index.ts";

describe("saved Bitwarden URI policies with an origin-only target", () => {
  test("uses the companion's Base domain default and supports saved web schemes and bare hosts", () => {
    // Given: saved Docker URIs whose scheme, path and subdomain differ from the actual HTTPS target.
    const saved = [
      "https://hub.docker.com/account/signup-with-github",
      "http://hub.docker.com/signup",
      "hub.docker.com/signup",
    ];

    // When: Default or explicit Base domain is evaluated.
    // Then: the same registrable domain qualifies without changing the destination origin.
    for (const uri of saved) {
      for (const match of [null, 0] as const)
        expect(matchesBitwardenUri("https://login.docker.com", { uri, match })).toBe(true);
    }
  });

  test("honors Host including nondefault ports and Never without an exact-origin bypass", () => {
    // Given: an explicit Host policy and an explicit Never policy.
    const host: BitwardenUriRule = { uri: "http://login.docker.com:8443/path", match: 1 };

    // When: the target has a different scheme, hostname or port.
    // Then: only the same hostname and port qualifies; Never always refuses that URI.
    expect(matchesBitwardenUri("https://login.docker.com:8443", host)).toBe(true);
    expect(matchesBitwardenUri("https://hub.docker.com:8443", host)).toBe(false);
    expect(matchesBitwardenUri("https://login.docker.com", host)).toBe(false);
    expect(
      matchesBitwardenUri("https://login.docker.com", {
        uri: "http://login.docker.com:80",
        match: 1,
      }),
    ).toBe(true);
    expect(
      matchesBitwardenUri("https://login.docker.com", {
        uri: "https://login.docker.com",
        match: 5,
      }),
    ).toBe(false);
  });

  test("refuses path-dependent and malformed policies even on the identical origin", () => {
    // Given: only the browser's canonical origin, with no attested current path.
    const modes: unknown[] = [2, 3, 4, -1, 6, "0", [], [0], {}, true, 0.5];

    // When: path-dependent or malformed matching rules are supplied.
    // Then: they cannot fall back to domain or exact-origin matching.
    for (const match of modes)
      expect(
        matchesBitwardenUri("https://docker.com", {
          uri: "https://docker.com",
          match,
        } as BitwardenUriRule),
      ).toBe(false);
  });

  test("refuses phishing hosts, independent tenants, unsafe saved URIs and noncanonical destinations", () => {
    // Given: plausible-looking domain suffixes and malformed saved addresses.
    const saved = [
      "https://docker.com.attacker.com",
      "https://notdocker.com",
      "https://docker.com@attacker.com",
      "https://owner@docker.com",
      "https://docker.com\\attacker.com",
      "https://docker.com.//login",
      "https://docker.com\n",
      "ftp://docker.com",
      "androidapp://docker.com",
      "//docker.com",
      "https://docker.com:0",
      "https://127.0.0.1",
      "https://localhost",
      "",
    ];

    // When: URI rules are evaluated for the verified Docker origin.
    // Then: none of these addresses qualifies or infers a URI from a name.
    for (const uri of saved)
      expect(matchesBitwardenUri("https://docker.com", { uri, match: 0 })).toBe(false);
    expect(
      matchesBitwardenUri("https://alice.blogspot.com", {
        uri: "https://bob.blogspot.com",
        match: 0,
      }),
    ).toBe(false);
    expect(
      matchesBitwardenUri("https://login.xn--mnchen-3ya.de", {
        uri: "https://münchen.de",
        match: null,
      }),
    ).toBe(true);
    for (const target of [
      "http://docker.com",
      "https://docker.com/path",
      "https://DOCKER.com",
      "https://docker.com:443",
    ])
      expect(matchesBitwardenUri(target, { uri: "https://docker.com", match: 0 })).toBe(false);
  });
});

test("organization logins stay on their saved host and port even under Base domain matching", () => {
  // Given: different companies share the provider's registrable domain.
  for (const domain of [
    "okta.com",
    "okta-emea.com",
    "okta-gov.com",
    "okta.mil",
    "oktapreview.com",
    "onelogin.com",
  ]) {
    const origin = "https://team-one." + domain;
    for (const match of [null, 0, 1] as const) {
      const saved = { uri: origin + "/login", match };

      // When: Grok Bot checks the actual organization and other possible destinations.
      expect(matchesBitwardenUri(origin, saved), domain).toBe(true);
      expect(
        matchesBitwardenUri(origin + ":8443", { ...saved, uri: origin + ":8443/signin" }),
      ).toBe(true);

      // Then: another company, provider portal, nested host and changed port never qualify.
      for (const destination of [
        "https://team-two." + domain,
        "https://" + domain,
        "https://app." + domain,
        "https://login." + domain,
        "https://nested.team-one." + domain,
        origin + ":8443",
      ]) {
        expect(matchesBitwardenUri(destination, saved), destination).toBe(false);
        expect(matchesBitwardenUri(origin, { uri: destination, match })).toBe(false);
      }
    }
    expect(matchesBitwardenUri(origin, { uri: origin, match: 5 })).toBe(false);
  }
  // And: similar names do not change unrelated sites' Base domain policy.
  expect(
    matchesBitwardenUri("https://a.notokta.com", { uri: "https://b.notokta.com", match: 0 }),
  ).toBe(true);
});

test("GET login sites require the exact HTTPS origin even under Base domain matching", () => {
  // Given: an owner saved a login for a similar hostname or another port.
  for (const site of ["https://app.terraform.io", "https://login.newrelic.com"]) {
    // When: the login is considered for a reviewed GET destination.
    for (const uri of [
      site.replace(/^https:\/\/\w+\./, "https://other."),
      site + ":8443",
      site.replace("https:", "http:"),
    ]) {
      // Then: only the exact HTTPS login may match.
      expect(matchesBitwardenUri(site, { uri, match: null })).toBe(false);
    }
    expect(matchesBitwardenUri(site, { uri: site + "/login", match: 0 })).toBe(true);
    expect(matchesBitwardenUri(site, { uri: site, match: 5 })).toBe(false);
  }
});

test("ClickUp requires its own HTTPS login even when the page loads assets from a sibling", () => {
  // Given: a Base domain rule that could otherwise include the provider or the CDN.
  const site = "https://app.clickup.com";

  // When: a login is discovered or sealed for the reviewed origin.
  // Then: reject unrelated hosts, insecure schemes and other ports.
  for (const uri of [
    "https://clickup.com",
    "https://app-cdn.clickup.com",
    "http://app.clickup.com",
    site + ":8443",
  ])
    expect(matchesBitwardenUri(site, { uri, match: null })).toBe(false);
  expect(matchesBitwardenUri(site, { uri: site + "/login", match: 0 })).toBe(true);
});

test("the ClickUp assets host cannot reuse a login saved for the application", () => {
  // Given: a Base domain rule for the exact application.
  const login = { uri: "https://app.clickup.com/login", match: null };
  // When: another host or port requests this application login.
  // Then: domain similarity alone cannot transfer the approval to the asset host.
  for (const target of ["https://app-cdn.clickup.com", "https://app.clickup.com:8443"])
    expect(matchesBitwardenUri(target, login)).toBe(false);
});
