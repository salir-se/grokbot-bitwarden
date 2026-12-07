import { describe, expect, test } from "bun:test";

import { PairingRoom, type PairingRuntime, type PairingSocket } from "../src/pairing-room.ts";

/**
 * The server-side source lease (UL-03, CLI-10): an unlocked page proves it is still there by
 * its heartbeat poll, the room times each one on its own clock, and every approval or new
 * request is judged at decision time. A heartbeat exactly 5000 ms old still counts; one
 * 5001 ms old means the source is suspended until a fresh heartbeat arrives.
 */

const START = 1_700_000_000_000;
const ORIGIN = "https://gbb.salir.one";
const INTERNAL = { "x-pairing-internal": "worker", "content-type": "application/json" };
const LABEL = { label: "jo***@example.com" };

type RequestResult =
  { request: { id: string; state: string } } | { error: { code: string; state?: string } };

/** Deterministic pseudo-random bytes (xorshift32): reproducible, yet tokens never repeat. */
function counterRandom(): (size: number) => Uint8Array {
  let state = 0x9e3779b9;
  return (size) => {
    const bytes = new Uint8Array(size);
    for (let index = 0; index < size; index += 1) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      bytes[index] = state & 255;
    }
    return bytes;
  };
}

class FakeSocket implements PairingSocket {
  readyState = 1;
  readonly received: string[] = [];
  attachment: unknown = null;

  constructor(private readonly deliver: (data: string) => void = () => {}) {}

  send(data: string): void {
    this.received.push(data);
    this.deliver(data);
  }

  close(): void {
    this.readyState = 3;
  }

  serializeAttachment(attachment: unknown): void {
    this.attachment = structuredClone(attachment);
  }

  deserializeAttachment(): unknown {
    return this.attachment;
  }
}

class MemoryRuntime implements PairingRuntime {
  readonly records = new Map<string, unknown>();
  readonly live: PairingSocket[] = [];
  alarm: number | null = null;

  readonly storage = {
    get: async (key: string) => structuredClone(this.records.get(key)),
    put: async (key: string, value: unknown) => {
      this.records.set(key, structuredClone(value));
    },
    delete: async (key: string) => {
      this.records.delete(key);
    },
    getAlarm: async () => this.alarm,
    setAlarm: async (time: number) => {
      this.alarm = time;
    },
    deleteAlarm: async () => {
      this.alarm = null;
    },
  };

  sockets(): readonly PairingSocket[] {
    return this.live;
  }

  accept(socket: PairingSocket): void {
    this.live.push(socket);
  }
}

interface PageCopy {
  /** The browser side: what the page sends. */
  readonly client: FakeSocket;
  /** The server side the room holds. */
  readonly server: FakeSocket;
}

