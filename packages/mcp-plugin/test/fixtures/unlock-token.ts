import { deriveMasterKey, stretchMasterKey, wipeBytes } from "@salir/gbb-common/browser";

/** Independent type-2 encryption for the fake token response. */
async function encryptWithType2(key64: Uint8Array, plaintext: Uint8Array): Promise<string> {
  const iv = new Uint8Array(16);
  crypto.getRandomValues(iv);
  const encKey = await crypto.subtle.importKey("raw", key64.slice(0, 32), "AES-CBC", false, [
    "encrypt",
  ]);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-CBC", iv },
    encKey,
    plaintext.slice(),
  );
  const macKey = await crypto.subtle.importKey(
    "raw",
    key64.slice(32, 64),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const macInput = new Uint8Array(iv.length + ciphertext.byteLength);
  macInput.set(iv, 0);
  macInput.set(new Uint8Array(ciphertext), iv.length);
  const mac = await crypto.subtle.sign("HMAC", macKey, macInput);
  const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
  return `2.${b64(iv)}|${b64(new Uint8Array(ciphertext))}|${b64(new Uint8Array(mac))}`;
}

/**
 * Builds a token response whose wrapped user key the real PBKDF2 derivation of the
 * fake worker can unwrap: PBKDF2 is deterministic, so the harness repeats it.
 */
export async function tokenResponseFor(
  password: string,
  email: string,
): Promise<Record<string, unknown>> {
  const masterKey = await deriveMasterKey(new TextEncoder().encode(password), email, {
    kdf: 0,
    iterations: 5_000,
    memoryMiB: null,
    parallelism: null,
  });
  const stretched = await stretchMasterKey(masterKey);
  const wrapped = await encryptWithType2(stretched, new Uint8Array(64).fill(0x42));
  wipeBytes(stretched);
  wipeBytes(masterKey);
  return { access_token: "ui-token", refresh_token: "ui-refresh", Key: wrapped };
}
