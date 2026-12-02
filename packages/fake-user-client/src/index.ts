import { type ErrorCode, SecretBytes } from "@grokbot-bitwarden/common";

export type FakeUserClientMode =
  "approve" | "deny" | "timeout" | "locked" | "ambiguous" | "not_found" | "auto_approve_cached";

export type ApprovalSource = "fresh_human" | "cached";

export interface FakeVaultItemInput {
  readonly internalItemId: string;
  readonly name: string;
  readonly hosts: readonly string[];
  readonly username: string | SecretBytes;
  readonly password: string | SecretBytes;
  readonly totpSeed?: string | SecretBytes;
}

export interface FakeVaultItem {
  readonly internalItemId: string;
  readonly name: string;
  readonly hosts: readonly string[];
  readonly username: SecretBytes;
  readonly password: SecretBytes;
  readonly totpSeed?: SecretBytes;
}

export interface FakeUserClientOptions {
  readonly mode?: FakeUserClientMode;
  readonly items?: readonly FakeVaultItemInput[];
  readonly supportsDiscovery?: boolean;
  readonly approvalDelayMs?: number;
}

export interface CredentialRequestInput {
  readonly requestId: string;
  readonly domain: string;
  readonly itemId?: string;
}

export interface ApprovedCredentialPayload {
  readonly username: SecretBytes;
  readonly password: SecretBytes;
  readonly totpSeed?: SecretBytes;
}

export type CredentialRequestResponse =
  | {
      readonly status: "approved";
      readonly requestId: string;
      readonly domain: string;
      readonly internalItemId: string;
      readonly freshHumanApproval: boolean;
      readonly approvalSource: ApprovalSource;
      readonly credential: ApprovedCredentialPayload;
    }
  | {
      readonly status: "denied";
      readonly requestId: string;
      readonly errorCode: Extract<ErrorCode, "APPROVAL_DENIED">;
    }
  | {
      readonly status: "timeout";
      readonly requestId: string;
      readonly errorCode: Extract<ErrorCode, "APPROVAL_TIMEOUT">;
    }
  | {
      readonly status: "locked";
      readonly requestId: string;
      readonly errorCode: Extract<ErrorCode, "USER_CLIENT_LOCKED">;
    }
  | {
      readonly status: "ambiguous";
      readonly requestId: string;
      readonly errorCode: Extract<ErrorCode, "CREDENTIAL_AMBIGUOUS">;
      readonly matchCount: number;
    }
  | {
      readonly status: "not_found";
      readonly requestId: string;
      readonly errorCode: Extract<ErrorCode, "CREDENTIAL_NOT_FOUND">;
    };

export interface DiscoverItemsInput {
  readonly query: string;
  readonly limit?: number;
}

export interface DiscoveredItemMetadata {
  readonly internalItemId: string;
  readonly name: string;
  readonly hosts: readonly string[];
}

export type DiscoverItemsResponse =
  | {
      readonly status: "ok";
      readonly items: readonly DiscoveredItemMetadata[];
      readonly truncated: boolean;
    }
  | {
      readonly status: "unsupported";
      readonly errorCode: Extract<ErrorCode, "FEATURE_UNAVAILABLE">;
    }
  | {
      readonly status: "locked";
      readonly errorCode: Extract<ErrorCode, "USER_CLIENT_LOCKED">;
    };

const CANARY_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const MAX_DISCOVERY_LIMIT = 10;

function generateCanaryPassword(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);

  let suffix = "";
  for (const byte of bytes) {
    suffix += CANARY_ALPHABET[byte % CANARY_ALPHABET.length] ?? "A";
  }

  return `CNRY-${suffix}`;
}

export interface CanaryVaultItemOverrides {
  readonly internalItemId?: string;
  readonly name?: string;
  readonly hosts?: readonly string[];
  readonly username?: string | SecretBytes;
  readonly password?: string | SecretBytes;
  readonly totpSeed?: string | SecretBytes | undefined;
}

export function createCanaryVaultItem(
  overrides: CanaryVaultItemOverrides = {},
): FakeVaultItemInput {
  const resolvedTotpSeed = "totpSeed" in overrides ? overrides.totpSeed : "JBSWY3DPEHPK3PXP";

  return {
    internalItemId: overrides.internalItemId ?? "bw-canary-item-001",
    name: overrides.name ?? "Canary Login Lab",
    hosts: overrides.hosts ?? ["login-lab.example.test"],
    username: overrides.username ?? "canary.user@example.test",
    password: overrides.password ?? generateCanaryPassword(),
    ...(resolvedTotpSeed !== undefined ? { totpSeed: resolvedTotpSeed } : {}),
  };
}

function toSecretBytes(value: string | SecretBytes): SecretBytes {
  if (value instanceof SecretBytes) {
    return value;
  }

  return SecretBytes.fromUtf8(value);
}

function cloneSecretBytes(secret: SecretBytes): SecretBytes {
  return secret.expose((bytes) => SecretBytes.fromBytes(bytes));
}

function normalizeHost(host: string): string {
  return host.trim().toLowerCase();
}

export class FakeUserClient {
  #mode: FakeUserClientMode;
  #supportsDiscovery: boolean;
  #approvalDelayMs: number;
  #items: FakeVaultItem[] = [];
  #zeroized = false;

  constructor(options: FakeUserClientOptions = {}) {
    this.#mode = options.mode ?? "approve";
    this.#supportsDiscovery = options.supportsDiscovery ?? true;
    this.#approvalDelayMs = Math.max(0, options.approvalDelayMs ?? 0);

    for (const item of options.items ?? []) {
      this.addItem(item);
    }
  }

