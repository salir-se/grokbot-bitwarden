/**
 * Canonical ErrorCode and NextAction enums from docs/spec/06-tool-contracts.md §6.0.
 */

export const ERROR_CODES = [
  "FEATURE_DISABLED",
  "FEATURE_UNAVAILABLE",
  "INVALID_ARGUMENT",
  "INSECURE_ORIGIN",
  "NOT_CONNECTED",
  "CONNECTION_REVOKED",
  "CONNECTION_AMBIGUOUS",
  "PAIRING_FAILED",
  "RELAY_UNAVAILABLE",
  "USER_CLIENT_OFFLINE",
  "USER_CLIENT_LOCKED",
  "APPROVAL_DENIED",
  "APPROVAL_TIMEOUT",
  "CREDENTIAL_NOT_FOUND",
  "CREDENTIAL_AMBIGUOUS",
  "HOST_MISMATCH",
  "GRANT_GONE",
  "GRANT_EXPIRED",
  "GRANT_PENDING",
  "PAGE_NOT_ACTIVE",
  "UNSUPPORTED_PAGE",
  "NO_LOGIN_FORM",
  "FILL_FAILED",
  "TOTP_UNAVAILABLE",
  "RATE_LIMITED",
  "SIGNUP_ALREADY_COMPLETED",
  "PROTOCOL_ERROR",
  "INTERNAL",
  "FILL_IN_PROGRESS",
  "SUBMISSION_UNKNOWN",
  "APPROVAL_POLICY_UNVERIFIED",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const NEXT_ACTIONS = [
  "retry",
  "retry_after",
  "re_request_logins",
  "use_secure_form",
  "request_connect",
  "reconnect",
  "wait_user_client",
  "navigate_to_form",
  "request_box_help",
  "use_vault_save_login",
  "ask_user",
  "none",
] as const;

export type NextAction = (typeof NEXT_ACTIONS)[number];

export interface KeychainError {
  readonly code: ErrorCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly retry_after_s?: number;
  readonly next_action: NextAction;
  readonly details?: Record<string, string | number | boolean>;
}
