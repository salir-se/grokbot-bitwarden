import { normalizeHttpsOrigin } from "../origin.ts";
import { CLICKUP_ORIGIN, ownerGetAction } from "../owner-consent.ts";

/** Bitwarden's saved URI match values. Null uses this companion's Base domain default. */
export type BitwardenUriMatch = 0 | 1 | 2 | 3 | 4 | 5 | null;

/** Decrypted owner-only URI and its original match policy; never send it to the agent. */
export interface BitwardenUriRule {
  readonly uri: string;
  readonly match: BitwardenUriMatch;
}

// Separate organizations share these provider domains. Even a Base domain
// policy must not make a login available to the provider portal or siblings.
const oktaDomains = ["okta.com", "okta-emea.com", "okta-gov.com", "okta.mil", "oktapreview.com"];
export function organizationProvider(hostname: string): "Okta" | "OneLogin" | null {
  const matches = (domain: string) => hostname === domain || hostname.endsWith("." + domain);
  if (matches("onelogin.com")) return "OneLogin";
  return oktaDomains.some(matches) ? "Okta" : null;
}

/** The receiver attests only an origin, so path-dependent policies cannot be evaluated safely. */
export function matchesBitwardenUri(targetOrigin: string, rule: BitwardenUriRule): boolean {
  const target = normalizeHttpsOrigin(targetOrigin);
  if (!target.ok || target.origin !== targetOrigin || typeof rule.uri !== "string") return false;
  if (rule.match !== null && rule.match !== 0 && rule.match !== 1) return false;
  if (/^[\/\\]/.test(rule.uri)) return false;

  // Saved web URIs may omit a scheme or use HTTP. This does not relax the HTTPS destination guard.
  const candidate = rule.uri.includes("://") ? rule.uri : `http://${rule.uri}`;
  let saved: URL;
  try {
    saved = new URL(candidate);
  } catch {
    return false;
  }
  if (saved.protocol !== "http:" && saved.protocol !== "https:") return false;

  // Reuse the authority, userinfo, control-character, DNS, IP and localhost guards for saved URIs.
  const validated = normalizeHttpsOrigin(candidate.replace(/^http:/i, "https:"));
  if (!validated.ok) return false;
  if (
    ownerGetAction(target.origin) ||
    target.origin === CLICKUP_ORIGIN ||
    validated.origin === CLICKUP_ORIGIN
  )
    return saved.origin === target.origin;
  if (rule.match === 1 || organizationProvider(target.host))
    return saved.host === new URL(target.origin).host;
  return validated.registrableDomain === target.registrableDomain;
}
