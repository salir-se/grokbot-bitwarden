/**
 * Pure view of the access page session: one function maps what the server reported to what
 * the page shows. No DOM, no sockets, no imports — the same module runs in tests and in the
 * bundled page script.
 */

export type SessionState =
  "opened" | "unlocked" | "awaiting_confirmation" | "active" | "suspended" | "revoked";

export interface SessionChallenge {
  readonly code: string | null;
  readonly id?: string;
  readonly expiresAt?: number;
  readonly expiresInMs: number;
}

/** What the server's state message tells this page about its own session. */
export interface SessionSnapshot {
  readonly state: SessionState;
  readonly account: string | null;
  readonly challenge: SessionChallenge | null;
  readonly terminalReason?: "pairing_expired" | null;
}

/** What the page shows for one snapshot. */
export interface SessionView {
  readonly message: string;
  /** The confirmation code formatted for reading aloud, or null when none is shown. */
  readonly code: string | null;
  /** Time left before the code expires, rounded up to whole seconds, or null. */
  readonly expiresIn: string | null;
  /** Whether the Show a new code control is offered for the current challenge. */
  readonly showRenew: boolean;
}

/** "123456" becomes "123-456"; anything else is not a code and stays unreadable. */
export function formatCode(code: string): string | null {
  return /^[0-9]{6}$/.test(code) ? `${code.slice(0, 3)}-${code.slice(3)}` : null;
}

/** A countdown like "2:00" that never goes below zero. */
export function formatCountdown(expiresInMs: number): string {
  const seconds = Math.max(0, Math.ceil(expiresInMs / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function sessionView(snapshot: SessionSnapshot): SessionView {
  const { state, account, challenge } = snapshot;
  const pending = ["opened", "unlocked", "awaiting_confirmation"].includes(state);
  const code =
    challenge === null ||
    challenge.code === null ||
    !Number.isFinite(challenge.expiresInMs) ||
    challenge.expiresInMs <= 0
      ? null
      : formatCode(challenge.code);

  if (pending && code !== null) {
    return {
      message: `Tell Grok Bot this code: ${code} — it expires in ${formatCountdown(challenge!.expiresInMs)}`,
      code,
      expiresIn: formatCountdown(challenge!.expiresInMs),
      showRenew: true,
    };
  }
  if (state === "awaiting_confirmation" || (pending && challenge !== null)) {
    return {
      message:
        challenge !== null && challenge.expiresInMs <= 0
          ? "This code is no longer valid. Unlock Bitwarden for a new code."
          : "Unlock Bitwarden and press Show a new code, or return to the tab that showed it.",
      code: null,
      expiresIn: null,
      showRenew: true,
    };
  }
  if (state === "unlocked") {
    return {
      message: account ? `Bitwarden unlocked as ${account}` : "Bitwarden unlocked",
      code: null,
      expiresIn: null,
      showRenew: false,
    };
  }
  if (state === "active") {
    return {
      message: "Access active while this page is connected",
      code: null,
      expiresIn: null,
      showRenew: false,
    };
  }
  if (state === "suspended") {
    return {
      message: "Reconnect: unlock Bitwarden again to continue",
      code: null,
      expiresIn: null,
      showRenew: false,
    };
  }
  if (state === "revoked") {
    return {
      message:
        snapshot.terminalReason === "pairing_expired"
          ? "Pairing time expired. Ask Grok Bot for a new link."
          : "This access page was disconnected. Ask Grok Bot for a new link.",
      code: null,
      expiresIn: null,
      showRenew: false,
    };
  }
  return {
    message: "Not connected to Bitwarden yet",
    code: null,
    expiresIn: null,
    showRenew: false,
  };
}
