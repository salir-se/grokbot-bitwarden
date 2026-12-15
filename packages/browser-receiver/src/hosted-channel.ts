/// <reference lib="dom" />
import {
  codeAuthorizedReceiver,
  createRecipientKey,
  extensionReceiverFingerprint,
  type ExtensionReceiverOffer,
  HOSTED_CHANNEL,
  HOSTED_MAX_FRAME_BYTES,
  HOSTED_RECEIVER_PATH,
  type HostedReceiverCommand,
  type HostedReceiverFrame,
  type HostedReceiverResult,
  type HostedTeachingPoint,
  parseHostedReceiverFrame,
  parseHostedReceiverResult,
} from "@salir/gbb-common/browser";

import type { HostedBrowserPort } from "./hosted-browser.ts";
import { TrustedExtensionFillReceiver } from "./trusted-extension-fill.ts";

export interface HostedSocket {
  readonly readyState: number;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  send(value: string): void;
  close(): void;
}
export interface HostedChannelOptions {
  readonly version?: string;
  readonly activeWebsite?: (website: string) => Promise<boolean>;
  readonly allowed?: () => boolean;
  readonly cleanup?: Pick<
    ReturnType<typeof import("./hosted-cleanup.ts").installHostedCleanup>,
    "guard" | "guardUnmanaged" | "wake"
  >;
  readonly browser: HostedBrowserPort | null;
  readonly serviceOrigin: string;
  readonly teach?: (
    website: string,
    point: HostedTeachingPoint,
    expiresAt: number,
    reviewId?: string,
  ) => Promise<{ highlighted: true }>;
  readonly resolveTeaching?: (
    id: string,
    approved: boolean,
    deadline: number,
    share?: boolean,
  ) => Promise<Extract<HostedReceiverResult, { reviewed: true }>>;
  readonly clearTeaching?: () => void;
  readonly socket?: (url: string) => HostedSocket;
  readonly every?: (callback: () => void, milliseconds: number) => unknown;
  readonly cancelEvery?: (timer: unknown) => void;
  readonly now?: () => number;
}
type Context = Extract<HostedReceiverFrame, { kind: "receiver.context" }>;
export interface HostedPopupStatus {
  readonly ok: true;
  readonly state:
    | "disconnected"
    | "connecting"
    | "waiting_confirmation"
    | "confirmation_required"
    | "source_locked"
    | "ready";
  readonly offer: ExtensionReceiverOffer;
  readonly fingerprint: string;
  readonly owner_confirmed: boolean;
  readonly receiver_confirmed: boolean;
  readonly fill:
    | { readonly state: "unavailable"; readonly reason: "BROWSER_NOT_PAIRED" | "SOURCE_LOCKED" }
    | { readonly state: "ready" };
}
const unavailable: HostedReceiverResult = { state: "unavailable", fields_filled: [] };
/** Frame ids remembered for duplicate suppression; the oldest is forgotten first. */
const MAX_SEEN_FRAMES = 256;
/** The hub pongs every 20 s ping; this much silence means the socket is half-open. */
const HEARTBEAT_SILENCE_MS = 60_000;
function refused(): never {
  throw new Error("PAIRING_UNAVAILABLE");
}

/** Trusted control-plane relay, encrypted credential delivery, and ephemeral receiver authority. */
export class HostedChannel {
  #generation = 0;
  #recipient: Awaited<ReturnType<typeof createRecipientKey>> | null = null;
  #epoch = "";
  #identity: Promise<void> = Promise.resolve();
  #socket: HostedSocket | null = null;
  #context: Context | null = null;
  #connection: string | null = null;
  #localConfirmed = false;
  #receiver: TrustedExtensionFillReceiver | null = null;
  #sourceKey = "";
  #heartbeat: unknown;
  #pending = 0;
  #preparedUntil = 0;
  #withdrawal = 0;
  busy() {
    return this.#pending > 0 || this.#preparedUntil > this.#now();
  }
  #lastHeard = 0;
  readonly #seen = new Set<string>();
  readonly #now: () => number;
  readonly #url: string;

