import {
  type FillTarget,
  type HostedTeachingPoint,
  parseFillTarget,
  parseHostedTeachingPoint,
} from "@salir/gbb-common/browser";

import type { HostedChromeApi } from "./hosted-browser.ts";
import { contentExample, type TeachingExample } from "./teaching-example.ts";

const channel = "gbb-teach-v1";
const off = { ok: true, phase: "off" } as const;

interface Session {
  id: string;
  target: FillTarget;
  expiresAt: number;
  phase: "waiting" | "checking" | "review";
  example?: TeachingExample;
}
function refused(): never {
  throw new Error("TEACHING_UNAVAILABLE");
}

/** Memory-only review of one proposal. No access to discovery, selection or input. */
export class HostedTeaching {
  #session: Session | undefined;
  #generation = 0;
  #timer?: ReturnType<typeof setTimeout>;
  constructor(
    private readonly api: HostedChromeApi,
    private readonly now = Date.now,
    private readonly popupFocused?: (windowId: number) => Promise<boolean>,
  ) {}

  async #target(): Promise<FillTarget> {
    const tabs = await this.api.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (tabs.length !== 1 || !tab?.active || !tab.url || !tab.id) refused();
    const url = new URL(tab.url);
    if (url.protocol !== "https:" || url.username || url.password) refused();
    const [window, frames] = await Promise.all([
      this.api.windows.get(tab.windowId),
      this.api.webNavigation.getAllFrames({ tabId: tab.id }),
    ]);
    const tops = frames?.filter((frame) => frame.frameId === 0);
    const top = tops?.[0];
    if (
      (!window.focused && !(await this.popupFocused?.(tab.windowId))) ||
      tops?.length !== 1 ||
      !top ||
      top.parentFrameId !== -1 ||
      top.url !== tab.url
    )
      refused();
    return parseFillTarget({
      tab_id: tab.id,
      frame_id: 0,
      document_id: top.documentId,
      origin: url.origin,
    });
  }

  #assertLive(session: Session, deadline = session.expiresAt): void {
    const now = this.now();
    if (
      session !== this.#session ||
      !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(deadline) ||
      now >= deadline ||
      now >= session.expiresAt ||
      session.expiresAt - now > 30_000
    )
      refused();
  }

  async #current(session: Session, deadline?: number) {
    this.#assertLive(session, deadline);
    const current = await this.#target();
    this.#assertLive(session, deadline);
    const prior = session.target;
    if (
      current.tab_id !== prior.tab_id ||
      current.document_id !== prior.document_id ||
      current.origin !== prior.origin
    )
      refused();
  }

  #send(session: Session, request: object): Promise<unknown> {
    return this.api.tabs.sendMessage(
      session.target.tab_id,
      { channel, ...request },
      {
        frameId: 0,
        documentId: session.target.document_id,
      },
    );
  }

  clear() {
    this.#generation++;
    const session = this.#session;
    this.#session = undefined;
    clearTimeout(this.#timer);
    if (session && session.phase !== "waiting")
      void this.#send(session, { kind: "clear" }).catch(() => {});
  }

  navigated(tabId: number, frameId: number) {
    if (frameId === 0 && (!this.#session || this.#session.target.tab_id === tabId)) this.clear();
  }

  discard(id: string) {
    if (this.#session?.id !== id) refused();
    this.clear();
    return off;
  }

  #summary(session: Session) {
    return {
      ok: true,
      id: session.id,
      phase: session.phase,
      origin: session.target.origin,
      expiresAt: session.expiresAt,
      ...(session.phase === "review" ? { example: session.example } : {}),
    };
  }

  async enable() {
    if (this.#session) refused();
    const generation = this.#generation;
    const target = await this.#target();
    if (this.#session || this.#generation !== generation) refused();
    const session: Session = {
      id: crypto.randomUUID(),
      target,
      expiresAt: this.now() + 30_000,
      phase: "waiting",
    };
    this.#session = session;
    this.#timer = setTimeout(() => {
      if (session === this.#session) this.clear();
    }, 30_000);
    return this.#summary(session);
  }

  async status() {
    const session = this.#session;
    if (!session) return off;
    try {
      await this.#current(session);
      return this.#summary(session);
    } catch {
      if (session === this.#session) this.clear();
      return off;
    }
  }

  async teach(website: string, raw: HostedTeachingPoint, deadline: number) {
    const session = this.#session;
    if (!session || session.phase !== "waiting" || session.target.origin !== website) refused();
    const point = parseHostedTeachingPoint(raw);
    this.#assertLive(session, deadline);
    session.phase = "checking";
    try {
      await this.#current(session, deadline);
      const response = await this.#send(session, { kind: "highlight", id: session.id, point });
      const example = contentExample(response, point.role);
      await this.#current(session, deadline);
      session.example = example;
      session.phase = "review";
      return { highlighted: true } as const;
    } catch {
      if (session === this.#session) this.clear();
      return refused();
    }
  }

  async save(id: string) {
    const session = this.#session;
    if (!session || session.id !== id || session.phase !== "review" || !session.example) refused();
    session.phase = "checking";
    try {
      await this.#current(session);
      const response = await this.#send(session, { kind: "confirm", id });
      const example = contentExample(response, session.example.role);
      if (JSON.stringify(example) !== JSON.stringify(session.example)) refused();
      await this.#current(session);
      return { ok: true, example };
    } finally {
      if (session === this.#session) this.clear();
    }
  }
}
