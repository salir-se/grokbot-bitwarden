import { redactLeakedTokens } from "@salir/gbb-common";
import type { RedactionResult } from "@salir/gbb-common";

import {
  type AuthContext,
  isValidTrustedNativeContext,
  type McpCompanionScope,
  recheckAuthContext,
} from "./auth.ts";
import {
  computeIdempotencyFingerprint,
  type IdempotencyStore,
  type McpPluginEnv,
  type MetadataErrorCode,
  type MetadataErrorNextAction,
  type MetadataPort,
  type MetadataPortError,
  resolveIdempotencyStore,
  resolveMetadataPort,
  sanitizeCancelMetadataWait,
  sanitizeMetadataDiagnostics,
  sanitizeOwnedConnectionStatus,
  unavailableMetadataPortError,
} from "./metadata-port.ts";
import { PAIRING_QR_GUIDANCE, RECEIVER_GUIDANCE, ROUTINE_GUIDANCE } from "./pairing-guidance.ts";
import type {
  LoginRequestPortError,
  LoginRequestView,
  PairingAttemptView,
  PairingSessionPort,
  PairingSessionState,
} from "./pairing-room.ts";

export const MCP_PLUGIN_TRACK = "track2_public_mcp_companion" as const;

export const MAX_SCAN_NODES = 10_000 as const;

export type LeakedTokenKind = RedactionResult["matchedKinds"][number];

export type PairingClientType = "cli" | "desktop";

export type ConnectionStatusState = "unpaired" | "paired" | "locked" | "offline" | "noise_desync";

export interface McpToolAnnotations {
  readonly readOnlyHint: boolean;
  readonly destructiveHint: boolean;
  readonly idempotentHint: boolean;
  readonly openWorldHint: boolean;
}

export interface McpToolPropertySchema {
  readonly type: "string" | "boolean";
  readonly description: string;
  readonly enum?: ReadonlyArray<string>;
  readonly default?: string | boolean;
  readonly maxLength?: number;
  readonly pattern?: string;
}

export interface McpToolDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly annotations: McpToolAnnotations;
  readonly inputSchema: {
    readonly type: "object";
    readonly properties: Readonly<Record<string, McpToolPropertySchema>>;
    readonly required?: ReadonlyArray<string>;
    readonly additionalProperties: false;
  };
}

export interface McpToolTextContent {
  readonly type: "text";
  readonly text: string;
}

export interface McpToolCallResult {
  readonly content: ReadonlyArray<McpToolTextContent>;
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  readonly isError?: boolean;
}

export type ToolErrorCode =
  | "INVALID_ARGUMENT"
  | "MISSING_TRUSTED_CONTEXT"
  | "NATIVE_OPERATION_FORBIDDEN"
  | "PAIRING_NOT_CONFIRMED"
  | "PAIRING_UNAVAILABLE"
  | "REQUEST_NOT_FOUND"
  | "SESSION_NOT_ACTIVE"
  | "LOGIN_REQUEST_LIMITED"
  | MetadataErrorCode;

export type ToolExecutionOutcome =
  | { readonly ok: true; readonly result: McpToolCallResult }
  | {
      readonly ok: false;
      readonly code: "INVALID_PARAMS" | "LEAKED_TOKEN_REJECTED";
      readonly message: string;
      readonly isSafeToRetry: false;
      readonly matchedKinds?: ReadonlyArray<LeakedTokenKind>;
    };

export type AuthenticatedToolOutcome =
  | ToolExecutionOutcome
  | {
      readonly ok: false;
      readonly httpStatus: 401 | 403;
      readonly error: "invalid_token" | "insufficient_scope";
      readonly message: string;
      readonly requiredScope?: string;
    };

