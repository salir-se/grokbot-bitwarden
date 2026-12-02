import {
  createRelayAuthResponse,
  decodeProtocolMessage,
  encodeProtocolMessage,
  NoiseHandshake,
  type NoiseTransport,
  SecretBytes,
  V0_CIPHERSUITE,
  verifyRelayAuthResponse,
} from "@salir/gbb-common/browser";

import type { FakeVaultItemInput } from "../../fake-user-client/src/index.ts";
import { ManagedFixturePeer } from "../../fake-user-client/src/managed-peer.ts";

/** Local test supervisor only; never imported by a controller, browser artifact or release entrypoint. */
export async function startWirePeer(
  url: string,
  options: { managedItems?: readonly FakeVaultItemInput[] } = {},
) {
  const identity = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const marker = crypto.randomUUID();
  const credential = {
    username: `sample-${marker}@example.test`,
    password: `sample-password-${crypto.randomUUID()}`,
    notes: `sample-note-${crypto.randomUUID()}`,
    credentialId: crypto.randomUUID(),
    uri: "https://example.test/login",
  };
  const requests: Array<{ requestId: string; domain: string }> = [];
  const socket = new WebSocket(url);
  let fingerprint = "";
  let transport: NoiseTransport | undefined;
  let managed: ManagedFixturePeer | undefined;
  let pairedSource: number[] | undefined;
  let pairing: SecretBytes | undefined;
  let pairingId = "";
  let source: number[] | undefined;
  let failure = false;
  let stopped = false;
  let mode: "approve" | "deny" | "delay" = "approve";
  let ready!: () => void;
  let rejectReady!: (error: Error) => void;
  const readyPromise = new Promise<void>((resolve, reject) => {
    ready = resolve;
    rejectReady = reject;
  });
  const send = (payload: Uint8Array, destination = source) => {
    if (!destination || socket.readyState !== WebSocket.OPEN)
      throw new Error("SAMPLE_PEER_UNAVAILABLE");
    socket.send(JSON.stringify({ Send: { destination, payload: [...payload] } }));
  };
  const answer = (requestId: string, decision: "approve" | "deny" = "approve") => {
    if (!transport || !requests.some((request) => request.requestId === requestId))
      throw new Error("SAMPLE_PEER_UNAVAILABLE");
    const plaintext = SecretBytes.fromUtf8(
      JSON.stringify(
        decision === "deny" ? { requestId, error: "Request denied" } : { requestId, credential },
      ),
    );
    try {
      send(
        encodeProtocolMessage({
          type: "credential-response",
          encrypted: Buffer.from(transport.encrypt(plaintext)).toString("base64"),
        }),
      );
    } finally {
      plaintext.zeroize();
    }
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    socket.close();
    transport?.zeroize();
    managed?.close();
    pairing?.zeroize();
    identity.zeroize();
  };
  socket.addEventListener("message", (event) => {
    try {
      const frame = JSON.parse(String(event.data));
      if (frame.AuthChallenge) {
        const challenge = Uint8Array.from(frame.AuthChallenge);
        const response = createRelayAuthResponse(identity, challenge);
        const publicId = verifyRelayAuthResponse(response, challenge)!;
        fingerprint = Buffer.from(publicId).toString("hex");
        socket.send(JSON.stringify(response));
        send(Uint8Array.of(0), [...publicId]);
        return;
      }
      if (frame.Send.payload.length === 1 && frame.Send.payload[0] === 0) {
        ready();
        return;
      }
      if (pairedSource && JSON.stringify(frame.Send.source) !== JSON.stringify(pairedSource))
        throw new Error("SAMPLE_PEER_UNAVAILABLE");
      source = frame.Send.source;
      const application = decodeProtocolMessage(Uint8Array.from(frame.Send.payload));
      if (application.type === "handshake-init") {
        if (!pairing || transport || application.psk_id !== pairingId)
          throw new Error("SAMPLE_PEER_UNAVAILABLE");
        const handshake = new NoiseHandshake("responder", pairing);
        pairing.zeroize();
        pairing = undefined;
        try {
          handshake.readMessage(Uint8Array.from(Buffer.from(application.data, "base64")));
          const response = handshake.writeMessage();
          transport = handshake.finish();
          pairedSource = [...source!];
          if (options.managedItems)
            managed = new ManagedFixturePeer({
              transport,
              items: options.managedItems,
              send: (payload) => send(payload, pairedSource),
            });
          send(
            encodeProtocolMessage({
              type: "handshake-response",
              ciphersuite: V0_CIPHERSUITE,
              data: Buffer.from(response).toString("base64"),
            }),
          );
        } finally {
          handshake.zeroize();
        }
        return;
      }
      if (application.type !== "credential-request" || !transport)
        throw new Error("SAMPLE_PEER_UNAVAILABLE");
      if (managed) {
        managed.receive(Uint8Array.from(frame.Send.payload));
        return;
      }
      const plaintext = transport.decrypt(
        Uint8Array.from(Buffer.from(application.encrypted, "base64")),
      );
      try {
        const request = plaintext.expose((bytes) =>
          JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
        );
        if (
          request.type !== "credential_request" ||
          !Number.isSafeInteger(request.timestamp) ||
          request.timestamp < 0 ||
          typeof request.requestId !== "string" ||
          typeof request.query?.domain !== "string"
        )
          throw new Error("SAMPLE_PEER_UNAVAILABLE");
        requests.push({ requestId: request.requestId, domain: request.query.domain });
        if (mode !== "delay") answer(request.requestId, mode);
      } finally {
        plaintext.zeroize();
      }
    } catch {
      failure = true;
      rejectReady(new Error("SAMPLE_PEER_UNAVAILABLE"));
      stop();
    }
  });
  socket.addEventListener("error", () => {
    failure = true;
    rejectReady(new Error("SAMPLE_PEER_UNAVAILABLE"));
  });
  const timeout = setTimeout(() => rejectReady(new Error("SAMPLE_PEER_UNAVAILABLE")), 5000);
  try {
    await readyPromise;
  } catch {
    stop();
    throw new Error("SAMPLE_PEER_UNAVAILABLE");
  } finally {
    clearTimeout(timeout);
  }
  return {
    get managed() {
      return managed;
    },
    fingerprint,
    requests,
    credential,
    setPairingKey(value: string) {
      const bytes = Buffer.from(value, "base64");
      try {
        if (bytes.length !== 32 || transport || pairing) throw new Error("SAMPLE_PEER_UNAVAILABLE");
        pairingId = new Bun.CryptoHasher("sha256").update(bytes).digest("hex").slice(0, 16);
        pairing = SecretBytes.fromBytes(bytes);
      } finally {
        bytes.fill(0);
      }
    },
    setMode(value: typeof mode) {
      mode = value;
    },
    answer,
    assertHealthy() {
      if (failure) throw new Error("SAMPLE_PEER_UNAVAILABLE");
    },
    stop,
  };
}