  constructor(private readonly options: HostedChannelOptions) {
    const url = new URL(options.serviceOrigin);
    if (
      url.origin !== options.serviceOrigin ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !(
        url.protocol === "https:" ||
        (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      )
    )
      refused();
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.pathname = HOSTED_RECEIVER_PATH;
    this.#url = url.href;
    this.#now = options.now ?? Date.now;
    this.#renew();
  }

  #renew(): number {
    const generation = ++this.#generation;
    const socket = this.#socket;
    this.#socket = null;
    this.#receiver?.revoke();
    this.#receiver = null;
    this.#sourceKey = "";
    this.options.browser?.reset();
    this.options.clearTeaching?.();
    if (this.#heartbeat !== undefined) {
      if (this.options.cancelEvery) this.options.cancelEvery(this.#heartbeat);
      else clearInterval(this.#heartbeat as ReturnType<typeof setInterval>);
    }
    this.#heartbeat = undefined;
    this.#context = null;
    this.#connection = null;
    this.#localConfirmed = false;
    this.#recipient = null;
    this.#epoch = crypto.randomUUID();
    this.#seen.clear();
    this.#pending = 0;
    try {
      socket?.close();
    } catch {
      /* Already closed; old callbacks are fenced. */
    }
    this.#identity = createRecipientKey().then(
      (recipient) => {
        if (generation === this.#generation) this.#recipient = recipient;
      },
      () => {},
    );
    return generation;
  }

  #offer(): ExtensionReceiverOffer {
    if (!this.#recipient) refused();
    return {
      version: 1,
      receiver_epoch: this.#epoch,
      recipient_public_key: this.#recipient.publicKey,
    };
  }
  #paired(): boolean {
    return (
      this.#localConfirmed &&
      this.#context?.receiver.owner_confirmed === true &&
      this.#context.receiver.receiver_confirmed === true
    );
  }
  #syncSource(): void {
    const source = this.#context?.source;
    const key =
      this.#paired() && source && this.options.browser
        ? `${source.generation}:${source.signing_key}`
        : "";
    if (key === this.#sourceKey) return;
    this.#receiver?.revoke();
    this.#receiver = null;
    this.#sourceKey = key;
    this.options.browser?.reset();
    this.options.clearTeaching?.();
    if (key && source && this.#recipient && this.#context && this.options.browser)
      this.#receiver = new TrustedExtensionFillReceiver(
        this.#recipient,
        source.signing_key,
        {
          connection: this.#context.connection,
          source_generation: source.generation,
          receiver_epoch: this.#epoch,
        },
        this.options.browser,
        this.#now,
      );
  }
  async status(): Promise<HostedPopupStatus> {
    const generation = this.#generation;
    await this.#identity;
    if (generation !== this.#generation) refused();
    const offer = this.#offer();
    const state = !this.#socket
      ? "disconnected"
      : !this.#context
        ? "connecting"
        : !this.#paired()
          ? this.#context.receiver.enrollment
            ? "waiting_confirmation"
            : "confirmation_required"
          : !this.#receiver || this.#receiver.revoked
            ? "source_locked"
            : "ready";
    return {
      ok: true,
      state,
      offer,
      fingerprint: extensionReceiverFingerprint(offer),
      owner_confirmed: this.#context?.receiver.owner_confirmed ?? false,
      receiver_confirmed:
        this.#localConfirmed && (this.#context?.receiver.receiver_confirmed ?? false),
      fill:
        state === "ready"
          ? { state: "ready" }
          : {
              state: "unavailable",
              reason: state === "source_locked" ? "SOURCE_LOCKED" : "BROWSER_NOT_PAIRED",
            },
    };
  }
  async reset(): Promise<HostedPopupStatus> {
    const generation = this.#renew();
    await this.#identity;
    if (generation !== this.#generation) refused();
    return this.status();
  }

  async connect(invitation: string): Promise<HostedPopupStatus> {
    if (typeof invitation !== "string" || !/^e\.[0-9a-z]{22}\.[0-9a-z]{22}$/.test(invitation))
      refused();
    const generation = this.#renew();
    await this.#identity;
    if (generation !== this.#generation || !this.#recipient) refused();
    this.#connection = `c.${invitation.split(".")[1]}`;
    const socket = (
      this.options.socket ?? ((url) => new WebSocket(url) as unknown as HostedSocket)
    )(this.#url);
    this.#socket = socket;
    const live = () => generation === this.#generation && this.#socket === socket;
    let token = invitation;
    socket.onopen = () => {
      if (!live()) return;
      this.#send({
        channel: HOSTED_CHANNEL,
        kind: "receiver.hello",
        invitation: token,
        ...(this.options.version ? { version: this.options.version } : {}),
        offer: this.#offer(),
      });
      token = "";
      if (!live()) return;
      this.#lastHeard = this.#now();
      const callback = () => {
        if (!live()) return;
        // The hub answers every ping. Three silent intervals mean a half-open socket: renew so
        // status reports the loss instead of staying "ready" on a dead connection.
        if (this.#now() - this.#lastHeard > HEARTBEAT_SILENCE_MS) {
          this.#renew();
          return;
        }
        this.#send({
          channel: HOSTED_CHANNEL,
          kind: "ping",
          accountRevision: this.#context?.accountRevision ?? 0,
        });
      };
      this.#heartbeat = this.options.every
        ? this.options.every(callback, 20_000)
        : setInterval(callback, 20_000);
    };
    socket.onclose = socket.onerror = () => {
      if (live()) this.#renew();
    };
    socket.onmessage = (event) => {
      if (!live()) return;
      this.#lastHeard = this.#now();
      void this.#receive(event.data, generation, socket);
    };
    return this.status();
  }
  async confirm(fingerprint: string): Promise<HostedPopupStatus> {
    if (
      !this.#context ||
      !this.#socket ||
      this.#socket.readyState !== 1 ||
      fingerprint !== extensionReceiverFingerprint(this.#offer())
    )
      refused();
    this.#localConfirmed = true;
    this.#send({
      channel: HOSTED_CHANNEL,
      kind: "receiver.confirm",
      accountRevision: this.#context.accountRevision,
      fingerprint,
    });
    this.#syncSource();
    return this.status();
  }
  #send(command: HostedReceiverCommand): void {
    if (!this.#socket || this.#socket.readyState !== 1) return;
    try {
      const json = JSON.stringify(command);
      if (new TextEncoder().encode(json).byteLength > HOSTED_MAX_FRAME_BYTES) refused();
      this.#socket.send(json);
    } catch {
      this.#renew();
    }
  }

