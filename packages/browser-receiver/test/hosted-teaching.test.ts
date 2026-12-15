import { expect, test } from "bun:test";

import { HostedTeaching } from "../src/hosted-teaching.ts";
import { readExamples, withExample } from "../src/teaching-example.ts";

const origin = "https://login.example.test";
const suggestion = { x: 21, y: 35, role: "username" } as const;
const shape = { kind: "email", form: "post", autocomplete: "email" } as const;
const example = { ...shape, role: suggestion.role };

function fixture(popupFocused?: (windowId: number) => Promise<boolean>) {
  const page = {
    now: 500,
    focused: true,
    active: true,
    url: origin,
    tab: 4,
    document: "test-document",
    reply: async (_message: any): Promise<unknown> => shape,
  };
  const sent: any[] = [];
  const controller = new HostedTeaching(
    {
      tabs: {
        query: async () => [{ id: page.tab, url: page.url, active: page.active, windowId: 1 }],
        get: async () => ({ active: page.active, windowId: 1 }),
        sendMessage: async (tab, message, options) => {
          sent.push({ tab, message, options });
          return page.reply(message);
        },
      },
      windows: { get: async () => ({ focused: page.focused }) },
      webNavigation: {
        getAllFrames: async () => [
          { frameId: 0, parentFrameId: -1, documentId: page.document, url: page.url },
        ],
      },
    },
    () => page.now,
    popupFocused,
  );
  const suggest = () => controller.teach(origin, suggestion, page.now + 5000);
  return { page, sent, controller, suggest };
}

test("a focused action popup can review the tab in its own window only", async () => {
  // Given: Chrome marks the window unfocused while its own extension popup has focus.
  let popupWindow = 1;
  const { controller, page, suggest } = fixture(async (id) => id === popupWindow);
  page.focused = false;
  const { id } = await controller.enable();
  await suggest();

  // When: the popup loses focus or switches to another browser window.
  popupWindow = 2;

  // Then: the proposal is discarded and that window cannot authorize another.
  await expect(controller.save(id)).rejects.toThrow();
  await expect(controller.enable()).rejects.toThrow();
});

test("only owner review can retain one temporary suggestion for the active page", async () => {
  // Given: teaching is off until the owner enables a single proposal.
  const { controller, sent, suggest } = fixture();
  await expect(suggest()).rejects.toThrow();
  expect(sent).toHaveLength(0);
  const { id } = await controller.enable();

  // When: the agent offers a point and a second proposal races it.
  expect(await suggest()).toEqual({ highlighted: true });
  await expect(suggest()).rejects.toThrow();
  await expect(controller.save(crypto.randomUUID())).rejects.toThrow();

  // Then: the popup reviews only an enum example bound to the current document.
  expect(await controller.status()).toMatchObject({ phase: "review", id, origin, example });
  expect(sent).toEqual([
    {
      tab: 4,
      options: { frameId: 0, documentId: "test-document" },
      message: { channel: "gbb-teach-v1", kind: "highlight", id, point: suggestion },
    },
  ]);

  // And: saving requires a second content check and consumes the offer exactly once.
  expect(await controller.save(id)).toEqual({ ok: true, example });
  expect(sent[1].message).toEqual({ channel: "gbb-teach-v1", kind: "confirm", id });
  await expect(controller.save(id)).rejects.toThrow();
  expect(await controller.status()).toEqual({ ok: true, phase: "off" });
});

test("cancelled, expired, inactive and replaced pages cannot contribute examples", async () => {
  // Given: each page has an outstanding reviewed point.
  for (const change of [
    { active: false },
    { focused: false },
    { url: "https://other.example.test" },
    { tab: 5 },
    { document: "replacement" },
    { now: 30500 },
    { reply: async () => null },
    { reply: async () => ({ ...shape, form: "none" }) },
    { reply: async () => ({ ...shape, label: "unexpected" }) },
  ]) {
    const { controller, page, suggest } = fixture();
    const { id } = await controller.enable();
    await suggest();

    // When: the tab, document, validity window or field evidence changes.
    Object.assign(page, change);

    // Then: confirmation fails closed and cannot be retried.
    await expect(controller.save(id)).rejects.toThrow();
    expect(await controller.status()).toEqual({ ok: true, phase: "off" });
  }
});

test("reset or discard fences delayed replies and rejects invalid suggestions", async () => {
  // Given: only one authorized site, role and brief review window.
  const { controller, page, sent, suggest } = fixture();
  page.url = "http://login.example.test";
  await expect(controller.enable()).rejects.toThrow();
  page.url = origin;
  const { id } = await controller.enable();
  await expect(controller.teach(origin, { ...suggestion, x: -1 }, 600)).rejects.toThrow();
  await expect(controller.teach(origin, suggestion, 500)).rejects.toThrow();
  await expect(controller.teach("https://other.example.test", suggestion, 600)).rejects.toThrow();
  expect(sent).toHaveLength(0);

  // When: the owner discards the proposal before the content response arrives.
  page.reply = async (message) => {
    if (message.kind === "highlight") controller.discard(id);
    return shape;
  };
  await expect(suggest()).rejects.toThrow();

  // Then: a late response cannot restore the highlight or create a review.
  expect(await controller.status()).toEqual({ ok: true, phase: "off" });
  expect(sent.at(-1).message).toEqual({ channel: "gbb-teach-v1", kind: "clear" });

  // And: resetting a session during confirmation prevents persistence.
  const next = await controller.enable();
  page.reply = async (message) => {
    if (message.kind === "confirm") controller.clear();
    return shape;
  };
  await suggest();
  await expect(controller.save(next.id)).rejects.toThrow();
});

