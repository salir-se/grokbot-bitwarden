import { describe, expect, test } from "bun:test";

import {
  extractRegistrableDomain,
  isExactOriginMatch,
  isSameRegistrableDomain,
  normalizeHttpsOrigin,
} from "../src/index.ts";

describe("normalizeHttpsOrigin (SEC-6, E-18, T-SEC-02)", () => {
  test("normalizes valid HTTPS URLs by lowercasing host, removing default port 443, and stripping path/query", () => {
    // Given
    const rawUrl = "https://Accounts.Example.COM:443/login?next=%2Fdashboard#top";

    // When
    const result = normalizeHttpsOrigin(rawUrl);

    // Then
    expect(result).toEqual({
      ok: true,
      origin: "https://accounts.example.com",
      host: "accounts.example.com",
      registrableDomain: "example.com",
    });
  });

  test("preserves non-default HTTPS ports in origin while keeping bare hostname in host", () => {
    // Given
    const rawUrl = "https://sso.service.co.uk:8443/auth";

    // When
    const result = normalizeHttpsOrigin(rawUrl);

    // Then
    expect(result).toEqual({
      ok: true,
      origin: "https://sso.service.co.uk:8443",
      host: "sso.service.co.uk",
      registrableDomain: "service.co.uk",
    });
  });

  test("rejects non-HTTPS schemes with INSECURE_ORIGIN", () => {
    // Given
    const insecureUrls = [
      "http://example.com/login",
      "data:text/html,<form></form>",
      "file:///etc/passwd",
      "about:blank",
      "javascript:alert(1)",
      "ftp://files.example.com",
    ];

    // When
    const results = insecureUrls.map((url) => normalizeHttpsOrigin(url));

    // Then
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("INSECURE_ORIGIN");
      }
    }
  });

  test("rejects embedded userinfo without leaking credentials in the error message", () => {
    // Given
    const urlsWithUserinfo = [
      "https://alice:SuperSecretPass99@example.com/login",
      "https://alice@example.com/login",
      "https://@example.com/login",
    ];

    // When
    const results = urlsWithUserinfo.map((url) => normalizeHttpsOrigin(url));

    // Then
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("INSECURE_ORIGIN");
        expect(result.message).not.toContain("alice");
        expect(result.message).not.toContain("SuperSecretPass99");
      }
    }
  });

  test("rejects IPv4 literals, numeric IPv4 aliases, and IPv6 literals with INSECURE_ORIGIN", () => {
    // Given
    const ipUrls = [
      "https://127.0.0.1/login",
      "https://192.168.1.10:8443/",
      "https://2130706433/",
      "https://[::1]/login",
      "https://[2001:db8::1]:8443/",
    ];

    // When
    const results = ipUrls.map((url) => normalizeHttpsOrigin(url));

    // Then
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("INSECURE_ORIGIN");
      }
    }
  });

  test("rejects localhost and bare hostnames without a dot with INSECURE_ORIGIN", () => {
    // Given
    const localUrls = [
      "https://localhost/login",
      "https://app.localhost:8443/login",
      "https://intranet/login",
    ];

    // When
    const results = localUrls.map((url) => normalizeHttpsOrigin(url));

    // Then
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("INSECURE_ORIGIN");
      }
    }
  });

  test("rejects malformed URLs, port 0, control characters, trailing-dot FQDNs, and bare public suffixes with INVALID_ARGUMENT", () => {
    // Given
    const malformedUrls = [
      "",
      "   ",
      "not-a-url",
      "https://example.com:99999/login",
      "https://example.com:abc/login",
      "https://example.com:0/login",
      "https://example.com.\u0000/login",
      "https://example.com./login",
      "https://co.uk/login",
      "https://example.com/login\nSet-Cookie: a=b",
      "https:example.com",
      "https:@example.com",
      "https:\\example.com",
      "https://example.com\\evil.com",
      "\nhttps://example.com\n",
      " https://example.com ",
    ];

    // When
    const results = malformedUrls.map((url) => normalizeHttpsOrigin(url));

    // Then
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("INVALID_ARGUMENT");
      }
    }
  });
});