export const PUBLIC_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "bitwarden_pairing_guide",
    title: "Bitwarden Pairing Guide",
    description:
      "Returns a three-minute invitation for the owner to open outside Grok Bot. Display qrSvgUrl as an image. Never fetch, open or preview pageUrl. Only the owner can unlock Bitwarden.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        clientType: {
          type: "string",
          enum: ["cli", "desktop"],
          default: "cli",
          maxLength: 16,
          description: "Optional Bitwarden UserClient type (defaults to cli).",
        },
        connectCardActive: {
          type: "boolean",
          default: false,
          description: "Whether a Grok Bot Connect Card pairing session is currently active.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "bitwarden_pairing_confirm",
    title: "Bitwarden Pairing Confirm",
    description:
      'Confirms the six-digit code the owner read aloud from the access page to bind this Grok Bot connection to their unlocked Bitwarden vault session. Pass the connection handle from bitwarden_pairing_guide. Returns {status:"bound"} on success; every refusal is one indistinguishable PAIRING_NOT_CONFIRMED error, so a wrong, expired or late code cannot be told apart.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        connection: {
          type: "string",
          maxLength: 24,
          pattern: "^c\\.[0-9a-z]{22}$",
          description:
            "Opaque connection handle (`connection`) from the bitwarden_pairing_guide reply.",
        },
        code: {
          type: "string",
          maxLength: 7,
          pattern: "^[0-9]{3}-?[0-9]{3}$",
          description:
            "The six-digit code the owner read from the access page, as the page shows it (123-456) or as six digits (123456).",
        },
        connectCardActive: {
          type: "boolean",
          default: false,
          description: "Whether a Grok Bot Connect Card pairing session is currently active.",
        },
      },
      required: ["connection", "code"],
      additionalProperties: false,
    },
  },
  {
    name: "bitwarden_pairing_status",
    title: "Bitwarden Pairing Status",
    description:
      "Returns a read-only, non-secret snapshot of the access-page state for a connection handle: opened, unlocked, awaiting_confirmation, active, suspended, revoked, or unknown. Checking status never sends a notification. A suspended page can still receive a pending request through a paired receiver. An active snapshot does not reserve access; the page may lock or disconnect before a later request.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        connection: {
          type: "string",
          maxLength: 24,
          pattern: "^c\\.[0-9a-z]{22}$",
          description:
            "Opaque connection handle (`connection`) from the bitwarden_pairing_guide reply.",
        },
        connectCardActive: {
          type: "boolean",
          default: false,
          description: "Whether a Grok Bot Connect Card pairing session is currently active.",
        },
      },
      required: ["connection"],
      additionalProperties: false,
    },
  },
  {
    name: "bitwarden_request_login",
    title: "Bitwarden Request Login",
    description:
      "Asks the owner's access page to decide one login for one https website. The request appears on the page, the owner approves or denies it, and an owner-set allowance approves it automatically. Returns {request:{id,website,reason,state}} and nothing else. No credential is looked up, released, or delivered: the reply records the decision only.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        connection: {
          type: "string",
          maxLength: 24,
          pattern: "^c\\.[0-9a-z]{22}$",
          description:
            "Opaque connection handle (`connection`) from the bitwarden_pairing_guide reply.",
        },
        website: {
          type: "string",
          maxLength: 2048,
          pattern: "^https://",
          description:
            "The https origin the login is for, without user info, path, query, or fragment.",
        },
        reason: {
          type: "string",
          maxLength: 200,
          description: "Optional plain text shown to the owner next to the website.",
        },
      },
      required: ["connection", "website"],
      additionalProperties: false,
    },
  },
  {
    name: "bitwarden_request_result",
    title: "Bitwarden Request Result",
    description:
      "Read-only: returns {request:{id,website,reason,state}} with the current state of one login request - pending, auto_approved, approved, denied, or expired - and nothing else. No credential is involved at any point.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        connection: {
          type: "string",
          maxLength: 24,
          pattern: "^c\\.[0-9a-z]{22}$",
          description:
            "Opaque connection handle (`connection`) from the bitwarden_pairing_guide reply.",
        },
        request: {
          type: "string",
          maxLength: 24,
          pattern: "^r\\.[A-Za-z0-9_-]{22}$",
          description: "Opaque request handle (`request.id`) from bitwarden_request_login.",
        },
      },
      required: ["connection", "request"],
      additionalProperties: false,
    },
  },
  {
    name: "bitwarden_connection_status",
    title: "Bitwarden Connection Status Guidance",
    description:
      "Returns structured non-secret status guidance explaining Track 1 native provider requirements and safe next actions for Bitwarden logins.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        connectionState: {
          type: "string",
          enum: ["unpaired", "paired", "locked", "offline", "noise_desync"],
          default: "unpaired",
          maxLength: 32,
          description: "Optional observed non-secret connection state.",
        },
        connectCardActive: {
          type: "boolean",
          default: false,
          description: "Whether a Grok Bot Connect Card pairing session is currently active.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "bitwarden_scrub_text",
    title: "Bitwarden Diagnostic Text Scrubber",
    description:
      "Scans diagnostic text with SEC-5 leaked-token redaction and returns redacted text plus matched token kinds so users and agents can verify logs are clean before sharing.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          maxLength: 32_768,
          description: "Diagnostic text or log snippet to scrub before sharing.",
        },
        connectCardActive: {
          type: "boolean",
          default: false,
          description: "When true, also redacts active 9-character hyphenated rendezvous codes.",
        },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
];

export const AUTHENTICATED_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "bitwarden_owned_connection_status",
    title: "Bitwarden Owned Connection Status",
    description:
      "Returns server-authenticated aggregate Bitwarden companion connection status, freshness, and safe next actions for the verified owner without secrets or vault item details.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        connectionId: {
          type: "string",
          maxLength: 64,
          pattern: "^bwc_[0-9A-HJKMNP-TV-Z]{26}$",
          description: "Optional opaque Bitwarden connection handle (`bwc_<ULID>`).",
        },
        includeGuidance: {
          type: "boolean",
          default: true,
          description: "Whether to include non-secret safe next actions.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "bitwarden_metadata_diagnostics",
    title: "Bitwarden Metadata Diagnostics",
    description:
      "Returns non-secret request delivery, approval, and submission diagnostics bound to both verified owner identity and server-verified native context.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        requestId: {
          type: "string",
          maxLength: 64,
          pattern: "^bwr_[0-9A-HJKMNP-TV-Z]{26}$",
          description: "Optional opaque request handle (`bwr_<ULID>`).",
        },
        connectionId: {
          type: "string",
          maxLength: 64,
          pattern: "^bwc_[0-9A-HJKMNP-TV-Z]{26}$",
          description: "Optional opaque connection handle (`bwc_<ULID>`).",
        },
        idempotency_key: {
          type: "string",
          maxLength: 128,
          pattern: "^[A-Za-z0-9._:-]{1,128}$",
          description: "Optional idempotency key bound to the canonical request fingerprint.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "bitwarden_cancel_metadata_wait",
    title: "Cancel Bitwarden Metadata Wait",
    description:
      "Cancels only the companion's metadata wait or subscription for an opaque request handle without retracting native credential effects.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        requestId: {
          type: "string",
          maxLength: 64,
          pattern: "^bwr_[0-9A-HJKMNP-TV-Z]{26}$",
          description: "Opaque request handle (`bwr_<ULID>`) whose metadata wait is cancelled.",
        },
        reason: {
          type: "string",
          maxLength: 120,
          default: "user_cancelled",
          description: "Optional short non-secret cancellation reason.",
        },
        idempotency_key: {
          type: "string",
          maxLength: 128,
          pattern: "^[A-Za-z0-9._:-]{1,128}$",
          description: "Optional idempotency key bound to the canonical request fingerprint.",
        },
      },
      required: ["requestId"],
      additionalProperties: false,
    },
  },
];