test("top-level navigation consumes the review and rejects a replacement tab race", async () => {
  // Given: a suggestion approved for the active top document.
  const { controller, suggest, page } = fixture();
  const { id } = await controller.enable();
  await suggest();

  // When: a child frame loads and an unrelated tab changes.
  controller.navigated(page.tab, 1);
  controller.navigated(9, 0);

  // Then: the current review stays available until the bound page itself changes.
  expect(await controller.status()).toMatchObject({ phase: "review", id });
  controller.navigated(page.tab, 0);
  await expect(controller.save(id)).rejects.toThrow();

  // And: navigating while the owner is enabling teaching leaves the new tab unarmed.
  const pending = controller.enable();
  controller.navigated(page.tab, 0);
  await expect(pending).rejects.toThrow();
  expect(await controller.status()).toEqual({ ok: true, phase: "off" });
});

test("a stale highlight cannot cross an owner reset, expiry or invalid content response", async () => {
  // Given: a previously enabled review with a pending agent suggestion.
  const { controller, suggest, page } = fixture();
  await controller.enable();
  const old = suggest();
  controller.clear();
  const fresh = await controller.enable();

  // When: a response from the previous request conflicts with a newer request.
  await expect(old).rejects.toThrow();
  expect(await controller.status()).toMatchObject({ phase: "waiting", id: fresh.id });
  page.now += 30_000;

  // Then: the old request and an expired or malformed response are refused.
  expect(await controller.status()).toEqual({ ok: true, phase: "off" });
  await controller.enable();
  page.reply = async () => ({ ...shape, extra: true });
  await expect(suggest()).rejects.toThrow();
  expect(await controller.status()).toEqual({ ok: true, phase: "off" });
});

test("the popup retains only a bounded set of distinct enum examples", () => {
  // Given: both well-formed and untrusted local records.
  const history = JSON.stringify([example]);

  // When: the popup loads or adds examples.
  expect(readExamples(history)).toEqual([example]);
  expect(withExample(history, example)).toEqual([example]);

  // Then: unrecognized fields, hidden data and oversized lists cannot survive.
  for (const invalid of [
    { ...example, origin },
    { ...example, x: 1 },
    { ...example, role: "new" },
    { ...example, form: "value" },
    { ...example, autocomplete: "card" },
    { ...example, kind: "submit" },
  ]) {
    expect(readExamples(JSON.stringify([invalid]))).toEqual([]);
    expect(() => withExample(history, invalid)).toThrow();
  }
  expect(readExamples("invalid")).toEqual([]);
  expect(readExamples(JSON.stringify(Array(21).fill(example)))).toEqual([]);
  let rows: unknown[] = [];
  for (const role of ["username", "password", "totp"])
    for (const kind of ["email", "password", "text", "tel"])
      for (const form of ["post", "none"])
        rows = withExample(JSON.stringify(rows), { ...shape, role, kind, form });
  expect(rows).toHaveLength(20);
});

test("access-page review is separate from the popup and bound to the exact live document", async () => {
  // Given: an agent points to a username on a paired browser without a popup session.
  const { controller, page, sent } = fixture();
  const id = crypto.randomUUID();
  await controller.teach(origin, { ...suggestion, review: "owner" }, 5500, id);

  // When: a popup tries to save it or a different approval is replayed.
  await expect(controller.save(id)).rejects.toThrow();
  await expect(controller.resolve(crypto.randomUUID(), true, 5500)).rejects.toThrow();
  // Then: only the current owner decision can confirm this specific suggestion once.
  expect(await controller.resolve(id, true, 5500)).toEqual({ reviewed: true });
  await expect(controller.resolve(id, true, 5500)).rejects.toThrow();
  expect(sent.filter((r) => r.message.kind === "approve")).toHaveLength(1);

  // And: replacing the page or letting the review expire cancels the offer.
  for (const reason of ["navigation", "timeout"]) {
    const fresh = crypto.randomUUID();
    await controller.teach(origin, { ...suggestion, review: "owner" }, page.now + 5000, fresh);
    if (reason === "navigation") page.document = "replacement";
    else page.now += 30001;
    await expect(controller.resolve(fresh, true, page.now + 5000)).rejects.toThrow();
  }
});

test("declining a field suggestion clears the highlight and prevents a later approval", async () => {
  // Given: Grok Bot points to a username and the owner is reviewing it on the access page.
  const { controller, sent } = fixture();
  const id = crypto.randomUUID();
  await controller.teach(origin, { ...suggestion, review: "owner" }, 5500, id);

  // When: the owner declines, even if a stale share preference is still set.
  const result = await controller.resolve(id, false, 5500, true);

  // Then: no pattern returns and the same proposal cannot be approved later.
  expect(result).toEqual({ reviewed: true });
  await expect(controller.resolve(id, true, 5500)).rejects.toThrow("TEACHING_UNAVAILABLE");

  // And: the page sees only the highlight and its removal.
  expect(sent.map(({ message }) => message.kind)).toEqual(["highlight", "clear"]);
});
