import { expect, test } from "bun:test";

import { compareReceiverVersions } from "@salir/gbb-common/browser";

import {
  checkDistribution,
  type HostedUpdatesChrome,
  installHostedUpdates,
} from "../src/hosted-updates.ts";

const origin = "https://gbb.salir.one";
const source = "a".repeat(40);
function receipt(version = "0.2.0", sha = source, minimum = "0.2.0") {
  return {
    service_origin: origin,
    profile: "trusted-hosted-distribution-v1",
    channel: "staging",
    version,
    minimum_version: minimum,
    source_sha: sha,
    zip_sha256: "b".repeat(64),
    zip_filename: `gbb-trusted-receiver-v${version}-${sha.slice(0, 8)}.zip`,
  };
}

test("unpacked receivers distinguish another staging build from a newer release and a mandatory update", () => {
  // Given: a typically unchanged version between two staging deployments.
  const check = (data: unknown) => checkDistribution(data, origin, "0.2.0", source);

  // When: the full revision differs even though the eight displayed characters match.
  const rebuilt = check(receipt("0.2.0", source.slice(0, 39) + "b"));

  // Then: another build requires manual verification, never an automatic reload.
  expect(rebuilt).toEqual({ state: "different", version: "0.2.0" });
  expect(check(receipt())).toEqual({ state: "current", version: "0.2.0" });
  expect(check(receipt("0.10.0"))).toEqual({
    state: "manual",
    version: "0.10.0",
  });
  expect(check(receipt("0.10.0", source, "0.3.0"))).toEqual({
    state: "required",
    version: "0.10.0",
  });
});

test("inconsistent, cross-channel and downgraded metadata cannot advertise an update", () => {
  // Given: a staging receiver that only trusts its own deployment.
  for (const damage of [
    { channel: "production" },
    { service_origin: "https://other.invalid" },
    { profile: "other" },
    { source_sha: "a".repeat(8) },
    { zip_sha256: "bad" },
    { zip_filename: "../../file.zip" },
    { minimum_version: "0.3.0" },
    receipt("0.1.9", source, "0.1.0"),
    receipt("0.2.65536"),
    receipt("0.3.0-rc.1"),
  ]) {
    // When: any required release fact is inconsistent.
    const check = () => checkDistribution({ ...receipt(), ...damage }, origin, "0.2.0", source);

    // Then: the check must fail instead of reporting current.
    expect(check).toThrow("INVALID_RECEIVER_RELEASE");
  }
  // And: increasing the numeric build number works even when release labels are unchanged.
  expect(compareReceiverVersions("1.2.3.11", "1.2.3.9")).toBeGreaterThan(0);
  expect(compareReceiverVersions("1.2.3", "1.2.3.0")).toBe(0);
  for (const bad of ["0.0.0", "0.1.01", "12.0.0.0.1", "1.2.x"])
    expect(() => compareReceiverVersions(bad, "1.0.0")).toThrow();
});

function fixture(installType = "normal", serviceOrigin = origin, available?: string) {
  let idle = false,
    checks = 0;
  let retry!: () => void;
  let alarm!: (event: { name: string }) => void;
  let update!: (details: { version: string }) => void;
  let message!: Parameters<HostedUpdatesChrome["runtime"]["onMessage"]["addListener"]>[0];
  const events: string[] = [];
  const chrome: HostedUpdatesChrome = {
    runtime: {
      id: "gbb",
      getURL: (path) => "chrome-extension://gbb/" + path,
      getManifest: () => ({ version: "0.2.0" }),
      onUpdateAvailable: {
        addListener: (fn) => {
          update = fn;
        },
      },
      onMessage: {
        addListener: (fn) => {
          message = fn;
        },
      },
      requestUpdateCheck: async () =>
        available
          ? { status: "update_available", version: available }
          : {
              status: ++checks === 1 ? "no_update" : "throttled",
            },
      reload: () => {
        events.push("reload");
      },
    },
    management: {
      getSelf: async () => {
        if (!installType) throw new Error("Management unavailable");
        return { installType };
      },
    },
    alarms: {
      get: async () => undefined,
      create: async () => {},
      onAlarm: {
        addListener(fn) {
          alarm = fn;
        },
      },
    },
  };
  const updates = installHostedUpdates(
    chrome,
    serviceOrigin,
    () => idle,
    () => events.push("disconnect"),
    (next) => {
      retry = next;
    },
  );
  const sender = { id: "gbb", url: "chrome-extension://gbb/popup.html" };
  return {
    updates,
    events,
    update,
    alarm,
    message,
    sender,
    finish() {
      idle = true;
      retry();
    },
    checks: () => checks,
  };
}

