/**
 * @grokbot-bitwarden/fill-executor
 * Host-side isolated Bun daemon holding transient SecretBytes grants in RAM
 * and filling login forms via host-only Unix-socket CDP (ADR-002, ADR-008, ADR-010).
 */

import type { ConnectionId, GrantId, ItemRef, SecretBytes } from "@grokbot-bitwarden/common";

export interface KmsProvider {
  readonly providerName: string;
  wrapDek(plaintextDek: SecretBytes): Promise<Uint8Array>;
  unwrapDek(wrappedDek: Uint8Array): Promise<SecretBytes>;
}

export interface AgentAccessTransport {
  readonly protocolVersion: "v0";
  connect(connectionId: ConnectionId, relayUrl: string): Promise<void>;
  disconnect(connectionId: ConnectionId): Promise<void>;
}

export interface FillRequest {
  readonly entryId: GrantId;
  readonly siteOrigin: string;
  readonly mode: "login" | "totp_only" | "fill_new_password";
  readonly submit: boolean;
}

export interface FillOutcome {
  readonly submitted: boolean;
  readonly fieldsFilled: ReadonlyArray<"username" | "password" | "totp">;
}

export interface FillBackend {
  readonly backendKind: "f1_host_cdp" | "f2_extension_api";
  fill(request: FillRequest, credential: SecretBytes): Promise<FillOutcome>;
}

export interface EphemeralItemDiscoveryEntry {
  readonly itemRef: ItemRef;
  readonly name: string;
  readonly hosts: ReadonlyArray<string>;
  readonly expiresAtMs: number;
}
