import {
  type FillTarget,
  type HostedTeachingPoint,
  isCanonicalUuid,
  parseFillTarget,
  parseHostedTeachingPoint,
  parseUsernamePattern,
} from "@salir/gbb-common/browser";

import type { HostedChromeApi } from "./hosted-browser.ts";
import { contentExample, type TeachingExample } from "./teaching-example.ts";

const channel = "gbb-teach-v1";
const off = { ok: true, phase: "off" } as const;

interface Session {
  id: string;
  ownerReview: boolean;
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
    if (this.#session?.id !== id || this.#session.ownerReview) refused();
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

  async enable(reviewId?: string) {
    if (this.#session) refused();
    const generation = this.#generation;
    const target = await this.#target();
    if (this.#session || this.#generation !== generation) refused();
    const session: Session = {
      id: reviewId ?? crypto.randomUUID(),
      ownerReview: !!reviewId,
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
    if (!session || session.ownerReview) return off;
    try {
      await this.#current(session);
      return this.#summary(session);
    } catch {
      if (session === this.#session) this.clear();
      return off;
    }
  }

  async teach(website: string, raw: HostedTeachingPoint, deadline: number, reviewId?: string) {
    const point = parseHostedTeachingPoint(raw);
    if (point.review) {
      if (!isCanonicalUuid(reviewId)) refused();
      await this.enable(reviewId);
    }
    const session = this.#session;
    if (
      !session ||
      session.phase !== "waiting" ||
      session.ownerReview !== !!point.review ||
      (session.ownerReview && session.id !== reviewId)
    )
      refused();
    if (session.target.origin !== website) {
      if (session.ownerReview) this.clear();
      refused();
    }
    if (!session.ownerReview) this.#assertLive(session, deadline);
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

  async resolve(id: string, approved: boolean, deadline: number, share = false) {
    const session = this.#session;
    if (!session?.ownerReview || session.id !== id || session.phase !== "review") refused();
    if (!approved) this.clear();
    else {
      const { pattern } = await this.#confirm(id, true, deadline, share);
      if (share && pattern) return { reviewed: true, pattern } as const;
    }
    return { reviewed: true } as const;
  }
  async save(id: string) {
    return this.#confirm(id, false);
  }
  async #confirm(id: string, remote: boolean, deadline?: number, share = false) {
    const session = this.#session;
    if (
      !session ||
      session.ownerReview !== remote ||
      session.id !== id ||
      session.phase !== "review" ||
      !session.example
    )
      refused();
    session.phase = "checking";
    try {
      await this.#current(session, deadline);
      const response = await this.#send(session, {
        kind: remote ? "approve" : "confirm",
        id,
        ...(remote && share ? { share: true } : {}),
      });
      let summary = response,
        pattern;
      if (share) {
        if (
          !remote ||
          !response ||
          typeof response !== "object" ||
          !("summary" in response) ||
          !("pattern" in response) ||
          Object.keys(response).length !== 2
        )
          refused();
        summary = response.summary;
        pattern = parseUsernamePattern(response.pattern);
      }
      const example = contentExample(summary, session.example.role);
      if (JSON.stringify(example) !== JSON.stringify(session.example)) refused();
      await this.#current(session, deadline);
      return { ok: true, example, ...(pattern ? { pattern } : {}) };
    } finally {
      if (session === this.#session) this.clear();
    }
  }
}
