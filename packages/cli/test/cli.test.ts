import { expect, test } from "bun:test";

import { parseArguments } from "../src/arguments.ts";
import { createOwnerTerminal, terminalText } from "../src/terminal.ts";
import { createVaultFetch } from "../src/vault.ts";

test("the CLI displays its version unless the owner explicitly requests a command", () => {
  // Given: the published command has no secret-bearing arguments.
  // When: the owner chooses the supported entrypoints.
  // Then: ordinary launch reports a version and only connect starts the source.
  expect(parseArguments([])).toEqual({ command: "version" });
  expect(parseArguments(["connect"])).toEqual({ command: "connect" });
  expect(parseArguments(["--help"])).toEqual({ command: "help" });
  expect(parseArguments(["--version"])).toEqual({ command: "version" });
  for (const args of [
    ["--password", "private"],
    ["--vault", "https://elsewhere.test"],
    ["fill"],
    ["start", "extra"],
  ]) {
    expect(() => parseArguments(args)).toThrow("CLI_ARGUMENTS_INVALID");
  }
});

test("private terminal input is bounded, supports correction, and restores modes on local cancellation", async () => {
  // Given: the terminal owns a private descriptor adapter and a UTF-8 input correction.
  const outputs: string[] = [],
    modes: boolean[] = [];
  let chunk = Buffer.from("pä\u007fss\r");
  const tty = createOwnerTerminal({
    read(target) {
      const size = chunk.copy(target);
      chunk = Buffer.alloc(0);
      return size;
    },
    write(text) {
      outputs.push(text);
    },
    raw(value) {
      modes.push(value);
    },
    close() {},
  });
  // When: the owner corrects the last character and then withdraws a pending read.
  const input = await tty.read("Password:");
  const waiting = tty.read("Next:");
  tty.close();
  // Then: only prompts are written and cancellation cannot leave raw mode enabled.
  expect(input === "pss").toBe(true);
  await expect(waiting).rejects.toThrow("CLI_INPUT_CANCELLED");
  expect(outputs.join("").includes(input)).toBe(false);
  expect(modes.at(-1)).toBe(false);
  await expect(tty.read("Closed:")).rejects.toThrow("CLI_OWNER_TERMINAL_REQUIRED");
});

test.each(["oversized", "control", "io-error"])(
  "terminal refuses %s input without reflecting it",
  async (scenario) => {
    // Given: input exceeds its bound or cannot continue safely.
    let left = scenario === "oversized" ? 4100 : 1;
    let closed = false;
    const output: string[] = [];
    const tty = createOwnerTerminal({
      read(target) {
        if (scenario === "io-error")
          throw Object.assign(new Error("private error"), { code: "EIO" });
        if (!left) return 0;
        const count = Math.min(left, target.length);
        target.fill(scenario === "control" ? 3 : 97);
        left -= count;
        return count;
      },
      write(text) {
        output.push(text);
      },
      raw() {},
      close() {
        closed = true;
      },
    });
    try {
      // When: the owner tries to complete that input.
      // Then: one fixed refusal replaces every input-dependent diagnostic.
      await expect(tty.read("Input:")).rejects.toThrow("CLI_INPUT_CANCELLED");
    } finally {
      tty.close();
    }
    // And: the terminal emits only the prompt, never echoing input or diagnostics.
    expect(output.join("").trim() === "Input:").toBe(true);
    expect(closed).toBe(true);
  },
);

test("vault and upstream text cannot issue terminal controls", () => {
  // Given: a vault label contains escape sequences, line breaks and bidirectional controls.
  const hostile = "Account\u001b[2J\r\n\u009b31m\u202e\u200f\u061c malicious\u0007";
  // When: the terminal renders this untrusted label.
  const text = terminalText(hostile);
  // Then: the owner sees the original label on one line without terminal or direction controls.
  expect(/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(text)).toBe(false);
  expect(text.trim()).toMatch(/^Account .* malicious$/);

  // And: long consent text must still identify the complete destination.
  expect(terminalText("x".repeat(2000)).length).toBe(2000);
  const origin = "https://" + "a".repeat(60) + "." + "b".repeat(60) + ".example.test";
  expect(terminalText(`Allow password to ${origin}, Account 2, once?`)).toContain(origin);
});

test("local vault access contacts only the selected fixed cloud region and three routes", async () => {
  // Given: an owner-local adapter records metadata without touching a real account.
  const calls: Array<{ url: string; headers: Headers; redirect: RequestRedirect | undefined }> = [];
  const fetcher = createVaultFetch(async (url, init) => {
    calls.push({ url: String(url), headers: new Headers(init?.headers), redirect: init?.redirect });
    return Response.json({ ok: true });
  });
  // When: the owner unlocks in the US and later syncs in the EU.
  await fetcher("/vault/identity/accounts/prelogin/password", {
    method: "POST",
    headers: { "x-vault-region": "us", cookie: "must-not-forward" },
    body: "{}",
  });
  await fetcher("/vault/identity/connect/token", {
    method: "POST",
    headers: { "x-vault-region": "us", authorization: "Bearer fixture" },
    body: "{}",
  });
  await fetcher("/vault/api/sync", {
    headers: { "x-vault-region": "eu", authorization: "Bearer fixture", "x-other": "drop" },
  });
  // Then: only fixed Bitwarden upstreams and the reviewed client headers are used.
  expect(calls.map((call) => call.url)).toEqual([
    "https://identity.bitwarden.com/accounts/prelogin/password",
    "https://identity.bitwarden.com/connect/token",
    "https://api.bitwarden.eu/sync",
  ]);
  expect(
    calls.every(
      (call) =>
        call.redirect === "error" &&
        !call.headers.has("cookie") &&
        !call.headers.has("x-vault-region") &&
        !call.headers.has("x-other"),
    ),
  ).toBe(true);
  expect(calls[0]!.headers.get("bitwarden-client-name")).toBe("grokbot-bitwarden");

  // And: the sync credential is never forwarded to the identity service.
  expect(calls.map(({ headers }) => headers.has("authorization"))).toEqual([false, false, true]);

  // And: arbitrary routes, origins, methods and regions never reach upstream.
  for (const [url, init] of [
    ["https://elsewhere.test/", { headers: { "x-vault-region": "us" } }],
    ["/vault/api/sync?token=private", { headers: { "x-vault-region": "us" } }],
    ["/vault/api/sync", { method: "POST", headers: { "x-vault-region": "us" } }],
    ["/vault/api/sync", { headers: { "x-vault-region": "custom" } }],
  ] as const) {
    await expect(fetcher(url, init)).rejects.toThrow("CLI_VAULT_REFUSED");
  }
  expect(calls).toHaveLength(3);
});
