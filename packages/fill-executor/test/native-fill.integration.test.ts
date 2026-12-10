import { Database } from "bun:sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { createConnectionId, ERROR_CODES, hashBytes, metadataBytes } from "@salir/gbb-common";

import { recordTestPhase } from "../../../scripts/test/performance.ts";
import { startLocalWrangler } from "../../../scripts/test/wrangler-harness.ts";
import { buildReceiver } from "../../browser-receiver/build.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { controllerCommand } from "../src/clients.ts";
import { cleanupCompiledFixtures, compiledFixture } from "./compiled-fixture.ts";
import { managedProcess } from "./process-fixture.ts";
import { startWirePeer } from "./wire-peer.ts";

async function until<T>(read: () => T | Promise<T>, accepts: (value: T) => boolean, budget = 6000) {
  const deadline = Date.now() + budget;
  do {
    const value = await read();
    if (accepts(value)) return value;
    await Bun.sleep(20);
  } while (Date.now() < deadline);
  throw new Error("NATIVE_FILL_DEADLINE");
}
async function shutdown(child: ReturnType<typeof managedProcess>) {
  if (child.child.exitCode === null && child.child.signalCode === null) {
    await child.command("shutdown");
    await until(
      () => child.child.exitCode !== null || child.child.signalCode !== null,
      (value) => value,
      4000,
    );
  }
  await child.stop();
}
const fixedError = (value: unknown) =>
  value === undefined || value === null
    ? "none"
    : ERROR_CODES.some((code) => code === value)
      ? value
      : "OTHER";
const fixedEnum = (value: unknown, allowed: string[]) =>
  typeof value === "string" && allowed.includes(value) ? value : "none-or-invalid";

