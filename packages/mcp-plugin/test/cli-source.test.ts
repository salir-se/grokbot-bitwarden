import { expect, test } from "bun:test";

import {
  PAIRING_INTERNAL_HEADER,
  PAIRING_ORIGIN,
  PairingRoom,
  type PairingRuntime,
  type PairingSocket,
} from "../src/pairing-room.ts";

class Socket implements PairingSocket {
  readyState = 1;
  frames: any[] = [];
  attachment: unknown;
  send(raw: string) {
    this.frames.push(JSON.parse(raw));
  }
  close() {
    this.readyState = 3;
  }
  serializeAttachment(value: unknown) {
    this.attachment = structuredClone(value);
  }
  deserializeAttachment() {
    return this.attachment;
  }
  state() {
    return this.frames.findLast((frame) => frame.type === "state");
  }
}

async function fixture(enabled = true, hosted = false) {
  let now = 1_700_000_000_000;
  let serial = 1;
  let opened!: Socket;
  let beforeWrite: (() => Promise<void>) | undefined;
  const records = new Map<string, unknown>();
  const sockets: Socket[] = [];
  const runtime: PairingRuntime = {
    storage: {
      get: async (key) => structuredClone(records.get(key)),
      put: async (key, value) => {
        const pending = beforeWrite;
        beforeWrite = undefined;
        await pending?.();
        records.set(key, structuredClone(value));
      },
      delete: async (key) => {
        records.delete(key);
      },
      getAlarm: async () => null,
      setAlarm: async () => {},
      deleteAlarm: async () => {},
    },
    sockets: () => sockets,
    accept: (socket) => {
      sockets.push(socket as Socket);
    },
  };
  const options = {
    localCli: enabled,
    hosted,
    now: () => now,
    random: (size: number) => Uint8Array.from({ length: size }, () => ++serial % 256),
    webSocketPair: () => ({ 0: new Socket(), 1: (opened = new Socket()) }),
  };
  let room = new PairingRoom(runtime, options);
  const call = (path: string, init?: RequestInit) =>
    room.handle(new Request(PAIRING_ORIGIN + path, init));
  const json = (body: object) => ({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const guide = (await (await call("/pair/bootstrap", { method: "POST" })).json()) as any;
  const claimed = await room.handle(new Request(guide.pageUrl));
  const cookie = claimed.headers.get("set-cookie")!.split(";")[0]!;
  const path = new URL(claimed.headers.get("location")!).pathname;
  await call(path + "/ws", { headers: { cookie, origin: PAIRING_ORIGIN, upgrade: "websocket" } });
  const page = opened;
  const send = async (socket: Socket, type: string, extra: object = {}) => {
    await room.webSocketMessage(
      socket,
      JSON.stringify({
        type,
        accountRevision: socket.state()?.accountRevision ?? 0,
        ...(socket.state()?.sourceGeneration === undefined
          ? {}
          : { sourceGeneration: socket.state().sourceGeneration }),
        ...extra,
      }),
    );
  };
  await send(page, "unlocked", { account: { label: "Owner" } });
  await send(page, "bind");
  const confirm = await call("/pair/internal/confirm", {
    ...json({ connection: guide.connection, code: page.state().challenge.code }),
    headers: { [PAIRING_INTERNAL_HEADER]: "1" },
  });
  expect(((await confirm.json()) as any).bound).toBe(true);
  const issue = async () => {
    await send(page, "cli.handoff");
    return page.frames.findLast((frame) => frame.type === "cli.handoff")?.code as string;
  };
  const claim = (code: string) => call("/pair/cli/claim", json({ code }));
  const connect = async (admission: any) => {
    const result = await call(admission.path, {
      headers: {
        authorization: "Bearer " + admission.token,
        "x-cli-resume": admission.resume,
        "x-cli-unlocked": "true",
        origin: PAIRING_ORIGIN,
        upgrade: "websocket",
      },
    });
    expect(result.status).toBe(101);
    return opened;
  };
  const login = async () =>
    (await (
      await call("/pair/internal/request-login", {
        ...json({
          connection: guide.connection,
          website: "https://example.com",
          reason: "Work task",
        }),
        headers: { [PAIRING_INTERNAL_HEADER]: "1" },
      })
    ).json()) as any;
  return {
    page,
    send,
    issue,
    claim,
    connect,
    login,
    records,
    call,
    advance(ms: number) {
      now += ms;
    },
    async close(socket: Socket) {
      socket.close();
      await room.webSocketClose(socket);
    },
    holdNextWrite() {
      const entered = Promise.withResolvers<void>(),
        released = Promise.withResolvers<void>();
      beforeWrite = async () => {
        entered.resolve();
        await released.promise;
      };
      return { entered: entered.promise, release: () => released.resolve() };
    },
    restart(localCli = options.localCli) {
      room = new PairingRoom(runtime, { ...options, localCli });
    },
  };
}

test("CLI admission is off by default and malformed admissions have the same fixed refusal", async () => {
  // Given: an owner has a bound page but the operator has not enabled CLI access.
  const f = await fixture(false);
  // When: the owner requests a handoff and a client attempts admission.
  expect(await f.issue()).toBeUndefined();
  const response = await f.claim("h." + "a".repeat(22) + "." + "b".repeat(22));
  // Then: no CLI source can be activated and no admission details are disclosed.
  expect(response.status).toBe(403);
  expect(await response.text()).toBe('{"error":"CLI_UNAVAILABLE"}');
});

test.each([29999, 30000])("handoff has an exclusive thirty-second deadline: %i ms", async (age) => {
  // Given: an unlocked owner has issued a private, single-use CLI handoff.
  const f = await fixture();
  const code = await f.issue();
  // When: the code reaches its boundary, with a freshly live issuing page.
  f.advance(age);
  await f.send(f.page, "poll");
  const response = await f.claim(code);
  // Then: only a code younger than thirty seconds can select the CLI.
  expect(response.status).toBe(age < 30000 ? 200 : 403);
});

test.each([4, 5])(
  "the CLI handoff enforces the five-attempt limit after %i mistakes",
  async (mistakes) => {
    // Given: a live owner handoff with an unpredictable private suffix.
    const f = await fixture();
    const code = await f.issue();
    expect(typeof code === "string").toBe(true);
    const wrong = code.slice(0, code.lastIndexOf(".") + 1) + "z".repeat(22);

    // When: the owner corrects the code after several failed attempts.
    for (let attempt = 0; attempt < mistakes; attempt++)
      expect((await f.claim(wrong)).status).toBe(403);
    expect(JSON.stringify([...f.records]).includes(code)).toBe(false);
    const response = await f.claim(code);

    // Then: the last allowed attempt can succeed, but a sixth attempt never can.
    expect(response.status).toBe(mistakes === 4 ? 200 : 403);
    // And: the room retains no plaintext handoff code.
    expect(JSON.stringify([...f.records]).includes(code)).toBe(false);
  },
);

test("handoff fences page authority before CLI unlock and decision-only approvals reuse the binding", async () => {
  // Given: a bound owner page with an allowance and an undecided login request.
  const f = await fixture();
  const pending = (await f.login()).request;
  const code = await f.issue();
  // When: the owner selects the CLI before it has unlocked.
  const response = await f.claim(code);
  expect(response.status).toBe(200);
  const admission = (await response.json()) as any;
  expect((await f.claim(code)).status).toBe(403);
  expect((await f.login()).error?.code).toBe("SESSION_NOT_ACTIVE");
  await f.send(f.page, "unlocked", { account: { label: "Old page" } });
  await f.send(f.page, "policy.set", { mode: "allow_all_until_disconnect" });
  expect((await f.login()).error?.code).toBe("SESSION_NOT_ACTIVE");
  const cli = await f.connect(admission);
  await f.send(cli, "unlocked", { account: { label: "Owner" } });
  const request = (await f.login()).request;
  // Then: old requests are withdrawn, the page cannot decide, and the CLI can approve without rebinding.
  expect(cli.state().requests.find((item: any) => item.id === pending.id)?.state).toBe("expired");
  expect(request.state).toBe("pending");
  await f.send(f.page, "request.decide", { id: request.id, decision: "approve" });
  await f.send(cli, "poll");
  expect(cli.state().requests.find((item: any) => item.id === request.id)?.state).toBe("pending");
  await f.send(cli, "request.decide", { id: request.id, decision: "approve" });
  expect(cli.state().requests.find((item: any) => item.id === request.id)?.state).toBe("approved");
  await f.send(cli, "policy.set", { mode: "allow_all_timed", duration: "10_minutes" });
  expect((await f.login()).request.state).toBe("auto_approved");
  const stored = JSON.stringify([...f.records]);
  expect([code, admission.token, admission.resume].every((value) => !stored.includes(value))).toBe(
    true,
  );
});

test.each([5000, 5001, 59999, 60000])(
  "CLI lease and reconnect enforce the server clock: %i ms",
  async (age) => {
    // Given: an unlocked CLI with an allowance and a pending request from before loss.
    const f = await fixture();
    const admission = (await (await f.claim(await f.issue())).json()) as any;
    const cli = await f.connect(admission);
    await f.send(cli, "unlocked", { account: { label: "Owner" } });
    const pending = (await f.login()).request;
    await f.send(cli, "policy.set", { mode: "allow_all_until_disconnect" });
    // When: server time advances beyond heartbeat delivery and the same process reconnects.
    f.advance(age);
    const result = await f.login();
    expect(result.request?.state === "auto_approved").toBe(age <= 5000);
    await f.close(cli);
    f.restart();
    const resumed = await f.connect(admission);
    await f.send(resumed, "poll");
    // Then: a short outage preserves the original allowance, a long one requires unlock, and stale requests never replay.
    expect(resumed.state().cliUnlockRequired).toBe(age >= 60000);
    expect(resumed.state().mode).toBe(
      age < 60000 ? "allow_all_until_disconnect" : "ask_every_time",
    );
    if (age > 5000)
      expect(resumed.state().requests.find((item: any) => item.id === pending.id)?.state).toBe(
        "expired",
      );
    if (age >= 60000) {
      expect((await f.login()).error?.code).toBe("SESSION_NOT_ACTIVE");
      await f.send(resumed, "unlocked", { account: { label: "Owner" } });
      expect((await f.login()).request.state).toBe("pending");
    }
  },
);

test("explicit page return fences the CLI and resets its allowance", async () => {
  // Given: a live CLI source and an admitted owner page.
  const f = await fixture();
  const admission = (await (await f.claim(await f.issue())).json()) as any;
  const cli = await f.connect(admission);
  await f.send(cli, "unlocked", { account: { label: "Owner" } });
  await f.send(cli, "policy.set", { mode: "allow_all_until_disconnect" });
  // When: the owner explicitly returns to their locally unlocked page.
  await f.send(f.page, "source.page", { account: { label: "Owner" } });
  await f.send(cli, "policy.set", { mode: "allow_all_until_disconnect" });
  // Then: only the page controls new decisions and old CLI admission cannot resume.
  expect(f.page.state().sourceMode).toBe("webpage");
  expect(f.page.state().mode).toBe("ask_every_time");
  expect((await f.login()).request.state).toBe("pending");
  expect(
    (
      await f.call(admission.path, {
        headers: {
          authorization: "Bearer " + admission.token,
          "x-cli-resume": admission.resume,
          "x-cli-unlocked": "true",
          upgrade: "websocket",
          origin: PAIRING_ORIGIN,
        },
      })
    ).status,
  ).toBe(403);
});

test("the Durable Object completes a peer's closing handshake", async () => {
  // Given: a peer has entered closing while the runtime dispatches its close event.
  const { PairingSessionDurableObject } = await import("../src/pairing-room.ts");
  const socket = new Socket();
  socket.readyState = 2;
  const runtime: any = {
    storage: {
      get: async () => undefined,
      put: async () => {},
      delete: async () => {},
      getAlarm: async () => null,
      setAlarm: async () => {},
      deleteAlarm: async () => {},
    },
    getWebSockets: () => [],
    acceptWebSocket() {},
  };
  const object = new PairingSessionDurableObject(runtime);
  // When: source cleanup completes.
  await object.webSocketClose(socket);
  // Then: the transport acknowledges closure so the owner can reconnect.
  expect(socket.readyState).toBe(3);
});

test("corrupt persisted CLI authority cannot revive allowances or pending decisions", async () => {
  // Given: a live CLI has an undecided request and the stored admission becomes corrupt.
  const f = await fixture();
  const admission = (await (await f.claim(await f.issue())).json()) as any;
  const cli = await f.connect(admission);
  await f.send(cli, "unlocked", { account: { label: "Owner" } });
  const request = (await f.login()).request;
  await f.send(cli, "policy.set", { mode: "allow_all_until_disconnect" });
  for (const [key, value] of f.records) {
    if ((value as any)?.cli)
      f.records.set(key, {
        ...(value as any),
        cli: { ...(value as any).cli, controlHash: "invalid" },
      });
  }
  // When: the Durable Object restores the persisted state.
  f.restart();
  await f.send(f.page, "poll");
  // Then: the broken generation is fenced, access is suspended and old work is withdrawn.
  expect(f.page.state().state).toBe("suspended");
  expect(f.page.state().mode).toBe("ask_every_time");
  expect(f.page.state().requests.find((item: any) => item.id === request.id)?.state).toBe(
    "expired",
  );
});

test("a concurrent disconnect cannot turn a pending handoff write into usable admission", async () => {
  // Given: accepting a handoff has selected the CLI but its storage write is waiting.
  const f = await fixture();
  const code = await f.issue();
  const held = f.holdNextWrite();
  const claiming = f.claim(code);
  await held.entered;
  // When: the owner disconnects before the claim can finish.
  const disconnecting = f.send(f.page, "disconnect", { sourceGeneration: 1 });
  await Bun.sleep(0);
  held.release();
  await disconnecting;
  // Then: no admission is returned and no request can revive the revoked connection.
  expect((await claiming).status).toBe(403);
  expect(f.page.state().state).toBe("revoked");
  expect((await f.login()).error?.code).toBe("SESSION_NOT_ACTIVE");
});

test("disabling the Preview gate fences an already admitted CLI", async () => {
  // Given: the owner has unlocked a CLI and allowed decisions until disconnect.
  const f = await fixture();
  const admission = (await (await f.claim(await f.issue())).json()) as any;
  const cli = await f.connect(admission);
  await f.send(cli, "unlocked", { account: { label: "Owner" } });
  await f.send(cli, "policy.set", { mode: "allow_all_until_disconnect" });
  // When: the room wakes with the operator's gate disabled.
  f.restart(false);
  await f.send(f.page, "poll");
  await f.send(cli, "unlocked", { account: { label: "Owner" } });
  // Then: the admission and allowance are withdrawn and the page offers no handoff.
  expect(f.page.state().cliEnabled).toBe(false);
  expect(f.page.state().sourceMode).toBe("webpage");
  expect(f.page.state().mode).toBe("ask_every_time");
  expect((await f.login()).error?.code).toBe("SESSION_NOT_ACTIVE");
});

test("staging CLI allowances stay decision-only and retain their original expiry through reconnect", async () => {
  // Given: staging also supports browser fill, but the selected CLI only allows decisions.
  const f = await fixture(true, true);
  const admission = (await (await f.claim(await f.issue())).json()) as any;
  let cli = await f.connect(admission);
  await f.send(cli, "unlocked", { account: { label: "Owner" } });
  await f.send(cli, "policy.set", { mode: "allow_all_timed", duration: "10_minutes" });
  const stored = () => [...f.records.values()].find((value: any) => value?.cli) as any;
  const expiresAt = stored().policy.allowance.expiresAtMs;
  expect(stored().fillPolicyRevision).toBeNull();
  // When: accepted proofs keep the source alive, followed by a short outage near expiry.
  for (let proof = 0; proof < 11; proof++) {
    f.advance(50000);
    await f.send(cli, "poll");
  }
  await f.close(cli);
  f.advance(49999);
  f.restart();
  cli = await f.connect(admission);
  expect(stored().policy.allowance.expiresAtMs).toBe(expiresAt);
  expect((await f.login()).request.state).toBe("auto_approved");
  f.advance(1);
  // Then: the original tenth minute ends the allowance rather than reconnect renewing it.
  expect((await f.login()).request.state).toBe("pending");
});