test("Chrome's native update waits for the current operation before reconnecting with a fresh identity", () => {
  // Given: a busy receiver, including a spurious event about the existing build.
  const f = fixture();
  f.update({ version: "0.2.0" });
  expect(f.updates.allowed()).toBe(true);

  // When: a newly downloaded build becomes available during input.
  f.update({ version: "0.2.1" });
  expect(f.updates.allowed()).toBe(false);
  expect(f.events).toEqual([]);
  f.finish();

  // Then: the existing connection is revoked before Chrome activates the download once.
  expect(f.events).toEqual(["disconnect", "reload"]);
});

test("only the action popup can explicitly ask Chrome to check for newer releases", async () => {
  // Given: a store installation using Chrome background update checks.
  const f = fixture();
  const ask = () => new Promise((resolve) => f.message("gbb-update-check", f.sender, resolve));

  // When: a tab tries to check and then the popup checks twice.
  expect(f.message("gbb-update-check", { ...f.sender, tab: {} }, () => {})).toBeUndefined();
  expect(f.checks()).toBe(0);
  await new Promise((resolve) => f.message("gbb-update-status", f.sender, resolve));
  const first = await ask();
  const second = await ask();

  // Then: throttling is visible and no reload occurs without a downloaded release.
  expect(first).toMatchObject({ state: "current" });
  expect(second).toMatchObject({ state: "throttled" });
  expect(f.events).toEqual([]);
});

test("automatic checks on unpacked installs retry a failed service without requesting a store reload", async () => {
  // Given: a local receipt service that cannot confirm a deployment.
  const calls: string[] = [];
  const service = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      calls.push(new URL(req.url).pathname);
      return new Response(null, { status: 503 });
    },
  });
  try {
    const f = fixture("development", service.url.origin);
    const status = () =>
      new Promise((resolve) => f.message("gbb-update-status", f.sender, resolve));

    // When: the first check fails and only the update alarm is due.
    expect(await status()).toMatchObject({ state: "unavailable" });
    f.alarm({ name: "different alarm" });
    f.alarm({ name: "gbb-receiver-release" });

    // Then: the check retries exactly once on the same origin and reports an unknown version.
    expect(await status()).toMatchObject({ state: "unavailable" });
    expect(calls).toEqual(Array(2).fill("/downloads/gbb-trusted-receiver.receipt.json"));
    expect(f.checks()).toBe(0);
    expect(f.events).toEqual([]);
  } finally {
    await service.stop(true);
  }
});

test("an update check cannot force a reload until Chrome signals that the code is ready", async () => {
  // Given: a store installation where Chrome reports a higher numeric version.
  const f = fixture("normal", origin, "0.3.0");

  // When: Chrome reports availability before its downloaded event arrives.
  const result = await new Promise((resolve) => f.message("gbb-update-check", f.sender, resolve));

  // Then: the check reports availability without draining the live receiver or reloading it.
  expect(result).toEqual({ state: "available", version: "0.3.0" });
  expect(f.updates.allowed()).toBe(true);
  expect(f.events).toEqual([]);
  f.update({ version: "0.3.0" });
  f.finish();
  expect(f.events).toEqual(["disconnect", "reload"]);
});

test("unknown installation policy never guesses an update channel", async () => {
  // Given: Chrome cannot confirm how the receiver was installed.
  const f = fixture("");

  // When: the popup requests a release check.
  const result = await new Promise((resolve) => f.message("gbb-update-check", f.sender, resolve));

  // Then: no store request or reload is attempted.
  expect(result).toEqual({ state: "unavailable" });
  expect(f.checks()).toBe(0);
  expect(f.events).toEqual([]);
});
