import {
  createRelayAuthResponse,
  decodeProtocolMessage,
  encodeProtocolMessage,
  hashBytes,
  NoiseHandshake,
  type NoiseTransport,
  SecretBytes,
  V0_CIPHERSUITE,
  verifyRelayAuthResponse,
} from "@salir/gbb-common/browser";

import type { FakeVaultItemInput } from "../../fake-user-client/src/index.ts";
import { ManagedFixturePeer } from "../../fake-user-client/src/managed-peer.ts";
import { Receiver, type ReceiverOptions } from "../src/receiver.ts";

// Public fixture identity is deterministic: derive it once, while every test owns its live transport.
const fixturePeer = (() => {
  const challenge = new Uint8Array(32).fill(1);
  const identity = SecretBytes.fromBytes(new Uint8Array(32).fill(0x55));
  try {
    return verifyRelayAuthResponse(createRelayAuthResponse(identity, challenge), challenge)!;
  } finally {
    identity.zeroize();
  }
})();

export function receiverFixture(
  mode: "approve" | "deny" | "delay" | "wrong-origin" | "full" = "approve",
  options: {
    psk?: Uint8Array;
    receiver?: ReceiverOptions;
    managedItems?: readonly FakeVaultItemInput[];
  } = {},
) {
  const challenge = new Uint8Array(32).fill(1);
  const pairingPsk = SecretBytes.fromBytes(
    options.psk ?? Uint8Array.from({ length: 32 }, (_, index) => index),
  );
  const peer = fixturePeer.slice();
  let transport: NoiseTransport | undefined;
  let managed: ManagedFixturePeer | undefined;
  let self: number[];
  let lastRequest: { requestId: string; query: { domain: string } };
  let now = 1760000000000;
  const requests: string[] = [];
  const credential = {
    username: "fixture.canary@example.test",
    password: "LOCAL_CANARY_UNIT_ONLY",
    uri: mode === "wrong-origin" ? "https://other.test" : "https://example.test/login",
    ...(mode === "full"
      ? {
          domain: "example.test",
          credentialId: "fixture-item-id",
          notes: "fixture-note",
          totp: "123456",
        }
      : {}),
  };
  class Socket extends EventTarget {
    readyState = 1;
    incoming(value: unknown) {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(value) }));
    }
    close() {
      this.readyState = 3;
      this.dispatchEvent(new Event("close"));
    }
    send(text: string) {
      const frame = JSON.parse(text);
      if (frame.AuthResponse) {
        self = [...verifyRelayAuthResponse(frame, challenge)!];
        return;
      }
      if (
        frame.Send.payload.length === 32 &&
        JSON.stringify(frame.Send.destination) === JSON.stringify(self)
      ) {
        queueMicrotask(() =>
          this.incoming({ Send: { source: self, destination: self, payload: frame.Send.payload } }),
        );
        return;
      }
      const application = decodeProtocolMessage(Uint8Array.from(frame.Send.payload));
      if (application.type === "handshake-init") {
        if (application.psk_id !== pairingPsk.expose((bytes) => hashBytes(bytes).slice(0, 16)))
          throw new Error("Pinned PSK selector required");
        const psk = pairingPsk.expose((bytes) => SecretBytes.fromBytes(bytes));
        const handshake = new NoiseHandshake("responder", psk, {
          now: () => Math.floor(now / 1000),
        });
        psk.zeroize();
        handshake.readMessage(
          Uint8Array.from(atob(application.data), (char) => char.charCodeAt(0)),
        );
        const finish = handshake.writeMessage();
        transport?.zeroize();
        transport = handshake.finish();
        if (options.managedItems)
          managed = new ManagedFixturePeer({
            transport,
            items: options.managedItems,
            now: () => now,
            send: (payload) =>
              queueMicrotask(() =>
                this.incoming({
                  Send: { source: [...peer], destination: self, payload: [...payload] },
                }),
              ),
          });
        queueMicrotask(() =>
          this.application({
            type: "handshake-response",
            ciphersuite: V0_CIPHERSUITE,
            data: btoa(Array.from(finish, (byte) => String.fromCharCode(byte)).join("")),
          }),
        );
        return;
      }
      if (application.type !== "credential-request") throw new Error("Unexpected fixture frame");
      if (managed) {
        managed.receive(Uint8Array.from(frame.Send.payload));
        return;
      }
      const plaintext = transport!.decrypt(
        Uint8Array.from(atob(application.encrypted), (char) => char.charCodeAt(0)),
      );
      try {
        lastRequest = plaintext.expose((bytes) => JSON.parse(new TextDecoder().decode(bytes)));
      } finally {
        plaintext.zeroize();
      }
      const request = lastRequest as unknown as Record<string, unknown>;
      if (
        request.type !== "credential_request" ||
        !Number.isSafeInteger(request.timestamp) ||
        Number(request.timestamp) < 0 ||
        Object.keys(request).sort().join(",") !== "query,requestId,timestamp,type"
      )
        throw new Error("Pinned request payload required");
      requests.push(lastRequest.query.domain);
      if (mode !== "delay") queueMicrotask(() => this.answer());
    }
    application(application: Parameters<typeof encodeProtocolMessage>[0]) {
      this.incoming({
        Send: {
          source: [...peer],
          destination: self,
          payload: [...encodeProtocolMessage(application)],
        },
      });
    }
    answer(requestId = lastRequest.requestId, responseFields: object = {}) {
      socket.application(this.encryptedAnswer(requestId, responseFields));
    }
    encryptedAnswer(requestId = lastRequest.requestId, responseFields: object = {}) {
      const plaintext = SecretBytes.fromUtf8(
        JSON.stringify(
          mode === "deny"
            ? { requestId, error: "denied" }
            : { requestId, credential, ...responseFields },
        ),
      );
      try {
        return {
          type: "credential-response" as const,
          encrypted: btoa(
            Array.from(transport!.encrypt(plaintext), (byte) => String.fromCharCode(byte)).join(""),
          ),
        };
      } finally {
        plaintext.zeroize();
      }
    }
  }
  let socket: Socket;
  const receiver = new Receiver(
    () => {
      socket = new Socket();
      queueMicrotask(() => socket.incoming({ AuthChallenge: [...challenge] }));
      return socket as unknown as WebSocket;
    },
    () => now,
    options.receiver,
  );
  const bootstrap = {
    operation: "bootstrapSynthetic",
    profile: "local-synthetic-v1",
    user_id: "owner-a",
    connection_id: "connection-a",
    relay_url: "ws://127.0.0.1:12345/ws",
    peer_fingerprint: Buffer.from(peer).toString("hex"),
  };
  const context = (epoch: unknown) => ({
    user_id: "owner-a",
    connection_id: "connection-a",
    conversation_id: "conversation-a",
    agent_id: "agent-a",
    browser_id: "browser-a",
    receiver_epoch: epoch,
  });
  return {
    receiver,
    bootstrap,
    context,
    requests,
    credential,
    now: () => now,
    advance: (milliseconds: number) => {
      now += milliseconds;
    },
    get socket() {
      return socket!;
    },
    get managed() {
      return managed;
    },
    stop: () => {
      socket?.close();
      transport?.zeroize();
      managed?.close();
      pairingPsk.zeroize();
    },
  };
}
