import { normalizeConfiguredResourceOrigin } from "./auth.ts";

/** The public origin of the hosted deployment operated by this project. */
export const HOSTED_PUBLIC_ORIGIN = "https://gbb.salir.one";

/** The optional Worker variable that names a deployment's public access-page origin. */
export interface PublicOriginEnv {
  readonly PUBLIC_ORIGIN?: string;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The configured origin; `undefined` when unset or blank, `null` when set but invalid. */
export function configuredPublicOrigin(
  env: PublicOriginEnv | undefined,
): string | null | undefined {
  const raw = env?.PUBLIC_ORIGIN;
  return raw === undefined || raw.trim() === ""
    ? undefined
    : normalizeConfiguredResourceOrigin(raw);
}

/**
 * The origin pairing links, QR codes and page redirects name, and the only origin the access
 * page's same-origin checks accept.
 *
 * A configured `PUBLIC_ORIGIN` wins. It must be a bare https origin (plain http only on a
 * loopback host, for local development) with no user info, path, query or fragment; anything
 * else returns `null`, so the caller refuses instead of handing out a link to a wrong host.
 *
 * Unset, the origin is the host the request arrived at. On Cloudflare that is the route or
 * workers.dev host the request was delivered to, which only reaches this Worker, so a client
 * cannot point links at a host the deployment does not serve. A public host is always named
 * over https, because Cloudflare and tunnels terminate TLS before a plain-http hop to the
 * Worker; only loopback keeps plain http.
 */
export function resolvePublicOrigin(
  env: PublicOriginEnv | undefined,
  requestUrl: string,
): string | null {
  const configured = configuredPublicOrigin(env);
  if (configured !== undefined) return configured;

  const url = new URL(requestUrl);
  if (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname)) return url.origin;
  return `https://${url.host}`;
}