export const MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  ...PUBLIC_MCP_TOOLS,
  ...AUTHENTICATED_MCP_TOOLS,
];

const PUBLIC_TOOL_MAP = new Map(PUBLIC_MCP_TOOLS.map((tool) => [tool.name, tool]));
const AUTHENTICATED_TOOL_MAP = new Map(AUTHENTICATED_MCP_TOOLS.map((tool) => [tool.name, tool]));

const OWNED_TOOL_SCOPES: Readonly<Record<string, McpCompanionScope>> = {
  bitwarden_owned_connection_status: "companion:status:read",
  bitwarden_metadata_diagnostics: "companion:status:read",
  bitwarden_cancel_metadata_wait: "companion:wait:cancel",
};

const VALID_CLIENT_TYPES = new Set<string>(["cli", "desktop"]);
const VALID_CONNECTION_STATES = new Set<string>([
  "unpaired",
  "paired",
  "locked",
  "offline",
  "noise_desync",
]);

const FORBIDDEN_NATIVE_TOOL_NAMES = new Set<string>([
  "requestbitwardenlogins",
  "fillcredential",
  "requestbitwardensavelogin",
  "searchbitwardenitems",
  "requestbitwardenconnect",
  "setbitwardenpreference",
  "getcredentialproviderstatus",
  "request_bitwarden_logins",
  "fill_credential",
  "request_bitwarden_save_login",
  "search_bitwarden_items",
  "request_bitwarden_connect",
  "set_bitwarden_preference",
  "get_credential_provider_status",
  "bitwarden_request_logins",
  "bitwarden_fill_credential",
  "bitwarden_save_login",
  "bitwarden_search_items",
  "bitwarden_connect",
  "bitwarden_set_preference",
]);

const FORBIDDEN_NATIVE_PREFIX_RE =
  /^(?:native|cdp|shell|bash|exec|terminal|broker|authority|pairing|psk|autofill|fill|vault_write|browser_control)(?:$|[._:-])/i;
const FORBIDDEN_NATIVE_TOKEN_RE =
  /(?:^|_|-)(?:cdp|shell|psk|autofill|secret|fill_credential|request_logins|save_login|set_preference|pairing_submit|pairing_token|browser_host|key_authority)(?:$|_|-)/i;

export function isOwnedToolName(name: string): boolean {
  return AUTHENTICATED_TOOL_MAP.has(name);
}

export function getRequiredScopeForTool(name: string): McpCompanionScope | null {
  return OWNED_TOOL_SCOPES[name] ?? null;
}

export function isForbiddenNativeToolName(name: string): boolean {
  if (PUBLIC_TOOL_MAP.has(name) || AUTHENTICATED_TOOL_MAP.has(name)) {
    return false;
  }

  const normalized = name.trim().toLowerCase();
  if (FORBIDDEN_NATIVE_TOOL_NAMES.has(normalized)) {
    return true;
  }

  return FORBIDDEN_NATIVE_PREFIX_RE.test(normalized) || FORBIDDEN_NATIVE_TOKEN_RE.test(normalized);
}

interface ScanOutcome {
  readonly leakedKinds: ReadonlyArray<LeakedTokenKind>;
  readonly truncated: boolean;
}

function scanValueForLeakedTokens(root: unknown, connectCardActive: boolean): ScanOutcome {
  const found = new Set<LeakedTokenKind>();
  const visited = new WeakSet<object>();
  const stack: unknown[] = [root];
  let visitedNodes = 0;

  while (stack.length > 0) {
    if (visitedNodes >= MAX_SCAN_NODES) {
      return { leakedKinds: Array.from(found), truncated: true };
    }

    const current = stack.pop();
    visitedNodes += 1;

    if (typeof current === "string") {
      const check = redactLeakedTokens(current, { connectCardActive });

      for (const kind of check.matchedKinds) {
        found.add(kind);
      }

      continue;
    }

    if (current === null || typeof current !== "object") {
      continue;
    }

    if (visited.has(current)) {
      continue;
    }

    visited.add(current);

    if (Array.isArray(current)) {
      for (const item of current) {
        stack.push(item);
      }

      continue;
    }

    for (const [key, entry] of Object.entries(current as Record<string, unknown>)) {
      stack.push(key);
      stack.push(entry);
    }
  }

  return { leakedKinds: Array.from(found), truncated: false };
}

export function scanArgumentsForLeakedTokens(
  args: Readonly<Record<string, unknown>>,
  connectCardActive: boolean,
): ReadonlyArray<LeakedTokenKind> {
  return scanValueForLeakedTokens(args, connectCardActive).leakedKinds;
}

function buildLeakedTokenRejection(
  leakedKinds: ReadonlyArray<LeakedTokenKind>,
): ToolExecutionOutcome {
  return {
    ok: false,
    code: "LEAKED_TOKEN_REJECTED",
    message: `Request rejected: sensitive token detected (${leakedKinds.join(", ")}). Never paste Bitwarden pairing tokens, active rendezvous codes, or BW_SESSION keys into chat or MCP tools.`,
    isSafeToRetry: false,
    matchedKinds: leakedKinds,
  };
}

export function buildToolErrorResult(
  code: ToolErrorCode,
  message: string,
  isSafeToRetry: boolean,
  nextAction: MetadataErrorNextAction,
  retryAfterS?: number,
): McpToolCallResult {
  const safeMessage = redactLeakedTokens(message, { connectCardActive: true }).redacted;
  const errorPayload: Record<string, unknown> = {
    code,
    message: safeMessage,
    isSafeToRetry,
    nextAction,
    ...(retryAfterS !== undefined ? { retryAfterS } : {}),
  };
  const structuredContent: Record<string, unknown> = {
    ok: false,
    error: errorPayload,
  };

  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(structuredContent) }],
    structuredContent,
  };
}

