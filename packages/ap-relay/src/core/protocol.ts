import { decode } from "cborg";

export const MAX_NOISE_MESSAGE_BYTES = 65_535;
// JSON represents each opaque byte using at most four ASCII characters, plus routing metadata.
export const MAX_RELAY_ENVELOPE_BYTES = MAX_NOISE_MESSAGE_BYTES * 4 + 1_024;

export type AuthResponse = [{ cose_key_bytes: number[] }, { cose_sign1_bytes: number[] }];
export type ClientMessage =
  | { AuthResponse: AuthResponse }
  | { Send: { destination: number[]; payload: number[] } }
  | { type: "PeerStatus"; profile: "grokbot-presence-v1"; request_id: string; fingerprint: string };

function bytes(value: unknown, maximum: number, exact = false): value is number[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    (exact ? value.length === maximum : value.length <= maximum) &&
    value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
  );
}

export function parseClientMessage(text: string): ClientMessage {
  const invalid = () => new Error("Invalid relay message");
  if (new TextEncoder().encode(text).byteLength > MAX_RELAY_ENVELOPE_BYTES) throw invalid();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid();
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const object = value as Record<string, unknown>;
  if (
    Object.keys(object).length === 4 &&
    object.type === "PeerStatus" &&
    object.profile === "grokbot-presence-v1" &&
    typeof object.request_id === "string" &&
    /^[A-Za-z0-9_-]{1,96}$/.test(object.request_id) &&
    typeof object.fingerprint === "string" &&
    /^[a-f0-9]{64}$/.test(object.fingerprint)
  )
    return object as Extract<ClientMessage, { type: string }>;
  if (Object.keys(object).length !== 1) throw invalid();
  if (Array.isArray(object.AuthResponse) && object.AuthResponse.length === 2) {
    const [identity, proof] = object.AuthResponse;
    if (
      identity &&
      proof &&
      bytes(identity.cose_key_bytes, 256) &&
      bytes(proof.cose_sign1_bytes, 512)
    ) {
      return {
        AuthResponse: [
          { cose_key_bytes: identity.cose_key_bytes },
          { cose_sign1_bytes: proof.cose_sign1_bytes },
        ],
      };
    }
  }
  const send = object.Send as Record<string, unknown> | undefined;
  if (send && bytes(send.destination, 32, true) && bytes(send.payload, MAX_NOISE_MESSAGE_BYTES)) {
    // The source is always supplied by authenticated relay state, never copied from client input.
    return { Send: { destination: send.destination, payload: send.payload } };
  }
  throw invalid();
}

const CBOR_OPTIONS = {
  useMaps: true,
  strict: true,
  allowIndefinite: false,
  allowUndefined: false,
  rejectDuplicateMapKeys: true,
};

export async function verifyIdentity(
  response: AuthResponse,
  challenge: Uint8Array<ArrayBuffer>,
): Promise<string | null> {
  try {
    const key: unknown = decode(Uint8Array.from(response[0].cose_key_bytes), CBOR_OPTIONS);
    const proof: unknown = decode(Uint8Array.from(response[1].cose_sign1_bytes), CBOR_OPTIONS);
    if (
      !(key instanceof Map) ||
      key.size !== 4 ||
      key.get(1) !== 1 ||
      key.get(3) !== -8 ||
      key.get(-1) !== -8 ||
      !(key.get(-2) instanceof Uint8Array) ||
      key.get(-2).length !== 32 ||
      !Array.isArray(proof) ||
      proof.length !== 4 ||
      !(proof[0] instanceof Uint8Array) ||
      !(proof[1] instanceof Map) ||
      proof[1].size !== 0 ||
      !(proof[2] instanceof Uint8Array) ||
      proof[2].length !== challenge.length ||
      !proof[2].every((v: number, i: number) => v === challenge[i]) ||
      !(proof[3] instanceof Uint8Array) ||
      proof[3].length !== 64
    )
      return null;
    const header: unknown = decode(proof[0], CBOR_OPTIONS);
    if (!(header instanceof Map) || header.size !== 1 || header.get(1) !== -8) return null;
    const publicKey = new Uint8Array(key.get(-2));
    const imported = await crypto.subtle.importKey("raw", publicKey, "Ed25519", false, ["verify"]);
    // v0.11.0 signs the raw challenge; its COSE key also uses crv=-8. Preserve these upstream quirks.
    if (!(await crypto.subtle.verify("Ed25519", imported, new Uint8Array(proof[3]), challenge)))
      return null;
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", publicKey));
    return [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}
