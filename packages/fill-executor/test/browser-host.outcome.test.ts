import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createConnectionId } from "@salir/gbb-common/browser";

import { buildReceiver } from "../../browser-receiver/build.ts";
import { LocalKeyAuthority } from "../../key-authority/src/authority.ts";
import { startBrowserHost } from "../src/browser-host.ts";
import { launchChromium } from "../src/chromium-pipe.ts";

test("actual private Chromium host separates enrollment management from its authenticated command socket", async () => {
  // Given: an independently approved receiver artifact with pinned local authority roots
  const root = await mkdtemp(join(tmpdir(), "gbb-browser-host-"));
  const authority = await LocalKeyAuthority.open({
    directory: join(root, "authority"),
  });
  let host: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
  let supervisor: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = await buildReceiver(join(root, "extension"), {
      authority: authority.configuration,
      buildId: "receiver-local-1",
    });
    const receipt = JSON.parse(await readFile(join(extension, "build-receipt.json"), "utf8"));
    const profileDirectory = join(root, "profile");
    await mkdir(profileDirectory, { mode: 0o700 });
    const user_id = "owner-a",
      connection_id = createConnectionId(Date.now());
    host = await startBrowserHost({
      extension,
      profileDirectory,
      expectedArtifactSha256: receipt.artifact_sha256,
      authorityId: authority.configuration.authority_id,
      user_id,
      connection_id,
      socket: join(root, "host.sock"),
      browserFactory: async (...args) => {
        supervisor = await launchChromium(...args);
        return supervisor;
      },
    });
    const connection = host.connection;
    const post = (
      command: unknown,
      token = connection.token,
      instance = connection.host_instance_id,
    ) =>
      fetch("http://host/command", {
        unix: connection.socket,
        method: "POST",
        headers: { authorization: "Bearer " + token },
        body: JSON.stringify({ host_instance_id: instance, command }),
      });

    // When: ordinary callers try absent/foreign bearer tokens, foreign instances or management operations
    expect((await post({ operation: "getCapabilities" }, "")).status).toBe(401);
    expect((await post({ operation: "getCapabilities" }, "foreign-token")).status).toBe(401);
    expect(
      (await post({ operation: "getCapabilities" }, "é".repeat(connection.token.length))).status,
    ).toBe(401);
    expect(
      (await post({ operation: "getCapabilities" }, connection.token, crypto.randomUUID())).status,
    ).toBe(403);
    for (const operation of [
      "prepareEnrollment",
      "bootstrapSynthetic",
      "evaluate",
      "enroll",
      "replaceAuthority",
    ])
      expect((await post({ operation })).status).toBe(403);
    const offer = await host.management.prepareEnrollment();
    expect(await host.management.prepareEnrollment()).toEqual(offer);
    const capabilities = (await (await post({ operation: "getCapabilities" })).json()) as Record<
      string,
      unknown
    >;

    // Then: only management obtains the real receiver offer and ordinary receipts identify verified code, not attested production
    expect(offer.user_id).toBe(user_id);
    expect(offer.connection_id).toBe(connection_id);
    expect(capabilities.artifact_sha256).toBe(receipt.artifact_sha256);
    expect(capabilities.host_instance_id).toBe(connection.host_instance_id);
    expect(capabilities.production).toBe(false);
    expect(capabilities.ready).toBe(false);
    expect(capabilities.peer_credentials_verified).toBe(false);
    expect(
      (
        await post({
          operation: "beginRequest",
          context: {
            user_id: "foreign",
            connection_id,
            receiver_epoch: offer.receiver_epoch,
            conversation_id: "conversation-a",
            agent_id: "agent-a",
            browser_id: "browser-a",
          },
          website: "https://example.test",
          entry_id: "bwg_invalid",
          host_intent_id: crypto.randomUUID(),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await post({
          operation: "revokeSession",
          user_id,
          connection_id,
          receiver_epoch: crypto.randomUUID(),
        })
      ).status,
    ).toBe(403);
    expect((await post({ operation: "getCapabilities", injected: "x".repeat(9000) })).status).toBe(
      413,
    );
    const encoded = JSON.stringify({
      host_instance_id: connection.host_instance_id,
      command: { operation: "getCapabilities" },
    });
    const boundary = encoded + " ".repeat(8192 - Buffer.byteLength(encoded));
    const request = (body: string) =>
      fetch("http://host/command", {
        unix: connection.socket,
        method: "POST",
        headers: { authorization: "Bearer " + connection.token },
        body,
      });
    expect((await request(boundary)).status).toBe(200);
    expect((await request(boundary + " ")).status).toBe(413);
    expect(Object.keys(connection).sort()).toEqual(["host_instance_id", "socket", "token"]);

    // And: only independent management can rebind after actual MV3 worker termination/restart
    const worker = await supervisor!.worker();
    const scope = await supervisor!.call(
      "Runtime.evaluate",
      { expression: "self.registration.scope", returnByValue: true },
      worker.sessionId,
    );
    const page = await supervisor!.call("Target.createTarget", {
      url: "about:blank",
    });
    const attached = await supervisor!.call("Target.attachToTarget", {
      targetId: page.targetId,
      flatten: true,
    });
    await supervisor!.call("ServiceWorker.enable", {}, attached.sessionId);
    await supervisor!.call("Target.detachFromTarget", {
      sessionId: worker.sessionId,
    });
    await supervisor!.call("ServiceWorker.stopAllWorkers", {}, attached.sessionId);
    await supervisor!.call(
      "ServiceWorker.startWorker",
      { scopeURL: scope.result.value },
      attached.sessionId,
    );
    await supervisor!.worker(worker.targetId);
    const replacement = await host.management.prepareEnrollment();
    expect(replacement.receiver_epoch).not.toBe(offer.receiver_epoch);
    expect(replacement.recipient_key_hash).not.toBe(offer.recipient_key_hash);
    expect(
      (
        await post({
          operation: "revokeSession",
          user_id,
          connection_id,
          receiver_epoch: offer.receiver_epoch,
        })
      ).status,
    ).toBe(403);
    const stoppedWorker = await supervisor!.worker();
    const outstanding = supervisor!
      .call(
        "Runtime.evaluate",
        {
          expression: "new Promise(() => {})",
          awaitPromise: true,
          returnByValue: true,
        },
        stoppedWorker.sessionId,
      )
      .then(
        () => false,
        (failure) =>
          ["Chromium stopped", "Chromium command rejected", "Chromium command deadline"].includes(
            failure.message,
          ),
      );
    await host.management.stop();
    expect(await outstanding).toBe(true);
  } finally {
    await host?.management.stop();
    authority.close();
    await rm(root, { recursive: true, force: true });
  }
}, 25000);

test("artifact and manifest substitution fails before any browser process is launched", async () => {
  // Given: an approved hash cannot authorize a different worker or broader extension permissions
  const root = await mkdtemp(join(tmpdir(), "gbb-browser-host-artifact-"));
  const authority = await LocalKeyAuthority.open({
    directory: join(root, "authority"),
  });
  let launches = 0;
  try {
    const extension = await buildReceiver(join(root, "extension"), {
      authority: authority.configuration,
    });
    const receipt = JSON.parse(await readFile(join(extension, "build-receipt.json"), "utf8"));
    const profileDirectory = join(root, "profile");
    await mkdir(profileDirectory, { mode: 0o700 });
    const options = {
      extension,
      profileDirectory,
      expectedArtifactSha256: receipt.artifact_sha256,
      authorityId: authority.configuration.authority_id,
      user_id: "owner-a",
      connection_id: createConnectionId(Date.now()),
      socket: join(root, "host.sock"),
      browserFactory: async () => {
        launches++;
        throw new Error("Unexpected browser launch");
      },
    };

    // When: worker bytes, trusted authority or privileged manifest fields are substituted
    await expect(
      startBrowserHost({ ...options, expectedArtifactSha256: "f".repeat(64) }),
    ).rejects.toThrow("BROWSER_HOST_UNAVAILABLE");
    await expect(
      startBrowserHost({ ...options, authorityId: crypto.randomUUID() }),
    ).rejects.toThrow("BROWSER_HOST_UNAVAILABLE");
    const prior = process.env.APP_ENV;
    try {
      process.env.APP_ENV = "production";
      await expect(startBrowserHost(options)).rejects.toThrow("BROWSER_HOST_UNAVAILABLE");
    } finally {
      if (prior === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prior;
    }
    const manifestText = await readFile(join(extension, "manifest.json"), "utf8");
    await writeFile(
      join(extension, "manifest.json"),
      manifestText.replace(
        '"manifest_version": 3,',
        '"manifest_version": 3, "manifest_version": 3,',
      ),
    );
    await expect(startBrowserHost(options)).rejects.toThrow("BROWSER_HOST_UNAVAILABLE");
    await writeFile(join(extension, "manifest.json"), manifestText);
    const manifest = JSON.parse(await readFile(join(extension, "manifest.json"), "utf8"));
    manifest.content_scripts = [{ matches: ["<all_urls>"], js: ["evil.js"] }];
    await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));
    await expect(startBrowserHost(options)).rejects.toThrow("BROWSER_HOST_UNAVAILABLE");
    await writeFile(join(extension, "manifest.json"), manifestText);
    await writeFile(
      join(extension, "worker.js"),
      (await readFile(join(extension, "worker.js"), "utf8")) + "\n// substituted worker bytes\n",
    );
    await expect(startBrowserHost(options)).rejects.toThrow("BROWSER_HOST_UNAVAILABLE");

    // Then: no unverified artifact reaches a browser or obtains a controller capability
    expect(launches).toBe(0);
  } finally {
    authority.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("the sealed browser host returns the receiver's bounded bootstrap failure before its transport deadline", async () => {
  // Given: a real enrolled receiver and a hanging relay, with permitted one-second authority clock skew
  const root = await mkdtemp(join(tmpdir(), "gbb-sealed-bootstrap-deadline-"));
  const authority = await LocalKeyAuthority.open({
    directory: join(root, "authority"),
    now: () => Date.now() + 1000,
  });
  const relay = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request, server) {
      if (server.upgrade(request)) return;
      return new Response(null, { status: 404 });
    },
    websocket: { message() {} },
  });
  let host: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
  try {
    const extension = await buildReceiver(join(root, "extension"), {
      authority: authority.configuration,
    });
    const receipt = JSON.parse(await readFile(join(extension, "build-receipt.json"), "utf8"));
    const profileDirectory = join(root, "profile");
    await mkdir(profileDirectory, { mode: 0o700 });
    const user_id = "owner-a",
      connection_id = createConnectionId();
    host = await startBrowserHost({
      extension,
      profileDirectory,
      user_id,
      connection_id,
      expectedArtifactSha256: receipt.artifact_sha256,
      authorityId: authority.configuration.authority_id,
      socket: join(root, "host.sock"),
    });
    const offer = await host.management.prepareEnrollment();
    const provision = await authority.provision({
      user_id,
      connection_id,
      relay_url: `ws://127.0.0.1:${relay.port}/ws`,
      peer_fingerprint: "a".repeat(64),
    });
    provision.psk.zeroize();
    const enrolled = await authority.enroll({
      pairing_ref: provision.pairing_ref,
      offer,
      artifact_sha256: receipt.artifact_sha256,
      controller_id: "controller-a",
    });
    const capsule = await authority.issueCapsule(enrolled.enrollment_ref),
      lease = await authority.issueLease(enrolled.enrollment_ref);

    // When: ordinary bootstrap reaches the receiver's own five-second failure path
    const response = await fetch("http://host/command", {
      unix: host.connection.socket,
      method: "POST",
      headers: { authorization: "Bearer " + host.connection.token },
      body: JSON.stringify({
        host_instance_id: host.connection.host_instance_id,
        command: { operation: "beginBootstrap", capsule, lease },
      }),
    });

    // Then: the controller receives the application failure rather than a racing private-CDP error
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: false,
      error: { code: "RELAY_UNAVAILABLE" },
    });
  } finally {
    // And: every owned process, socket and disposable profile is removed
    await host?.management.stop();
    authority.close();
    relay.stop(true);
    await rm(root, { recursive: true, force: true });
  }
}, 20000);
