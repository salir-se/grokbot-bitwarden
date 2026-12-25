/// <reference lib="dom" />
import {
  APPLE_ACCOUNT,
  APPLE_SIGN_IN,
  type ExtensionFillBinding,
  type FieldSelection,
  type FillTarget,
  HOSTED_DISCOVERY_MS,
  type HostedDiscoveryCandidate,
  type HostedReceiverResult,
  metadataBytes,
  normalizeHttpsOrigin,
  parseExtensionFillBinding,
  parseFieldSelection,
  parseFillTarget,
  parseHostedReceiverResult,
  type SecretBytes,
} from "@salir/gbb-common/browser";

import { type ApplePanel, inspectApplePanel } from "./apple-panel.ts";
import type { TrustedFieldPort } from "./trusted-extension-fill.ts";

export interface HostedChromeFrame {
  readonly frameId: number;
  readonly parentFrameId: number;
  readonly parentDocumentId?: string;
  readonly documentId?: string;
  readonly url: string;
}
export interface HostedChromeApi {
  readonly tabs: {
    query(query: {
      active: true;
      currentWindow: true;
    }): Promise<Array<{ id?: number; url?: string; active?: boolean; windowId: number }>>;
    get(id: number): Promise<{ active?: boolean; windowId: number }>;
    sendMessage(
      id: number,
      message: unknown,
      options: { frameId: number; documentId: string },
    ): Promise<any>;
  };
  readonly windows: { get(id: number): Promise<{ focused?: boolean }> };
  readonly webNavigation: {
    getAllFrames(options: { tabId: number }): Promise<readonly HostedChromeFrame[] | null>;
  };
}
export interface HostedBrowserPort extends TrustedFieldPort {
  discover(
    website: string,
    expiresAt: number,
    reviewId?: string,
  ): Promise<{ readonly candidates: readonly HostedDiscoveryCandidate[] }>;
  prepare(
    binding: ExtensionFillBinding,
    selection: FieldSelection,
    reviewId?: string,
  ): Promise<{ readonly prepared: true }>;
  reset(): void;
}
interface Operation {
  readonly panel?: ApplePanel;
  readonly binding: ExtensionFillBinding;
  readonly generation: number;
  prepared: boolean;
}
const CHANNEL = "gbb-trusted-fields-v1";
function refused(): never {
  throw new Error("HOSTED_BROWSER_REFUSED");
}
function same(a: unknown, b: unknown): boolean {
  return new TextDecoder().decode(metadataBytes(a)) === new TextDecoder().decode(metadataBytes(b));
}

/** Ordinary Chrome authority: actual browser metadata selects documents; no values enter discovery. */
export class HostedBrowser implements HostedBrowserPort {
  #generation = 0;
  readonly #panels = new WeakMap<HostedDiscoveryCandidate, ApplePanel>();
  readonly #candidates = new Map<string, HostedDiscoveryCandidate>();
  readonly #operations = new Map<string, Operation>();
  /** One-use operation ids with their binding deadline; expired ids are pruned. */
  readonly #consumed = new Map<string, number>();
  constructor(
    private readonly api: HostedChromeApi,
    private readonly now = Date.now,
  ) {}

