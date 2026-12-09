import type { RelayEnv } from "../../src/durable-objects.ts";
// Local test entry only: synthetic CF metadata is injected HERE, never in the deployed Worker.
import relay from "../../src/worker.ts";
export {
  ConnectionGatewayDurableObject,
  PeerRelayDurableObject,
  PresenceBindingDurableObject,
} from "../../src/worker.ts";

export default {
  async fetch(incoming: Request, env: RelayEnv): Promise<Response> {
    const path = new URL(incoming.url).pathname;
    const configured = {
      ...env,
      APP_ENV: "local",
      PRESENCE_AUDIENCE: "https://relay.example.test",
      PRESENCE_CONTROLLERS: JSON.stringify({
        controllerA: {
          // RFC8032 test vector public key, not operator credentials.
          public_key: "11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=",
          cert_sha256: "a".repeat(64),
          users: ["tenantA:owner", "tenantB:owner"],
        },
        controllerB: {
          public_key: "11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=",
          cert_sha256: "a".repeat(64),
          users: ["tenantA:owner"],
        },
      }),
    };
    if (path === "/fixture/control") {
      const request = new Request("https://relay.example.test/control/presence", {
        method: "POST",
        headers: incoming.headers,
        body: await incoming.text(),
      });
      Object.defineProperty(request, "cf", {
        value: {
          tlsClientAuth: {
            certPresented: "1",
            certVerified: "SUCCESS",
            certRevoked: "0",
            certFingerprintSHA256: "a".repeat(64),
          },
        },
      });
      return relay.fetch(request, configured);
    }
    if (path === "/fixture/sql") {
      const statements = (await incoming.json()) as Array<{ source: string; params?: unknown[] }>;
      return Response.json(
        await env.DB!.batch(
          statements.map((s) => env.DB!.prepare(s.source).bind(...(s.params ?? []))),
        ),
      );
    }
    if (path === "/fixture/cron") {
      await relay.scheduled({ scheduledTime: Date.now() }, configured);
      return Response.json(await env.STATUS_KV!.get("retention:last-run", "json"));
    }
    return relay.fetch(incoming, configured);
  },
};
