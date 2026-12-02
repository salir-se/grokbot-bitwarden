import { createD1Repository } from "@salir/gbb-common/repository/d1";
import { drizzle } from "drizzle-orm/d1";

import type { RelayEnv } from "../durable-objects.ts";

export const RETENTION_STATUS_KEY = "retention:last-run";
/** One native D1 batch per tick; KV records job health, never peer authorization or 45-second presence. */
export async function runRetention(env: RelayEnv, scheduledTime: number): Promise<void> {
  try {
    if (!env.DB || !env.STATUS_KV || !Number.isFinite(scheduledTime)) throw new Error();
    const at = new Date(scheduledTime).toISOString();
    const counts = await createD1Repository(drizzle(env.DB)).purgeRetained(at, 50);
    await env.STATUS_KV.put(RETENTION_STATUS_KEY, JSON.stringify({ at, counts }), {
      expirationTtl: 172_800,
    });
    console.info(JSON.stringify({ event: "relay_retention_completed", ...counts }));
  } catch {
    await env.STATUS_KV?.delete(RETENTION_STATUS_KEY).catch(() => {});
    console.error(JSON.stringify({ event: "relay_retention_failed" }));
    throw new Error("RETENTION_FAILED");
  }
}