describe("extractRegistrableDomain & domain/origin matchers (SEC-6, SEC-7)", () => {
  test("extracts eTLD+1 for standard TLDs, multi-part public suffixes, and Unicode IDNs", () => {
    // Given
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["example.com", "example.com"],
      ["accounts.example.com", "example.com"],
      ["a.b.c.example.org", "example.org"],
      ["login.service.co.uk", "service.co.uk"],
      ["portal.bank.com.au", "bank.com.au"],
      ["auth.charity.org.uk", "charity.org.uk"],
      ["sso.corp.co.jp", "corp.co.jp"],
      ["id.agency.gov.uk", "agency.gov.uk"],
      ["mail.uni.ac.uk", "uni.ac.uk"],
      ["app.shop.com.br", "shop.com.br"],
      ["münchen.de", "xn--mnchen-3ya.de"],
      ["sub.münchen.de", "xn--mnchen-3ya.de"],
    ];

    // When & Then
    for (const [hostname, expected] of cases) {
      expect(extractRegistrableDomain(hostname)).toBe(expected);
    }

    const idnUrl = normalizeHttpsOrigin("https://sub.münchen.de/login");
    expect(idnUrl.ok).toBe(true);
    if (idnUrl.ok) {
      expect(idnUrl.registrableDomain).toBe("xn--mnchen-3ya.de");
    }
  });

  test("isolates multi-tenant shared-hosting public suffixes so sibling tenants never match", () => {
    // Given
    const sharedHosts = [
      "github.io",
      "gitlab.io",
      "pages.dev",
      "workers.dev",
      "vercel.app",
      "netlify.app",
      "herokuapp.com",
      "appspot.com",
      "azurewebsites.net",
      "fly.dev",
      "onrender.com",
      "s3.amazonaws.com",
    ];

    // When & Then
    for (const suffix of sharedHosts) {
      expect(extractRegistrableDomain(suffix)).toBeNull();
      expect(extractRegistrableDomain(`attacker.${suffix}`)).toBe(`attacker.${suffix}`);
      expect(isSameRegistrableDomain(`attacker.${suffix}`, `victim.${suffix}`)).toBe(false);
      expect(isSameRegistrableDomain(`sub.tenant.${suffix}`, `tenant.${suffix}`)).toBe(true);
    }
  });

  test("returns null for bare public suffixes, IPs (including hex/numeric), delimiters, localhost, and malformed hostnames", () => {
    // Given
    const invalidHosts = [
      "",
      "localhost",
      "sub.localhost",
      "127.0.0.1",
      "0x7f.0x0.0x0.0x1",
      "2130706433",
      "[::1]",
      "co.uk",
      "com.au",
      ".example.com",
      "example.com.",
      "bad..example.com",
      "-bad.example.com",
      "bad-.example.com",
      "host_with_underscore.com",
      "example.123",
      "example.com/path",
      "user@example.com",
      "example.com:443",
      "example.com\\evil",
      `${"a".repeat(64)}.com`,
    ];

    // When & Then
    for (const host of invalidHosts) {
      expect(extractRegistrableDomain(host)).toBeNull();
    }
  });

  test("matches same registrable domain across subdomains and rejects cross-domain hosts", () => {
    // Given
    const sameDomainA = "accounts.example.co.uk";
    const sameDomainB = "app.example.co.uk";
    const otherDomain = "evil.co.uk";

    // When
    const sameMatch = isSameRegistrableDomain(sameDomainA, sameDomainB);
    const crossMatch = isSameRegistrableDomain(sameDomainA, otherDomain);
    const urlMatch = isSameRegistrableDomain(
      "https://accounts.example.com/login",
      "https://example.com/",
    );
    const insecureUrlMatch = isSameRegistrableDomain(
      "http://accounts.example.com",
      "https://example.com",
    );

    // Then
    expect(sameMatch).toBe(true);
    expect(crossMatch).toBe(false);
    expect(urlMatch).toBe(true);
    expect(insecureUrlMatch).toBe(false);
  });

  test("requires exact scheme, host, and port match in isExactOriginMatch", () => {
    // Given
    const base = "https://accounts.example.com/login";

    // When & Then
    expect(isExactOriginMatch(base, "https://ACCOUNTS.EXAMPLE.COM:443/callback")).toBe(true);
    expect(isExactOriginMatch(base, "https://app.example.com/login")).toBe(false);
    expect(isExactOriginMatch(base, "https://accounts.example.com:8443/login")).toBe(false);
    expect(isExactOriginMatch(base, "http://accounts.example.com/login")).toBe(false);
  });
});
