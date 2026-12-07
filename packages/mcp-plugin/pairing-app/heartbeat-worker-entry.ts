import { runHeartbeatWorker } from "./heartbeat.ts";

runHeartbeatWorker(globalThis as unknown as Parameters<typeof runHeartbeatWorker>[0]);