function harness() {
  let now = START;
  let opened: PageCopy | null = null;
  const pending: Promise<void>[] = [];
  const room = new PairingRoom(new MemoryRuntime(), {
    random: counterRandom(),
    now: () => now,
    webSocketPair: () => {
      const server = new FakeSocket();
      const client = new FakeSocket((data) => {
        pending.push(room.webSocketMessage(server, data));
      });
      opened = { client, server };
      return { 0: client, 1: server };
    },
  });
  const settle = async () => {
    while (pending.length > 0) await Promise.all(pending.splice(0));
  };
  const internal = async (path: string, body: Record<string, unknown>) =>
    room.handle(
      new Request(`${ORIGIN}/pair/internal/${path}`, {
        method: "POST",
        headers: INTERNAL,
        body: JSON.stringify(body),
      }),
    );

  let sessionPath = "";
  let cookie = "";
  let connection = "";

  const openCopy = async (): Promise<PageCopy> => {
    opened = null;
    const response = await room.handle(
      new Request(`${ORIGIN}${sessionPath}/ws`, {
        headers: { upgrade: "websocket", origin: ORIGIN, cookie },
      }),
    );
    await settle();
    expect(response.status).toBe(101);
    if (!opened) throw new Error("The room did not open a socket");
    return opened;
  };
  const send = async (copy: PageCopy, message: unknown) => {
    copy.client.send(JSON.stringify(message));
    await settle();
  };
  const stateOf = (copy: PageCopy): string => {
    const states = copy.server.received
      .map((raw) => JSON.parse(raw) as { type?: string; state?: string })
      .filter((frame) => frame.type === "state");
    return states.at(-1)?.state ?? "none";
  };

  return {
    room,
    advance: (ms: number) => {
      now += ms;
    },
    openCopy,
    send,
    stateOf,
    connection: () => connection,

    /** One admitted, unlocked and bound page copy: an active connection. */
    async activePage(): Promise<PageCopy> {
      const bootstrap = await room.handle(
        new Request(`${ORIGIN}/pair/bootstrap`, { method: "POST" }),
      );
      const attempt = (await bootstrap.json()) as { pageUrl: string; connection: string };
      const claim = await room.handle(new Request(attempt.pageUrl));
      expect(claim.status).toBe(302);
      sessionPath = new URL(claim.headers.get("location")!).pathname;
      cookie = claim.headers.get("set-cookie")!.split(";")[0]!;
      connection = attempt.connection;
      const page = await openCopy();
      await send(page, { type: "unlocked", account: LABEL });
      await send(page, { type: "bind" });
      const frames = page.server.received.map(
        (raw) => JSON.parse(raw) as { challenge?: { code: string } | null },
      );
      const code = frames.findLast((frame) => frame.challenge?.code)?.challenge?.code;
      const confirm = await internal("confirm", { connection, code });
      expect(((await confirm.json()) as { bound: boolean }).bound).toBe(true);
      expect(stateOf(page)).toBe("active");
      return page;
    },

    async requestLogin(): Promise<RequestResult> {
      const response = await internal("request-login", {
        connection,
        website: "https://example.com",
        reason: "Synthetic sign-in",
      });
      return (await response.json()) as RequestResult;
    },

    async status(): Promise<string> {
      const response = await internal("status", { connection });
      return ((await response.json()) as { state: string }).state;
    },

    async requestState(id: string): Promise<string> {
      const response = await internal("request-result", { connection, requestId: id });
      const body = (await response.json()) as RequestResult;
      return "request" in body ? body.request.state : body.error.code;
    },
  };
}