function buildToolSuccessResult(payload: Readonly<Record<string, unknown>>): McpToolCallResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

function validateAndApplySchemaDefaults(
  tool: McpToolDefinition,
  args: Readonly<Record<string, unknown>>,
):
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly message: string } {
  const properties = tool.inputSchema.properties;
  const allowedKeys = new Set(Object.keys(properties));

  for (const key of Object.keys(args)) {
    if (!allowedKeys.has(key)) {
      const safeKey = redactLeakedTokens(key, { connectCardActive: true }).redacted;
      return { ok: false, message: `Unknown property \`${safeKey}\` for tool ${tool.name}.` };
    }
  }

  for (const requiredField of tool.inputSchema.required ?? []) {
    if (args[requiredField] === undefined) {
      return { ok: false, message: `${tool.name} requires \`${requiredField}\`.` };
    }
  }

  const normalized: Record<string, unknown> = {};

  for (const [key, schema] of Object.entries(properties)) {
    const raw = args[key];

    if (raw === undefined) {
      if (schema.default !== undefined) {
        normalized[key] = schema.default;
      }
      continue;
    }

    if (schema.type === "boolean") {
      if (typeof raw !== "boolean") {
        return { ok: false, message: `${tool.name} \`${key}\` must be a boolean.` };
      }
      normalized[key] = raw;
      continue;
    }

    if (typeof raw !== "string") {
      return { ok: false, message: `${tool.name} \`${key}\` must be a string.` };
    }

    if (schema.maxLength !== undefined && raw.length > schema.maxLength) {
      return {
        ok: false,
        message: `${tool.name} \`${key}\` exceeds maximum length of ${schema.maxLength} characters.`,
      };
    }

    if (schema.enum !== undefined && !schema.enum.includes(raw)) {
      return {
        ok: false,
        message: `${tool.name} \`${key}\` must be one of: ${schema.enum.join(", ")}.`,
      };
    }

    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(raw)) {
      return {
        ok: false,
        message: `${tool.name} \`${key}\` does not match the required format.`,
      };
    }

    normalized[key] = raw;
  }

  return { ok: true, value: normalized };
}

function buildPairingGuide(
  clientType: PairingClientType,
  attempt: PairingAttemptView | null,
  hostedFillAvailable = false,
): McpToolCallResult {
  const steps = attempt
    ? [
        PAIRING_QR_GUIDANCE,
        "Ask the owner to scan the QR with a phone or open the fallback on a trusted device outside Grok Bot's browser.",
        `The link expires at ${attempt.expiresAt}. If the user does not open it within ${attempt.ttlSeconds} seconds, it is invalid. Call bitwarden_pairing_guide again for a new link.`,
        "After the page opens, that browser stores the page address and shows a QR code that changes often. The user scans that code to open the same page in another browser.",
        "The page uses anonymous session-secret mode. The first browser to open the invitation receives a private admission cookie. The admitted page address alone cannot admit another browser. A Bitwarden passkey is not available on that page.",
        "Keep the QR and invitation private. Never share the access-page address after admission or ask the owner to paste it.",
        "The owner unlocks Bitwarden on the page itself, with their master password; the keys stay in that browser. Opening the page alone does not finish pairing.",
        `Keep the connection handle ${attempt.connection} from this reply; you need it to confirm and check this connection.`,
        "After the user unlocks Bitwarden, the page shows a six-digit code. Ask for that code, then call bitwarden_pairing_confirm with this connection handle and the code. The page shows two groups of three digits with a dash; pass it with or without the dash. The binding succeeds only when you confirm the same fresh code the page shows.",
        "You may call bitwarden_pairing_status with the connection handle at any time to read the session state. Never guess a code: every refused confirmation looks the same, and wrong attempts use up the small limit.",
      ]
    : [
        "A live pairing link is unavailable from this connector right now.",
        "Tell the user a phone is the preferred device, and that the page must open outside Grok Bot's browser.",
        "Ask the user to request a new pairing link. Do not invent a page address.",
      ];

  if (hostedFillAvailable) {
    steps.splice(1, 0, RECEIVER_GUIDANCE);
    steps.push(
      "After confirming the six-digit code, immediately call bitwarden_browser_pair and enter its invitation in our installed Chrome receiver. That one code authorizes automatic key binding; no fingerprint comparison or extra owner approval is required. The enrollment window ends 120 seconds after code acceptance, and retries do not extend it. Use bitwarden_browser_fields for temporary field handles, bitwarden_browser_accounts to choose between several saved logins, and bitwarden_browser_fill for owner-approved encrypted login, password or TOTP input. Each fill needs fresh owner approval unless the owner explicitly enabled a hosted fill allowance on the access page. Legacy approval decisions alone do not release credentials. Never read or repeat filled values into chat; filled does not mean signed in.",
      ROUTINE_GUIDANCE,
    );
  }
  const payload = {
    track: MCP_PLUGIN_TRACK,
    secretHandling: "none",
    guidanceOnly: true,
    ...(hostedFillAvailable ? { hostedFillAvailable: true } : {}),
    nativeAutofillAvailable: false,
    vaultUnlockAvailable: true,
    pairingLinkAvailable: attempt !== null,
    controlMode: "anonymous_session_secret",
    passkeyAvailable: false,
    availabilityNotice: hostedFillAvailable
      ? "Trusted Chrome receiver fill is available after owner and browser pairing. Use bitwarden_browser_pair, bitwarden_browser_accounts, bitwarden_browser_fields and bitwarden_browser_fill. Each actual fill needs fresh owner approval unless the owner explicitly enabled a hosted fill allowance. Native protected-host autofill and passkeys remain unavailable."
      : "Native autofill is unavailable in this step. The owner unlocks Bitwarden on the access page itself; the link only opens that page, and opening it does not finish pairing.",
    clientType,
    preferredDevice: "mobile browser outside Grok Bot",
    ...(attempt
      ? {
          pageUrl: attempt.pageUrl,
          qrSvgUrl: attempt.qrSvgUrl,
          expiresAt: attempt.expiresAt,
          ttlSeconds: attempt.ttlSeconds,
          connection: attempt.connection,
        }
      : {}),
    instructionsForGrokBot: steps.join(" "),
    steps,
    securityReminder:
      "Never paste a password, pairing token, or BW_SESSION key into chat or a tool argument. The admitted page address is a secret. Never share it in chat.",
  };

  return buildToolSuccessResult(payload);
}

