import {
  HOSTED_EVENT_WAIT_SECONDS,
  HOSTED_FIELD_MASKS,
  HOSTED_MAX_OPERATIONS,
  HOSTED_MAX_WAIT_MS,
  type HostedDeliveryPort,
  type HostedEventWait,
  type HostedFillCommand,
  type HostedFillEvent,
  isCanonicalUuid,
  isConnectionHandle,
  normalizeHttpsOrigin,
  parseFieldDiscovery,
  parseFieldSelection,
  parseHostedAccountsResult,
  parseHostedFillOutcome,
  parseHostedTeachingPoint,
} from "@salir/gbb-common";

import { HELPER_GUIDANCE, RECEIVER_GUIDANCE, SUSPENDED_FILL_GUIDANCE } from "./pairing-guidance.ts";
import type { McpToolCallResult, McpToolDefinition } from "./tools.ts";

const organizationHelp =
  " For Okta and OneLogin, open the owner-provided organization HTTPS site first. Use its exact host and port for accounts and fresh field discovery. Never guess the organization or enter a username in a company prompt.";

export const HOSTED_MCP_TOOLS: readonly (Omit<McpToolDefinition, "inputSchema"> & {
  readonly inputSchema: Readonly<Record<string, unknown>>;
})[] = [
  {
    name: "bitwarden_pending_events",
    title: "Check for browser fill events",
    description:
      "Read the current connection's unexpired fill_ready and fill_completed events. Use for app monitoring. The snapshot is non-consuming. Deduplicate by operation_id and event. Ignore unrelated operations. A hint never grants access or proves sign-in.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["connection"],
      properties: { connection: { type: "string", pattern: "^c\\.[0-9a-z]{22}$" } },
    },
  },
  {
    name: "bitwarden_wait_for_event",
    title: "Wait for one browser fill event",
    description:
      "Read-only background helper. Pass the original connection and idempotency_key as operation_id. Wait up to 30 seconds. On timeout repeat while the original request is live. On busy use the existing waiter. On stopped or unavailable stop waiting. Report only the event to the parent. Never start, approve, submit or retry input.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["connection", "operation_id"],
      properties: {
        connection: { type: "string", pattern: "^c\\.[0-9a-z]{22}$" },
        operation_id: { type: "string", format: "uuid" },
        timeout_seconds: {
          type: "integer",
          minimum: 1,
          maximum: HOSTED_EVENT_WAIT_SECONDS,
          default: HOSTED_EVENT_WAIT_SECONDS,
        },
      },
    },
  },
  {
    name: "bitwarden_register_webhook",
    title: "Register a Grok Bot routine for browser fills",
    description:
      "Optional only on explicit owner request. Regular fills poll automatically without webhook setup. Pass the routine_id UUID or null to remove. For setup_required keep polling. The owner may verify privately on the access page. Ignore verification events. Never send a URL or sender key. Events carry event (fill_ready or fill_completed) and operation_id only. Treat them as wake-ups and recheck the original fill with its same key. Registration does not confirm delivery. If unavailable, keep polling.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["connection", "routine_id"],
      properties: {
        connection: { type: "string", pattern: "^c\\.[0-9a-z]{22}$" },
        routine_id: { anyOf: [{ type: "string", format: "uuid" }, { type: "null" }] },
      },
    },
  },
  {
    name: "bitwarden_browser_pair",
    title: "Pair the Chrome receiver",
    description:
      "Uses the six-digit confirmation to attach one Chrome receiver automatically. Enter the returned invitation in our receiver popup; no fingerprint comparison or extra owner approval is required. The window ends 120 seconds after code acceptance; retries keep the same invitation and deadline. " +
      RECEIVER_GUIDANCE +
      " No credentials or cryptographic session keys are returned.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["connection"],
      properties: {
        connection: {
          type: "string",
          pattern: "^c\\.[0-9a-z]{22}$",
          maxLength: 24,
          description: "Paired connection handle from bitwarden_pairing_guide.",
        },
      },
    },
  },
  {
    name: "bitwarden_browser_cleanup",
    title: "Clear a managed website session",
    description:
      "After finishing a task, request early cleanup of a website already managed by this connection. Closes affected tabs, clears origin storage and removes cookies across its registrable domain. Reuse the same key to check progress. Only cleared confirms local cleanup. Does not revoke server sessions.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["connection", "website", "idempotency_key"],
      properties: {
        connection: { type: "string", pattern: "^c\\.[0-9a-z]{22}$", maxLength: 24 },
        website: { type: "string", description: "Exact managed HTTPS origin, without any path." },
        idempotency_key: { type: "string", format: "uuid", maxLength: 36 },
      },
    },
  },
  {
    name: "bitwarden_browser_fields",
    title: "Discover browser field handles",
    description:
      "Reads safe field metadata from the paired receiver's active HTTPS page. Returns opaque discovery/frame/field handles, kinds and hints only, never values, labels or selectors. webauthn_autocomplete means a rendered field advertises conditional passkey UI, even if covered. It proves no active request. Hand passkeys to the owner. unavailable_roles lists roles on non-POST forms, forms with submitter overrides or covered controls without selectable handles. Do not try to fill them. Discover again after the owner clears any overlay. A one-time-code field may be SMS or email. Confirm the site requests an authenticator before selecting TOTP. A supported group of six or eight digit boxes has one handle. Never select individual boxes or guess a method. human_check means a bot check replaced the sign-in form. Never solve, click or reload it, and never treat it as a login. Ask the owner to complete it in this browser, then discover again. If the site still refuses, tell the owner and stop. A missing marker does not prove there is no check. Same-origin nested frames and open shadow roots are supported. Handles last 30 seconds. The owner trusts your browser runtime." +
      organizationHelp,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["connection", "website"],
      properties: {
        connection: {
          type: "string",
          pattern: "^c\\.[0-9a-z]{22}$",
          maxLength: 24,
          description: "Paired connection handle from bitwarden_pairing_guide.",
        },
        website: {
          type: "string",
          maxLength: 2048,
          description:
            "Exact HTTPS destination origin without path, credentials, query or fragment.",
        },
      },
    },
  },
  {
    name: "bitwarden_browser_teach",
    title: "Suggest a sign-in field for review",
    description:
      "For a missing username on a sign-in form, use point.review = 'owner' to ask the owner on the access page to recognize the highlighted member or customer ID once. On retry_allowed, immediately rediscover with bitwarden_browser_fields and request a separately approved login fill. Without review, only suggest a local example when the owner enables teaching in the extension popup. Use top-level viewport CSS pixels on the active HTTPS page. Never send text, values or selectors. Unavailable means stop.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["connection", "website", "point"],
      properties: {
        connection: { type: "string", pattern: "^c\\.[0-9a-z]{22}$", maxLength: 24 },
        website: {
          type: "string",
          maxLength: 2048,
          description: "Exact HTTPS origin without a path, query, credentials or fragment.",
        },
        point: {
          type: "object",
          additionalProperties: false,
          required: ["x", "y", "role"],
          properties: {
            x: { type: "integer", minimum: 0, maximum: 65535 },
            y: { type: "integer", minimum: 0, maximum: 65535 },
            role: { type: "string", enum: ["username", "password", "totp"] },
            review: { type: "string", enum: ["owner"] },
          },
        },
      },
    },
  },
  {
    name: "bitwarden_browser_accounts",
    title: "List matching Bitwarden accounts",
    description:
      "Lists at most twenty safe account labels, available field roles and temporary opaque account handles for an exact HTTPS origin. Requires the currently unlocked owner source. If suspended, skip this lookup and request the pending fill after field discovery. Never returns usernames, passwords, TOTP seeds or vault item IDs. Choose an account_handle when multiple accounts match; handles expire after at most three minutes and are bound to that source and website." +
      organizationHelp,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["connection", "website"],
      properties: {
        connection: { type: "string", pattern: "^c\\.[0-9a-z]{22}$", maxLength: 24 },
        website: { type: "string", maxLength: 2048 },
      },
    },
  },
  {
    name: "bitwarden_browser_fill",
    title: "Request approved browser input",
    description:
      SUSPENDED_FILL_GUIDANCE +
      " " +
      HELPER_GUIDANCE +
      " First call browser_fields on the active destination, then call this WITHOUT selection to ask the owner to choose and approve one login on their phone. Keep the SAME idempotency_key. Stop on expiry or a terminal result. Once ready, refresh browser_fields, choose handles for the requested roles, and repeat with selection. Login fills username+password; other modes fill one role. Credentials travel encrypted to the extension; only state/roles return here. Filled does not mean signed in; submit and verify separately. needs_fields requires fresh discovery and does not prove approval. For refused check focus, document and approval before a fresh request. Never retry input_unknown with a new key automatically. Lock/disconnect or stale documents can refuse the operation. The owner may allow one exact site and account until disconnect. Reuse its current account_handle across steps. Wait for readiness on each request. Other manual requests need fresh owner consent. An allowance explicitly enabled for hosted fills can advance matching requests automatically while the owner source remains unlocked. Automatic requests are read-only activity; ambiguity returns needs_account. needs_account is final for its key: call browser_accounts, choose a temporary account_handle and send a NEW idempotency_key with it, then keep both unchanged on retries. Reusing a key with different arguments returns conflict.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["connection", "website", "mode", "idempotency_key"],
      properties: {
        connection: {
          type: "string",
          pattern: "^c\\.[0-9a-z]{22}$",
          maxLength: 24,
          description: "Paired connection handle from bitwarden_pairing_guide.",
        },
        website: {
          type: "string",
          maxLength: 2048,
          description:
            "Exact HTTPS destination origin without path, credentials, query or fragment.",
        },
        mode: {
          type: "string",
          enum: ["login", "username", "password", "totp"],
        },
        idempotency_key: {
          type: "string",
          maxLength: 36,
        },
        wait_ms: {
          type: "integer",
          minimum: 0,
          maximum: HOSTED_MAX_WAIT_MS,
          description:
            "Wait briefly for approval or the final receiver result. Defaults to 2000 ms with selection and 3000 otherwise. Pass 0 for an immediate response. A timeout returns the current state. Poll with the same key.",
        },
        reason: {
          type: "string",
          maxLength: 200,
        },
        account_handle: {
          type: "string",
          maxLength: 36,
          description:
            "Temporary account handle returned by browser_accounts; keep unchanged on retry.",
        },
        selection: {
          type: "object",
          additionalProperties: false,
          required: ["discovery_id", "frame_handle", "fields"],
          properties: {
            discovery_id: {
              type: "string",
              maxLength: 36,
            },
            frame_handle: {
              type: "string",
              maxLength: 36,
            },
            fields: {
              type: "array",
              minItems: 1,
              maxItems: 3,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["field_handle", "role"],
                properties: {
                  field_handle: {
                    type: "string",
                    maxLength: 36,
                  },
                  role: {
                    type: "string",
                    enum: ["username", "password", "totp"],
                  },
                },
              },
            },
          },
        },
      },
    },
  },
];
export function isHostedTool(name: string): boolean {
  return HOSTED_MCP_TOOLS.some((tool) => tool.name === name);
}
function reply(data: unknown, isError = false): McpToolCallResult {
  return {
    ...(isError ? { isError: true } : {}),
    structuredContent: data as Record<string, unknown>,
    content: [{ type: "text", text: JSON.stringify(data) }],
  };
}
function failure(code: string, isSafeToRetry = false) {
  return reply({ ok: false, error: { code, isSafeToRetry } }, true);
}
function exact(value: Record<string, unknown>, required: string[], optional: string[] = []) {
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => required.includes(key) || optional.includes(key))
  );
}
function eventReply(raw: unknown, wait?: HostedEventWait) {
  const unavailable = reply({ state: "unavailable", events: [] });
  if (!raw || typeof raw !== "object") return unavailable;
  const { state, events } = raw as Record<string, unknown>;
  if (!Array.isArray(events) || events.length > HOSTED_MAX_OPERATIONS) return unavailable;
  if (state !== "ok") {
    return wait &&
      events.length === 0 &&
      (state === "timeout" || state === "stopped" || state === "busy")
      ? reply({ state, events: [] })
      : unavailable;
  }
  if (wait && events.length !== 1) return unavailable;
  const safe: HostedFillEvent[] = [];
  for (const entry of events) {
    if (
      !entry ||
      typeof entry !== "object" ||
      !exact(entry, ["event", "operation_id"]) ||
      !isCanonicalUuid(entry.operation_id) ||
      (wait && entry.operation_id !== wait.operation_id) ||
      (entry.event !== "fill_ready" && entry.event !== "fill_completed")
    )
      return unavailable;
    safe.push({ event: entry.event, operation_id: entry.operation_id });
  }
  return reply({ state, events: safe });
}
export async function executeHostedTool(
  name: string,
  args: Readonly<Record<string, unknown>>,
  port: HostedDeliveryPort | null | undefined,
): Promise<McpToolCallResult> {
  if (!isHostedTool(name)) return failure("HOSTED_UNAVAILABLE");
  if (name === "bitwarden_pending_events" || name === "bitwarden_wait_for_event") {
    if (!port?.events) return failure("HOSTED_UNAVAILABLE");
    if (!isConnectionHandle(args.connection)) return failure("INVALID_ARGUMENT");
    let wait: HostedEventWait | undefined;
    if (name === "bitwarden_wait_for_event") {
      const seconds =
        args.timeout_seconds === undefined ? HOSTED_EVENT_WAIT_SECONDS : args.timeout_seconds;
      if (
        !exact(args, ["connection", "operation_id"], ["timeout_seconds"]) ||
        !isCanonicalUuid(args.operation_id) ||
        typeof seconds !== "number" ||
        !Number.isInteger(seconds) ||
        seconds < 1 ||
        seconds > HOSTED_EVENT_WAIT_SECONDS
      )
        return failure("INVALID_ARGUMENT");
      wait = { operation_id: args.operation_id, timeout_seconds: seconds };
    } else if (!exact(args, ["connection"])) return failure("INVALID_ARGUMENT");
    try {
      return eventReply(await port.events(args.connection, wait), wait);
    } catch {
      return reply({ state: "unavailable", events: [] });
    }
  }
  const cleanup = name === "bitwarden_browser_cleanup",
    teach = name === "bitwarden_browser_teach",
    fill = name === "bitwarden_browser_fill",
    fields = name === "bitwarden_browser_fields",
    accounts = name === "bitwarden_browser_accounts";
  if (name === "bitwarden_register_webhook") {
    if (
      !exact(args, ["connection", "routine_id"]) ||
      !isConnectionHandle(args.connection) ||
      (args.routine_id !== null && !isCanonicalUuid(args.routine_id))
    )
      return failure("INVALID_ARGUMENT");
    if (!port?.registerWebhook) return reply({ state: "unavailable" });
    try {
      const result = await port.registerWebhook(args.connection, args.routine_id);
      if (
        result.state === (args.routine_id === null ? "removed" : "registered") ||
        (args.routine_id !== null &&
          (result.state === "setup_required" ||
            result.state === "verification_failed" ||
            result.state === "verifying" ||
            result.state === "source_required" ||
            result.state === "receiver_not_paired"))
      )
        return reply({ state: result.state });
    } catch {
      /* No private configuration or provider error crosses MCP. */
    }
    return reply({ state: "unavailable" });
  }
  const needed = cleanup
    ? ["connection", "website", "idempotency_key"]
    : fill
      ? ["connection", "website", "mode", "idempotency_key"]
      : teach
        ? ["connection", "website", "point"]
        : fields || accounts
          ? ["connection", "website"]
          : ["connection"];
  const site = typeof args.website === "string" ? normalizeHttpsOrigin(args.website) : null;
  if (
    !exact(args, needed, fill ? ["reason", "selection", "account_handle", "wait_ms"] : []) ||
    !isConnectionHandle(args.connection) ||
    (cleanup && !isCanonicalUuid(args.idempotency_key)) ||
    ((cleanup || teach || fill || fields || accounts) &&
      (!site?.ok || site.origin !== args.website))
  )
    return failure("INVALID_ARGUMENT");
  let point;
  if (teach) {
    try {
      point = parseHostedTeachingPoint(args.point);
    } catch {
      return failure("INVALID_ARGUMENT");
    }
  }
  let command: HostedFillCommand | undefined;
  if (fill) {
    if (
      (args.wait_ms !== undefined &&
        (typeof args.wait_ms !== "number" ||
          !Number.isInteger(args.wait_ms) ||
          args.wait_ms < 0 ||
          args.wait_ms > HOSTED_MAX_WAIT_MS)) ||
      typeof args.mode !== "string" ||
      !Object.hasOwn(HOSTED_FIELD_MASKS, args.mode) ||
      !isCanonicalUuid(args.idempotency_key) ||
      (args.account_handle !== undefined && !isCanonicalUuid(args.account_handle)) ||
      (args.reason !== undefined &&
        (typeof args.reason !== "string" ||
          args.reason.length > 200 ||
          /[\u0000-\u001f]/.test(args.reason)))
    )
      return failure("INVALID_ARGUMENT");
    try {
      command = {
        connection: args.connection,
        website: site!.ok ? site!.origin : "",
        mode: args.mode as HostedFillCommand["mode"],
        wait_ms:
          typeof args.wait_ms === "number"
            ? args.wait_ms
            : args.selection !== undefined
              ? 2000
              : HOSTED_MAX_WAIT_MS,
        idempotency_key: args.idempotency_key as string,
        ...(typeof args.account_handle === "string" ? { account_handle: args.account_handle } : {}),
        ...(typeof args.reason === "string" ? { reason: args.reason } : {}),
        ...(args.selection !== undefined ? { selection: parseFieldSelection(args.selection) } : {}),
      };
    } catch {
      return failure("INVALID_ARGUMENT");
    }
  }
  if (!port) return failure("HOSTED_UNAVAILABLE");
  try {
    if (cleanup) {
      if (!port.cleanup) return reply({ state: "unavailable" });
      const result = await port.cleanup(
        args.connection,
        args.website as string,
        args.idempotency_key as string,
      );
      if (
        !result ||
        !exact(result, ["state"]) ||
        !["cleared", "pending", "cleanup_failed", "unavailable", "not_managed"].includes(
          result.state,
        )
      )
        throw Error();
      return reply({ state: result.state });
    }
    if (point) {
      if (!port.teach) return reply({ state: "unavailable" });
      const result = await port.teach(args.connection, args.website as string, point);
      if (
        !result ||
        !exact(result, ["state"]) ||
        !["unavailable", point.review ? "retry_allowed" : "highlighted"].includes(result.state)
      )
        throw Error();
      return reply({ state: result.state });
    }
    if (command) return reply(parseHostedFillOutcome(await port.fill(command)));
    if (accounts)
      return reply(
        parseHostedAccountsResult(
          port.accounts
            ? await port.accounts(args.connection, args.website as string)
            : { state: "unavailable" },
        ),
      );
    if (fields) {
      const raw = (await port.fields(args.connection, args.website as string)) as unknown as Record<
        string,
        unknown
      >;
      if (raw?.state === "unavailable" && exact(raw, ["state"]))
        return reply({ state: "unavailable" });
      if (
        !raw ||
        raw.state !== "ready" ||
        !exact(raw, ["state", "candidates"]) ||
        !Array.isArray(raw.candidates) ||
        raw.candidates.length > 32
      )
        throw Error();
      const candidates = raw.candidates.map(parseFieldDiscovery);
      if (
        candidates.some((entry) => entry.top_origin !== args.website) ||
        candidates.reduce((n, entry) => n + entry.frames[0]!.fields.length, 0) > 64
      )
        throw Error();
      return reply({ state: "ready", candidates });
    }
    const raw = (await port.pair(args.connection)) as unknown as Record<string, unknown>;
    if (
      (raw?.state === "unavailable" || raw?.state === "confirmation_required") &&
      exact(raw, ["state"])
    )
      return reply({ state: raw.state });
    if (
      raw?.state === "waiting_browser" &&
      exact(raw, ["state", "invitation", "expires_at_ms"]) &&
      typeof raw.invitation === "string" &&
      new RegExp("^e\\." + args.connection.slice(2) + "\\.[0-9a-z]{22}$").test(raw.invitation) &&
      Number.isSafeInteger(raw.expires_at_ms) &&
      Number(raw.expires_at_ms) > 0
    )
      return reply({
        state: raw.state,
        invitation: raw.invitation,
        expires_at_ms: raw.expires_at_ms,
      });
    if (
      raw &&
      (raw.state === "paired" || raw.state === "waiting_confirmation") &&
      exact(raw, ["state", "fingerprint"]) &&
      typeof raw.fingerprint === "string" &&
      /^[a-f0-9]{64}$/.test(raw.fingerprint)
    )
      return reply({ state: raw.state, fingerprint: raw.fingerprint });
    throw Error();
  } catch {
    // A teaching suggestion consumes one owner-enabled attempt, so never replay it automatically.
    return failure("HOSTED_RESPONSE_REFUSED", !teach);
  }
}