describe("the server-side source lease", () => {
  test("a heartbeat exactly 5000 ms old still allows a login request and 5001 ms refuses it", async () => {
    // Given: an active connection whose unlocked page has just sent its heartbeat
    const h = harness();
    const page = await h.activePage();
    await h.send(page, { type: "poll" });

    // When: Grok Bot asks for a login exactly 5000 ms after that heartbeat
    h.advance(5000);
    const atCeiling = await h.requestLogin();

    // Then: the request is created and waits for the owner
    expect("request" in atCeiling && atCeiling.request.state).toBe("pending");

    // And: one millisecond later the source is suspended and a new request is refused
    h.advance(1);
    const late = await h.requestLogin();
    expect(late).toEqual({ error: { code: "SESSION_NOT_ACTIVE", state: "suspended" } });
  });

  test("status reports suspended while the lease is stale and active again only after a fresh heartbeat", async () => {
    // Given: an active connection
    const h = harness();
    const page = await h.activePage();
    await h.send(page, { type: "poll" });
    expect(await h.status()).toBe("active");

    // When: the page goes quiet for longer than the five-second ceiling
    h.advance(5001);

    // Then: status shows suspended and a request is refused
    expect(await h.status()).toBe("suspended");
    expect(await h.requestLogin()).toEqual({
      error: { code: "SESSION_NOT_ACTIVE", state: "suspended" },
    });

    // And: a fresh heartbeat from the unlocked page restores active access
    await h.send(page, { type: "poll" });
    expect(await h.status()).toBe("active");
    const resumed = await h.requestLogin();
    expect("request" in resumed && resumed.request.state).toBe("pending");
  });

  test("the unlock report itself starts the lease", async () => {
    // Given: an active connection that has sent no poll since it unlocked and was bound
    const h = harness();
    await h.activePage();

    // When: a request arrives within five seconds of that unlock report
    const fresh = await h.requestLogin();

    // Then: it is accepted, so a page is never suspended in the instant after unlocking
    expect("request" in fresh && fresh.request.state).toBe("pending");

    // And: without any heartbeat the lease still runs out
    h.advance(5001);
    expect(await h.status()).toBe("suspended");
  });

  test("a heartbeat from a passive copy does not refresh the lease", async () => {
    // Given: an active page and a second admitted copy that never unlocked Bitwarden
    const h = harness();
    const page = await h.activePage();
    const passive = await h.openCopy();
    await h.send(page, { type: "poll" });

    // When: only the passive copy keeps polling past the ceiling
    h.advance(3000);
    await h.send(passive, { type: "poll" });
    h.advance(2001);
    await h.send(passive, { type: "poll" });

    // Then: the source is suspended, because only an unlocked source proves liveness
    expect(await h.status()).toBe("suspended");
    expect(await h.requestLogin()).toEqual({
      error: { code: "SESSION_NOT_ACTIVE", state: "suspended" },
    });
  });

  test("a heartbeat from a locked copy does not refresh the lease", async () => {
    // Given: an active page and a second copy that unlocked and then locked again
    const h = harness();
    const page = await h.activePage();
    const locked = await h.openCopy();
    await h.send(locked, { type: "unlocked", account: LABEL });
    await h.send(locked, { type: "lock" });
    await h.send(page, { type: "poll" });
    expect(await h.status()).toBe("active");

    // When: only the locked copy polls past the ceiling
    h.advance(5001);
    await h.send(locked, { type: "poll" });

    // Then: access is suspended
    expect(await h.status()).toBe("suspended");

    // And: the unlocked page's own heartbeat restores it
    await h.send(page, { type: "poll" });
    expect(await h.status()).toBe("active");
  });

  test("the freshest unlocked copy carries the lease when several are unlocked", async () => {
    // Given: two unlocked copies of the same connection
    const h = harness();
    const first = await h.activePage();
    const second = await h.openCopy();
    await h.send(second, { type: "unlocked", account: LABEL });

    // When: the first goes quiet but the second keeps its heartbeat
    h.advance(4000);
    await h.send(second, { type: "poll" });
    h.advance(4000);

    // Then: access stays active without a refusal for two authoritative sources
    expect(await h.status()).toBe("active");
    const result = await h.requestLogin();
    expect("request" in result && result.request.state).toBe("pending");
    void first;
  });

  test("an active allowance cannot auto-approve while the source is suspended", async () => {
    // Given: an active connection with an allow-until-disconnect allowance
    const h = harness();
    const page = await h.activePage();
    await h.send(page, { type: "policy.set", mode: "allow_all_until_disconnect" });
    await h.send(page, { type: "poll" });
    const live = await h.requestLogin();
    expect("request" in live && live.request.state).toBe("auto_approved");

    // When: the lease runs out and Grok Bot asks again
    h.advance(5001);
    const stale = await h.requestLogin();

    // Then: nothing is auto-approved; the request is refused as suspended
    expect(stale).toEqual({ error: { code: "SESSION_NOT_ACTIVE", state: "suspended" } });

    // And: after a fresh heartbeat the allowance applies again
    await h.send(page, { type: "poll" });
    const resumed = await h.requestLogin();
    expect("request" in resumed && resumed.request.state).toBe("auto_approved");
  });

  test("the owner cannot approve while the deciding page's lease is stale, but can still deny", async () => {
    // Given: two pending requests made while the page was live
    const h = harness();
    const page = await h.activePage();
    await h.send(page, { type: "poll" });
    const first = await h.requestLogin();
    const second = await h.requestLogin();
    if (!("request" in first) || !("request" in second)) throw new Error("fixture");

    // When: the page approves after its lease has run out
    h.advance(5001);
    await h.send(page, { type: "request.decide", id: first.request.id, decision: "approve" });

    // Then: the approval is refused and the request still waits
    expect(await h.requestState(first.request.id)).toBe("pending");

    // And: a denial is still recorded, because refusing access is always allowed
    await h.send(page, { type: "request.decide", id: second.request.id, decision: "denied" });
    expect(await h.requestState(second.request.id)).toBe("denied");

    // And: after a fresh heartbeat the approval goes through
    await h.send(page, { type: "poll" });
    await h.send(page, { type: "request.decide", id: first.request.id, decision: "approve" });
    expect(await h.requestState(first.request.id)).toBe("approved");
  });

  test("a stale lease is not written to storage, so the stored state stays recoverable", async () => {
    // Given: an active connection whose lease runs out
    const h = harness();
    const page = await h.activePage();
    h.advance(60_000);
    expect(await h.status()).toBe("suspended");

    // When: the page's next heartbeat arrives
    await h.send(page, { type: "poll" });

    // Then: access is active again without a new unlock or confirmation
    expect(await h.status()).toBe("active");
    expect(h.stateOf(page)).toBe("active");
  });
});
