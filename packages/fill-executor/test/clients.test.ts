import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