  #live(expiresAt: number): boolean {
    const now = this.now();
    return Number.isSafeInteger(now) && Number.isSafeInteger(expiresAt) && now < expiresAt;
  }
  #send(target: FillTarget, message: object): Promise<any> {
    return this.api.tabs.sendMessage(
      target.tab_id,
      { channel: CHANNEL, ...message },
      { frameId: target.frame_id, documentId: target.document_id },
    );
  }
  async #targetCurrent(target: FillTarget, panel?: ApplePanel): Promise<boolean> {
    try {
      const tab = await this.api.tabs.get(target.tab_id);
      const window = await this.api.windows.get(tab.windowId);
      const frames = await this.api.webNavigation.getAllFrames({ tabId: target.tab_id });
      if (
        !tab.active ||
        !window.focused ||
        !frames ||
        frames.length > 32 ||
        new Set(frames.map((frame) => frame.frameId)).size !== frames.length
      )
        return false;
      const current = frames.find((frame) => frame.frameId === target.frame_id);
      if (!current || current.documentId !== target.document_id) return false;
      if (panel) {
        const measured = await inspectApplePanel(this.api, target.tab_id, frames);
        return (
          !!measured &&
          target.origin === APPLE_SIGN_IN &&
          panel.frameId === target.frame_id &&
          panel.documentId === target.document_id &&
          measured.documentId === panel.documentId &&
          measured.frameId === panel.frameId &&
          measured.parentDocumentId === panel.parentDocumentId &&
          panel.geometry.every((v, i) => measured.geometry[i] === v)
        );
      }
      const visited = new Set<number>();
      for (
        let frame: HostedChromeFrame | undefined = current;
        frame;
        frame = frames.find((candidate) => candidate.frameId === frame!.parentFrameId)
      ) {
        if (
          visited.has(frame.frameId) ||
          visited.size >= 32 ||
          !frame.documentId ||
          new URL(frame.url).origin !== target.origin ||
          new URL(frame.url).protocol !== "https:"
        )
          return false;
        visited.add(frame.frameId);
        if (frame.frameId === 0) return frame.parentFrameId === -1;
      }
      return false;
    } catch {
      return false;
    }
  }

  reset(): void {
    this.#generation++;
    this.#candidates.clear();
    const pending = [...this.#operations.values()];
    this.#operations.clear();
    void Promise.allSettled(
      pending.map(({ binding }) =>
        this.#send(binding.target, { kind: "cancel", operation_id: binding.operation_id }),
      ),
    );
  }

  async discover(
    website: string,
    expiresAt: number,
    reviewId?: string,
  ): Promise<{ readonly candidates: readonly HostedDiscoveryCandidate[] }> {
    const origin = normalizeHttpsOrigin(website);
    if (
      !origin.ok ||
      origin.origin !== website ||
      !this.#live(expiresAt) ||
      expiresAt - this.now() > HOSTED_DISCOVERY_MS
    )
      refused();
    const generation = this.#generation;
    const tabs = await this.api.tabs.query({ active: true, currentWindow: true });
    if (generation !== this.#generation || !this.#live(expiresAt)) refused();
    const eligible = tabs.filter(
      (tab) =>
        Number.isSafeInteger(tab.id) &&
        typeof tab.url === "string" &&
        new URL(tab.url).origin === website,
    );
    if (eligible.length !== 1) refused();
    const tab = eligible[0]!;
    const frames = await this.api.webNavigation.getAllFrames({ tabId: tab.id! });
    if (!frames || frames.length > 32 || generation !== this.#generation) refused();
    const candidates: HostedDiscoveryCandidate[] = [];
    let total = 0;
    for (const frame of frames) {
      let candidate: HostedDiscoveryCandidate | undefined;
      try {
        const embedded = website === APPLE_ACCOUNT && new URL(frame.url).origin === APPLE_SIGN_IN;
        const panel = embedded ? await inspectApplePanel(this.api, tab.id!, frames) : undefined;
        if (embedded && (!panel || reviewId)) continue;
        const target = parseFillTarget({
          tab_id: tab.id,
          frame_id: frame.frameId,
          document_id: frame.documentId,
          origin: panel ? APPLE_SIGN_IN : website,
        });
        if (!(await this.#targetCurrent(target, panel ?? undefined))) continue;
        const response = await this.#send(target, {
          kind: "discover",
          ...(reviewId ? { review_id: reviewId } : {}),
        });
        if (response?.ok !== true || !(await this.#targetCurrent(target, panel ?? undefined)))
          continue;
        const checked = parseHostedReceiverResult({
          candidates: [{ discovery: response.discovery, target }],
        });
        if (!("candidates" in checked) || checked.candidates.length !== 1) continue;
        candidate = checked.candidates[0]!;
        if (
          candidate.discovery.top_origin !== website ||
          candidate.discovery.expires_at_ms > this.now() + HOSTED_DISCOVERY_MS ||
          !this.#live(candidate.discovery.expires_at_ms) ||
          candidate.discovery.frames.length !== 1
        )
          continue;
        if (panel) this.#panels.set(candidate, panel);
      } catch {
        continue;
      }
      if (generation !== this.#generation || !this.#live(expiresAt)) refused();
      total += candidate.discovery.frames.reduce((count, entry) => count + entry.fields.length, 0);
      if (total > 64) refused();
      candidates.push(candidate);
    }
    if (generation !== this.#generation || !this.#live(expiresAt)) refused();
    this.#candidates.clear();
    for (const candidate of candidates)
      this.#candidates.set(candidate.discovery.discovery_id, candidate);
    return { candidates };
  }

  async prepare(
    rawBinding: ExtensionFillBinding,
    rawSelection: FieldSelection,
    reviewId?: string,
  ): Promise<{ readonly prepared: true }> {
    const binding = parseExtensionFillBinding(rawBinding);
    const selection = parseFieldSelection(rawSelection);
    const candidate = this.#candidates.get(selection.discovery_id);
    // An id whose binding expired can never be prepared again, so it needs no tombstone.
    for (const [id, expiresAt] of this.#consumed)
      if (!this.#live(expiresAt)) this.#consumed.delete(id);
    if (
      !candidate ||
      !same(candidate.target, binding.target) ||
      !this.#live(candidate.discovery.expires_at_ms) ||
      !this.#live(binding.expires_at_ms) ||
      this.now() < binding.issued_at_ms ||
      this.#consumed.has(binding.operation_id) ||
      this.#operations.has(binding.operation_id) ||
      this.#operations.size >= 128 ||
      this.#consumed.size >= 512
    )
      refused();
    const frame = candidate.discovery.frames.find(
      (entry) => entry.frame_handle === selection.frame_handle,
    );
    const panel = this.#panels.get(candidate);
    if (
      panel &&
      (reviewId ||
        binding.fields !== 1 ||
        selection.fields.length !== 1 ||
        selection.fields[0]?.role !== "username")
    )
      refused();
    const roles = ["username", "password", "totp"];
    if (
      !frame ||
      selection.fields.some(
        (field) => !frame.fields.some((entry) => entry.field_handle === field.field_handle),
      ) ||
      selection.fields.reduce((mask, field) => mask | (1 << roles.indexOf(field.role)), 0) !==
        binding.fields
    )
      refused();
    const generation = this.#generation;
    this.#consumed.set(binding.operation_id, binding.expires_at_ms);
    const operation: Operation = {
      binding: structuredClone(binding),
      generation,
      ...(panel ? { panel } : {}),
      prepared: false,
    };
    this.#operations.set(binding.operation_id, operation);
    try {
      if (
        !(await this.#targetCurrent(binding.target, operation.panel)) ||
        generation !== this.#generation ||
        !this.#live(binding.expires_at_ms)
      )
        refused();
      const response = await this.#send(binding.target, {
        kind: "prepare",
        ...(reviewId ? { review_id: reviewId } : {}),
        selection,
        operation_id: binding.operation_id,
        expires_at_ms: binding.expires_at_ms,
      });
      if (
        response?.ok !== true ||
        !(await this.#targetCurrent(binding.target, operation.panel)) ||
        generation !== this.#generation ||
        !this.#live(binding.expires_at_ms)
      )
        refused();
      operation.prepared = true;
      return { prepared: true };
    } catch {
      this.#operations.delete(binding.operation_id);
      void this.#send(binding.target, { kind: "cancel", operation_id: binding.operation_id }).catch(
        () => {},
      );
      return refused();
    }
  }

  async current(binding: ExtensionFillBinding): Promise<boolean> {
    const operation = this.#operations.get(binding.operation_id);
    return (
      !!operation &&
      operation.prepared &&
      operation.generation === this.#generation &&
      same(operation.binding, binding) &&
      this.#live(binding.expires_at_ms) &&
      this.now() >= binding.issued_at_ms &&
      (await this.#targetCurrent(binding.target, operation.panel)) &&
      this.#operations.get(binding.operation_id) === operation &&
      operation.prepared &&
      operation.generation === this.#generation &&
      this.#live(binding.expires_at_ms)
    );
  }

  async fill(
    binding: ExtensionFillBinding,
    values: SecretBytes,
    authorize: () => boolean,
    expiresAt: number,
  ): Promise<readonly ("username" | "password" | "totp")[] | "refused"> {
    if (
      !authorize() ||
      !Number.isSafeInteger(expiresAt) ||
      !this.#live(expiresAt) ||
      !(await this.current(binding)) ||
      !authorize()
    )
      return "refused";
    const operation = this.#operations.get(binding.operation_id)!;
    operation.prepared = false;
    const bytes = values.expose((raw) => Array.from(raw));
    try {
      const response = await this.#send(binding.target, {
        kind: "fill",
        operation_id: binding.operation_id,
        expires_at_ms: Math.min(binding.expires_at_ms, expiresAt),
        values: bytes,
      });
      // Only the pinned content script's exact pre-setter refusal rules out input.
      if (
        response?.ok === false &&
        response.error === "FIELD_REQUEST_REFUSED" &&
        Object.keys(response).sort().join() === "error,ok"
      )
        return "refused";
      if (response?.ok !== true) refused();
      const checked: HostedReceiverResult = parseHostedReceiverResult({
        state: "filled",
        fields_filled: response.fields_filled,
      });
      if (!("state" in checked) || checked.state !== "filled") refused();
      return checked.fields_filled;
    } finally {
      bytes.fill(0);
      this.#operations.delete(binding.operation_id);
    }
  }
}
