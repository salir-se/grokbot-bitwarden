import { describe, expect, test } from "bun:test";

import {
  extractRegistrableDomain,
  isExactOriginMatch,
  isSameRegistrableDomain,
  normalizeHttpsOrigin,
} from "../src/index.ts";

describe("normalizeHttpsOrigin (SEC-6, E-18, T-SEC-02)", () => {
  test("normalizes valid HTTPS URLs by lowercasing host, removing default port 443, and stripping path/query", () => {
    // Given: a valid HTTPS login URL with mixed-case host, default port 443, path, query, and fragment
    const rawUrl = "https://Accounts.Example.COM:443/login?next=%2Fdashboard#top";

    // When: the URL is normalized to a canonical HTTPS origin
    const result = normalizeHttpsOrigin(rawUrl);

    // Then: it succeeds with a lowercase origin, bare host, and registrable domain
    expect(result).toEqual({
      ok: true,
      origin: "https://accounts.example.com",
      host: "accounts.example.com",
      registrableDomain: "example.com",
    });
  });

  test("preserves non-default HTTPS ports in origin while keeping bare hostname in host", () => {
    // Given: a valid HTTPS URL using a custom port on a multi-part public suffix
    const rawUrl = "https://sso.service.co.uk:8443/auth";

    // When: the URL is normalized
    const result = normalizeHttpsOrigin(rawUrl);

    // Then: the non-default port is preserved in the origin while host and registrable domain remain clean hostnames
    expect(result).toEqual({
      ok: true,
      origin: "https://sso.service.co.uk:8443",
      host: "sso.service.co.uk",
      registrableDomain: "service.co.uk",
    });
  });

  test("rejects non-HTTPS schemes with INSECURE_ORIGIN", () => {
    // Given: a set of URLs using plaintext HTTP or non-web schemes
    const insecureUrls = [
      "http://example.com/login",
      "data:text/html,<form></form>",
      "file:///etc/passwd",
      "about:blank",
      "javascript:alert(1)",
      "ftp://files.example.com",
    ];

    // When: each URL is evaluated by the origin guard
    const results = insecureUrls.map((url) => normalizeHttpsOrigin(url));

    // Then: every non-HTTPS URL is rejected as an insecure origin
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("INSECURE_ORIGIN");
      }
    }
  });

  test("rejects embedded userinfo without leaking credentials in the error message", () => {
    // Given: HTTPS URLs containing embedded username or password credentials in the authority
    const urlsWithUserinfo = [
      "https://alice:SuperSecretPass99@example.com/login",
      "https://alice@example.com/login",
      "https://@example.com/login",
    ];

    // When: each URL is evaluated by the origin guard
    const results = urlsWithUserinfo.map((url) => normalizeHttpsOrigin(url));

    // Then: every URL is rejected as an insecure origin
    // And: no embedded username or password appears in any error message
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
    // Given: HTTPS URLs targeting direct IPv4, integer-encoded IPv4, or IPv6 addresses
    const ipUrls = [
      "https://127.0.0.1/login",
      "https://192.168.1.10:8443/",
      "https://2130706433/",
      "https://[::1]/login",
      "https://[2001:db8::1]:8443/",
    ];

    // When: each URL is evaluated by the origin guard
    const results = ipUrls.map((url) => normalizeHttpsOrigin(url));

    // Then: every IP-literal target is rejected as an insecure origin
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("INSECURE_ORIGIN");
      }
    }
  });

  test("rejects localhost and bare hostnames without a dot with INSECURE_ORIGIN", () => {
    // Given: HTTPS URLs targeting localhost or single-label internal hostnames
    const localUrls = [
      "https://localhost/login",
      "https://app.localhost:8443/login",
      "https://intranet/login",
    ];

    // When: each URL is evaluated by the origin guard
    const results = localUrls.map((url) => normalizeHttpsOrigin(url));

    // Then: every local or bare hostname is rejected as an insecure origin
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("INSECURE_ORIGIN");
      }
    }
  });

  test("rejects malformed URLs, port 0, control characters, trailing-dot FQDNs, and bare public suffixes with INVALID_ARGUMENT", () => {
    // Given: malformed URLs, invalid ports, control/whitespace injections, backslash authorities, and bare public suffixes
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

    // When: each malformed input is evaluated by the origin guard
    const results = malformedUrls.map((url) => normalizeHttpsOrigin(url));

    // Then: every malformed URL is rejected as an invalid argument
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("INVALID_ARGUMENT");
      }
    }
  });
});

