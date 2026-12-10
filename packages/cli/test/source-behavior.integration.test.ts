import { expect, spyOn, test } from "bun:test";

import { deriveMasterKey, stretchMasterKey } from "@salir/gbb-common/bitwarden";

import { encryptType2 } from "../../mcp-plugin/test/fixtures/vault-account.ts";
import { runCli } from "../src/index.ts";
import { runSource } from "../src/source.ts";

test.each(["allow", "deny", "stale", "changed"])(
  "foreground source requires an exact owner %s decision and keeps vault values private",
  async (decision) => {
    // Given: real vault cryptography and decision engines, with transport and owner interaction at injected boundaries.
    const password = crypto.randomUUID();
    const email = "owner@example.invalid";
    const config = { kdf: 0 as const, iterations: 600_000, memoryMiB: null, parallelism: null };
    const master = await deriveMasterKey(new TextEncoder().encode(password), email, config);
    const stretched = await stretchMasterKey(master);
    const key = crypto.getRandomValues(new Uint8Array(64));
    const wrapped = await encryptType2(stretched, key);
    master.fill(0);
    stretched.fill(0);
    const encrypt = (text: string) => encryptType2(key, new TextEncoder().encode(text));
    const itemId = crypto.randomUUID();
    const cipher = {
      id: itemId,
      organizationId: null,
      key: null,
      name: await encrypt("Owner login"),
      login: {
        username: await encrypt("private-username"),
        password: await encrypt("private-password"),
        totp: null,
        uris: [{ uri: await encrypt("https://example.com"), match: null }],
      },
      notes: null,
    };
    key.fill(0);
    const request = {
      id: "r." + "a".repeat(22),
      website: "https://example.com",
      reason: "Local component proof",
      state: "pending",
      createdAt: Date.now(),
      expiresAt: Date.now() + 60000,
    };
    const frames: any[] = [],
      messages: string[] = [];
    let state = "suspended",
      generation = 1,
      stage = 0;
    const socket: any = {
      readyState: 0,
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      close() {
        this.readyState = 3;
      },
      send(raw: string) {
        const frame = JSON.parse(raw);
        frames.push(frame);
        if (frame.type === "unlocked") state = "active";
        if (frame.type === "lock") state = "suspended";
        status();
      },
    };
    const status = () =>
      queueMicrotask(() =>
        socket.onmessage?.({
          data: JSON.stringify({
            type: "state",
            state,
            accountRevision: 0,
            sourceMode: "cli",
            sourceGeneration: generation,
            cliUnlockRequired: state !== "active",
            cliResumeInMs: 60000,
            cliEnabled: true,
            openPages: 0,
            handoffSvgPath: "",
            handoffExpiresInMs: 0,
            account: null,
            challenge: null,
            boundAt: new Date().toISOString(),
            policy: null,
            mode: "ask_every_time",
            requests: [request],
          }),
        }),
      );
    let closed = false;
    const source = runSource({
      socket: () => {
        queueMicrotask(() => {
          socket.readyState = 1;
          socket.onopen?.();
          status();
        });
        return socket;
      },
      fetch: async () =>
        Response.json({
          path: "/pair/cli/s." + "b".repeat(22) + "/ws",
          token: "c".repeat(22),
          resume: "d".repeat(22),
        }),
      vaultFetch: async (input) =>
        Response.json(
          String(input).endsWith("/password")
            ? { kdf: 0, kdfIterations: 600_000 }
            : String(input).endsWith("/token")
              ? { access_token: "private-token", Key: wrapped }
              : { ciphers: [cipher] },
        ),
      terminal: {
        say(text) {
          messages.push(text);
        },
        close() {
          closed = true;
        },
        async read(prompt) {
          if (prompt.includes("handoff code")) return "h." + "e".repeat(22) + "." + "f".repeat(22);
          if (prompt.includes("Region")) return "us";
          if (prompt.includes("email")) return email;
          if (prompt.includes("Master")) return password;
          if (prompt.includes("Type approve") || prompt.includes("Type deny")) {
            expect(prompt.includes(request.website)).toBe(true);
            if (decision === "stale") {
              generation++;
              state = "suspended";
              status();
              await Bun.sleep(0);
            }
            if (decision === "changed") {
              request.website = "https://other.example.com";
              status();
              await Bun.sleep(0);
            }
            return decision === "deny" ? "deny" : "approve";
          }
          if (stage === 0) {
            stage++;
            return "status";
          }
          if (stage === 1) {
            stage++;
            return "requests";
          }
          if (stage === 2) {
            stage++;
            return decision === "deny" ? "deny 1" : "approve 1";
          }
          if (stage === 3) {
            stage++;
            return "lock";
          }
          if (stage === 4) {
            stage++;
            return "status";
          }
          return "disconnect";
        },
      },
    });
    // When: the owner decides one operation, then locks and disconnects.
    await source;
    // Then: only current owner decisions are sent, with no hosted delivery or rebinding.
    expect(
      frames.filter((frame) => frame.type === "request.decide" && frame.decision === "approve")
        .length,
    ).toBe(decision === "allow" ? 1 : 0);
    expect(
      frames.filter((frame) => frame.type === "request.decide" && frame.decision === "denied")
        .length,
    ).toBe(decision === "deny" ? 1 : 0);
    expect(frames.some((frame) => frame.kind || frame.type === "bind")).toBe(false);
    expect(frames.filter((frame) => frame.type === "unlocked").length).toBe(1);
    const visible = JSON.stringify(frames) + messages.join("");
    expect(
      [password, itemId, "private-password", "private-token", "private-cookie"].every(
        (value) => !visible.includes(value),
      ),
    ).toBe(true);
    expect(closed).toBe(true);
  },
);

test("the public entry rejects secret-bearing flags before opening a terminal", async () => {
  // Given: a caller tries to put credentials into command arguments.
  // When: the public entry parses them.
  // Then: the input is refused with fixed diagnostics and cannot reach terminal or vault code.
  const error = spyOn(console, "error").mockImplementation(() => {});
  const output = spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(await runCli(["--password", "private-input"])).toBe(1);
    expect(await runCli(["--help"])).toBe(0);
    expect(await runCli(["--version"])).toBe(0);
    expect(JSON.stringify(error.mock.calls).includes("private-input")).toBe(false);
  } finally {
    error.mockRestore();
    output.mockRestore();
  }
});
