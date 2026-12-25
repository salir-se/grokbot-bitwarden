import { hashBytes, isCanonicalUuid, normalizeHttpsOrigin } from "@salir/gbb-common";

export type RoutineEvent = "fill_ready" | "fill_completed";
export interface RoutineWebhook {
  readonly id: string;
  readonly binding: string;
  send(event: RoutineEvent, operation: string): Promise<boolean>;
}

/** A private setup can only POST to a routine route on an approved provider host.
 * No general-purpose authenticated URL forwarding, redirects or query parameters. */
export function ownerRoutine(
  config: { id: string; url: string; key: string },
  post?: (request: Request) => Promise<Response>,
) {
  if (
    !/^https:\/\/(?:api\.grok\.com|webhooks\.grok\.com|grok\.com|api\.x\.ai)\/(?:[A-Za-z0-9_-]+\/)*webhooks?\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(
      config.url,
    )
  )
    return null;
  const { id, url, key } = config;
  return createRoutineWebhook(JSON.stringify({ id, url, key }), post);
}

/** Operator configuration is also supported.
 * A changed destination invalidates existing opt-ins, even if its ID was reused. */
export function createRoutineWebhook(
  secret: string | undefined,
  post: (request: Request) => Promise<Response> = (request) => fetch(request),
): (RoutineWebhook & { verify(): Promise<boolean> }) | null {
  if (!secret) return null;
  try {
    const { id, url, key } = JSON.parse(secret);
    if (
      !isCanonicalUuid(id) ||
      typeof url !== "string" ||
      url.length > 2048 ||
      typeof key !== "string" ||
      !/^[A-Za-z0-9._~+\/-]{16,2048}={0,2}$/.test(key)
    )
      return null;
    const endpoint = new URL(url);
    if (
      !normalizeHttpsOrigin(endpoint.origin).ok ||
      endpoint.username ||
      endpoint.password ||
      endpoint.port ||
      endpoint.hash ||
      endpoint.href !== url ||
      endpoint.pathname === "/"
    )
      return null;
    async function deliver(body: object) {
      try {
        const response = await post(
          new Request(url, {
            method: "POST",
            redirect: "manual",
            signal: AbortSignal.timeout(3000),
            headers: { authorization: "Bearer " + key, "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
        );
        await response.body?.cancel();
        return response.status === 200;
      } catch {
        return false;
      }
    }
    return {
      id,
      binding: hashBytes(new TextEncoder().encode(JSON.stringify([id, url]))),
      verify: () => deliver({ event: "verification" }),
      send: (event, operation_id) => deliver({ event, operation_id }),
    };
  } catch {
    return null;
  }
}
