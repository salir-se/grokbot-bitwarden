import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  decodeProtocolMessage,
  encodeProtocolMessage,
  NoiseHandshake,
  type NoiseTransport,
  SecretBytes,
  V0_CIPHERSUITE,
  verifyRelayAuthResponse,
} from "../src/index.ts";

// Optional integration lane; absence is a real skip, never an interoperability pass.
test.skipIf(!process.env.AAC_BIN)(
  "aac v0.11.0 exchanges a sample credential with the Bun codec",
  async () => {
    // Given: an explicitly configured upstream CLI and an isolated, local-only fake peer.
    const binary = process.env.AAC_BIN!;
    const version = Bun.spawnSync([binary, "--version"]);
    expect(version.exitCode).toBe(0);
    expect(version.stdout.toString()).toMatch(/\b0\.11\.0\b/);
    const directory = await mkdtemp(join(tmpdir(), "gbb-aac-"));
    const psk = SecretBytes.fromBytes(new Uint8Array(32).fill(0x33));
    const fingerprint = new Array(32).fill(0x44);
    const challenge = new Uint8Array(32).fill(0x55);
    const handshake = new NoiseHandshake("responder", psk);
    let transport: NoiseTransport | undefined;
    let peer: Uint8Array | undefined;
    let requests = 0;
    let handlerFailed = false;
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request, runtime) {
        if (runtime.upgrade(request)) return;
        return new Response("Not found", { status: 404 });
      },
      websocket: {
        open(socket) {
          socket.send(JSON.stringify({ AuthChallenge: [...challenge] }));
        },
        message(socket, message) {
          try {
            const frame = JSON.parse(String(message));
            if (frame.AuthResponse) {
              peer = verifyRelayAuthResponse(frame, challenge);
              if (!peer) throw new Error("fixture authentication failed");
              return;
            }
            if (
              !peer ||
              !frame.Send ||
              JSON.stringify(frame.Send.destination) !== JSON.stringify(fingerprint)
            )
              throw new Error("fixture routing failed");
            const application = decodeProtocolMessage(Uint8Array.from(frame.Send.payload));
            let response: Uint8Array;
            if (application.type === "handshake-init") {
              handshake.readMessage(Uint8Array.from(Buffer.from(application.data, "base64")));
              const finish = handshake.writeMessage();
              transport = handshake.finish();
              response = encodeProtocolMessage({
                type: "handshake-response",
                ciphersuite: V0_CIPHERSUITE,
                data: Buffer.from(finish).toString("base64"),
              });
            } else {
              if (application.type !== "credential-request" || !transport)
                throw new Error("fixture request failed");
              const decrypted = transport.decrypt(
                Uint8Array.from(Buffer.from(application.encrypted, "base64")),
              );
              const request = decrypted.expose((bytes) =>
                JSON.parse(new TextDecoder().decode(bytes)),
              );
              decrypted.zeroize();
              expect(request.query).toEqual({ domain: "example.com" });
              requests++;
              const payload = SecretBytes.fromUtf8(
                JSON.stringify({
                  requestId: request.requestId,
                  credential: {
                    username: "fixture-user",
                    password: "aac-fixture-secret",
                    uri: "https://example.com",
                    domain: "example.com",
                  },
                }),
              );
              const encrypted = transport.encrypt(payload);
              payload.zeroize();
              response = encodeProtocolMessage({
                type: "credential-response",
                encrypted: Buffer.from(encrypted).toString("base64"),
              });
            }
            socket.send(
              JSON.stringify({
                Send: { source: fingerprint, destination: [...peer], payload: [...response] },
              }),
            );
          } catch {
            handlerFailed = true;
            socket.close();
          }
        },
      },
    });
    try {
      // When: aac connects to the fake relay and requests one synthetic login.
      const child = Bun.spawn(
        [
          binary,
          "connect",
          "--proxy-url",
          `ws://127.0.0.1:${server.port}`,
          "--ephemeral-connection",
          "--domain",
          "example.com",
          "--output",
          "json",
          "--timeout",
          "3",
        ],
        {
          env: {
            ...process.env,
            XDG_CONFIG_HOME: directory,
            AAC_TOKEN: `${"33".repeat(32)}_${"44".repeat(32)}`,
          },
          stdout: "pipe",
          stderr: "pipe",
          timeout: 8_000,
        },
      );
      const [exitCode, output] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);

      // Then: the real peer completes the handshake and exactly one credential request.
      expect(handlerFailed).toBe(false);
      expect(exitCode).toBe(0);
      expect(requests).toBe(1);
      expect(output).toContain("aac-fixture-secret");
    } finally {
      // And: no CLI identity, session, server, or secret buffer survives the test.
      server.stop(true);
      handshake.zeroize();
      transport?.zeroize();
      psk.zeroize();
      await rm(directory, { recursive: true, force: true });
    }
  },
  10_000,
);
