import { expect, test } from "bun:test";

import { installPanelChecks } from "../src/apple-panel-content.ts";
import { HostedBrowser, type HostedChromeApi } from "../src/hosted-browser.ts";
import type { TrustedFieldRuntime } from "../src/trusted-field-content.ts";

const site = "https://account.apple.com";
const destination = "https://idmsa.apple.com";

function listener(page: Document) {
  let receive!: Parameters<TrustedFieldRuntime["onMessage"]["addListener"]>[0];
  installPanelChecks(
    {
      id: "receiver",
      getURL: (path) => "chrome-extension://receiver/" + path,
      onMessage: {
        addListener: (value) => {
          receive = value;
        },
      },
    },
    page,
  );
  return (
    message: unknown,
    sender: { id?: string; tab?: unknown; url?: string } = {
      id: "receiver",
      url: "chrome-extension://receiver/background.js",
    },
  ) => {
    let response: unknown;
    receive(message, sender, (v) => {
      response = v;
    });
    return response;
  };
}

// Exercise the two isolated document listeners without a shared DOM or any account data.
function panel() {
  const styles = {
    paddingLeft: "0",
    paddingRight: "0",
    paddingTop: "0",
    paddingBottom: "0",
    transform: "none",
    perspective: "none",
    scale: "none",
    rotate: "none",
    translate: "none",
  };
  const view = {
    innerWidth: 1000,
    innerHeight: 800,
    getComputedStyle: () => styles,
    CSS: { escape: (v: string) => v },
  };
  const top = Object.assign(view, { top: view });
  const child = {
    ...view,
    parent: top,
    top,
    origin: destination,
    innerWidth: 500,
    innerHeight: 300,
  };
  const element = {
    isConnected: true,
    checkVisibility: () => true,
    getRootNode: () => ({}),
    hasAttribute: () => false,
    getAttribute: () => null,
  };
  const rect = (x: number, y: number, width: number, height: number) => ({
    x,
    y,
    left: x,
    top: y,
    right: x + width,
    bottom: y + height,
    width,
    height,
  });
  let left = 60;
  const frame = {
    ...element,
    ownerDocument: { defaultView: top },
    src: destination,
    clientWidth: 500,
    clientHeight: 300,
    offsetWidth: 500,
    offsetHeight: 300,
    clientLeft: 0,
    clientTop: 0,
    getBoundingClientRect: () => rect(left, 20, 500, 300),
  };
  const input = {
    ...element,
    ownerDocument: { defaultView: child },
    id: "account_name_text_field",
    type: "text",
    required: true,
    autocomplete: "off",
    matches: () => false,
    clientWidth: 240,
    clientHeight: 50,
    getAttribute: (k: string) => (k === "aria-labelledby" ? "hint" : null),
    getBoundingClientRect: () => rect(40, 40, 240, 50),
  };
  const label = {
    id: "hint",
    textContent: "Email or Phone Number",
    checkVisibility: () => true,
    closest: () => null,
  };
  const parent = listener({
    location: { origin: site },
    defaultView: top,
    querySelectorAll: () => [frame],
    hasFocus: () => true,
    elementFromPoint: (x: number, y: number) => (x === left + 160 && y === 85 ? frame : null),
  } as unknown as Document);
  const embedded = listener({
    location: { origin: destination, ancestorOrigins: [site] },
    defaultView: child,
    querySelectorAll: (selector: string) =>
      selector === "input" ? [input] : selector === "#hint" ? [label] : [],
    elementFromPoint: () => input,
  } as unknown as Document);
  return {
    parent,
    embedded,
    input,
    label,
    move() {
      left++;
    },
  };
}

test("only receiver contexts can measure a single explicit Apple sign-in prompt", () => {
  // Given: the parent can verify the child point but cannot read the child's DOM.
  const { parent, embedded, input, label } = panel();
  const command = "gbb-panel-point";
  const point = embedded(command);

  // When: the worker verifies the projected center, stale or invalid measurements fail.
  expect(point).toEqual([500, 300, 160, 65]);
  expect(parent({ panelPoint: point })).toEqual([60, 20]);
  for (const bad of [[501, 300, 160, 65], [500, 300, 10, 10], [500, 300, NaN, 65], []])
    expect(parent({ panelPoint: bad })).toBeNull();

  // Then: page senders, competing identifiers and changed purposes cannot authorize this field.
  expect(
    embedded(command, {
      id: "receiver",
      url: "chrome-extension://receiver/background.js",
      tab: {},
    }),
  ).toBeUndefined();
  expect(
    embedded(command, { id: "other", url: "chrome-extension://receiver/popup.html" }),
  ).toBeUndefined();
  input.id = "account-recovery";
  expect(embedded(command)).toBeNull();
  input.id = "account_name_text_field";
  label.textContent = "Recovery code";
  expect(embedded(command)).toBeNull();
});

test("replacing the parent or moving the panel cancels an otherwise current Apple selection", async () => {
  // Given: Chrome supplies distinct documents and the receiver sees a single username.
  const { parent, embedded, move } = panel();
  const top = { frameId: 0, parentFrameId: -1, documentId: "outer", url: site };
  const child = {
    frameId: 3,
    parentFrameId: 0,
    parentDocumentId: "outer",
    documentId: "inner",
    url: destination,
  };
  const field = {
    field_handle: crypto.randomUUID(),
    form_handle: null,
    ordinal: 1,
    kind: "text",
    role_hints: ["username"],
  };
  const frame = {
    frame_handle: crypto.randomUUID(),
    origin_chain: [site, destination],
    fields: [field],
  };
  const now = Date.now();
  const discovery = {
    discovery_id: crypto.randomUUID(),
    top_origin: site,
    expires_at_ms: now + 30000,
    frames: [frame],
  };
  let writes = 0;
  const api: HostedChromeApi = {
    tabs: {
      query: async () => [{ id: 7, url: site, active: true, windowId: 1 }],
      get: async () => ({ active: true, windowId: 1 }),
      sendMessage: async (_, message, request) => {
        const kind = (message as { kind?: string }).kind;
        if (kind === "fill") writes++;
        if (request.frameId === 0) return parent(message);
        if (request.documentId !== child.documentId) throw Error("wrong document");
        if (kind === "discover") return { ok: true, discovery };
        if (kind === "prepare") return { ok: true };
        return embedded(message);
      },
    },
    windows: { get: async () => ({ focused: true }) },
    webNavigation: { getAllFrames: async () => [top, child] },
  };
  const browser = new HostedBrowser(api, () => now);
  const { candidates } = await browser.discover(site, now + 5000);
  expect(candidates).toHaveLength(1);
  const binding = {
    version: 1 as const,
    purpose: "extension_fill" as const,
    connection: "c." + "a".repeat(22),
    source_generation: crypto.randomUUID(),
    receiver_epoch: crypto.randomUUID(),
    operation_id: crypto.randomUUID(),
    request_id: "r." + "a".repeat(22),
    target: candidates[0]!.target,
    fields: 1,
    issued_at_ms: now,
    expires_at_ms: now + 5000,
  };

  // When: the account field is approved for the exact child.
  await browser.prepare(binding, {
    discovery_id: discovery.discovery_id,
    frame_handle: frame.frame_handle,
    fields: [{ field_handle: field.field_handle, role: "username" }],
  });
  expect(await browser.current(binding)).toBe(true);

  // Then: even if Chrome retains the frame number, the old selection does not follow movement or navigation.
  move();
  expect(await browser.current(binding)).toBe(false);
  top.documentId = "replacement";
  expect((await browser.discover(site, now + 5000)).candidates).toHaveLength(0);
  expect(writes).toBe(0);
});