  async #receive(raw: unknown, generation: number, socket: HostedSocket): Promise<void> {
    const live = () => generation === this.#generation && this.#socket === socket;
    let frame: HostedReceiverFrame;
    try {
      if (
        typeof raw !== "string" ||
        new TextEncoder().encode(raw).byteLength > HOSTED_MAX_FRAME_BYTES
      )
        refused();
      frame = parseHostedReceiverFrame(JSON.parse(raw));
      if (frame.kind === "receiver.context") {
        if (
          frame.connection !== this.#connection ||
          (this.#context && frame.accountRevision !== this.#context.accountRevision) ||
          frame.receiver.fingerprint !== extensionReceiverFingerprint(this.#offer()) ||
          extensionReceiverFingerprint(frame.receiver.offer) !==
            extensionReceiverFingerprint(this.#offer())
        )
          refused();
        if (
          frame.receiver.enrollment &&
          !codeAuthorizedReceiver(frame.receiver, frame.connection, frame.accountRevision)
        )
          refused();
        if (
          this.#context?.receiver.enrollment &&
          frame.receiver.enrollment?.id !== this.#context.receiver.enrollment.id
        )
          refused();
        this.#context = frame;
        if (
          !this.#localConfirmed &&
          codeAuthorizedReceiver(frame.receiver, frame.connection, frame.accountRevision)
        ) {
          this.#localConfirmed = true;
          this.#send({
            channel: HOSTED_CHANNEL,
            kind: "receiver.confirm",
            accountRevision: frame.accountRevision,
            fingerprint: frame.receiver.fingerprint,
          });
          if (!live()) return;
        }
        this.#syncSource();
        return;
      }
      if (frame.kind === "revoke") {
        this.#renew();
        return;
      }
      if (frame.kind === "pong" && !this.#context) return;
      if (!this.#context || frame.accountRevision !== this.#context.accountRevision) refused();
      if (frame.kind === "pong") return;
      if (frame.kind === "cleanup.manage") {
        const ticket = frame.cleanup,
          deadline = frame.expires_at_ms;
        if (
          !this.#localConfirmed ||
          !this.#context.receiver.receiver_confirmed ||
          this.#now() >= deadline ||
          !this.options.cleanup ||
          !(await this.options.activeWebsite?.(ticket.website)) ||
          !live() ||
          this.#now() >= deadline
        )
          return;
        await this.options.cleanup.guard(ticket, async () => {}).catch(() => {});
        return;
      }
      if (frame.kind === "cleanup.wake") {
        this.#withdrawal++;
        this.options.cleanup?.wake();
        return;
      }
    } catch {
      if (live()) this.#renew();
      return;
    }
    if (this.#seen.has(frame.id)) return;
    // Keep a window of recent frame ids. Older replays are still refused by their binding's
    // five-second deadline and one-use operation, so a long session never has to re-pair.
    if (this.#seen.size >= MAX_SEEN_FRAMES) this.#seen.delete(this.#seen.values().next().value!);
    this.#seen.add(frame.id);
    const revision = frame.accountRevision;
    const receiver = this.#receiver;
    const browser = this.options.browser;
    let result: HostedReceiverResult = unavailable;
    if (receiver && browser && this.#pending < 8) {
      this.#pending++;
      try {
        if (
          this.options.allowed?.() === false &&
          (frame.kind !== "deliver" || this.#preparedUntil <= this.#now())
        )
          refused();
        if (frame.kind === "teach") {
          if (
            !this.options.teach ||
            !Number.isSafeInteger(this.#now()) ||
            this.#now() >= frame.expires_at_ms
          )
            refused();
          result = await this.options.teach(
            frame.website,
            frame.point,
            frame.expires_at_ms,
            ...(frame.point.review ? [frame.id] : []),
          );
        } else if (frame.kind === "teach.resolve") {
          if (!this.options.resolveTeaching || this.#now() >= frame.expires_at_ms) refused();
          result = await this.options.resolveTeaching(
            frame.review_id,
            frame.approved,
            frame.expires_at_ms,
            frame.share,
          );
        } else if (frame.kind === "discover") {
          if (!Number.isSafeInteger(this.#now()) || this.#now() >= frame.expires_at_ms) refused();
          result = await browser.discover(
            frame.website,
            frame.expires_at_ms,
            ...(frame.review_id ? [frame.review_id] : []),
          );
        } else {
          const binding = frame.binding;
          if (
            binding.connection !== this.#connection ||
            binding.receiver_epoch !== this.#epoch ||
            binding.source_generation !== this.#context!.source?.generation
          )
            refused();
          if (frame.kind === "prepare") {
            result = await browser.prepare(
              binding,
              frame.selection,
              ...(frame.review_id ? [frame.review_id] : []),
            );
            if ("prepared" in result && result.prepared)
              this.#preparedUntil = Math.max(this.#preparedUntil, binding.expires_at_ms);
          } else {
            const cleanup = this.options.cleanup;
            const ticket = frame.cleanup,
              withdrawal = this.#withdrawal;
            if (ticket) {
              if (!cleanup) refused();
              result = await receiver.fill(frame.delivery, binding, {
                expiresAt: ticket.expiresAt,
                current: () =>
                  live() && receiver === this.#receiver && withdrawal === this.#withdrawal,
                guard: (effect) => cleanup.guard(ticket, effect),
              });
            } else {
              const deliver = () => receiver.fill(frame.delivery, binding);
              result = await (cleanup
                ? cleanup.guardUnmanaged(binding.target.origin, deliver)
                : deliver());
            }
          }
        }
        result = parseHostedReceiverResult(result);
      } catch {
        result = { state: "refused", fields_filled: [] };
      } finally {
        if (live()) this.#pending--;
      }
    }
    if (live())
      this.#send({
        channel: HOSTED_CHANNEL,
        kind: "receiver.reply",
        accountRevision: revision,
        id: frame.id,
        result:
          receiver === this.#receiver
            ? result
            : frame.kind === "deliver" && receiver
              ? { state: "input_unknown", fields_filled: [] }
              : unavailable,
      });
  }
}
