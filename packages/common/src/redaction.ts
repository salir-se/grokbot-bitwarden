/**
 * Pairing token and session key detection & redaction patterns (SEC-5, G-07, T-SEC-03).
 */

const PSK_TOKEN_RE = /\b[0-9a-fA-F]{64}_[0-9a-fA-F]{64}\b/g;
const RENDEZVOUS_CODE_RE = /\b[A-Za-z0-9]{3}-[A-Za-z0-9]{3}-[A-Za-z0-9]{3}\b/g;
const BW_SESSION_RE = /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{86}==(?![A-Za-z0-9+/=])/g;

export interface RedactionResult {
  readonly redacted: string;
  readonly matched: boolean;
  readonly matchedKinds: ReadonlyArray<"psk_token" | "rendezvous_code" | "bw_session">;
}

export function redactLeakedTokens(
  input: string,
  options: { readonly connectCardActive?: boolean } = {},
): RedactionResult {
  const matchedKinds: Array<"psk_token" | "rendezvous_code" | "bw_session"> = [];
  let output = input;

  PSK_TOKEN_RE.lastIndex = 0;
  if (PSK_TOKEN_RE.test(output)) {
    matchedKinds.push("psk_token");
    output = output.replace(PSK_TOKEN_RE, "[REDACTED_PSK_TOKEN]");
  }
  PSK_TOKEN_RE.lastIndex = 0;

  RENDEZVOUS_CODE_RE.lastIndex = 0;
  if (options.connectCardActive && RENDEZVOUS_CODE_RE.test(output)) {
    matchedKinds.push("rendezvous_code");
    output = output.replace(RENDEZVOUS_CODE_RE, "[REDACTED_RENDEZVOUS_CODE]");
  }
  RENDEZVOUS_CODE_RE.lastIndex = 0;

  BW_SESSION_RE.lastIndex = 0;
  if (BW_SESSION_RE.test(output)) {
    matchedKinds.push("bw_session");
    output = output.replace(BW_SESSION_RE, "[REDACTED_BW_SESSION]");
  }
  BW_SESSION_RE.lastIndex = 0;

  return {
    redacted: output,
    matched: matchedKinds.length > 0,
    matchedKinds,
  };
}
