import { buildPushPayload } from "@block65/webcrypto-web-push";

import {
  configuredPublicOrigin,
  HOSTED_PUBLIC_ORIGIN,
  type PublicOriginEnv,
} from "./public-origin.ts";

export interface PushEnv {
  readonly WEB_PUSH_PUBLIC_KEY?: string;
  readonly WEB_PUSH_PRIVATE_KEY?: string;
  readonly WEB_PUSH_SUBJECT?: string;
}

export interface PushSubscription {
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
}

export type PushFailure =
  "invalid_input" | "crypto" | "network" | "timeout" | "fenced" | "redirect" | "transport";
export type PushOutcome =
  | { readonly outcome: "accepted" | "gone" | "failed"; readonly status: number }
  | { readonly outcome: "failed"; readonly failure: PushFailure };

/** Operator-only aggregate; never contains subscriptions, provider bodies or device identities. */
export interface PushDeliverySummary {
  accepted: number;
  gone: number;
  failed: number;
  httpStatuses: Record<string, number>;
  failures: Partial<Record<PushFailure, number>>;
}

export interface PairingPushPort {
  readonly publicKey: string;
  send(
    subscription: PushSubscription,
    intent: string,
    ttlSeconds: number,
    isCurrent?: () => boolean,
    metadata?: { readonly informational: true },
  ): Promise<PushOutcome>;
}

type PushFetcher = (endpoint: string, init: RequestInit) => Promise<Response>;
const TIMEOUT_MS = 5000;

function exactRecord(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const keys = Reflect.ownKeys(value);
  return (
    keys.length === fields.length &&
    keys.every((key) => typeof key === "string" && fields.includes(key))
  );
}

function decodeKey(value: unknown, length: number): Uint8Array | null {
  if (
    typeof value !== "string" ||
    value.length !== Math.ceil((length * 4) / 3) ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  )
    return null;
  try {
    const raw = atob(
      value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (value.length % 4)) % 4),
    );
    const bytes = Uint8Array.from(raw, (character) => character.charCodeAt(0));
    const canonical = btoa(raw).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    return bytes.length === length && canonical === value ? bytes : null;
  } catch {
    return null;
  }
}

function pushEndpoint(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048 || /[\u0000-\u0020\u007f]/.test(value))
    return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname === "/"
    )
      return null;
    const apple = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+push\.apple\.com$/.test(
      url.hostname,
    );
    const google =
      url.hostname === "fcm.googleapis.com" &&
      ["/fcm/send/", "/wp/"].some(
        (prefix) => url.pathname.startsWith(prefix) && url.pathname.length > prefix.length,
      );
    return apple || google ? url.href : null;
  } catch {
    return null;
  }
}

/** Only subscription capability and encryption keys survive; diagnostics are never returned. */
export function parsePushSubscription(value: unknown): PushSubscription | null {
  try {
    if (!exactRecord(value, ["endpoint", "keys"])) return null;
    const endpoint = pushEndpoint(value.endpoint);
    const keys = value.keys;
    if (!endpoint || !exactRecord(keys, ["p256dh", "auth"])) return null;
    const p256dh = keys.p256dh;
    const auth = keys.auth;
    const point = decodeKey(p256dh, 65);
    if (!point || point[0] !== 4 || !decodeKey(auth, 16)) return null;
    return { endpoint, keys: { p256dh: p256dh as string, auth: auth as string } };
  } catch {
    return null;
  }
}

function subjectUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048 || /[\u0000-\u0020\u007f]/.test(value))
    return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.hostname.includes(".") ||
      url.hostname.startsWith("[") ||
      /^\d+(?:\.\d+){3}$/.test(url.hostname) ||
      url.hostname.endsWith(".localhost")
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Provider acceptance means accepted for delivery, never notification receipt or approval. */
export function createPushPort(
  env: PushEnv & PublicOriginEnv,
  fetcher: PushFetcher = (endpoint, init) => fetch(endpoint, init),
): PairingPushPort | null {
  const publicKey = env.WEB_PUSH_PUBLIC_KEY;
  const privateKey = env.WEB_PUSH_PRIVATE_KEY;
  const publicBytes = decodeKey(publicKey, 65);
  const privateBytes = decodeKey(privateKey, 32);
  // An unset subject names this deployment's own public origin when push services accept it
  // as a contact URL; otherwise, and on the hosted deployment, the project's own site.
  const subject =
    env.WEB_PUSH_SUBJECT !== undefined
      ? subjectUrl(env.WEB_PUSH_SUBJECT)
      : (subjectUrl(configuredPublicOrigin(env)) ?? subjectUrl(HOSTED_PUBLIC_ORIGIN));
  const privateValid = privateBytes !== null && privateBytes.some((byte) => byte !== 0);
  privateBytes?.fill(0);
  if (!publicBytes || publicBytes[0] !== 4 || !privateValid || !subject) return null;
  const vapid = { publicKey: publicKey!, privateKey: privateKey!, subject };

  return {
    publicKey: publicKey!,
    async send(value, intent, ttlSeconds, isCurrent = () => true, metadata) {
      const subscription = parsePushSubscription(value);
      if (
        !subscription ||
        typeof intent !== "string" ||
        !/^[A-Za-z0-9_-]{22}$/.test(intent) ||
        !Number.isSafeInteger(ttlSeconds) ||
        ttlSeconds < 0 ||
        ttlSeconds > 180
      )
        return { outcome: "failed", failure: "invalid_input" };
      const controller = new AbortController();
      let timer!: ReturnType<typeof setTimeout>;
      const deadline = new Promise<PushOutcome>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve({ outcome: "failed", failure: "timeout" });
        }, TIMEOUT_MS);
      });
      const delivery = (async (): Promise<PushOutcome> => {
        let encrypted = false;
        try {
          const payload = await buildPushPayload(
            {
              data: {
                v: 1,
                intent,
                ...(metadata?.informational === true ? { informational: true } : {}),
              },
              options: { ttl: ttlSeconds },
            },
            { ...subscription, expirationTime: null },
            vapid,
          );
          encrypted = true;
          const headers = new Headers(payload.headers);
          // The library defaults a zero TTL to sixty; preserve the caller's bounded TTL.
          headers.set("ttl", String(ttlSeconds));
          if (controller.signal.aborted) return { outcome: "failed", failure: "timeout" };
          if (isCurrent() !== true) return { outcome: "failed", failure: "fenced" };
          const response = await fetcher(subscription.endpoint, {
            method: "POST",
            headers,
            body: new Uint8Array(payload.body),
            // Manual mode is supported by our deployed Worker compatibility date.
            // Return redirects to this boundary so no encrypted request can follow Location.
            redirect: "manual",
            credentials: "omit",
            cache: "no-store",
            signal: controller.signal,
          });
          void response.body?.cancel().catch(() => {});
          if (response.redirected) return { outcome: "failed", failure: "redirect" };
          if (response.status >= 300 && response.status < 400)
            return { outcome: "failed", status: response.status };
          return {
            outcome:
              response.status === 404 || response.status === 410
                ? "gone"
                : response.ok
                  ? "accepted"
                  : "failed",
            status: response.status,
          };
        } catch {
          return {
            outcome: "failed",
            failure: controller.signal.aborted ? "timeout" : encrypted ? "network" : "crypto",
          };
        }
      })();
      try {
        return await Promise.race([delivery, deadline]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