describe("extractRegistrableDomain & domain/origin matchers (SEC-6, SEC-7)", () => {
  test("honors private tenants and public suffix wildcard exceptions beyond a handwritten list", () => {
    // Given: independent hosted tenants and public suffix rules with wildcards and exceptions.
    const tenants = ["blogspot.com", "web.app", "uk.com"];

    // When: sibling hosts are compared using the complete private public suffix list.
    // Then: independent tenants cannot share a credential boundary.
    for (const suffix of tenants) {
      expect(extractRegistrableDomain(suffix)).toBeNull();
      expect(isSameRegistrableDomain(`alice.${suffix}`, `bob.${suffix}`)).toBe(false);
      expect(isSameRegistrableDomain(`login.alice.${suffix}`, `alice.${suffix}`)).toBe(true);
    }

    // And: wildcard suffixes stay isolated while their explicit exceptions remain usable.
    expect(extractRegistrableDomain("foo.kawasaki.jp")).toBeNull();
    expect(extractRegistrableDomain("login.foo.kawasaki.jp")).toBe("login.foo.kawasaki.jp");
    expect(extractRegistrableDomain("login.city.kawasaki.jp")).toBe("city.kawasaki.jp");
    expect(isSameRegistrableDomain("alice.foo.kawasaki.jp", "bob.foo.kawasaki.jp")).toBe(false);
    expect(extractRegistrableDomain("www.ck")).toBe("www.ck");
    expect(extractRegistrableDomain("school.sch.uk")).toBeNull();
    expect(extractRegistrableDomain("login.school.sch.uk")).toBe("login.school.sch.uk");
  });

  test("extracts eTLD+1 for standard TLDs, multi-part public suffixes, and Unicode IDNs", () => {
    // Given: hostnames spanning standard TLDs, multi-part public suffixes, and Unicode internationalized domains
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

    // When: the registrable domain is extracted for each hostname
    // Then: each hostname resolves to its expected canonical eTLD+1
    for (const [hostname, expected] of cases) {
      expect(extractRegistrableDomain(hostname)).toBe(expected);
    }

    // And: normalizing a full Unicode IDN URL produces the same punycode registrable domain
    const idnUrl = normalizeHttpsOrigin("https://sub.münchen.de/login");
    expect(idnUrl.ok).toBe(true);
    if (idnUrl.ok) {
      expect(idnUrl.registrableDomain).toBe("xn--mnchen-3ya.de");
    }
  });

  test("isolates multi-tenant shared-hosting public suffixes so sibling tenants never match", () => {
    // Given: common multi-tenant shared-hosting suffixes where each subdomain is an independent tenant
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

    // When: registrable domains and tenant matches are evaluated on each shared suffix
    // Then: bare suffixes are rejected, each tenant owns its own boundary, and sibling tenants never match
    for (const suffix of sharedHosts) {
      expect(extractRegistrableDomain(suffix)).toBeNull();
      expect(extractRegistrableDomain(`attacker.${suffix}`)).toBe(`attacker.${suffix}`);
      expect(isSameRegistrableDomain(`attacker.${suffix}`, `victim.${suffix}`)).toBe(false);
      expect(isSameRegistrableDomain(`sub.tenant.${suffix}`, `tenant.${suffix}`)).toBe(true);
    }
  });

  test("returns null for bare public suffixes, IPs (including hex/numeric), delimiters, localhost, and malformed hostnames", () => {
    // Given: invalid hostnames including bare public suffixes, hex/numeric IPs, URL delimiters, and malformed DNS labels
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

    // When: registrable domain extraction is attempted for each invalid host
    // Then: every invalid host fails closed by returning null
    for (const host of invalidHosts) {
      expect(extractRegistrableDomain(host)).toBeNull();
    }
  });

  test("matches same registrable domain across subdomains and rejects cross-domain hosts", () => {
    // Given: two subdomains of the same registrable domain and a different domain under the same public suffix
    const sameDomainA = "accounts.example.co.uk";
    const sameDomainB = "app.example.co.uk";
    const otherDomain = "evil.co.uk";

    // When: registrable-domain equivalence is checked for hostnames and URLs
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

    // Then: subdomains of the same HTTPS domain match while cross-domain and non-HTTPS targets are rejected
    expect(sameMatch).toBe(true);
    expect(crossMatch).toBe(false);
    expect(urlMatch).toBe(true);
    expect(insecureUrlMatch).toBe(false);
  });

  test("requires exact scheme, host, and port match in isExactOriginMatch", () => {
    // Given: a granted HTTPS login origin
    const base = "https://accounts.example.com/login";

    // When: compared against equivalent and mismatched candidate page URLs
    // Then: only URLs matching the exact scheme, host, and effective port succeed
    expect(isExactOriginMatch(base, "https://ACCOUNTS.EXAMPLE.COM:443/callback")).toBe(true);
    expect(isExactOriginMatch(base, "https://app.example.com/login")).toBe(false);
    expect(isExactOriginMatch(base, "https://accounts.example.com:8443/login")).toBe(false);
    expect(isExactOriginMatch(base, "http://accounts.example.com/login")).toBe(false);
  });
});
