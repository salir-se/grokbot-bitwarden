import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { createConnectionId } from "@salir/gbb-common";

import { startLocalWrangler } from "../../../scripts/test/wrangler-harness.ts";
import { buildReceiver } from "../../browser-receiver/build.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { buildController } from "../build.ts";
import { controllerCommand } from "../src/clients.ts";
import { managedProcess } from "./process-fixture.ts";
import { startWirePeer } from "./wire-peer.ts";

async function until<T>(read: () => T | Promise<T>, accepts: (value: T) => boolean, budget = 6000) {
  const deadline = Date.now() + budget;
  do {
    const value = await read();
    if (accepts(value)) return value;
    await Bun.sleep(20);
  } while (Date.now() < deadline);
  throw new Error("NATIVE_DISCOVERY_DEADLINE");
}
async function shutdown(child: ReturnType<typeof managedProcess>) {
  if (child.child.exitCode === null && child.child.signalCode === null) {
    try {
      await child.command("shutdown");
      await until(
        () => child.child.exitCode !== null || child.child.signalCode !== null,
        (value) => value,
        4000,
      );
    } catch {
      /* The supervisor still owns and stops a child that cannot shut down normally. */
    }
  }
  await child.stop();
}

test("compiled local roles discover, select and fill the correct same-host item through an explicit fixture decision", async () => {
  // Given: actual compiled roles, real Worker relay and HTTPS browser share only opaque controller metadata.
  const root = await mkdtemp(join(tmpdir(), "gbb-native-discovery-"));
  const lab = await startHttpsLoginLab();
  const children: Array<ReturnType<typeof managedProcess>> = [];
  const ordinary: unknown[] = [],
    hostWire: string[] = [];
  let relay: Awaited<ReturnType<typeof startLocalWrangler>> | undefined;
  let peer: Awaited<ReturnType<typeof startWirePeer>> | undefined;
  let proxy: ReturnType<typeof Bun.serve> | undefined;
  try {
    const runtime = join(root, "empty-cwd");
    await mkdir(runtime, { mode: 0o700 });
    const binary = await buildController(join(root, "controller"));
    const authorityBinary = join(root, "authority");
    expect(
      (
        await Bun.build({
          entrypoints: [resolve("packages/key-authority/src/cli.ts")],
          target: "bun",
          compile: { outfile: authorityBinary },
        })
      ).success,
    ).toBe(true);
    const configuration = join(root, "relay.toml");
    await writeFile(
      configuration,
      `name = "native-discovery-relay"\nmain = ${JSON.stringify(resolve("packages/ap-relay/src/worker.ts"))}\ncompatibility_date = "2025-07-01"\n[vars]\nAPP_ENV = "local"\n[[durable_objects.bindings]]\nname = "PEER_RELAY_DO"\nclass_name = "PeerRelayDurableObject"\n[[durable_objects.bindings]]\nname = "CONNECTION_GATEWAY_DO"\nclass_name = "ConnectionGatewayDurableObject"\n[[migrations]]\ntag = "native-discovery"\nnew_sqlite_classes = ["PeerRelayDurableObject", "ConnectionGatewayDurableObject"]\n`,
    );
    relay = await startLocalWrangler(configuration);
    const relayUrl = relay.url.replace("http:", "ws:") + "/ws";
    const samples = lab.sample();
    const items = [
      {
        internalItemId: crypto.randomUUID(),
        name: "Personal login",
        hosts: [lab.origin],
        username: "u-" + crypto.randomUUID(),
        password: "p-" + crypto.randomUUID(),
      },
      { internalItemId: crypto.randomUUID(), name: "Work login", hosts: [lab.origin], ...samples },
    ];
    peer = await startWirePeer(relayUrl, { managedItems: items });
    const authoritySocket = join(root, "authority.sock");
    const authority = managedProcess(
      authorityBinary,
      ["--local", "--state-dir", join(root, "authority-state"), "--socket", authoritySocket],
      runtime,
      { idFormat: "uuid" },
    );
    children.push(authority);
    const ready = await until(
      () => {
        const line = authority.logs().stdout.split("\n")[0];
        return line ? JSON.parse(line) : undefined;
      },
      (value) => !!value?.configuration,
    );
    const roots = ready.configuration;
    const user_id = "owner-a",
      connection_id = createConnectionId();
    const provision = await authority.command("provision", {
      user_id,
      connection_id,
      relay_url: relayUrl,
      peer_fingerprint: peer.fingerprint,
    });
    expect(provision.ok).toBe(true);
    peer.setPairingKey(provision.psk);
    const extension = await buildReceiver(join(root, "extension"), {
      authority: roots,
      buildId: "receiver-local-discovery",
      fillOrigins: [lab.origin],
    });
    const receipt = await Bun.file(join(extension, "build-receipt.json")).json();
    let chromium = process.env.CHROMIUM_BIN;
    if (!chromium) {
      const cache = join(homedir(), ".cache/ms-playwright");
      const directory = (await readdir(cache))
        .filter((name) => /^chromium-\d+$/.test(name))
        .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]))[0]!;
      chromium = join(cache, directory, "chrome-linux64/chrome");
    }
    const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
    const wrapper = join(root, "chromium-tls");
    await writeFile(
      wrapper,
      `#!/bin/sh\nexec ${quote(chromium)} ${quote("--host-resolver-rules=MAP login.example.test 127.0.0.1, MAP other.example.test 127.0.0.1")} ${quote("--ignore-certificate-errors-spki-list=" + lab.spki)} --no-proxy-server "$@"\n`,
    );
    await chmod(wrapper, 0o700);
    await mkdir(join(root, "profile"), { mode: 0o700 });
    const browser = managedProcess(
      binary,
      [
        "browser-host",
        "--local",
        "--state-dir",
        join(root, "browser-state"),
        "--socket",
        join(root, "browser.sock"),
      ],
      runtime,
    );
    children.push(browser);
    const configured = await browser.command("configure", {
      configuration: {
        extension,
        profileDirectory: join(root, "profile"),
        expectedArtifactSha256: receipt.artifact_sha256,
        authorityId: roots.authority_id,
        user_id,
        connection_id,
        chromiumBin: wrapper,
      },
    });
    expect(configured.ok).toBe(true);
    const offered = await browser.command("prepareEnrollment");
    const enrollment = await authority.command("enroll", {
      pairing_ref: provision.pairing_ref,
      offer: offered.offer,
      artifact_sha256: receipt.artifact_sha256,
      controller_id: "compiled-controller-discovery",
    });
    expect(enrollment.ok).toBe(true);
    const proxySocket = join(root, "broker-proxy.sock");
    proxy = Bun.serve({
      unix: proxySocket,
      async fetch(request) {
        const envelope = await request.text();
        hostWire.push(envelope);
        const response = await fetch("http://broker/command", {
          unix: configured.connection.socket,
          method: "POST",
          headers: {
            authorization: request.headers.get("authorization") ?? "",
            "content-type": "application/json",
          },
          body: envelope,
          signal: AbortSignal.timeout(10000),
        });
        const body = await response.text();
        hostWire.push(body);
        return new Response(body, {
          status: response.status,
          headers: { "content-type": "application/json" },
        });
      },
    });
    await chmod(proxySocket, 0o600);
    const controller = managedProcess(
      binary,
      [
        "start",
        "--local",
        "--state-dir",
        join(root, "controller-state"),
        "--socket",
        join(root, "controller.sock"),
      ],
      runtime,
    );
    children.push(controller);
    const controllerConfig = await controller.command("configure", {
      configuration: {
        profile: "local-sealed-v1",
        user_id,
        connection_id,
        enrollment_ref: enrollment.enrollment_ref,
        artifact_sha256: receipt.artifact_sha256,
        authority: { socket: authoritySocket, configuration: roots },
        broker: { ...configured.connection, socket: proxySocket },
      },
    });
    expect(controllerConfig.ok).toBe(true);
    const command = async (value: unknown) => {
      const result = await controllerCommand(controllerConfig.connection, value);
      ordinary.push(value, result);
      return result;
    };
    const scope = {
      conversation_id: "c".repeat(128),
      agent_id: "a".repeat(128),
      browser_id: "b".repeat(128),
    };
    expect(await command({ operation: "connect" })).toMatchObject({
      ok: true,
      ready: true,
      production: false,
    });
    const opened = await controller.command("openContext", { context: scope });
    expect(opened.ok).toBe(true);
    const context_ref = opened.context_ref;

    // When: an unconfigured profile refuses discovery before explicit private owner opt-in.
    expect(
      await command({ operation: "search", context_ref, input: { query: "login" } }),
    ).toMatchObject({ ok: false, error: { code: "FEATURE_UNAVAILABLE" } });
    expect(peer.managed!.activity).toEqual({ capabilities: 0, searches: 0, releases: 0 });
    expect(
      (
        await authority.command("setDiscoveryPolicy", {
          user_id,
          connection_id,
          profile: "gbb-managed-discovery-v1",
          enabled: true,
          expected_revision: 0,
        })
      ).ok,
    ).toBe(true);
    const found = await command({
      operation: "search",
      context_ref,
      input: { query: "login", limit: 2 },
    });
    expect(found.ok).toBe(true);
    const visible = found.items as Array<{ item_ref: string; name: string; hosts: string[] }>;
    expect(visible.length).toBe(2);
    expect(
      visible.every((item) => JSON.stringify(item.hosts) === JSON.stringify(["example.test"])),
    ).toBe(true);
    const selected = visible.find((item) => item.name === "Work login")!;
    const context = {
      user_id,
      connection_id,
      ...scope,
      receiver_epoch: offered.offer.receiver_epoch,
    };
    expect(
      (await browser.command("createFillTarget", { context, url: lab.origin + "/standard" })).ok,
    ).toBe(true);
    const requested = await command({
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [
          { website: lab.origin, reason: "Local discovery proof", item_ref: selected.item_ref },
        ],
      },
    });
    expect(requested.ok).toBe(true);
    const entry_id = (requested.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    const pending = (
      await until(
        () => peer!.managed!.management.pending(),
        (decisions) => decisions.length === 1,
      )
    )[0]!;
    expect(pending.item_name).toBe("Work login");
    expect((await command({ operation: "status", context_ref, entry_id })).state).toBe("pending");
    const { item_name, origin, ...decision } = pending;
    peer.managed!.management.decide({ ...decision, decision: "approve" });
    await until(
      () => command({ operation: "status", context_ref, entry_id }),
      (value) => value.state === "granted",
    );
    const outcome = await command({
      operation: "fill",
      context_ref,
      input: { entry_id, site: lab.origin + "/standard" },
    });

    // Then: the real HTTPS server witnesses exactly the selected randomized credential, with no host value bridge.
    expect(
      JSON.stringify(outcome) ===
        JSON.stringify({ ok: true, submitted: true, fields_filled: ["username", "password"] }),
    ).toBe(true);
    expect(lab.counters.matchingPosts).toBe(1);
    expect(lab.counters.crossOriginPosts).toBe(0);
    expect(() => peer!.managed!.management.decide({ ...decision, decision: "approve" })).toThrow(
      "FIXTURE_DECISION_DENIED",
    );
    const health = await command({ operation: "health" });
    expect(
      health.fresh_approval_verified === false &&
        health.production === false &&
        health.discovery === true,
    ).toBe(true);
    const canaries = [
      ...items.flatMap((item) => [item.internalItemId, item.username, item.password]),
      provision.psk,
    ];
    const stateParts: string[] = [];
    const captureState = async (directory: string) => {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        stateParts.push(entry.name);
        if (entry.isDirectory()) await captureState(path);
        else if (entry.isFile()) stateParts.push((await readFile(path)).toString("utf8"));
      }
    };
    await captureState(join(root, "controller-state"));
    const hostState = stateParts.join("");
    const captured =
      JSON.stringify(ordinary) +
      hostWire.join("") +
      hostState +
      children.map((child) => JSON.stringify(child.logs())).join("");
    expect(canaries.every((value) => !captured.includes(value))).toBe(true);
    peer.assertHealthy();
    // This is a scripted local fixture decision, not real Bitwarden approval or production activation.
  } finally {
    for (const child of children.reverse()) await shutdown(child);
    await proxy?.stop(true);
    peer?.stop();
    await relay?.stop();
    await lab.stop();
    await rm(root, { recursive: true, force: true });
  }
}, 90000);
