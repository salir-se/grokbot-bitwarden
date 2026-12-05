import { isCanonicalUuid, normalizeHttpsOrigin } from "@salir/gbb-common/browser";

import { type AuthContext, isValidTrustedNativeContext, recheckAuthContext } from "./auth.ts";
import type { McpPluginEnv, TrustedNativeContext } from "./metadata-port.ts";
import type { McpToolCallResult, McpToolDefinition } from "./tools.ts";

export const EXTENSION_FILL_SCOPE = "companion:fill:request";
export const EXTENSION_FILL_TOOL: McpToolDefinition = {
  name: "bitwarden_fill_request",
  title: "Fill an approved Bitwarden login",
  description:
    "Requests protected browser input for an approved login request. Returns input status and field roles only; never returns usernames, passwords, TOTP values or seeds. Requires a paired extension and a trusted browser broker that excludes agent observations. Filled does not mean signed in. Retry only with the same idempotency key; uncertain input must never be repeated automatically.",
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["connection", "request", "website", "mode", "idempotency_key"],
    properties: {
      connection: {
        type: "string",
        maxLength: 24,
        description: "Opaque paired connection handle.",
      },
      request: {
        type: "string",
        maxLength: 24,
        description: "The approved login request's opaque request id.",
      },
      website: {
        type: "string",
        maxLength: 2048,
        description: "Exact HTTPS destination origin, without path, query or fragment.",
      },
      mode: {
        type: "string",
        enum: ["login", "username", "password", "totp"],
        description: "Which field roles to fill. Login means username and password.",
      },
      idempotency_key: {
        type: "string",
        maxLength: 36,
        description: "One UUID for this input operation. Reuse it for retries.",
      },
    },
  },
};

export type ExtensionFillMode = "login" | "username" | "password" | "totp";
export interface ExtensionFillCommand {
  readonly userId: string;
  readonly trustedContext: TrustedNativeContext;
  readonly connection: string;
  readonly request: string;
  readonly website: string;
  readonly mode: ExtensionFillMode;
  readonly idempotencyKey: string;
  readonly authorizationExpiresAt: number;
}

/**
 * Private trusted integration, absent in the public deployment. The provider must
 * atomically reserve idempotency before dispatch, bind the owner/source/receiver and
 * request approval, and enforce authorization expiry before every browser effect.
 * Neither an extension's self-report nor model arguments may construct this port.
 */
export interface ExtensionFillPort {
  request(command: ExtensionFillCommand): Promise<unknown>;
}

function result(code: string): McpToolCallResult {
  const structuredContent = { ok: false, error: { code, isSafeToRetry: false } };
  return {
    isError: true,
    structuredContent,
    content: [{ type: "text", text: JSON.stringify(structuredContent) }],
  };
}

function safeOutcome(raw: unknown, mode: ExtensionFillMode): McpToolCallResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return result("FILL_RESPONSE_REFUSED");
  const value = raw as Record<string, unknown>;
  const roles = ["username", "password", "totp"];
  if (
    Object.keys(value).sort().join() !== "fields_filled,state" ||
    typeof value.state !== "string" ||
    !["filled", "unavailable", "refused", "input_unknown"].includes(String(value.state)) ||
    !Array.isArray(value.fields_filled) ||
    value.fields_filled.length > 3 ||
    value.fields_filled.some((role) => typeof role !== "string" || !roles.includes(role)) ||
    new Set(value.fields_filled).size !== value.fields_filled.length ||
    (value.state !== "filled" && value.fields_filled.length !== 0) ||
    (value.state === "filled" &&
      value.fields_filled.slice().sort().join() !== (mode === "login" ? "password,username" : mode))
  )
    return result("FILL_RESPONSE_REFUSED");
  const structuredContent = { state: value.state, fields_filled: [...value.fields_filled] };
  return {
    structuredContent,
    content: [{ type: "text", text: JSON.stringify(structuredContent) }],
  };
}

export async function executeExtensionFill(
  args: Readonly<Record<string, unknown>>,
  auth: AuthContext | null,
  env: McpPluginEnv | undefined,
  nowSeconds: () => number,
): Promise<McpToolCallResult> {
  if (!auth || !auth.scopes.has(EXTENSION_FILL_SCOPE)) return result("FILL_AUTHORIZATION_REQUIRED");
  if (!isValidTrustedNativeContext(auth.trustedContext)) return result("MISSING_TRUSTED_CONTEXT");
  const keys = ["connection", "request", "website", "mode", "idempotency_key"];
  const origin = typeof args.website === "string" ? normalizeHttpsOrigin(args.website) : null;
  if (
    Object.keys(args).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(args, key)) ||
    typeof args.connection !== "string" ||
    !/^c\.[0-9a-z]{22}$/.test(args.connection) ||
    typeof args.request !== "string" ||
    !/^r\.[A-Za-z0-9_-]{22}$/.test(args.request) ||
    typeof args.website !== "string" ||
    args.website.length > 2048 ||
    !origin?.ok ||
    origin.origin !== args.website ||
    typeof args.mode !== "string" ||
    !["login", "username", "password", "totp"].includes(args.mode) ||
    !isCanonicalUuid(args.idempotency_key)
  )
    return result("INVALID_ARGUMENT");
  if (!env?.extensionFillPort) return result("FILL_UNAVAILABLE");
  try {
    const checked = await recheckAuthContext(auth, EXTENSION_FILL_SCOPE, env, nowSeconds());
    if (
      !checked.ok ||
      !checked.context.scopes.has(EXTENSION_FILL_SCOPE) ||
      !isValidTrustedNativeContext(checked.context.trustedContext) ||
      checked.context.userId !== auth.userId ||
      ["conversationId", "agentId", "browserId"].some(
        (key) =>
          checked.context.trustedContext![key as keyof TrustedNativeContext] !==
          auth.trustedContext![key as keyof TrustedNativeContext],
      )
    )
      return result("FILL_AUTHORIZATION_REQUIRED");
    const command: ExtensionFillCommand = {
      userId: checked.context.userId,
      trustedContext: { ...checked.context.trustedContext },
      connection: args.connection,
      request: args.request,
      website: args.website,
      mode: args.mode as ExtensionFillMode,
      idempotencyKey: args.idempotency_key as string,
      authorizationExpiresAt: checked.context.expiresAt,
    };
    const outcome = await env.extensionFillPort.request(command);
    const after = await recheckAuthContext(
      checked.context,
      EXTENSION_FILL_SCOPE,
      env,
      nowSeconds(),
    );
    if (
      !after.ok ||
      after.context.userId !== command.userId ||
      !isValidTrustedNativeContext(after.context.trustedContext) ||
      ["conversationId", "agentId", "browserId"].some(
        (key) =>
          after.context.trustedContext![key as keyof TrustedNativeContext] !==
          command.trustedContext[key as keyof TrustedNativeContext],
      )
    )
      return result("FILL_AUTHORIZATION_REQUIRED");
    return safeOutcome(outcome, command.mode);
  } catch {
    return result("FILL_UNAVAILABLE");
  }
}
