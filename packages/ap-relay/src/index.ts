/**
 * @grokbot-bitwarden/ap-relay
 * Hardened Cloudflare Workers + Durable Objects WebSocket relay for Bitwarden Agent Access Protocol v0
 * (ADR-007, ADR-013). Relay is cryptographically blind to Noise_NNpsk2 ciphertext payloads.
 */

export const MAX_NOISE_MESSAGE_BYTES = 65_535;
export const MAX_CONNECTIONS_PER_FINGERPRINT = 5;

export interface RelayHealthResponse {
  readonly ok: true;
  readonly service: "ap-relay";
  readonly protocol: "agent-access-v0";
  readonly maxFrameBytes: number;
}

export interface PeerPresenceStatus {
  readonly fingerprint: string;
  readonly online: boolean;
  readonly activeSockets: number;
}

export function buildHealthResponse(): RelayHealthResponse {
  return {
    ok: true,
    service: "ap-relay",
    protocol: "agent-access-v0",
    maxFrameBytes: MAX_NOISE_MESSAGE_BYTES,
  };
}

export function isValidFrameSize(byteLength: number): boolean {
  return Number.isInteger(byteLength) && byteLength > 0 && byteLength <= MAX_NOISE_MESSAGE_BYTES;
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json(buildHealthResponse());
    }
    return Response.json(
      { ok: false, error: { code: "NOT_FOUND", message: "Route not implemented yet" } },
      { status: 404 },
    );
  },
};
