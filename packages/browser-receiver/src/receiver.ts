import {
  cborBytes,
  createGrantId,
  createRelayAuthResponse,
  decodeProtocolMessage,
  encodeProtocolMessage,
  isSameRegistrableDomain,
  isValidPrefixedId,
  NoiseHandshake,
  type NoiseTransport,
  normalizeHttpsOrigin,
  SecretBytes,
  V0_CIPHERSUITE,
  verifyRelayAuthResponse,
} from "@salir/gbb-common/browser";

type Reply = { ok: boolean; [key: string]: unknown };
type Context = Record<
  "user_id" | "connection_id" | "conversation_id" | "agent_id" | "browser_id" | "receiver_epoch",
  string
>;
type Grant = {
  context: Context;
  requestId: string;
  origin: string;
  state: "pending" | "granted" | "denied" | "expired" | "timed_out";
  expiresAt?: number;
  credential?: SecretBytes | undefined;
  deadline: number;
  timer?: ReturnType<typeof setTimeout>;
};
const encoder = new TextEncoder();
const b64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
const unb64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (value: string) =>
  Uint8Array.from(value.match(/../g)!, (byte) => parseInt(byte, 16));
class Rejected extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
function reject(code = "INVALID_ARGUMENT"): never {
  throw new Rejected(code);
}
function shape(value: unknown, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) reject();
  const keys = Object.keys(value);
  if (keys.length !== fields.length || fields.some((key) => !Object.hasOwn(value, key))) reject();
  return value as Record<string, unknown>;
}
const identifier = (value: unknown) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(value)) reject();
  return value;
};

/** Local synthetic capability proof. Production bootstrap and every form-input operation fail closed. */
export class Receiver {
  #epoch = crypto.randomUUID();
  #owner: { user: string; connection: string } | undefined;
  #socket: WebSocket | undefined;
  #handshake: NoiseHandshake | undefined;
  #transport: NoiseTransport | undefined;
  #grants = new Map<string, Grant>();
  #active = new Map<string, string>();
  #peer = "";
  #self = "";
  #processing = Promise.resolve();
  #settle: ((success: boolean) => void) | undefined;
  constructor(
    private readonly socketFactory = (url: string) => new WebSocket(url),
    private readonly now = Date.now,
  ) {}

