import { createD1Repository } from "@salir/gbb-common/repository/d1";
import { drizzle } from "drizzle-orm/d1";

import type { RelayEnv } from "../durable-objects.ts";

export const RETENTION_STATUS_KEY = "retention:last-run";
/** Bounded D1 batches drain eligible metadata; KV records health, never peer authorization. */
export async function runRetention(env: RelayEnv, scheduledTime: number): Promise<void> {
  try {
    if (!env.DB || !env.STATUS_KV || !Number.isFinite(scheduledTime)) throw new Error();
    const at = new Date(scheduledTime).toISOString();
    const repository = createD1Repository(drizzle(env.DB));
    const counts = { audit: 0, grants: 0, connections: 0 };
    let batch: typeof counts;
    do {
      batch = await repository.purgeRetained(at, 50);
      counts.audit += batch.audit;
      counts.grants += batch.grants;
      counts.connections += batch.connections;
    } while (Object.values(batch).some((count) => count === 50));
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
