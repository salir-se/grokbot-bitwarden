import { expect, test } from "bun:test";

import { probePasskeyCapabilities } from "../src/passkey-capabilities.ts";

test("a missing or malformed browser API never enables passkey use", async () => {
  // Given: the browser has no usable WebAuthn proxy, or supplied data claims it is ready.
  const unreadableApi = Object.defineProperty({}, "webAuthenticationProxy", {
    get() {
      throw new Error("private browser diagnostic");
    },
  });
  for (const browser of [
    undefined,
    null,
    {},
    unreadableApi,
    { webAuthenticationProxy: true },
    {
      webAuthenticationProxy: { attach: true, detach: true },
    },
  ]) {
    // When: the receiver checks the browser capability.
    const report = await probePasskeyCapabilities(browser);

    // Then: fixed metadata reports the missing API without trusting readiness claims.
    expect(report).toEqual({ available: false, proxy: "unavailable", reason: "api_unavailable" });
  }
});

test("an explicit probe releases its own proxy and still refuses unqualified signing", async () => {
  // Given: Chrome allows this idle receiver to own the proxy temporarily.
  const calls: string[] = [];
  const proxy = {
    async attach() {
      expect(this).toBe(proxy);
      calls.push("attach");
    },
    async detach() {
      expect(this).toBe(proxy);
      calls.push("detach");
    },
  };

  // When: the receiver explicitly runs its capability probe.
  const report = await probePasskeyCapabilities({ webAuthenticationProxy: proxy });

  // Then: it leaves the browser detached and does not claim a qualified signer exists.
  expect(calls).toEqual(["attach", "detach"]);
  expect(report).toEqual({
    available: false,
    proxy: "attach_detach_verified",
    reason: "signer_unqualified",
  });
});

test("an existing proxy or browser refusal is never detached or echoed", async () => {
  // Given: another extension owns the proxy, or Chrome refuses access to it.
  for (const refusal of ["Another extension is already attached", "private diagnostic"]) {
    let detachCalls = 0;

    // When: the explicit attachment attempt fails.
    const report = await probePasskeyCapabilities({
      webAuthenticationProxy: {
        async attach() {
          throw new Error(refusal);
        },
        async detach() {
          detachCalls += 1;
        },
      },
    });

    // Then: the existing owner is untouched and only fixed capability metadata leaves the probe.
    expect(detachCalls).toBe(0);
    expect(report).toEqual({
      available: false,
      proxy: "unavailable",
      reason: "proxy_unavailable",
    });
    expect(JSON.stringify(report)).not.toContain(refusal);
  }
});

test("unexpected attachment results grant no proxy ownership", async () => {
  // Given: the browser adapter returns a refusal string or malformed result.
  for (const result of ["private refusal", true, null, {}]) {
    let detachCalls = 0;

    // When: the receiver attempts the capability probe.
    const report = await probePasskeyCapabilities({
      webAuthenticationProxy: {
        attach: async () => result,
        async detach() {
          detachCalls += 1;
        },
      },
    });

    // Then: the probe does not detach an owner it could not establish.
    expect(detachCalls).toBe(0);
    expect(report).toEqual({
      available: false,
      proxy: "unavailable",
      reason: "proxy_unavailable",
    });
  }
});

test("failed cleanup is unavailable and never claims the proxy was released", async () => {
  // Given: this receiver attached successfully but Chrome cannot confirm its detachment.
  for (const fail of [true, false]) {
    const calls: string[] = [];

    // When: cleanup rejects or returns an unexpected result.
    const report = await probePasskeyCapabilities({
      webAuthenticationProxy: {
        async attach() {
          calls.push("attach");
        },
        async detach() {
          calls.push("detach");
          if (fail) throw new Error("private cleanup diagnostic");
          return "private cleanup diagnostic";
        },
      },
    });

    // Then: only a fixed cleanup failure is reported and the receiver must remain unavailable.
    expect(calls).toEqual(["attach", "detach"]);
    expect(report).toEqual({
      available: false,
      proxy: "unavailable",
      reason: "cleanup_failed",
    });
    expect(JSON.stringify(report)).not.toContain("private cleanup diagnostic");
  }
});
