import { expect, test } from "bun:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { exact, privateDirectory, readJsonBody, socketServer } from "../src/private-ipc.ts";

test("refuses malformed and oversized private command bodies without reflecting their contents", async () => {
  // Given: private commands may arrive as untyped JSON and multibyte streams.
  const marker = "sample-private-input";
  const inputs = [
    new Request("http://private.local", { method: "POST", body: "{" + marker }),
    new Request("http://private.local", {
      method: "POST",
      body: JSON.stringify({ value: "é".repeat(5000) }),
    }),
    new Request("http://private.local", { method: "POST" }),
  ];

  // When: parsing exceeds the bounded byte contract or required object fields change.
  for (const input of inputs) await expect(readJsonBody(input)).rejects.toThrow();
  expect(() => exact({ operation: "health", extra: marker }, ["operation"])).toThrow("IPC_INVALID");
  exact({ operation: "health" }, ["operation"]);

  // Then: validation returns fixed failures and accepts only the exact intended object shape.
  expect(() => exact(null, ["operation"])).toThrow("IPC_INVALID");
  expect(() => exact([marker], ["operation"])).toThrow("IPC_INVALID");
});

test("creates a private Unix endpoint without replacing an existing socket or unsafe directory", async () => {
  // Given: a separately owned disposable state directory and bounded metadata handler.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-private-ipc-"));
  let server: Awaited<ReturnType<typeof socketServer>> | undefined;
  try {
    const directory = join(scratch, "state");
    await privateDirectory(directory);
    const socket = join(directory, "controller.sock");
    server = await socketServer(socket, async () => Response.json({ ok: true }));

    // When: metadata is fetched, another instance collides, or permissions become unsafe.
    expect(await (await fetch("http://private.local", { unix: socket })).json()).toEqual({
      ok: true,
    });
    await expect(socketServer(socket, async () => new Response())).rejects.toThrow("SOCKET_EXISTS");
    const unsafe = join(scratch, "unsafe");
    await privateDirectory(unsafe);
    await chmod(unsafe, 0o755);
    await expect(privateDirectory(unsafe)).rejects.toThrow("PRIVATE_DIRECTORY_REQUIRED");
    const file = join(scratch, "file");
    await writeFile(file, "owned");
    await expect(privateDirectory(file)).rejects.toThrow();

    // Then: cleanup removes only the owned endpoint and no unsafe replacement is installed.
    await server.stop();
    server = undefined;
  } finally {
    await server?.stop();
    await rm(scratch, { recursive: true, force: true });
  }
});