async function nativeFillFixture() {
  const started = performance.now();
  // Given: three standalone roles, a real local Worker relay, a TLS-verified managed browser and randomized test-only logins.
  const root = await mkdtemp(join(tmpdir(), "gbb-native-fill-"));
  const lab = await startHttpsLoginLab();
  const processes: Array<ReturnType<typeof managedProcess>> = [];
  const ordinary: unknown[] = [];
  let relay: Awaited<ReturnType<typeof startLocalWrangler>> | undefined;
  let peer: Awaited<ReturnType<typeof startWirePeer>> | undefined;
  let faultProxy: ReturnType<typeof Bun.serve> | undefined;
  const hostWire: string[] = [];
  const fillTrace: Array<Record<string, unknown>> = [];
  const requireSuccessfulFill = (outcome: any, scenario: string) => {
    if (outcome.ok !== true)
      throw new Error(
        "NATIVE_FILL_REFUSED " +
          JSON.stringify({ scenario, code: fixedError(outcome.error?.code), phases: fillTrace }),
      );
  };
  const cleanup = async () => {
    const started = performance.now();
    for (const child of processes.reverse()) await shutdown(child).catch(() => child.stop());
    await faultProxy?.stop(true);
    peer?.stop();
    await relay?.stop();
    await lab.stop();
    await rm(root, { recursive: true, force: true });
    recordTestPhase("native-fill.cleanup", performance.now() - started);
  };
  try {
    const runtime = join(root, "empty-cwd");
    await mkdir(runtime, { mode: 0o700 });
    const binary = await compiledFixture("controller");
    const authorityBinary = await compiledFixture("authority");
    const configuration = join(root, "relay.toml");
    await writeFile(
      configuration,
      `name = "native-fill-relay"\nmain = ${JSON.stringify(resolve("packages/ap-relay/src/worker.ts"))}\ncompatibility_date = "2025-07-01"\n[vars]\nAPP_ENV = "local"\n[[durable_objects.bindings]]\nname = "PEER_RELAY_DO"\nclass_name = "PeerRelayDurableObject"\n[[durable_objects.bindings]]\nname = "CONNECTION_GATEWAY_DO"\nclass_name = "ConnectionGatewayDurableObject"\n[[migrations]]\ntag = "native-fill"\nnew_sqlite_classes = ["PeerRelayDurableObject", "ConnectionGatewayDurableObject"]\n`,
    );
    relay = await startLocalWrangler(configuration);
    const relayUrl = relay.url.replace("http:", "ws:") + "/ws";
    peer = await startWirePeer(relayUrl);
    Object.assign(peer.credential, lab.sample(), { uri: lab.origin + "/standard" });
    const authoritySocket = join(root, "authority.sock");
    const authority = managedProcess(
      authorityBinary,
      ["--local", "--state-dir", join(root, "authority-state"), "--socket", authoritySocket],
      runtime,
      { idFormat: "uuid" },
    );
    processes.push(authority);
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
      buildId: "receiver-local-fill",
      fillOrigins: [lab.origin],
    });
    // Test-only routes separate document completion from actual receiver-listener readiness.
    const delayedContent = await Bun.build({
      entrypoints: [resolve("packages/browser-receiver/test/fixtures/dom-delayed-content.ts")],
      target: "browser",
      format: "iife",
    });
    if (!delayedContent.success) throw new Error("NATIVE_FILL_FIXTURE_BUILD_FAILED");
    await Bun.write(join(extension, "content-script.js"), delayedContent.outputs[0]!);
    const receipt = await Bun.file(join(extension, "build-receipt.json")).json();
    receipt.resources["content-script.js"] = hashBytes(
      new Uint8Array(await Bun.file(join(extension, "content-script.js")).arrayBuffer()),
    );
    receipt.artifact_sha256 = hashBytes(metadataBytes(receipt.resources));
    await Bun.write(join(extension, "build-receipt.json"), JSON.stringify(receipt));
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
    processes.push(browser);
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
    expect(offered.ok).toBe(true);
    const enrollment = await authority.command("enroll", {
      pairing_ref: provision.pairing_ref,
      offer: offered.offer,
      artifact_sha256: receipt.artifact_sha256,
      controller_id: "compiled-controller-fill",
    });
    expect(enrollment.ok).toBe(true);
    const faults = { dropReceipts: false, corruptPermit: false };
    const proxySocket = join(root, "broker-proxy.sock");
    faultProxy = Bun.serve({
      unix: proxySocket,
      async fetch(request) {
        try {
          const envelope = (await request.json()) as { command: Record<string, any> };
          hostWire.push(JSON.stringify(envelope));
          if (faults.corruptPermit && envelope.command.operation === "fillGrantedLogin") {
            const signature = envelope.command.permit.signature as string;
            envelope.command.permit.signature =
              (signature[0] === "A" ? "B" : "A") + signature.slice(1);
          }
          const response = await fetch("http://broker/command", {
            unix: configured.connection.socket,
            method: "POST",
            headers: {
              authorization: request.headers.get("authorization") ?? "",
              "content-type": "application/json",
            },
            body: JSON.stringify(envelope),
            signal: AbortSignal.timeout(10000),
          });
          const body = await response.text();
          hostWire.push(body);
          if (
            [
              "acquireFill",
              "prepareFill",
              "fillGrantedLogin",
              "cleanupFill",
              "releaseFill",
            ].includes(String(envelope.command.operation))
          ) {
            const value = JSON.parse(body),
              receipt = value.receipt?.body;
            // Only fixed metadata enters failure diagnostics, never the body, target or page values.
            fillTrace.push({
              operation: envelope.command.operation,
              ok: value.ok === true,
              code: fixedError(value.error?.code),
              cleanup: fixedEnum(receipt?.cleanup, [
                "not_required",
                "cleared",
                "document_destroyed",
                "unconfirmed",
              ]),
              submission: fixedEnum(receipt?.submission, [
                "not_attempted",
                "acknowledged",
                "unknown",
              ]),
              receipt_code: fixedError(receipt?.error_code),
              control_safe: value.control_safe === true,
              quarantined: value.quarantined === true,
              target_destroyed: value.target_destroyed === true,
            });
            if (fillTrace.length > 16) fillTrace.shift();
          }
          if (
            faults.dropReceipts &&
            ["fillGrantedLogin", "cleanupFill"].includes(String(envelope.command.operation))
          )
            return Response.json(
              { ok: false, error: { code: "FEATURE_UNAVAILABLE" } },
              { status: 503 },
            );
          return new Response(body, {
            status: response.status,
            headers: { "content-type": "application/json" },
          });
        } catch {
          return Response.json({ ok: false }, { status: 503 });
        }
      },
    });
    await chmod(proxySocket, 0o600);
    const nativeConfiguration = {
      profile: "local-sealed-v1",
      user_id,
      connection_id,
      enrollment_ref: enrollment.enrollment_ref,
      artifact_sha256: receipt.artifact_sha256,
      authority: { socket: authoritySocket, configuration: roots },
      broker: { ...configured.connection, socket: proxySocket },
    };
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
    processes.push(controller);
    const connected = await controller.command("configure", { configuration: nativeConfiguration });
    expect(connected.ok).toBe(true);
    const command = async (value: unknown) => {
      const result = await controllerCommand(connected.connection, value);
      ordinary.push(result);
      return result;
    };
    expect(await command({ operation: "connect" })).toMatchObject({
      ok: true,
      ready: true,
      production: false,
    });

    recordTestPhase("native-fill.setup", performance.now() - started);
    return {
      root,
      lab,
      processes,
      ordinary,
      peer,
      hostWire,
      fillTrace,
      browser,
      authority,
      binary,
      runtime,
      user_id,
      connection_id,
      offered,
      provision,
      nativeConfiguration,
      command,
      requireSuccessfulFill,
      faults,
      cleanup,
      controller,
      async checkCanaries() {
        // And: ordinary results/logs/application files exclude sample values, notes, raw IDs and pairing keys.
        const sample = [
          provision.psk,
          peer!.credential.username,
          peer!.credential.password,
          peer!.credential.notes,
          peer!.credential.credentialId,
        ];
        const logs = processes.map((child) => child.logs());
        const files = await readdir(join(root, "controller-state"));
        for (const value of sample) {
          expect(JSON.stringify({ ordinary, logs, hostWire }).includes(value)).toBe(false);
          for (const name of files.filter((name) => /^metadata\.sqlite(?:-wal|-shm)?$/.test(name)))
            expect(
              (await readFile(join(root, "controller-state", name))).includes(Buffer.from(value)),
            ).toBe(false);
        }
      },
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

describe("compiled local receiver-only fill journeys", () => {
  let f: Awaited<ReturnType<typeof nativeFillFixture>>;
  beforeAll(async () => {
    f = await nativeFillFixture();
  }, 30000);
  afterEach(async () => {
    if (!f) return;
    try {
      await f.checkCanaries();
    } finally {
      f.faults.corruptPermit = false;
      f.faults.dropReceipts = false;
    }
  });
  afterAll(async () => {
    try {
      await f?.cleanup();
    } finally {
      cleanupCompiledFixtures();
    }
  });

  test.each([
    "standard",
    "ajax",
    "spa",
    "username",
    "attribute",
    "same-frame",
    "open-shadow",
    "open-shadow-nested",
    "same-frame-shadow",
    "open-shadow-frame",
    "listener-delay",
    "same-frame-listener-delay",
  ])(
    "fills %s through standalone roles without a credential-bearing host API",
    async (path) => {
      // Given: a new browser context owns a target whose content listener may start after page completion.
      const {
        lab,
        fillTrace,
        browser,
        user_id,
        connection_id,
        offered,
        command,
        requireSuccessfulFill,
        controller,
      } = f;
      const index = crypto.randomUUID();
      const matchingBefore = lab.counters.matchingPosts;
      const usernameBefore = lab.counters.usernamePosts;
      const passwordBefore = lab.counters.passwordPosts;
      const scope = {
        conversation_id: "conversation-fill",
        agent_id: "agent-fill",
        browser_id: `browser-fill-${index}`,
      };
      const context = {
        user_id,
        connection_id,
        ...scope,
        receiver_epoch: offered.offer.receiver_epoch,
      };
      const opened = await controller.command("openContext", { context: scope });
      expect(opened.ok).toBe(true);
      const target = await browser.command("createFillTarget", {
        context,
        url: lab.origin + "/" + path,
      });
      expect(target).toMatchObject({ ok: true, target: { origin: lab.origin } });
      if (
        [
          "same-frame",
          "same-frame-shadow",
          "open-shadow-frame",
          "same-frame-listener-delay",
        ].includes(path)
      ) {
        expect(target.target.frame_id).toBeGreaterThan(0);
        expect(typeof target.target.document_id).toBe("string");
      }
      const context_ref = opened.context_ref;
      const requested = await command({
        operation: "request",
        context_ref,
        input: { goal: "Sign in", logins: [{ website: lab.origin, reason: "Local HTTPS proof" }] },
      });
      const entry_id = (requested.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      const granted = await until(
        () => command({ operation: "status", context_ref, entry_id }),
        (value) => value.state === "granted",
      );
      // When: the approved grant fills only its independently bound target.
      const postsBefore = lab.counters.posts;
      const fill = () =>
        command({
          operation: "fill",
          context_ref,
          input: {
            entry_id,
            site: lab.origin + "/" + path,
            ...(path === "attribute" ? { submit: false } : {}),
          },
        });
      fillTrace.length = 0;
      const outcome = await fill();
      requireSuccessfulFill(outcome, path);

      // Then: public output remains canonical and actual same-origin server counters witness the native/AJAX actions.
      expect(outcome).toEqual({
        ok: true,
        submitted: path !== "attribute",
        fields_filled: path === "username" ? ["username"] : ["username", "password"],
      });
      if (path === "attribute") expect(lab.counters.posts).toBe(postsBefore);
      else expect(lab.counters.posts).toBe(postsBefore + 1);
      if (path === "username") {
        fillTrace.length = 0;
        const passwordOutcome = await fill();
        requireSuccessfulFill(passwordOutcome, "username-password-continuation");
        expect(passwordOutcome).toEqual({ ok: true, submitted: true, fields_filled: ["password"] });
        const status = await command({ operation: "status", context_ref, entry_id });
        expect(status).toMatchObject({ state: "consumed", expires_at: granted.expires_at });
      }
      expect(lab.counters.matchingPosts).toBe(
        matchingBefore + (path === "username" || path === "attribute" ? 0 : 1),
      );
      expect(lab.counters.usernamePosts).toBe(usernameBefore + (path === "username" ? 1 : 0));
      expect(lab.counters.passwordPosts).toBe(passwordBefore + (path === "username" ? 1 : 0));
      expect(lab.counters.crossOriginPosts).toBe(0);
    },
    15000,
  );

  test.each([
    "cross-frame",
    "same-frame-hidden",
    "same-frame-offscreen",
    "same-frame-covered",
    "same-frame-cross-overlay",
    "same-frame-ambiguous",
    "same-frame-focus",
    "same-frame-transform",
    "open-shadow-hidden",
    "open-shadow-covered",
    "open-shadow-wide",
    "closed-shadow",
  ])(
    "refuses unsafe %s before approval or input through standalone roles",
    async (path) => {
      // Given: an unsupported target belongs to a fresh independent browser context.
      const { lab, peer, browser, user_id, connection_id, offered } = f;
      const index = crypto.randomUUID();
      const unsafeInput = lab.counters.input,
        unsafePosts = lab.counters.posts;
      const requestsBeforeUnsafe = peer.requests.length;
      // When: trusted management attempts to create that target.
      const context = {
        user_id,
        connection_id,
        conversation_id: "conversation-fill",
        agent_id: "agent-fill",
        browser_id: `browser-unsafe-frame-${index}`,
        receiver_epoch: offered.offer.receiver_epoch,
      };
      expect(
        await browser.command("createFillTarget", { context, url: lab.origin + "/" + path }),
      ).toMatchObject({ ok: false });
      // Then: no credential request, input or submission occurred.
      expect(lab.counters.input).toBe(unsafeInput);
      expect(lab.counters.posts).toBe(unsafePosts);
      expect(peer.requests).toHaveLength(requestsBeforeUnsafe);
    },
    15000,
  );

  test("rejects an altered authority permit before any receiver input", async () => {
    // Given: a fresh context owns a real approved receiver item.
    const { lab, browser, user_id, connection_id, offered, command, controller } = f;
    // When: a transport fault changes an actual authority permit, the real receiver refuses it before input.
    const faultScope = {
      conversation_id: "conversation-fill",
      agent_id: "agent-fill",
      browser_id: "browser-permit-fault",
    };
    const faultContext = {
      user_id,
      connection_id,
      ...faultScope,
      receiver_epoch: offered.offer.receiver_epoch,
    };
    const faultOwner = await controller.command("openContext", { context: faultScope });
    expect(
      await browser.command("createFillTarget", {
        context: faultContext,
        url: lab.origin + "/standard",
      }),
    ).toMatchObject({ ok: true });
    const faultRequest = await command({
      operation: "request",
      context_ref: faultOwner.context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: lab.origin, reason: "Local signature proof" }],
      },
    });
    const faultEntry = (faultRequest.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    await until(
      () =>
        command({ operation: "status", context_ref: faultOwner.context_ref, entry_id: faultEntry }),
      (value) => value.state === "granted",
    );
    const inputBeforeFault = lab.counters.input,
      postsBeforeFault = lab.counters.posts;
    f.faults.corruptPermit = true;
    expect(
      await command({
        operation: "fill",
        context_ref: faultOwner.context_ref,
        input: { entry_id: faultEntry, site: lab.origin + "/standard" },
      }),
    ).toMatchObject({ ok: false, error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" } });
    f.faults.corruptPermit = false;
    // Then: the tampered permit causes neither input nor submission.
    expect(lab.counters.input).toBe(inputBeforeFault);
    expect(lab.counters.posts).toBe(postsBeforeFault);
  }, 15000);

  test("restoring an application snapshot preserves independent lost-receipt uncertainty", async () => {
    // Given: destructive journal recovery owns a separate authority, receiver and standalone processes.
    const f = await nativeFillFixture();
    try {
      const {
        root,
        lab,
        processes,
        ordinary,
        peer,
        browser,
        binary,
        runtime,
        user_id,
        connection_id,
        offered,
        nativeConfiguration,
        command,
        controller,
      } = f;
      // And: restoring only an actual app snapshot from before an acknowledged-but-lost action cannot erase independent uncertainty.
      const restoreScope = {
        conversation_id: "conversation-fill",
        agent_id: "agent-fill",
        browser_id: "browser-restore",
      };
      const restoreContext = {
        user_id,
        connection_id,
        ...restoreScope,
        receiver_epoch: offered.offer.receiver_epoch,
      };
      const restoreOwner = await controller.command("openContext", { context: restoreScope });
      expect(
        await browser.command("createFillTarget", {
          context: restoreContext,
          url: lab.origin + "/standard",
        }),
      ).toMatchObject({ ok: true });
      const restoreRequest = await command({
        operation: "request",
        context_ref: restoreOwner.context_ref,
        input: {
          goal: "Sign in",
          logins: [{ website: lab.origin, reason: "Local restore proof" }],
        },
      });
      const restoreEntry = (restoreRequest.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      await until(
        () =>
          command({
            operation: "status",
            context_ref: restoreOwner.context_ref,
            entry_id: restoreEntry,
          }),
        (value) => value.state === "granted",
      );
      const appPath = join(root, "controller-state/metadata.sqlite");
      const reader = new Database(appPath, { readonly: true });
      const beforeFill = reader.serialize();
      reader.close();
      const postsBeforeLostReceipt = lab.counters.posts;
      // When: an acknowledged submission loses its receipt and the application journal is restored.
      f.faults.dropReceipts = true;
      expect(
        await command({
          operation: "fill",
          context_ref: restoreOwner.context_ref,
          input: { entry_id: restoreEntry, site: lab.origin + "/standard" },
        }),
      ).toMatchObject({
        ok: false,
        error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" },
      });
      expect(lab.counters.posts).toBe(postsBeforeLostReceipt + 1);
      await shutdown(controller);
      await rm(appPath + "-wal", { force: true });
      await rm(appPath + "-shm", { force: true });
      await writeFile(appPath, beforeFill);
      await rm(join(root, "controller.sock"), { force: true });
      const restored = managedProcess(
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
      processes.push(restored);
      const restoredAccess = await restored.command("configure", {
        configuration: nativeConfiguration,
      });
      expect(restoredAccess.ok).toBe(true);
      const restoredOwner = await restored.command("openContext", { context: restoreScope });
      const requestsBeforeReplay = peer.requests.length;
      for (const operation of ["status", "fill"]) {
        const replay = await controllerCommand(
          restoredAccess.connection,
          operation === "status"
            ? { operation, context_ref: restoredOwner.context_ref, entry_id: restoreEntry }
            : {
                operation,
                context_ref: restoredOwner.context_ref,
                input: { entry_id: restoreEntry, site: lab.origin + "/standard" },
              },
        );
        ordinary.push(replay);
        expect(replay).toMatchObject({
          error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" },
        });
      }
      // Then: the independent witness prevents another request or submission.
      expect(lab.counters.posts).toBe(postsBeforeLostReceipt + 1);
      expect(peer.requests).toHaveLength(requestsBeforeReplay);
    } finally {
      try {
        await f.checkCanaries();
      } finally {
        await f.cleanup();
      }
    }
  }, 30000);
});