function buildConnectionStatus(state: ConnectionStatusState): McpToolCallResult {
  const guidanceByState: Record<
    ConnectionStatusState,
    { readonly summary: string; readonly safeNextActions: ReadonlyArray<string> }
  > = {
    unpaired: {
      summary:
        "No Bitwarden Agent Access connection is paired yet. Track 2 mcp-plugin only provides non-secret guidance; Track 1 native provider is required for zero-plaintext autofill.",
      safeNextActions: [
        "Run `bitwarden_pairing_guide`. " + PAIRING_QR_GUIDANCE,
        "Ask the user to open that page on their phone, outside Grok Bot's browser.",
      ],
    },
    paired: {
      summary:
        "Bitwarden pairing is active. Use the Track 1 native provider for zero-plaintext browser autofill with fresh human approval in Bitwarden.",
      safeNextActions: [
        "Invoke the Track 1 native provider when a site requires a Bitwarden login.",
        "Approve the request in Bitwarden; remember that form submission does not confirm sign-in.",
      ],
    },
    locked: {
      summary:
        "The Bitwarden vault appears locked on the Vault Owner's device, so credential approval prompts cannot be completed.",
      safeNextActions: [
        "Unlock Bitwarden locally on the Vault Owner's device (never share your master password or BW_SESSION key in chat).",
        "Retry the Track 1 login request after unlocking.",
      ],
    },
    offline: {
      summary:
        "The Bitwarden UserClient is offline or unreachable from the ap-relay WebSocket endpoint.",
      safeNextActions: [
        "Verify `aac listen` is running with network access on the Vault Owner's device.",
        "Run `bitwarden_scrub_text` on any diagnostic logs before sharing them for troubleshooting.",
      ],
    },
    noise_desync: {
      summary:
        "The Noise_NNpsk2 transport session is out of sync between the remote client and Bitwarden UserClient.",
      safeNextActions: [
        "Disconnect the stale pairing and re-pair cleanly through the Grok Bot Connect Card.",
        "Never paste recovery or pairing tokens into chat.",
      ],
    },
  };

  const guidance = guidanceByState[state];
  const payload = {
    track: MCP_PLUGIN_TRACK,
    secretHandling: "none",
    guidanceOnly: true,
    availabilityNotice:
      "Native Bitwarden integration is unavailable in this checkout. Connection state was not queried: the value below is caller-supplied or a default example. The following advice is conditional on a future verified native integration.",
    nativeAutofillAvailable: false,
    requiresTrack1NativeProvider: true,
    connectionState: state,
    summary: guidance.summary,
    safeNextActions: guidance.safeNextActions,
  };

  return buildToolSuccessResult(payload);
}

function buildScrubTextResult(text: string, connectCardActive: boolean): McpToolCallResult {
  const redaction = redactLeakedTokens(text, { connectCardActive });

  const payload = {
    redacted: redaction.redacted,
    matched: redaction.matched,
    matchedKinds: redaction.matchedKinds,
    safeToShare: !redaction.matched,
  };

  return buildToolSuccessResult(payload);
}

export function precheckConnectCardAndLeaks(
  name: string,
  args: Readonly<Record<string, unknown>>,
): ToolExecutionOutcome | null {
  if (args.connectCardActive !== undefined && typeof args.connectCardActive !== "boolean") {
    return {
      ok: false,
      code: "INVALID_PARAMS",
      message: "`connectCardActive` must be a boolean when provided.",
      isSafeToRetry: false,
    };
  }

  const connectCardActive = args.connectCardActive === true;

  if (name === "bitwarden_scrub_text") {
    const extraArgs: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(args)) {
      if (key !== "text") {
        extraArgs[key] = value;
      }
    }

    const extraScan = scanValueForLeakedTokens(extraArgs, connectCardActive);

    if (extraScan.leakedKinds.length > 0) {
      return buildLeakedTokenRejection(extraScan.leakedKinds);
    }

    if (extraScan.truncated) {
      return {
        ok: false,
        code: "INVALID_PARAMS",
        message: "Tool arguments exceed maximum supported complexity.",
        isSafeToRetry: false,
      };
    }

    return null;
  }

  const scan = scanValueForLeakedTokens(args, connectCardActive);

  if (scan.leakedKinds.length > 0) {
    return buildLeakedTokenRejection(scan.leakedKinds);
  }

  if (scan.truncated) {
    return {
      ok: false,
      code: "INVALID_PARAMS",
      message: "Tool arguments exceed maximum supported complexity.",
      isSafeToRetry: false,
    };
  }

  return null;
}

function mapPortErrorToToolOutcome(error: MetadataPortError): ToolExecutionOutcome {
  return {
    ok: true,
    result: buildToolErrorResult(
      error.code,
      error.message,
      error.isSafeToRetry,
      error.nextAction,
      error.retryAfterS,
    ),
  };
}

