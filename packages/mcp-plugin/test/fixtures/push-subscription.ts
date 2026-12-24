import type { PushSubscription } from "../../src/push.ts";

export async function syntheticSubscription(): Promise<PushSubscription> {
  const keys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ]);
  return {
    endpoint: "https://fcm.googleapis.com/wp/synthetic",
    keys: {
      p256dh: Buffer.from(await crypto.subtle.exportKey("raw", keys.publicKey)).toString(
        "base64url",
      ),
      auth: Buffer.alloc(16, 7).toString("base64url"),
    },
  };
}
