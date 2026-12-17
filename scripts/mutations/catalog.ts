import { readFileSync } from "node:fs";

export interface Fault {
  id: string;
  source: string;
  test: string;
  find: string;
  replacement: string;
  detector?: string;
  boundary?: string;
}

const relay = "packages/ap-relay";
const browser = "packages/browser-receiver";
const cli = "packages/cli";
const common = "packages/common";
const mcp = "packages/mcp-plugin";

function pair(pkg: string, file: string, suite = file) {
  return {
    source: pkg + "/" + (file.startsWith("pairing-app/") ? "" : "src/") + file + ".ts",
    test: pkg + "/test/" + suite + ".test.ts",
  };
}

// Each fault identifies the expected failing scenario. An unrelated red test earns no credit.
// Keep these in the order of the December 2026 audit for a reviewable one-to-one mapping.
function known(
  id: string,
  files: Pick<Fault, "source" | "test">,
  find: string,
  replacement: string,
  detector: string,
): Fault {
  return { id, ...files, find, replacement, detector };
}

const policy = pair(common, "approval-policy");
export const audited = [
  known(
    "advertised-capacity",
    pair(relay, "core/health", "relay"),
    "maxNoisePayloadBytes: MAX_NOISE_MESSAGE_BYTES,",
    "maxNoisePayloadBytes: MAX_NOISE_MESSAGE_BYTES + 1,",
    "a peer can confirm",
  ),
  known(
    "message-size",
    pair(relay, "core/protocol", "relay"),
    "MAX_NOISE_MESSAGE_BYTES = 65_535",
    "MAX_NOISE_MESSAGE_BYTES = 65_536",
    "relay accepts complete Noise",
  ),
  known(
    "declined-suggestion",
    pair(browser, "hosted-teaching"),
    "if (!approved) this.clear();",
    "if (!approved) return { reviewed: true } as const;",
    "declining a field suggestion",
  ),
  known(
    "consumed-operation",
    pair(browser, "hosted-browser"),
    "this.#consumed.has(binding.operation_id) ||",
    "",
    "input dispatch forwards",
  ),
  known(
    "browser-receipt",
    pair(browser, "trusted-extension-fill"),
    "fields.length !== requested.length ||\n                [...fields].sort().join() !== [...requested].sort().join()",
    "false",
    "a receipt for a different field",
  ),
  known(
    "handoff-origin",
    pair(cli, "session"),
    "https://gbb.salir.one",
    "https://other.example.test",
    "one-time handoff goes only",
  ),
  known(
    "grant-prefix",
    pair(common, "ids", "common"),
    'grant: "bwg_"',
    'grant: "bwx_"',
    "each kind of reference",
  ),
  known(
    "repeat-redaction",
    pair(common, "redaction", "common"),
    "{64}\\b/g",
    "{64}\\b/",
    "a repeated pairing token",
  ),
  known(
    "request-identity",
    pair(common, "bootstrap", "request-id"),
    "host_intent_id: hostIntentId",
    'host_intent_id: "same"',
    "binds wire UUIDs",
  ),
  known(
    "empty-bootstrap",
    pair(common, "bootstrap"),
    "SecretBytes.fromBytes(plaintext)",
    "SecretBytes.fromBytes(plaintext.slice(0, 0))",
    "seals fresh randomized",
  ),
  known(
    "early-totp",
    pair(common, "totp"),
    "Math.floor(timestampMs / 1000)",
    "Math.round(timestampMs / 1000)",
    "a retry in the next",
  ),
  known(
    "lost-diagnostics",
    pair(common, "telemetry"),
    "console.error(serialized);",
    'console.error("{}");',
    "operators can distinguish",
  ),
  known(
    "device-code-reuse",
    pair(common, "bitwarden/client"),
    'fields.set("newDeviceOtp", input.newDeviceOtp);',
    'fields.set("newDeviceOtp", input.newDeviceOtp); fields.set("twoFactorToken", input.newDeviceOtp);',
    "includes the new-device OTP",
  ),
  known(
    "invitation-expiry",
    pair(common, "hosted-delivery", "hosted-enrollment"),
    "HOSTED_INVITATION_MS = 120_000",
    "HOSTED_INVITATION_MS = 180_000",
    "an unconfirmed browser",
  ),
  known(
    "allowance-deadline",
    policy,
    "nowMs >= allowance.expiresAtMs",
    "nowMs > allowance.expiresAtMs",
    "expires a time-boxed allowance",
  ),
  known(
    "allowance-rounding",
    policy,
    "nowMs >= allowance.expiresAtMs",
    "Math.round(nowMs / 1000) * 1000 >= allowance.expiresAtMs",
    "expires a time-boxed allowance",
  ),
  known(
    "future-grant",
    policy,
    "allowance.grantedAtMs > nowMs ||",
    "",
    "rejects future-dated allowances",
  ),
  known(
    "orphan-keys",
    {
      source: "migrations/0001_initial_schema.sql",
      test: "packages/e2e-tests/test/migrations.test.ts",
    },
    "REFERENCES provider_connection(connection_id) ON DELETE CASCADE",
    "REFERENCES provider_connection(connection_id) ON DELETE SET NULL",
    "deleting a connection removes its keys",
  ),
  known(
    "extra-destination",
    pair(mcp, "pairing-page"),
    "connect-src 'self';",
    "connect-src 'self' https://other.example;",
    "access page permits only local",
  ),
  known(
    "origin-prefix",
    pair(mcp, "pairing-room", "public-origin"),
    'if (request.headers.get("origin") !== url.origin) return this.#occupied();',
    'if (!request.headers.get("origin")?.startsWith(url.origin)) return this.#occupied();',
    "page socket accepts the configured origin",
  ),
  known(
    "late-confirmation",
    pair(mcp, "pairing-room", "pairing-binding"),
    "now < session.confirmationExpiresAt",
    "now <= session.confirmationExpiresAt",
    "first use of a confirmation code after 120000 ms",
  ),
  known(
    "email-label",
    pair(mcp, "pairing-app/unlock/view", "unlock-ui"),
    '? "E-mail code"',
    '? "Authenticator code"',
    "Bitwarden asks for E-mail code",
  ),
  known(
    "request-properties",
    pair(mcp, "tools", "pairing-approvals"),
    'required: ["connection", "website"],\n      additionalProperties: false',
    'required: ["connection", "website"],\n      additionalProperties: true',
    "public tool catalog lists both",
  ),
  known(
    "early-retry",
    pair(mcp, "vault-relay"),
    "Math.ceil(waitMs / 1000)",
    "Math.floor(waitMs / 1000)",
    "opens a fresh window",
  ),
  known(
    "early-lockout",
    pair(mcp, "pairing-room", "cli-source"),
    "handoff.attempts >= 5",
    "handoff.attempts >= 4",
    "five-attempt limit after 4 mistakes",
  ),
  known(
    "agent-receipt",
    pair(mcp, "extension-fill"),
    'value.state === "filled" &&',
    "false &&",
    "a partial or overbroad receipt",
  ),
  known(
    "wrong-history",
    pair(mcp, "pairing-app/access-log", "access-log"),
    "fields_filled: fieldRoles(receipt.fields_filled),",
    'fields_filled: ["username","totp"],',
    "owner can export request",
  ),
  known(
    "refused-review",
    pair(mcp, "hosted-delivery"),
    'pending.finish(command.approved && command.share === true ? "share" : command.approved);',
    'pending.finish(command.approved && command.share === true ? "share" : true);',
    "browser cannot override",
  ),
  known(
    "expired-fill",
    pair(mcp, "pairing-app/delivery", "owner-delivery"),
    "this.now() < item.expiresAt",
    "this.now() <= item.expiresAt",
    "an expired approval",
  ),
  known(
    "refused-sharing",
    pair(mcp, "pairing-app/hosted-owner", "hosted-owner"),
    "approved && share ?",
    "share ?",
    "declining a username suggestion",
  ),
  known(
    "lost-request-number",
    { source: common + "/src/owner-source/kdf-worker.ts", test: mcp + "/test/kdf-worker.test.ts" },
    "return { id, ok: false, code };",
    "return { id: 0, ok: false, code };",
    "answers a bad request",
  ),
  known(
    "wrong-companion",
    pair(mcp, "index", "mcp"),
    'service: "mcp-plugin",',
    'service: "wrong",',
    "serves /health endpoint",
  ),
  known(
    "changed-endpoint",
    pair(mcp, "doctor"),
    'endpoint = arg.slice("--endpoint=".length);',
    'endpoint = arg.slice("--endpoint=".length).toUpperCase();',
    "operators can specify the same",
  ),
  known(
    "load-in-hooks",
    { source: "scripts/test-layers.ts", test: "scripts/test/run-tests.test.ts" },
    'case "unit":',
    'case "load": case "unit":',
    "quick checks retain",
  ),
];