export function executeToolCall(
  name: string,
  args: Readonly<Record<string, unknown>>,
  options: {
    readonly hostedFillAvailable?: boolean;
    readonly pairingAttempt?: {
      readonly pageUrl: string;
      readonly qrSvgUrl: string;
      readonly expiresAt: string;
      readonly ttlSeconds: number;
      readonly connection: string;
    } | null;
  } = {},
): ToolExecutionOutcome {
  const precheckFailure = precheckConnectCardAndLeaks(name, args);
  if (precheckFailure !== null) {
    return precheckFailure;
  }

  if (isForbiddenNativeToolName(name)) {
    return {
      ok: true,
      result: buildToolErrorResult(
        "NATIVE_OPERATION_FORBIDDEN",
        "Native credential, fill, save, search, pairing, CDP, and shell operations are forbidden on the Track 2 MCP companion.",
        false,
        "use_secure_form",
      ),
    };
  }

  const publicTool = PUBLIC_TOOL_MAP.get(name);
  if (!publicTool) {
    if (AUTHENTICATED_TOOL_MAP.has(name)) {
      return {
        ok: false,
        code: "INVALID_PARAMS",
        message: `Authenticated companion tool \`${name}\` requires verified OAuth authorization.`,
        isSafeToRetry: false,
      };
    }

    const safeName = redactLeakedTokens(name, { connectCardActive: true }).redacted;

    return {
      ok: false,
      code: "INVALID_PARAMS",
      message: `Unknown MCP tool: ${safeName}`,
      isSafeToRetry: false,
    };
  }

  if (name === "bitwarden_scrub_text" && typeof args.text !== "string") {
    return {
      ok: false,
      code: "INVALID_PARAMS",
      message: "bitwarden_scrub_text requires a string `text` argument.",
      isSafeToRetry: false,
    };
  }

  if (
    name === "bitwarden_pairing_guide" &&
    args.clientType !== undefined &&
    (typeof args.clientType !== "string" || !VALID_CLIENT_TYPES.has(args.clientType))
  ) {
    return {
      ok: false,
      code: "INVALID_PARAMS",
      message: "bitwarden_pairing_guide `clientType` must be 'cli' or 'desktop'.",
      isSafeToRetry: false,
    };
  }

  if (
    name === "bitwarden_connection_status" &&
    args.connectionState !== undefined &&
    (typeof args.connectionState !== "string" || !VALID_CONNECTION_STATES.has(args.connectionState))
  ) {
    return {
      ok: false,
      code: "INVALID_PARAMS",
      message:
        "bitwarden_connection_status `connectionState` must be one of: unpaired, paired, locked, offline, noise_desync.",
      isSafeToRetry: false,
    };
  }

  const validated = validateAndApplySchemaDefaults(publicTool, args);
  if (!validated.ok) {
    return {
      ok: true,
      result: buildToolErrorResult("INVALID_ARGUMENT", validated.message, false, "none"),
    };
  }

  const connectCardActive = validated.value.connectCardActive === true;

  if (name === "bitwarden_scrub_text") {
    return {
      ok: true,
      result: buildScrubTextResult(validated.value.text as string, connectCardActive),
    };
  }

  if (name === "bitwarden_pairing_guide") {
    return {
      ok: true,
      result: buildPairingGuide(
        validated.value.clientType as PairingClientType,
        options.pairingAttempt ?? null,
        options.hostedFillAvailable === true,
      ),
    };
  }

  return {
    ok: true,
    result: buildConnectionStatus(validated.value.connectionState as ConnectionStatusState),
  };
}

/** The one refusal both pairing tools share; no failure ever names its reason. */
export const PAIRING_NOT_CONFIRMED_MESSAGE =
  "The pairing was not confirmed. Ask the owner for the code currently shown on the access page, or issue a new pairing link with bitwarden_pairing_guide.";

/**
 * The fixed refusal `bitwarden_request_result` answers for unknown handles, unknown ids
 * and any id of another connection: a guess learns nothing, byte for byte.
 */
export const REQUEST_NOT_FOUND_MESSAGE =
  "No matching login request was found. Request the login again with bitwarden_request_login.";

/**
 * The fixed refusal `bitwarden_request_login` answers when no access page can decide the
 * login — an unknown handle and a page the owner never opened say the same bytes, so a
 * guess learns nothing, and the message points at the page instead of re-asking in a loop.
 */
export const REQUEST_LOGIN_NOT_FOUND_MESSAGE =
  "No access page is open for this connection, so nothing can decide the login. Ask the owner to open the page from the pairing link. Once bitwarden_pairing_status reports an active session, call bitwarden_request_login again.";

/** The limit refusals are fixed, so timing or counting gains nothing beyond the rule itself. */
export const LOGIN_REQUEST_LIMITED_MESSAGE =
  "Too many login requests were sent for this session. Ask the owner on the access page, then request again later.";

export const SESSION_NOT_ACTIVE_PREFIX = "The access page session is not active; its state is ";

function loginRequestUnavailableResult(): McpToolCallResult {
  return buildToolErrorResult(
    "PAIRING_UNAVAILABLE",
    "Access page sessions are not available from this deployment.",
    false,
    "none",
  );
}

function loginRequestResult(request: LoginRequestView): McpToolCallResult {
  // Exactly the decision record, and nothing else: no credential is looked up, released,
  // or delivered, and no result ever implies that anyone signed in anywhere.
  return buildToolSuccessResult({
    request: {
      id: request.id,
      website: request.website,
      reason: request.reason,
      state: request.state,
    },
  });
}

/**
 * Turns a room refusal into the tool's fixed error result. The not-found text is the one
 * part that differs per tool, so the caller names it; the code stays `REQUEST_NOT_FOUND`
 * for every tool, and no failure ever names its reason.
 */
