/**
 * Pure view of the unlock form: one function maps the room's session state plus the
 * controller's phase to what the unlock area shows. No DOM, no sockets — the same
 * module runs in tests and in the bundled page script.
 */

import type { UnlockStatus } from "./controller.ts";

/** The session state the room reports, exactly as the room names it. */
export type RoomState =
  "opened" | "unlocked" | "awaiting_confirmation" | "active" | "suspended" | "revoked";

export type CodeLabel = "Authenticator code" | "E-mail code" | "New-device code";

/** What the unlock area of the page shows for one room state plus controller phase. */
export interface UnlockFormView {
  /** Whether the unlock section is visible at all. */
  readonly showSection: boolean;
  /** Whether the region/e-mail/password form is visible. */
  readonly showForm: boolean;
  /** Whether the inputs are disabled while a step runs. */
  readonly busy: boolean;
  /** Whether the one-time code row is visible, and what it asks for. */
  readonly showCode: boolean;
  readonly codeLabel: CodeLabel | null;
  /** Whether the Lock Bitwarden button is visible. */
  readonly showLock: boolean;
  /** The controller's fixed message for the status line, or null. */
  readonly message: string | null;
}

/** Maps the two inputs to the form view; every state is decided here, nowhere else. */
export function unlockFormView(roomState: RoomState, status: UnlockStatus): UnlockFormView {
  if (roomState === "revoked") {
    return {
      showSection: false,
      showForm: false,
      busy: false,
      showCode: false,
      codeLabel: null,
      showLock: false,
      message: null,
    };
  }
  // The vault is unlocked in this browser: only the Lock button remains.
  if (roomState === "unlocked" || roomState === "awaiting_confirmation" || roomState === "active") {
    return {
      showSection: true,
      showForm: false,
      busy: false,
      showCode: false,
      codeLabel: null,
      showLock: true,
      message: status.message,
    };
  }
  // opened and suspended show the form again; suspended explains that unlocking
  // resumes the connection through the binding message next to it.
  if (status.phase === "second_factor" || status.phase === "new_device") {
    return {
      showSection: true,
      showForm: false,
      busy: false,
      showCode: true,
      codeLabel:
        status.phase === "new_device"
          ? "New-device code"
          : status.secondFactor === "email"
            ? "E-mail code"
            : "Authenticator code",
      showLock: false,
      message: status.message,
    };
  }
  return {
    showSection: true,
    showForm: true,
    busy: status.phase === "signing_in" || status.phase === "unlocking",
    showCode: false,
    codeLabel: null,
    showLock: false,
    message: status.message,
  };
}
