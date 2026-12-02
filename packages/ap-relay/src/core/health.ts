import { MAX_NOISE_MESSAGE_BYTES, MAX_RELAY_ENVELOPE_BYTES } from "./protocol.ts";

export interface RelayHealthResponse {
  readonly ok: true;
  readonly service: "ap-relay";
  readonly protocol: "agent-access-v0";
  readonly maxFrameBytes: number;
  readonly maxNoisePayloadBytes: number;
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
    maxFrameBytes: MAX_RELAY_ENVELOPE_BYTES,
    maxNoisePayloadBytes: MAX_NOISE_MESSAGE_BYTES,
  };
}

export function isValidFrameSize(byteLength: number): boolean {
  return Number.isInteger(byteLength) && byteLength > 0 && byteLength <= MAX_NOISE_MESSAGE_BYTES;
}