function loginRequestRefusal(
  error: LoginRequestPortError,
  state?: PairingSessionState,
  notFoundMessage: string = REQUEST_NOT_FOUND_MESSAGE,
): McpToolCallResult {
  switch (error) {
    case "not_found":
      return buildToolErrorResult("REQUEST_NOT_FOUND", notFoundMessage, false, "none");
    case "not_active":
      return buildToolErrorResult(
        "SESSION_NOT_ACTIVE",
        `${SESSION_NOT_ACTIVE_PREFIX}${state ?? "unknown"}.${
          state === "suspended"
            ? " A previous active status is a snapshot, not an access guarantee. Ask the owner to reopen their access page and unlock Bitwarden locally, then retry."
            : ""
        }`,
        false,
        state === "suspended" ? "ask_user" : "none",
      );
    case "limited":
      return buildToolErrorResult(
        "LOGIN_REQUEST_LIMITED",
        LOGIN_REQUEST_LIMITED_MESSAGE,
        false,
        "none",
      );
    case "invalid_website":
      return buildToolErrorResult(
        "INVALID_ARGUMENT",
        "The website must be an https origin without user info, path, query, or fragment.",
        false,
        "none",
      );
    case "invalid_reason":
      return buildToolErrorResult(
        "INVALID_ARGUMENT",
        "The reason must be plain text of at most 200 characters.",
        false,
        "none",
      );
  }
}

/**
 * The public binding and request tools. They reach the page session through the injected
 * `pairingSession` port, the way `createPairingAttempt` reaches the room for the guide;
 * without a port the deployment has no pairing binding and nothing can be confirmed or
 * requested.
 */
export async function executePairingToolCall(
  name: string,
  args: Readonly<Record<string, unknown>>,
  options: { readonly pairingSession?: PairingSessionPort | null } = {},
): Promise<ToolExecutionOutcome> {
  const tool =
    name === "bitwarden_pairing_confirm" ||
    name === "bitwarden_pairing_status" ||
    name === "bitwarden_request_login" ||
    name === "bitwarden_request_result"
      ? PUBLIC_TOOL_MAP.get(name)
      : undefined;
  if (!tool) {
    const safeName = redactLeakedTokens(name, { connectCardActive: true }).redacted;
    return {
      ok: false,
      code: "INVALID_PARAMS",
      message: `Unknown MCP tool: ${safeName}`,
      isSafeToRetry: false,
    };
  }

  const precheckFailure = precheckConnectCardAndLeaks(name, args);
  if (precheckFailure !== null) return precheckFailure;

  const validated = validateAndApplySchemaDefaults(tool, args);
  if (!validated.ok) {
    return {
      ok: true,
      result: buildToolErrorResult("INVALID_ARGUMENT", validated.message, false, "none"),
    };
  }

  const port = options.pairingSession ?? null;
  if (!port) return { ok: true, result: loginRequestUnavailableResult() };
  const connection = validated.value.connection as string;

  if (name === "bitwarden_pairing_status") {
    const { state } = await port.status(connection);
    return {
      ok: true,
      result: buildToolSuccessResult({ state: state satisfies PairingSessionState | "unknown" }),
    };
  }

  if (name === "bitwarden_request_login") {
    const outcome = await port.requestLogin({
      connection,
      website: validated.value.website as string,
      ...(typeof validated.value.reason === "string" ? { reason: validated.value.reason } : {}),
    });
    return outcome.ok
      ? { ok: true, result: loginRequestResult(outcome.request) }
      : {
          ok: true,
          // This tool alone says what a missing page means; the code stays REQUEST_NOT_FOUND
          // so a foreign handle stays indistinguishable from a page never opened.
          result: loginRequestRefusal(
            outcome.error,
            outcome.state,
            REQUEST_LOGIN_NOT_FOUND_MESSAGE,
          ),
        };
  }

  if (name === "bitwarden_request_result") {
    const outcome = await port.requestResult({
      connection,
      requestId: validated.value.request as string,
    });
    return outcome.ok
      ? { ok: true, result: loginRequestResult(outcome.request) }
      : {
          ok: true,
          result: loginRequestRefusal(outcome.error, outcome.state),
        };
  }

  const { bound } = await port.confirm({
    connection,
    code: validated.value.code as string,
  });
  if (!bound) {
    return {
      ok: true,
      result: buildToolErrorResult(
        "PAIRING_NOT_CONFIRMED",
        PAIRING_NOT_CONFIRMED_MESSAGE,
        false,
        "none",
      ),
    };
  }
  return { ok: true, result: buildToolSuccessResult({ status: "bound" }) };
}

