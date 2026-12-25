import { hashBytes, isCanonicalUuid, normalizeHttpsOrigin } from "@salir/gbb-common";

export type RoutineEvent = "fill_ready" | "fill_completed";
export interface RoutineWebhook {
  readonly id: string;
  readonly binding: string;
  send(event: RoutineEvent, operation: string): Promise<boolean>;
}

/** Only an operator may provision the verified destination and its bearer key.
 * A changed destination invalidates existing opt-ins, even if its ID was reused. */
export function createRoutineWebhook(
  secret: string | undefined,
  post: (request: Request) => Promise<Response> = (request) => fetch(request),
): RoutineWebhook | null {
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
    return {
      id,
      binding: hashBytes(new TextEncoder().encode(JSON.stringify([id, url]))),
      async send(event, operation_id) {
        try {
          const response = await post(
            new Request(url, {
              method: "POST",
              redirect: "manual",
              signal: AbortSignal.timeout(3000),
              headers: { authorization: "Bearer " + key, "content-type": "application/json" },
              body: JSON.stringify({ event, operation_id }),
            }),
          );
          await response.body?.cancel();
          return response.status === 200;
        } catch {
          return false;
        }
      },
    };
  } catch {
    return null;
  }
}
