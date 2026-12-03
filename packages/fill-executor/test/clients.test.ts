import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createItemRef, parseDiscoveryOutput } from "@salir/gbb-common/browser";

import { authorityClient, controllerCommand, receiverBridgeClient } from "../src/clients.ts";

test("private Unix clients preserve bound envelopes and reject invalid or oversized replies", async () => {
  // Given: owned Unix endpoints accept only metadata/ciphertext and record their exact wire envelopes.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-private-clients-"));
  const socket = join(scratch, "endpoint.sock");
  const received: Array<{ path: string; authorization: string | null; body: unknown }> = [];
  let mode = "normal";
  const server = Bun.serve({
    unix: socket,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      received.push({
        path,
        authorization: request.headers.get("authorization"),
        body: await request.json(),
      });
      if (mode === "large") return new Response("x".repeat(17000));
      if (mode === "bad") return Response.json([]);
      if (mode === "malformed") return new Response('{"diagnostic":"sample-private-diagnostic');
      if (mode === "status-invalid") return Response.json({ status: "invented" });
      if (mode === "http-error")
        return Response.json({ diagnostic: "sample-private-diagnostic" }, { status: 500 });
      return Response.json(path === "/status" ? { status: "active" } : { ok: true });
    },
  });
  try {
    const roots = {
      authority_id: crypto.randomUUID(),
      signing_public_key: "public-signing",
      sealing_public_key: "public-sealing",
    };
    const authority = authorityClient(socket, roots);
    const ref = crypto.randomUUID();

    // When: every fixed authority operation and the two opaque command adapters use the Unix transport.
    await authority.issueCapsule(ref);
    await authority.issueLease(ref);
    await authority.checkpoint({ enrollment_ref: ref } as never);
    expect(await authority.status("owner", "connection")).toBe("active");
    await authority.revoke(ref, 1);
    await receiverBridgeClient({
      socket,
      token: "bridge-access",
      host_instance_id: "host-instance",
    }).command({ operation: "getCapabilities" });
    await controllerCommand(
      { socket, token: "controller-access", controller_instance_id: "controller-instance" },
      { operation: "health" },
    );

    // Then: capability headers and instance IDs are bound, while arbitrary invalid diagnostics never become a valid reply.
    expect(received.map((item) => item.path)).toEqual([
      "/capsule",
      "/lease",
      "/checkpoint",
      "/status",
      "/revoke",
      "/command",
      "/command",
    ]);
    expect(received[5]).toMatchObject({
      authorization: "Bearer bridge-access",
      body: { host_instance_id: "host-instance", command: { operation: "getCapabilities" } },
    });
    expect(received[6]).toMatchObject({
      authorization: "Bearer controller-access",
      body: { controller_instance_id: "controller-instance", command: { operation: "health" } },
    });
    for (const invalid of ["large", "bad", "malformed", "status-invalid", "http-error"]) {
      mode = invalid;
      await expect(authority.status("owner", "connection")).rejects.toThrow(
        "PRIVATE_CHANNEL_UNAVAILABLE",
      );
    }
    await expect(
      receiverBridgeClient({
        socket,
        token: "bridge-access",
        host_instance_id: "host-instance",
      }).command({ operation: "x".repeat(17000) }),
    ).rejects.toThrow("PRIVATE_CHANNEL_UNAVAILABLE");
    await server.stop(true);
    await expect(authority.status("owner", "connection")).rejects.toThrow(
      "PRIVATE_CHANNEL_UNAVAILABLE",
    );
  } finally {
    await server.stop(true);
    await rm(scratch, { recursive: true, force: true });
  }
});

test("the maximum canonical Unicode discovery projection fits the actual fixed private IPC response budget", async () => {
  // Given: ten items each contain 120 four-byte Unicode characters and five longest valid registrable hosts.
  const hosts = Array.from(
    { length: 5 },
    (_, i) => String.fromCharCode(97 + i).repeat(63) + "." + "z".repeat(63),
  );
  const result = parseDiscoveryOutput({
    ok: true,
    items: Array.from({ length: 10 }, () => ({
      item_ref: createItemRef(),
      name: "🙂".repeat(120),
      hosts: [...hosts],
    })),
    truncated: false,
  });
  const envelope = { ok: true, state: "complete", result, peer_cleanup: "not_requested" };
  const size = new TextEncoder().encode(JSON.stringify(envelope)).byteLength;
  const root = await mkdtemp(join(tmpdir(), "gbb-discovery-ipc-budget-"));
  const socket = join(root, "metadata.sock");
  const server = Bun.serve({ unix: socket, fetch: () => Response.json(envelope) });
  try {
    // When: the real response reader accounts for UTF-8 bytes over an owned Unix socket.
    const reply = await receiverBridgeClient({
      socket,
      token: "fixture-access",
      host_instance_id: "fixture-instance",
    }).command({ operation: "pollDiscovery" });
    const accepted = parseDiscoveryOutput(reply.result);

    // Then: no IPC cap or canonical count/name/context bound needs widening.
    expect(size <= 16384).toBe(true);
    expect(
      accepted.items.length === 10 &&
        Array.from(accepted.items[0]!.name).length === 120 &&
        accepted.items.every(
          (item) => item.hosts.length === 5 && item.hosts.every((host) => host.length === 127),
        ),
    ).toBe(true);
  } finally {
    await server.stop(true);
    await rm(root, { recursive: true, force: true });
  }
});
