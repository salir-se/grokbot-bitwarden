/**
 * User-side unlock boundary for a Bitwarden release.
 * A retained record, MCP token, or reconnect cannot authorize a release.
 * Hardware key, Google authentication, and Bitwarden Authenticator are named
 * and refused here; this module does not call those providers.
 */

export const ABRUPT_LOSS_CEILING_MS = 5_000;

export const SOURCE_MODES = ["webpage", "cli"] as const;
export type SourceMode = (typeof SOURCE_MODES)[number];

export const UNLOCK_KINDS = [
  "live_source",
  "hardware_key",
  "google_authentication",
  "bitwarden_authenticator",
] as const;
export type UnlockKind = (typeof UNLOCK_KINDS)[number];

export const RESERVED_UNLOCK_KINDS = [
  "hardware_key",
  "google_authentication",
  "bitwarden_authenticator",
] as const;
export type ReservedUnlockKind = (typeof RESERVED_UNLOCK_KINDS)[number];

const RESERVED_UNLOCK_KIND_SET: ReadonlySet<string> = new Set(RESERVED_UNLOCK_KINDS);

export function isReservedUnlockKind(kind: string): kind is ReservedUnlockKind {
  return RESERVED_UNLOCK_KIND_SET.has(kind);
}

export interface RetainedAccessRecord {
  readonly connectionId: string;
  readonly sourceMode: SourceMode;
  readonly sourceGeneration: number;
  readonly submitted: boolean;
}

/** A caller may attach a vendor result. The decision never invokes it. */
export interface UnlockProviderClaim {
  readonly verified: boolean;
  readonly invoke?: () => void;
}

export interface UnlockProof {
  readonly kind: UnlockKind;
  readonly current: boolean;
  readonly providerClaim?: UnlockProviderClaim;
}

export interface SourcePresence {
  readonly mode: SourceMode;
  readonly generation: number;
  readonly authoritative: boolean;
  readonly explicitlySelected: boolean;
  readonly closed: boolean;
  readonly locked: boolean;
  readonly unlockWithdrawn: boolean;
  readonly lastProofAtMs: number | null;
  readonly fenced: boolean;
}

export interface AccessRequest {
  readonly nowMs: number;
  readonly retained: RetainedAccessRecord;
  readonly mcpTokenPresent: boolean;
  readonly reconnected: boolean;
  readonly sources: readonly SourcePresence[];
  readonly unlockProof: UnlockProof | null;
  readonly requiredUnlockKind?: UnlockKind;
}

export type AccessRefusalCode =
  | "UNLOCK_REQUIRED"
  | "SOURCE_CLOSED"
  | "VAULT_LOCKED"
  | "UNLOCK_WITHDRAWN"
  | "SOURCE_EXPIRED"
  | "SOURCE_NOT_AUTHORITATIVE"
  | "MULTIPLE_AUTHORITATIVE_SOURCES"
  | "UNLOCK_KIND_RESERVED"
  | "SUBMITTED_RETAINED";

export type AccessDecision =
  | {
      readonly allowed: false;
      readonly code: AccessRefusalCode;
      readonly newRelease: false;
      readonly submittedRetained: boolean;
    }
  | {
      readonly allowed: true;
      readonly newRelease: true;
      readonly submittedRetained: false;
      readonly sourceMode: SourceMode;
      readonly sourceGeneration: number;
    };

export interface SourceSelection {
  readonly beforeCliAuthoritative: readonly SourcePresence[];
  readonly sources: readonly SourcePresence[];
  readonly authoritativeMode: "cli";
}

function refuse(code: AccessRefusalCode, submittedRetained = false): AccessDecision {
  return { allowed: false, code, newRelease: false, submittedRetained };
}

function isSourceMode(value: string): value is SourceMode {
  return value === "webpage" || value === "cli";
}

