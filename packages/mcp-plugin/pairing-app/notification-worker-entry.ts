import { wireNotificationWorker } from "./notification-worker.ts";

wireNotificationWorker(globalThis as unknown as Parameters<typeof wireNotificationWorker>[0]);