export function applyFault(source: string, fault: Fault) {
  const offset = source.indexOf(fault.find);
  if (
    !fault.find ||
    offset < 0 ||
    offset !== source.lastIndexOf(fault.find) ||
    fault.find === fault.replacement
  )
    throw new Error("STALE_TARGET");
  return source.slice(0, offset) + fault.replacement + source.slice(offset + fault.find.length);
}

// Move the boundary by one in simple numeric guards. Restrict generation
// to selected modules and the start of an if condition, away from loops and fixed
// token layouts. Each site has one independent unit file and a reproducible location.
export function boundaries(): Fault[] {
  const candidates: Fault[] = [];
  for (const files of [
    pair(common, "access-unlock"),
    pair(common, "bitwarden/client"),
    pair(common, "bitwarden/enc-string"),
    pair(common, "origin"),
    pair(common, "totp"),
    pair(common, "validators"),
    pair(common, "telemetry"),
    pair(browser, "hosted-browser"),
    pair(browser, "managed-discovery"),
    pair(mcp, "doctor"),
    pair(mcp, "hosted-delivery"),
    pair(mcp, "pairing-room"),
    pair(mcp, "vault-relay"),
  ]) {
    const source = readFileSync(files.source, "utf8");
    for (const match of source.matchAll(/^( +if \([\w.#]+ )([<>]=?)( \d+)(?=\)| &&| \|\|)/gm)) {
      const find = match[0];
      if (source.indexOf(find) !== source.lastIndexOf(find)) continue;
      const line = source.slice(0, match.index).split("\n").length;
      const op = match[2]!;
      // A size is always nonnegative. Moving > 0 to >= 0 would break setup for
      // every empty collection. Instead require two entries where one sufficed.
      const replacement =
        op === ">" && match[3] === " 0" ? "> 1" : (op.length === 1 ? op + "=" : op[0]!) + match[3]!;
      candidates.push({
        ...files,
        id: "boundary-" + files.source.split("/").at(-1) + "-" + line,
        find,
        replacement: match[1]! + replacement,
        boundary: op + match[3]! + " → " + replacement,
      });
    }
  }
  return candidates;
}

export function rotate(day: number): Fault[] {
  const candidates = boundaries();
  const count = 6;
  if (candidates.length < count) throw new Error("INSUFFICIENT_TARGETS");
  return Array.from(
    { length: count },
    (_, i) => candidates[(day * count + i) % candidates.length]!,
  );
}
