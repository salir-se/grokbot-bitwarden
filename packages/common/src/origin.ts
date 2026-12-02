/**
 * Strict HTTPS origin normalization and eTLD+1 registrable-domain matching (SEC-6, SEC-7, E-18).
 * Enforces HTTPS-only origins, rejects IP literals, localhost, embedded userinfo, and malformed URLs.
 */

export interface OriginNormalizationSuccess {
  readonly ok: true;
  readonly origin: string;
  readonly host: string;
  readonly registrableDomain: string;
}

export interface OriginNormalizationFailure {
  readonly ok: false;
  readonly code: "INSECURE_ORIGIN" | "INVALID_ARGUMENT";
  readonly message: string;
}

export type OriginNormalizationResult = OriginNormalizationSuccess | OriginNormalizationFailure;

const MULTI_PART_PUBLIC_SUFFIXES = new Set<string>([
  "co.uk",
  "org.uk",
  "gov.uk",
  "ac.uk",
  "me.uk",
  "net.uk",
  "ltd.uk",
  "plc.uk",
  "sch.uk",
  "com.au",
  "net.au",
  "org.au",
  "edu.au",
  "gov.au",
  "asn.au",
  "id.au",
  "co.jp",
  "ne.jp",
  "or.jp",
  "go.jp",
  "ac.jp",
  "ed.jp",
  "gr.jp",
  "lg.jp",
  "com.br",
  "net.br",
  "org.br",
  "gov.br",
  "edu.br",
  "co.nz",
  "net.nz",
  "org.nz",
  "govt.nz",
  "co.in",
  "net.in",
  "org.in",
  "gov.in",
  "ac.in",
  "co.kr",
  "or.kr",
  "go.kr",
  "co.za",
  "org.za",
  "gov.za",
  "com.cn",
  "net.cn",
  "org.cn",
  "gov.cn",
  "com.mx",
  "org.mx",
  "gob.mx",
  "com.sg",
  "org.sg",
  "gov.sg",
  "com.hk",
  "org.hk",
  "gov.hk",
  "com.tw",
  "org.tw",
  "gov.tw",
  "com.ar",
  "org.ar",
  "gob.ar",
  "co.il",
  "org.il",
  "gov.il",
  "com.tr",
  "org.tr",
  "gov.tr",
  "co.id",
  "or.id",
  "go.id",
  "com.my",
  "org.my",
  "gov.my",
  "com.ph",
  "org.ph",
  "gov.ph",
  "co.th",
  "or.th",
  "go.th",
  "com.vn",
  "org.vn",
  "gov.vn",
  "com.ua",
  "org.ua",
  "gov.ua",
  "com.pl",
  "org.pl",
  "gov.pl",
  // Common multi-tenant shared-hosting public suffixes (PSL private section)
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
]);