export async function executeAuthenticatedToolCall(
  name: string,
  args: Readonly<Record<string, unknown>>,
  options: {
    readonly authContext?: AuthContext;
    readonly env?: McpPluginEnv;
    readonly metadataPort?: MetadataPort | null;
    readonly idempotencyStore?: IdempotencyStore | null;
    readonly nowSeconds?: () => number;
  } = {},
): Promise<AuthenticatedToolOutcome> {
  if (isForbiddenNativeToolName(name)) {
    const precheck = precheckConnectCardAndLeaks(name, args);
    if (precheck !== null) {
      return precheck;
    }

    return {
      ok: true,
      result: buildToolErrorResult(
        "NATIVE_OPERATION_FORBIDDEN",
        "Native credential, fill, save, search, pairing, CDP, and shell operations are forbidden on the Track 2 MCP companion.",
        false,
        "use_secure_form",
      ),
    };
  }

  const ownedTool = AUTHENTICATED_TOOL_MAP.get(name);
  if (!ownedTool) {
    return executeToolCall(name, args);
  }

  if (!options.authContext) {
    return {
      ok: false,
      httpStatus: 401,
      error: "invalid_token",
      message: "Authentication is required to invoke owned companion tools.",
    };
  }

  const requiredScope = OWNED_TOOL_SCOPES[name]!;
  if (!options.authContext.scopes.has(requiredScope)) {
    return {
      ok: false,
      httpStatus: 403,
      error: "insufficient_scope",
      message: `Missing required OAuth scope: ${requiredScope}`,
      requiredScope,
    };
  }

  const precheckFailure = precheckConnectCardAndLeaks(name, args);
  if (precheckFailure !== null) {
    return precheckFailure;
  }

  const validated = validateAndApplySchemaDefaults(ownedTool, args);
  if (!validated.ok) {
    return {
      ok: true,
      result: buildToolErrorResult("INVALID_ARGUMENT", validated.message, false, "none"),
    };
  }

  const normalizedArgs = validated.value;
  const requiresTrustedContext =
    name === "bitwarden_metadata_diagnostics" || name === "bitwarden_cancel_metadata_wait";

  if (requiresTrustedContext && !isValidTrustedNativeContext(options.authContext.trustedContext)) {
    return {
      ok: true,
      result: buildToolErrorResult(
        "MISSING_TRUSTED_CONTEXT",
        "This metadata operation requires a server-verified native conversation, agent, and browser context.",
        false,
        "use_secure_form",
      ),
    };
  }

  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1_000));
  const idempotencyKey =
    typeof normalizedArgs.idempotency_key === "string" ? normalizedArgs.idempotency_key : undefined;
  const store = options.idempotencyStore ?? resolveIdempotencyStore(options.env);

  let storeKey: string | undefined;
  let fingerprint: string | undefined;

  if (idempotencyKey !== undefined && store !== null) {
    const argsWithoutKey: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(normalizedArgs)) {
      if (k !== "idempotency_key") {
        argsWithoutKey[k] = v;
      }
    }

    fingerprint = await computeIdempotencyFingerprint({
      ownerId: options.authContext.userId,
      trustedContext: requiresTrustedContext ? options.authContext.trustedContext! : null,
      toolName: name,
      argsWithoutIdempotencyKey: argsWithoutKey,
    });
    storeKey = `${options.authContext.userId}:${idempotencyKey}`;

    const existing = await store.get(storeKey);
    if (existing !== null) {
      if (existing.fingerprint !== fingerprint) {
        return {
          ok: true,
          result: buildToolErrorResult(
            "IDEMPOTENCY_CONFLICT",
            "The supplied idempotency_key does not match the canonical request fingerprint of the earlier operation.",
            false,
            "none",
          ),
        };
      }

      const recheck = await recheckAuthContext(
        options.authContext,
        requiredScope,
        options.env,
        nowSeconds(),
      );
      if (!recheck.ok) {
        return {
          ok: false,
          httpStatus: recheck.status,
          error: recheck.error,
          message: recheck.message,
          ...(recheck.requiredScope !== undefined ? { requiredScope: recheck.requiredScope } : {}),
        };
      }

      return JSON.parse(existing.outcomeJson) as ToolExecutionOutcome;
    }
  }

  const port =
    options.metadataPort !== undefined ? options.metadataPort : resolveMetadataPort(options.env);
  if (port === null) {
    return mapPortErrorToToolOutcome(unavailableMetadataPortError());
  }

  let outcome: ToolExecutionOutcome;

  if (name === "bitwarden_owned_connection_status") {
    const portResult = await port.getOwnedConnectionStatus({
      userId: options.authContext.userId,
      ...(typeof normalizedArgs.connectionId === "string"
        ? { connectionId: normalizedArgs.connectionId }
        : {}),
      includeGuidance: normalizedArgs.includeGuidance !== false,
    });

    if (!portResult.ok) {
      outcome = mapPortErrorToToolOutcome(portResult.error);
    } else {
      const sanitized = sanitizeOwnedConnectionStatus(portResult.data);
      outcome = sanitized.ok
        ? {
            ok: true,
            result: buildToolSuccessResult({ ...sanitized.data }),
          }
        : mapPortErrorToToolOutcome(sanitized.error);
    }
  } else if (name === "bitwarden_metadata_diagnostics") {
    const portResult = await port.getMetadataDiagnostics({
      userId: options.authContext.userId,
      trustedContext: options.authContext.trustedContext!,
      ...(typeof normalizedArgs.requestId === "string"
        ? { requestId: normalizedArgs.requestId }
        : {}),
      ...(typeof normalizedArgs.connectionId === "string"
        ? { connectionId: normalizedArgs.connectionId }
        : {}),
    });

    if (!portResult.ok) {
      outcome = mapPortErrorToToolOutcome(portResult.error);
    } else {
      const sanitized = sanitizeMetadataDiagnostics(portResult.data);
      outcome = sanitized.ok
        ? {
            ok: true,
            result: buildToolSuccessResult({ ...sanitized.data }),
          }
        : mapPortErrorToToolOutcome(sanitized.error);
    }
  } else {
    const portResult = await port.cancelMetadataWait({
      userId: options.authContext.userId,
      trustedContext: options.authContext.trustedContext!,
      requestId: normalizedArgs.requestId as string,
      reason: normalizedArgs.reason as string,
    });

    if (!portResult.ok) {
      outcome = mapPortErrorToToolOutcome(portResult.error);
    } else {
      const sanitized = sanitizeCancelMetadataWait(portResult.data);
      outcome = sanitized.ok
        ? {
            ok: true,
            result: buildToolSuccessResult({ ...sanitized.data }),
          }
        : mapPortErrorToToolOutcome(sanitized.error);
    }
  }

  const postAwaitAuth = await recheckAuthContext(
    options.authContext,
    requiredScope,
    options.env,
    nowSeconds(),
  );
  if (!postAwaitAuth.ok) {
    return {
      ok: false,
      httpStatus: postAwaitAuth.status,
      error: postAwaitAuth.error,
      message: postAwaitAuth.message,
      ...(postAwaitAuth.requiredScope !== undefined
        ? { requiredScope: postAwaitAuth.requiredScope }
        : {}),
    };
  }

  if (store !== null && storeKey !== undefined && fingerprint !== undefined) {
    await store.set(storeKey, {
      fingerprint,
      outcomeJson: JSON.stringify(outcome),
    });
  }

  return outcome;
}