  #capabilities(): Reply {
    return {
      ok: true,
      profile: "local-synthetic-v1",
      build: "receiver-proof-1",
      receiver_epoch: this.#epoch,
      initialized: true,
      ready: !!this.#transport,
      production: false,
      key_bootstrap: "synthetic-only",
      fresh_approval_verified: false,
      fill: false,
      discovery: false,
      protocol: "agent-access-v0.11.0-classical",
    };
  }
  #clear() {
    this.#handshake?.zeroize();
    this.#transport?.zeroize();
    this.#handshake = undefined;
    this.#transport = undefined;
    for (const grant of this.#grants.values()) {
      clearTimeout(grant.timer);
      grant.credential?.zeroize();
    }
    this.#grants.clear();
    this.#active.clear();
    this.#owner = undefined;
    this.#self = "";
    this.#peer = "";
    this.#epoch = crypto.randomUUID();
    this.#settle?.(false);
    this.#settle = undefined;
  }
  #close() {
    const socket = this.#socket;
    this.#socket = undefined;
    this.#clear();
    socket?.close();
  }
  #context(raw: unknown): Context {
    const value = shape(raw, [
      "user_id",
      "connection_id",
      "conversation_id",
      "agent_id",
      "browser_id",
      "receiver_epoch",
    ]);
    for (const field of Object.keys(value)) identifier(value[field]);
    if (
      !this.#owner ||
      value.user_id !== this.#owner.user ||
      value.connection_id !== this.#owner.connection ||
      value.receiver_epoch !== this.#epoch
    )
      reject("GRANT_GONE");
    return { ...value } as Context;
  }
  #expire() {
    for (const grant of this.#grants.values())
      if (
        (grant.state === "granted" || grant.state === "pending") &&
        this.now() >= grant.deadline
      ) {
        grant.credential?.zeroize();
        grant.credential = undefined;
        grant.state = grant.state === "pending" ? "timed_out" : "expired";
        this.#active.delete(grant.requestId);
        clearTimeout(grant.timer);
      }
  }
  async dispatch(raw: unknown): Promise<Reply> {
    try {
      this.#expire();
      if (encoder.encode(JSON.stringify(raw)).length > 8192) reject();
      const operation = shape(raw, Object.keys((raw ?? {}) as object)).operation;
      if (operation === "getCapabilities") {
        shape(raw, ["operation"]);
        return this.#capabilities();
      }
      if (operation === "bootstrapSynthetic") return await this.#bootstrap(raw);
      if (operation === "revokeSession") {
        const value = shape(raw, ["operation", "user_id", "connection_id", "receiver_epoch"]);
        if (
          !this.#owner ||
          value.user_id !== this.#owner.user ||
          value.connection_id !== this.#owner.connection ||
          value.receiver_epoch !== this.#epoch
        )
          reject("NOT_CONNECTED");
        this.#close();
        return { ok: true, revoked: true };
      }
      if (operation === "fillGrantedLogin") {
        shape(raw, ["operation", "context", "entry_id"]);
        this.#context((raw as Record<string, unknown>).context);
        reject("FEATURE_UNAVAILABLE");
      }
      if (operation === "beginRequest") {
        const value = shape(raw, ["operation", "context", "website"]);
        const context = this.#context(value.context);
        if (!this.#transport) reject("NOT_CONNECTED");
        if (typeof value.website !== "string") reject();
        const website = normalizeHttpsOrigin(value.website);
        if (!website.ok) reject(website.code);
        if (this.#active.size >= 3) reject("RATE_LIMITED");
        if (this.#grants.size >= 20) {
          for (const [id, grant] of this.#grants)
            if (grant.state !== "pending" && grant.state !== "granted") {
              this.#grants.delete(id);
              break;
            }
          if (this.#grants.size >= 20) reject("RATE_LIMITED");
        }
        const entryId = createGrantId(this.now());
        const requestId = crypto.randomUUID();
        const grant: Grant = {
          context,
          requestId,
          origin: website.origin,
          state: "pending",
          deadline: this.now() + 180000,
        };
        grant.timer = setTimeout(() => this.#expire(), 180000);
        this.#grants.set(entryId, grant);
        this.#active.set(requestId, entryId);
        const plaintext = SecretBytes.fromUtf8(
          JSON.stringify({ requestId, query: { domain: website.host } }),
        );
        try {
          this.#send({
            type: "credential-request",
            encrypted: b64(this.#transport.encrypt(plaintext)),
          });
        } catch {
          this.#close();
          reject("RELAY_UNAVAILABLE");
        } finally {
          plaintext.zeroize();
        }
        return { ok: true, entry_id: entryId, state: "pending", receiver_epoch: this.#epoch };
      }
      if (operation === "getRequestStatus") {
        const value = shape(raw, ["operation", "context", "entry_id"]);
        const context = this.#context(value.context);
        this.#expire();
        if (typeof value.entry_id !== "string" || !isValidPrefixedId("grant", value.entry_id))
          reject();
        const entryId = value.entry_id;
        const grant = this.#grants.get(entryId);
        if (
          !grant ||
          Object.keys(context).some(
            (key) => context[key as keyof Context] !== grant.context[key as keyof Context],
          )
        )
          reject("GRANT_GONE");
        return {
          ok: true,
          entry_id: entryId,
          state: grant.state,
          ...(grant.expiresAt === undefined
            ? {}
            : { expires_at: new Date(grant.expiresAt).toISOString() }),
        };
      }
      reject();
    } catch (error) {
      return { ok: false, error: { code: error instanceof Rejected ? error.code : "INTERNAL" } };
    }
  }
  async #bootstrap(raw: unknown): Promise<Reply> {
    const value = shape(raw, [
      "operation",
      "profile",
      "user_id",
      "connection_id",
      "relay_url",
      "peer_fingerprint",
    ]);
    if (value.profile !== "local-synthetic-v1") reject("FEATURE_UNAVAILABLE");
    const user = identifier(value.user_id);
    const connection = identifier(value.connection_id);
    let url: URL;
    try {
      url = new URL(String(value.relay_url));
    } catch {
      reject();
    }
    if (
      typeof value.relay_url !== "string" ||
      url.protocol !== "ws:" ||
      url.hostname !== "127.0.0.1" ||
      !url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !["/", "/ws"].includes(url.pathname)
    )
      reject("INVALID_ARGUMENT");
    if (
      typeof value.peer_fingerprint !== "string" ||
      !/^[a-f0-9]{64}$/.test(value.peer_fingerprint)
    )
      reject();
    if (this.#owner) {
      if (this.#owner.user !== user || this.#owner.connection !== connection)
        reject("NOT_CONNECTED");
      reject("FILL_IN_PROGRESS");
    }
    this.#owner = { user, connection };
    this.#peer = value.peer_fingerprint;
    // Published synthetic key, identical to the fake UserClient fixture; never a production bootstrap.
    const psk = SecretBytes.fromBytes(Uint8Array.from({ length: 32 }, (_, index) => index));
    this.#handshake = new NoiseHandshake("initiator", psk, {
      now: () => Math.floor(this.now() / 1000),
    });
    psk.zeroize();
    const epoch = this.#epoch;
    let timer: ReturnType<typeof setTimeout>;
    const completed = new Promise<boolean>((resolve) => {
      this.#settle = resolve;
      timer = setTimeout(() => {
        if (this.#epoch === epoch) this.#close();
      }, 5000);
    });
    try {
      const socket = this.socketFactory(url.href);
      this.#socket = socket;
      socket.addEventListener("close", () => {
        if (socket === this.#socket) {
          this.#socket = undefined;
          this.#clear();
        }
      });
      socket.addEventListener("error", () => {
        if (socket === this.#socket) this.#close();
      });
      let pending = 0;
      socket.addEventListener("message", (event) => {
        if (socket !== this.#socket || this.#epoch !== epoch) return;
        if (
          typeof event.data !== "string" ||
          event.data.length > 263164 ||
          encoder.encode(event.data).length > 263164 ||
          pending >= 16
        ) {
          this.#close();
          return;
        }
        pending++;
        this.#processing = this.#processing
          .then(() => {
            if (socket === this.#socket && this.#epoch === epoch) this.#message(event.data);
          })
          .catch(() => {
            if (socket === this.#socket && this.#epoch === epoch) this.#close();
          })
          .finally(() => {
            pending--;
          });
      });
      if (!(await completed)) reject("RELAY_UNAVAILABLE");
      return this.#capabilities();
    } catch (error) {
      if (this.#epoch === epoch) this.#close();
      throw error;
    } finally {
      clearTimeout(timer!);
      if (this.#epoch === epoch) this.#settle = undefined;
    }
  }
  #send(application: Parameters<typeof encodeProtocolMessage>[0]) {
    this.#socket!.send(
      JSON.stringify({
        Send: {
          destination: [...fromHex(this.#peer)],
          payload: [...encodeProtocolMessage(application)],
        },
      }),
    );
  }
  #message(text: string) {
    this.#expire();
    if (encoder.encode(text).length > 263164) reject("PROTOCOL_ERROR");
    const frame = JSON.parse(text);
    if (Object.hasOwn(frame, "AuthChallenge")) {
      const value = shape(frame, ["AuthChallenge"]);
      const challenge = value.AuthChallenge;
      if (
        !this.#handshake ||
        this.#self ||
        !Array.isArray(challenge) ||
        challenge.length !== 32 ||
        challenge.some((b) => !Number.isInteger(b) || b < 0 || b > 255)
      )
        reject("PROTOCOL_ERROR");
      const seed = SecretBytes.fromBytes(new Uint8Array(32).fill(0x72));
      try {
        const proof = createRelayAuthResponse(seed, Uint8Array.from(challenge));
        this.#self = hex(verifyRelayAuthResponse(proof, Uint8Array.from(challenge))!);
        this.#socket!.send(JSON.stringify(proof));
      } finally {
        seed.zeroize();
      }
      this.#send({
        type: "handshake-init",
        ciphersuite: V0_CIPHERSUITE,
        data: b64(this.#handshake.writeMessage()),
      });
      return;
    }
    const send = shape(shape(frame, ["Send"]).Send, ["source", "destination", "payload"]);
    if (
      hex(cborBytes(send.source as never, 32)) !== this.#peer ||
      hex(cborBytes(send.destination as never, 32)) !== this.#self ||
      !Array.isArray(send.payload) ||
      send.payload.length > 65535 ||
      send.payload.some((b) => !Number.isInteger(b) || b < 0 || b > 255)
    )
      reject("PROTOCOL_ERROR");
    const application = decodeProtocolMessage(Uint8Array.from(send.payload));
    if (application.type === "handshake-response" && this.#handshake && !this.#transport) {
      this.#handshake.readMessage(unb64(application.data));
      this.#transport = this.#handshake.finish();
      this.#handshake = undefined;
      this.#settle?.(true);
      return;
    }
    if (application.type !== "credential-response" || !this.#transport) reject("PROTOCOL_ERROR");
    const plaintext = this.#transport.decrypt(unb64(application.encrypted));
    try {
      const response = JSON.parse(
        plaintext.expose((bytes) => new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
      );
      if (
        !response ||
        typeof response !== "object" ||
        Array.isArray(response) ||
        Object.keys(response).some((key) => !["requestId", "credential", "error"].includes(key)) ||
        typeof response.requestId !== "string" ||
        (response.error != null && typeof response.error !== "string") ||
        (response.error != null && response.credential != null)
      )
        reject("PROTOCOL_ERROR");
      const entryId = this.#active.get(response.requestId);
      if (!entryId) return;
      this.#active.delete(response.requestId);
      const grant = this.#grants.get(entryId)!;
      if (response.error != null) {
        clearTimeout(grant.timer);
        grant.state = "denied";
        return;
      }
      const credential = response.credential;
      if (!credential || typeof credential !== "object" || Array.isArray(credential))
        reject("PROTOCOL_ERROR");
      const allowed = ["username", "password", "totp", "uri", "notes", "credentialId", "domain"];
      if (
        Object.keys(credential).some(
          (key) =>
            !allowed.includes(key) ||
            (credential[key] !== null && typeof credential[key] !== "string"),
        )
      )
        reject("PROTOCOL_ERROR");
      const sites = [credential.uri, credential.domain].filter(
        (value): value is string => typeof value === "string" && value.length > 0,
      );
      if (!sites.length || sites.some((site) => !isSameRegistrableDomain(site, grant.origin)))
        reject("HOST_MISMATCH");
      // Optional v0 fields are validated but unused notes, IDs and TOTP are discarded, not persisted.
      grant.credential = SecretBytes.fromUtf8(
        JSON.stringify({
          username: credential.username ?? "",
          password: credential.password ?? "",
        }),
      );
      clearTimeout(grant.timer);
      grant.state = "granted";
      grant.expiresAt = this.now() + 300000;
      grant.deadline = grant.expiresAt;
      grant.timer = setTimeout(() => this.#expire(), 300000);
    } finally {
      plaintext.zeroize();
    }
  }
  toJSON() {
    return "[REDACTED]";
  }
}