function copySource(source: SourcePresence): SourcePresence {
  return {
    mode: source.mode,
    generation: source.generation,
    authoritative: source.authoritative === true,
    explicitlySelected: source.explicitlySelected === true,
    closed: source.closed === true,
    locked: source.locked === true,
    unlockWithdrawn: source.unlockWithdrawn === true,
    lastProofAtMs:
      typeof source.lastProofAtMs === "number" && Number.isFinite(source.lastProofAtMs)
        ? source.lastProofAtMs
        : null,
    fenced: source.fenced === true,
  };
}

function nextGeneration(sources: readonly SourcePresence[]): number {
  const highest = sources.reduce((max, source) => Math.max(max, source.generation), 0);
  if (!Number.isSafeInteger(highest) || highest < 1) return 1;
  return highest + 1;
}

/**
 * Explicit long-term CLI selection. The webpage is fenced before the CLI
 * becomes the only authoritative source.
 */
export function selectLongTermCli(sources: readonly SourcePresence[]): SourceSelection {
  const known = sources.filter((source) => isSourceMode(source.mode)).map(copySource);
  const fencedPages = known
    .filter((source) => source.mode === "webpage")
    .map((source) => ({ ...source, authoritative: false, fenced: true }));
  const existingCli = known.filter((source) => source.mode === "cli").at(-1);
  const dormantCli: SourcePresence = existingCli
    ? { ...existingCli, authoritative: false, fenced: false }
    : {
        mode: "cli",
        generation: nextGeneration(known),
        authoritative: false,
        explicitlySelected: true,
        closed: false,
        locked: false,
        unlockWithdrawn: false,
        lastProofAtMs: null,
        fenced: false,
      };
  const promoted: SourcePresence = {
    ...dormantCli,
    authoritative: true,
    explicitlySelected: true,
    fenced: false,
  };

  return {
    beforeCliAuthoritative: [...fencedPages, dormantCli],
    sources: [...fencedPages, promoted],
    authoritativeMode: "cli",
  };
}

/** Allow a new Bitwarden release only while one current user-side source can prove it. */
export function decideBitwardenRelease(input: AccessRequest): AccessDecision {
  if (input.retained.submitted === true) {
    return refuse("SUBMITTED_RETAINED", true);
  }

  if (!Number.isFinite(input.nowMs)) {
    return refuse("UNLOCK_REQUIRED");
  }

  if (input.requiredUnlockKind !== undefined && isReservedUnlockKind(input.requiredUnlockKind)) {
    return refuse("UNLOCK_KIND_RESERVED");
  }

  const proof = input.unlockProof;
  if (proof !== null && isReservedUnlockKind(proof.kind)) {
    return refuse("UNLOCK_KIND_RESERVED");
  }

  const authoritative = input.sources.filter(
    (source) => source.authoritative === true && isSourceMode(source.mode),
  );
  if (authoritative.length === 0) {
    return refuse("UNLOCK_REQUIRED");
  }
  if (authoritative.length > 1) {
    return refuse("MULTIPLE_AUTHORITATIVE_SOURCES");
  }

  const source = copySource(authoritative[0]!);
  if (source.fenced || (source.mode === "cli" && source.explicitlySelected !== true)) {
    return refuse("SOURCE_NOT_AUTHORITATIVE");
  }
  if (
    input.retained.sourceMode !== source.mode ||
    input.retained.sourceGeneration !== source.generation
  ) {
    return refuse("SOURCE_NOT_AUTHORITATIVE");
  }

  if (source.closed) return refuse("SOURCE_CLOSED");
  if (source.locked) return refuse("VAULT_LOCKED");
  if (source.unlockWithdrawn) return refuse("UNLOCK_WITHDRAWN");
  if (proof === null || proof.kind !== "live_source") return refuse("UNLOCK_REQUIRED");
  if (proof.current !== true) return refuse("UNLOCK_WITHDRAWN");

  if (source.lastProofAtMs === null) return refuse("SOURCE_EXPIRED");
  const elapsed = input.nowMs - source.lastProofAtMs;
  if (elapsed < 0 || elapsed > ABRUPT_LOSS_CEILING_MS) return refuse("SOURCE_EXPIRED");

  return {
    allowed: true,
    newRelease: true,
    submittedRetained: false,
    sourceMode: source.mode,
    sourceGeneration: source.generation,
  };
}