const CONTROL_OR_WHITESPACE_RE = /[\u0000-\u0020\u007F]/;
const HOST_DELIMITER_RE = /[/?#@:\\]/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const NUMERIC_ONLY_RE = /^\d+$/;

function extractAuthoritySlice(rawUrl: string): string {
  const afterScheme = rawUrl.slice("https://".length);
  const authorityEnd = afterScheme.search(/[/?#]/);
  return authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd);
}

function isIpLiteral(hostname: string): boolean {
  return hostname.startsWith("[") || hostname.includes(":") || IPV4_RE.test(hostname);
}

function isLocalOrBareHost(hostname: string): boolean {
  return hostname === "localhost" || hostname.endsWith(".localhost") || !hostname.includes(".");
}

export function extractRegistrableDomain(hostname: string): string | null {
  const normalized = hostname.trim().toLowerCase();

  if (
    normalized.length === 0 ||
    normalized.length > 253 ||
    CONTROL_OR_WHITESPACE_RE.test(normalized) ||
    HOST_DELIMITER_RE.test(normalized) ||
    normalized.startsWith(".") ||
    normalized.endsWith(".") ||
    normalized.includes("..")
  ) {
    return null;
  }

  let canonical: string;
  try {
    canonical = new URL(`https://${normalized}`).hostname.toLowerCase();
  } catch {
    return null;
  }

  if (
    canonical.length === 0 ||
    canonical.length > 253 ||
    isIpLiteral(canonical) ||
    isLocalOrBareHost(canonical)
  ) {
    return null;
  }

  const labels = canonical.split(".");
  if (labels.length < 2) {
    return null;
  }

  for (const label of labels) {
    if (!DNS_LABEL_RE.test(label)) {
      return null;
    }
  }

  const tld = labels[labels.length - 1];
  if (tld === undefined || NUMERIC_ONLY_RE.test(tld)) {
    return null;
  }

  if (labels.length >= 3) {
    const lastThree = labels.slice(-3).join(".");
    if (MULTI_PART_PUBLIC_SUFFIXES.has(lastThree)) {
      if (labels.length < 4) {
        return null;
      }

      return labels.slice(-4).join(".");
    }
  }

  const lastTwo = `${labels[labels.length - 2] ?? ""}.${tld}`;
  if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo)) {
    if (labels.length < 3) {
      return null;
    }

    return labels.slice(-3).join(".");
  }

  return lastTwo;
}

export function normalizeHttpsOrigin(rawUrl: string): OriginNormalizationResult {
  if (rawUrl.length === 0 || CONTROL_OR_WHITESPACE_RE.test(rawUrl)) {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "URL must be a non-empty string without control characters or whitespace",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "URL is malformed or has an invalid port",
    };
  }

  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      code: "INSECURE_ORIGIN",
      message: "Only https:// origins are allowed",
    };
  }

  if (!rawUrl.toLowerCase().startsWith("https://")) {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "URL must start with https://",
    };
  }

  const authority = extractAuthoritySlice(rawUrl);
  if (authority.includes("\\")) {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "URL authority must not contain backslashes",
    };
  }

  if (parsed.username !== "" || parsed.password !== "" || authority.includes("@")) {
    return {
      ok: false,
      code: "INSECURE_ORIGIN",
      message: "URLs with embedded userinfo are not allowed",
    };
  }

  if (parsed.port === "0") {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "Port 0 is not allowed",
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname.length === 0) {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "URL must include a hostname",
    };
  }

  if (isIpLiteral(hostname)) {
    return {
      ok: false,
      code: "INSECURE_ORIGIN",
      message: "IP-literal hosts are not allowed",
    };
  }

  if (isLocalOrBareHost(hostname)) {
    return {
      ok: false,
      code: "INSECURE_ORIGIN",
      message: "Localhost and bare single-label hostnames are not allowed",
    };
  }

  const registrableDomain = extractRegistrableDomain(hostname);
  if (registrableDomain === null) {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "Hostname is not a valid registrable domain",
    };
  }

  return {
    ok: true,
    origin: parsed.origin,
    host: hostname,
    registrableDomain,
  };
}

function resolveRegistrableDomain(hostOrUrl: string): string | null {
  const trimmed = hostOrUrl.trim();
  if (trimmed.includes("://")) {
    const normalized = normalizeHttpsOrigin(trimmed);
    return normalized.ok ? normalized.registrableDomain : null;
  }

  return extractRegistrableDomain(trimmed);
}

export function isSameRegistrableDomain(hostA: string, hostB: string): boolean {
  const domainA = resolveRegistrableDomain(hostA);
  const domainB = resolveRegistrableDomain(hostB);

  return domainA !== null && domainB !== null && domainA === domainB;
}

export function isExactOriginMatch(urlA: string, urlB: string): boolean {
  const originA = normalizeHttpsOrigin(urlA);
  const originB = normalizeHttpsOrigin(urlB);

  return originA.ok && originB.ok && originA.origin === originB.origin;
}
