import { buildHealthResponse } from "./core/health.ts";
import { controlPresence } from "./core/presence-control.ts";
import { runRetention } from "./core/retention.ts";
import type { RelayEnv } from "./durable-objects.ts";
export { ConnectionGatewayDurableObject, PeerRelayDurableObject } from "./durable-objects.ts";
export { PresenceBindingDurableObject } from "./presence-binding.ts";

export default {
  async scheduled(event: { scheduledTime: number }, env: RelayEnv): Promise<void> {
    await runRetention(env, event.scheduledTime);
  },
  async fetch(request: Request, env?: RelayEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET")
      return Response.json(buildHealthResponse());
    if (url.pathname === "/control/presence") return controlPresence(request, env);
    if (url.pathname !== "/ws" && url.pathname !== "/") return new Response(null, { status: 404 });
    if (request.method !== "GET") return new Response(null, { status: 405 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
      return new Response(null, { status: 426 });
    // Native production activation still needs the external security/platform gates; local relay tests are independent.
    if (!env || env.APP_ENV !== "local") return new Response(null, { status: 503 });
    const candidateIp = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const ip = candidateIp.length <= 45 ? candidateIp : "unknown";
    const digest = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip)),
    );
    const ipKey = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const id = env.CONNECTION_GATEWAY_DO.newUniqueId();
    return await env.CONNECTION_GATEWAY_DO.get(id).fetch(
      new Request("https://relay.internal/connect", {
        headers: { Upgrade: "websocket", "x-relay-ip-key": ipKey },
      }),
    );
  },
};
