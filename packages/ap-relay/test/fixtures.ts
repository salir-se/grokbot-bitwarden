import { type CborValue, encodeCbor } from "@salir/gbb-common";

export async function identityResponse(
  challenge: Uint8Array<ArrayBuffer>,
  providedKeys?: CryptoKeyPair,
): Promise<{
  fingerprint: string;
  response: { AuthResponse: [{ cose_key_bytes: number[] }, { cose_sign1_bytes: number[] }] };
}> {
  const keys =
    providedKeys ??
    ((await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));
  const fingerprint = Buffer.from(await crypto.subtle.digest("SHA-256", publicKey)).toString("hex");
  const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", keys.privateKey, challenge));
  const key = encodeCbor(
    new Map<number, CborValue>([
      [1, 1],
      [3, -8],
      [-1, -8],
      [-2, publicKey],
    ]),
  );
  const proof = encodeCbor([encodeCbor(new Map([[1, -8]])), new Map(), challenge, signature]);
  return {
    fingerprint,
    response: { AuthResponse: [{ cose_key_bytes: [...key] }, { cose_sign1_bytes: [...proof] }] },
  };
}
