import { redactLeakedTokens } from "@salir/gbb-common";
import type { RedactionResult } from "@salir/gbb-common";

export const MCP_PLUGIN_TRACK = "track2_public_mcp_companion" as const;

export const MAX_SCAN_NODES = 10_000 as const;

export type LeakedTokenKind = RedactionResult["matchedKinds"][number];

export type PairingClientType = "cli" | "desktop";

export type ConnectionStatusState = "unpaired" | "paired" | "locked" | "offline" | "noise_desync";

export interface McpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: "object";
    readonly properties: Readonly<Record<string, unknown>>;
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
}

export type ToolExecutionOutcome =
  | { readonly ok: true; readonly result: McpToolCallResult }
  | {
      readonly ok: false;
      readonly code: "INVALID_PARAMS" | "LEAKED_TOKEN_REJECTED";
      readonly message: string;
      readonly matchedKinds?: ReadonlyArray<LeakedTokenKind>;
    };

export const MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "bitwarden_pairing_guide",
    description:
      "Returns step-by-step instructions for pairing Bitwarden Agent Access (`aac listen`) with Grok Bot without pasting secrets into chat.",
    inputSchema: {
      type: "object",
      properties: {
        clientType: {
          type: "string",
          enum: ["cli", "desktop"],
          description: "Optional Bitwarden UserClient type (defaults to cli).",
        },
        connectCardActive: {
          type: "boolean",
          description: "Whether a Grok Bot Connect Card pairing session is currently active.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "bitwarden_connection_status",
    description:
      "Returns structured non-secret status guidance explaining Track 1 native provider requirements and safe next actions for Bitwarden logins.",
    inputSchema: {
      type: "object",
      properties: {
        connectionState: {
          type: "string",
          enum: ["unpaired", "paired", "locked", "offline", "noise_desync"],
          description: "Optional observed non-secret connection state.",
        },
        connectCardActive: {
          type: "boolean",
          description: "Whether a Grok Bot Connect Card pairing session is currently active.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "bitwarden_scrub_text",
    description:
      "Scans diagnostic text with SEC-5 leaked-token redaction and returns redacted text plus matched token kinds so users and agents can verify logs are clean before sharing.",
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Diagnostic text or log snippet to scrub before sharing.",
        },
        connectCardActive: {
          type: "boolean",
          description: "When true, also redacts active XXX-XXX-XXX rendezvous codes.",
        },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
];

const VALID_CLIENT_TYPES = new Set<string>(["cli", "desktop"]);
const VALID_CONNECTION_STATES = new Set<string>([
  "unpaired",
  "paired",
  "locked",
  "offline",
  "noise_desync",
]);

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
    matchedKinds: leakedKinds,
  };
}

function buildPairingGuide(clientType: PairingClientType): McpToolCallResult {
  const clientLaunchStep =
    clientType === "desktop"
      ? "Open Bitwarden Desktop (with Agent Access enabled) or run `aac listen` on the Vault Owner's device."
      : "Start Bitwarden Agent Access on the Vault Owner's device by running `aac listen`.";

  const payload = {
    track: MCP_PLUGIN_TRACK,
    secretHandling: "none",
    guidanceOnly: true,
    nativeAutofillAvailable: false,
    availabilityNotice:
      "Native Bitwarden integration and its Connect Card are unavailable in this checkout. The following steps describe future setup after platform access and security verification; do not generate or submit a pairing token for this companion.",
    clientType,
    steps: [
      clientLaunchStep,
      "Open the Grok Bot Connect Card in the UI to initiate a fresh Noise_NNpsk2 pairing session.",
      "Complete the pairing handshake strictly inside the Connect Card without pasting tokens into chat.",
      "When Grok Bot requests a Bitwarden login, review and explicitly approve the prompt inside Bitwarden.",
      "For zero-plaintext browser autofill, use the Track 1 native provider (packages/fill-executor); this Track 2 MCP companion never handles credentials.",
    ],
    securityReminder:
      "Security policy (SEC-5): never paste Bitwarden PSK pairing tokens, Connect Card rendezvous codes, or BW_SESSION keys into chat or MCP tool arguments.",
  };

  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
  };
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
        "Run `bitwarden_pairing_guide` for step-by-step pairing instructions.",
        "Start `aac listen` on the Vault Owner's device and pair via the Grok Bot Connect Card.",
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

  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
  };
}

function buildScrubTextResult(text: string, connectCardActive: boolean): McpToolCallResult {
  const redaction = redactLeakedTokens(text, { connectCardActive });

  const payload = {
    redacted: redaction.redacted,
    matched: redaction.matched,
    matchedKinds: redaction.matchedKinds,
    safeToShare: !redaction.matched,
  };

  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
  };
}

export function executeToolCall(
  name: string,
  args: Readonly<Record<string, unknown>>,
): ToolExecutionOutcome {
  if (args.connectCardActive !== undefined && typeof args.connectCardActive !== "boolean") {
    return {
      ok: false,
      code: "INVALID_PARAMS",
      message: "`connectCardActive` must be a boolean when provided.",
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
      };
    }

    if (typeof args.text !== "string") {
      return {
        ok: false,
        code: "INVALID_PARAMS",
        message: "bitwarden_scrub_text requires a string `text` argument.",
      };
    }

    return {
      ok: true,
      result: buildScrubTextResult(args.text, connectCardActive),
    };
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
    };
  }

  if (name === "bitwarden_pairing_guide") {
    const rawClientType = args.clientType ?? "cli";

    if (typeof rawClientType !== "string" || !VALID_CLIENT_TYPES.has(rawClientType)) {
      return {
        ok: false,
        code: "INVALID_PARAMS",
        message: "bitwarden_pairing_guide `clientType` must be 'cli' or 'desktop'.",
      };
    }

    return {
      ok: true,
      result: buildPairingGuide(rawClientType as PairingClientType),
    };
  }

  if (name === "bitwarden_connection_status") {
    const rawState = args.connectionState ?? "unpaired";

    if (typeof rawState !== "string" || !VALID_CONNECTION_STATES.has(rawState)) {
      return {
        ok: false,
        code: "INVALID_PARAMS",
        message:
          "bitwarden_connection_status `connectionState` must be one of: unpaired, paired, locked, offline, noise_desync.",
      };
    }

    return {
      ok: true,
      result: buildConnectionStatus(rawState as ConnectionStatusState),
    };
  }

  const safeName = redactLeakedTokens(name, { connectCardActive: true }).redacted;

  return {
    ok: false,
    code: "INVALID_PARAMS",
    message: `Unknown MCP tool: ${safeName}`,
  };
}