  get itemCount(): number {
    return this.#items.length;
  }

  get isZeroized(): boolean {
    if (this.#items.length === 0) {
      return this.#zeroized;
    }

    return this.#items.every(
      (item) =>
        item.username.isZeroized &&
        item.password.isZeroized &&
        (item.totpSeed ? item.totpSeed.isZeroized : true),
    );
  }

  getMode(): FakeUserClientMode {
    return this.#mode;
  }

  setMode(mode: FakeUserClientMode): void {
    this.#mode = mode;
  }

  getSupportsDiscovery(): boolean {
    return this.#supportsDiscovery;
  }

  addItem(input: FakeVaultItemInput): void {
    const normalizedHosts = input.hosts.map(normalizeHost);
    const vaultItem: FakeVaultItem = {
      internalItemId: input.internalItemId,
      name: input.name,
      hosts: normalizedHosts,
      username: toSecretBytes(input.username),
      password: toSecretBytes(input.password),
      ...(input.totpSeed !== undefined ? { totpSeed: toSecretBytes(input.totpSeed) } : {}),
    };

    this.#items.push(vaultItem);
    this.#zeroized = false;
  }

  async handleCredentialRequest(
    request: CredentialRequestInput,
  ): Promise<CredentialRequestResponse> {
    if (this.#approvalDelayMs > 0) {
      await Bun.sleep(this.#approvalDelayMs);
    }

    const normalizedDomain = normalizeHost(request.domain);

    switch (this.#mode) {
      case "deny":
        return {
          status: "denied",
          requestId: request.requestId,
          errorCode: "APPROVAL_DENIED",
        };
      case "timeout":
        return {
          status: "timeout",
          requestId: request.requestId,
          errorCode: "APPROVAL_TIMEOUT",
        };
      case "locked":
        return {
          status: "locked",
          requestId: request.requestId,
          errorCode: "USER_CLIENT_LOCKED",
        };
      case "not_found":
        return {
          status: "not_found",
          requestId: request.requestId,
          errorCode: "CREDENTIAL_NOT_FOUND",
        };
      case "ambiguous": {
        const domainMatches = this.#findMatchingItems(normalizedDomain, request.itemId);
        return {
          status: "ambiguous",
          requestId: request.requestId,
          errorCode: "CREDENTIAL_AMBIGUOUS",
          matchCount: Math.max(2, domainMatches.length),
        };
      }
      case "approve":
      case "auto_approve_cached": {
        const matches = this.#findMatchingItems(normalizedDomain, request.itemId);

        if (matches.length === 0) {
          return {
            status: "not_found",
            requestId: request.requestId,
            errorCode: "CREDENTIAL_NOT_FOUND",
          };
        }

        if (matches.length > 1) {
          return {
            status: "ambiguous",
            requestId: request.requestId,
            errorCode: "CREDENTIAL_AMBIGUOUS",
            matchCount: matches.length,
          };
        }

        const matched = matches[0]!;
        const freshHumanApproval = this.#mode === "approve";
        const credential: ApprovedCredentialPayload = {
          username: cloneSecretBytes(matched.username),
          password: cloneSecretBytes(matched.password),
          ...(matched.totpSeed !== undefined
            ? { totpSeed: cloneSecretBytes(matched.totpSeed) }
            : {}),
        };

        return {
          status: "approved",
          requestId: request.requestId,
          domain: normalizedDomain,
          internalItemId: matched.internalItemId,
          freshHumanApproval,
          approvalSource: freshHumanApproval ? "fresh_human" : "cached",
          credential,
        };
      }
    }
  }

  async handleDiscoverItems(input: DiscoverItemsInput): Promise<DiscoverItemsResponse> {
    if (!this.#supportsDiscovery) {
      return {
        status: "unsupported",
        errorCode: "FEATURE_UNAVAILABLE",
      };
    }

    if (this.#mode === "locked") {
      return {
        status: "locked",
        errorCode: "USER_CLIENT_LOCKED",
      };
    }

    const normalizedQuery = input.query.trim().toLowerCase();
    const rawLimit =
      typeof input.limit === "number" && Number.isFinite(input.limit)
        ? input.limit
        : MAX_DISCOVERY_LIMIT;
    const clampedLimit = Math.min(MAX_DISCOVERY_LIMIT, Math.max(1, Math.floor(rawLimit)));

    const matched = this.#items.filter((item) => {
      if (normalizedQuery.length === 0) {
        return true;
      }

      if (item.name.toLowerCase().includes(normalizedQuery)) {
        return true;
      }

      return item.hosts.some((host) => host.includes(normalizedQuery));
    });

    const items: DiscoveredItemMetadata[] = matched.slice(0, clampedLimit).map((item) => ({
      internalItemId: item.internalItemId,
      name: item.name,
      hosts: [...item.hosts],
    }));

    return {
      status: "ok",
      items,
      truncated: matched.length > clampedLimit,
    };
  }

  zeroizeAll(): void {
    for (const item of this.#items) {
      item.username.zeroize();
      item.password.zeroize();
      item.totpSeed?.zeroize();
    }

    this.#zeroized = true;
  }

  #findMatchingItems(normalizedDomain: string, itemId?: string): readonly FakeVaultItem[] {
    return this.#items.filter((item) => {
      if (!item.hosts.includes(normalizedDomain)) {
        return false;
      }

      if (itemId !== undefined && item.internalItemId !== itemId) {
        return false;
      }

      return true;
    });
  }
}
