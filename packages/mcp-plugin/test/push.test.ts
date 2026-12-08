import { beforeAll, expect, spyOn, test } from "bun:test";

import { createPushPort, parsePushSubscription, type PushEnv } from "../src/push.ts";

const INTENT = "abcdefghijklmnopqrstuv";
const ENDPOINT = "https://web.push.apple.com/synthetic-subscription";
const encode = (value: Uint8Array) => Buffer.from(value).toString("base64url");
const decode = (value: string) => new Uint8Array(Buffer.from(value, "base64url"));
const bytes = (value: string) => new TextEncoder().encode(value);
let env: Required<PushEnv>;
let receiver: CryptoKeyPair;
let receiverPublic: Uint8Array<ArrayBuffer>;
let auth: Uint8Array<ArrayBuffer>;

beforeAll(async () => {
  receiver = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ]);
  receiverPublic = new Uint8Array(await crypto.subtle.exportKey("raw", receiver.publicKey));
  auth = crypto.getRandomValues(new Uint8Array(16));
  const signer = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const privateJwk = await crypto.subtle.exportKey("jwk", signer.privateKey);
  env = {
    WEB_PUSH_PUBLIC_KEY: encode(
      new Uint8Array(await crypto.subtle.exportKey("raw", signer.publicKey)),
    ),
    WEB_PUSH_PRIVATE_KEY: privateJwk.d!,
    WEB_PUSH_SUBJECT: "https://gbb.salir.one",
  };
});

function subscription(endpoint = ENDPOINT) {
  return { endpoint, keys: { p256dh: encode(receiverPublic), auth: encode(auth) } };
}

/** Independent RFC 8291 receiver: only the subscribed browser's private key can decrypt. */
async function decrypt(body: Uint8Array<ArrayBuffer>): Promise<unknown> {
  const senderPublic = body.slice(21, 21 + body[20]!);
  const sender = await crypto.subtle.importKey(
    "raw",
    senderPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: sender },
    receiver.privateKey,
    256,
  );
  const sharedKey = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveBits"]);
  const info = new Uint8Array([...bytes("WebPush: info\0"), ...receiverPublic, ...senderPublic]);
  const ikm = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: auth, info },
    sharedKey,
    256,
  );
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits", "deriveKey"]);
  const cek = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: body.slice(0, 16),
      info: bytes("Content-Encoding: aes128gcm\0"),
    },
    key,
    { name: "AES-GCM", length: 128 },
    false,
    ["decrypt"],
  );
  const nonce = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: body.slice(0, 16),
      info: bytes("Content-Encoding: nonce\0"),
    },
    key,
    96,
  );
  const plaintext = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, cek, body.slice(21 + body[20]!)),
  );
  let end = plaintext.length - 1;
  while (plaintext[end] === 0) end--;
  expect(plaintext[end]).toBe(2);
  return JSON.parse(new TextDecoder().decode(plaintext.slice(0, end)));
}

test("only known HTTPS push providers and exact subscription fields are accepted", () => {
  // Given: browser-generated subscription keys and known public push services.
  for (const endpoint of [
    ENDPOINT,
    "https://fcm.googleapis.com/fcm/send/synthetic-subscription",
    "https://fcm.googleapis.com/wp/synthetic-subscription",
  ]) {
    // When: the subscription is checked before it can be stored or sent.
    const value = subscription(endpoint);
    const parsed = parsePushSubscription(value);

    // Then: only the endpoint and two encryption keys survive.
    expect(parsed).toEqual(value);
    expect(parsed).not.toBe(value);
    expect(parsed!.keys).not.toBe(value.keys);
  }
});

test.each([
  "http://web.push.apple.com/subscription",
  "https://web.push.apple.com.evil.invalid/subscription",
  "https://evilpush.apple.com/subscription",
  "https://fcm.googleapis.com.evil.invalid/subscription",
  "https://127.0.0.1/subscription",
  "https://localhost/subscription",
  "https://web.push.apple.com:444/subscription",
  "https://user:secret@web.push.apple.com/subscription",
  "https://web.push.apple.com/subscription?secret=private",
  "https://web.push.apple.com/subscription#private",
  "https://web.push.apple.com/",
  "https://[",
])("unsafe push endpoint is refused before network access: %s", (endpoint) => {
  // Given: an endpoint that does not meet the provider admission boundary.
  const value = subscription(endpoint);

  // When: the endpoint is parsed for registration or delivery.
  const parsed = parsePushSubscription(value);

  // Then: it cannot become a network destination.
  expect(parsed).toBeNull();
});

test("extra subscription data and noncanonical or malformed encryption keys are refused", () => {
  // Given: malformed subscriptions or extra fields that must never reach the provider.
  const valid = subscription();
  const invalid = [
    null,
    [],
    {},
    { ...valid, vault: "private" },
    { ...valid, expirationTime: null },
    { ...valid, keys: { ...valid.keys, password: "private" } },
    { ...valid, keys: { ...valid.keys, auth: valid.keys.auth + "==" } },
    { ...valid, keys: { ...valid.keys, auth: valid.keys.auth.slice(0, -1) + "B" } },
    { ...valid, keys: { ...valid.keys, p256dh: encode(new Uint8Array(65)) } },
    { ...valid, keys: { ...valid.keys, p256dh: encode(new Uint8Array(64)) } },
    { ...valid, endpoint: "x".repeat(2049) },
  ];

  // When: each is checked at the transport boundary.
  for (const value of invalid) {
    // Then: only the exact, bounded browser subscription is permitted.
    expect(parsePushSubscription(value)).toBeNull();
  }
});

test("missing or malformed VAPID configuration leaves push unavailable", () => {
  // Given: incomplete operator configuration or a private/non-HTTPS subject.
  for (const value of [
    {},
    { ...env, WEB_PUSH_PUBLIC_KEY: "invalid" },
    { ...env, WEB_PUSH_PRIVATE_KEY: "invalid" },
    { ...env, WEB_PUSH_SUBJECT: "mailto:invented@example.invalid" },
    { ...env, WEB_PUSH_SUBJECT: "https://localhost" },
    { ...env, WEB_PUSH_SUBJECT: "https://gbb.salir.one/?secret=private" },
    { ...env, WEB_PUSH_SUBJECT: "https://[" },
  ]) {
    // When: constructing the server transport.
    const port = createPushPort(value);

    // Then: no partially configured sender is exposed.
    expect(port).toBeNull();
  }
});

test("the actual library encrypts only an opaque intent and signs a verifiable VAPID request", async () => {
  // Given: an owner browser's private receiver key and an independently generated VAPID key.
  let sent: RequestInit | undefined;
  const port = createPushPort(env, async (endpoint, init) => {
    expect(endpoint).toBe(ENDPOINT);
    sent = init;
    return new Response(null, { status: 201 });
  })!;

  // When: the server sends one bounded wake-up intent.
  expect(await port.send(subscription(), INTENT, 180)).toEqual({
    outcome: "accepted",
    status: 201,
  });

  // Then: the receiver decrypts exactly the version and intent, with no page or vault data.
  const body = new Uint8Array(sent!.body as Uint8Array);
  expect(await decrypt(body)).toEqual({ v: 1, intent: INTENT });
  expect(body.length).toBe(4096);
  const headers = new Headers(sent!.headers);
  expect(headers.get("ttl")).toBe("180");
  expect(headers.get("content-encoding")).toBe("aes128gcm");
  expect(sent!.redirect).toBe("manual");
  expect(sent!.credentials).toBe("omit");
  expect(sent!.signal).toBeInstanceOf(AbortSignal);
  expect(port.publicKey).toBe(env.WEB_PUSH_PUBLIC_KEY);
  const authorization = /^vapid t=([^,]+), k=(.+)$/.exec(headers.get("authorization")!)!;
  const [header, claims, signature] = authorization[1]!.split(".");
  const key = await crypto.subtle.importKey(
    "raw",
    decode(env.WEB_PUSH_PUBLIC_KEY),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  expect(
    await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      decode(signature!),
      bytes(`${header}.${claims}`),
    ),
  ).toBe(true);
  expect(authorization[2]).toBe(env.WEB_PUSH_PUBLIC_KEY);
  expect(JSON.parse(new TextDecoder().decode(decode(claims!)))).toMatchObject({
    aud: "https://web.push.apple.com",
    sub: "https://gbb.salir.one/",
  });
});

test.each([
  [201, "accepted"],
  [404, "gone"],
  [410, "gone"],
  [302, "failed"],
  [401, "failed"],
  [403, "failed"],
  [429, "failed"],
  [500, "failed"],
] as const)("provider status %i becomes fixed metadata %s", async (status, expected) => {
  // Given: a provider response whose body is private and must not be surfaced.
  const response = new Response("private provider diagnostics", { status });
  const read = spyOn(response, "text");
  let calls = 0;
  const port = createPushPort(env, async (_endpoint, init) => {
    calls++;
    expect(new Headers(init.headers).get("ttl")).toBe("0");
    return response;
  })!;

  // When: the provider answers the encrypted request.
  const result = await port.send(subscription(), INTENT, 0);

  // Then: only the fixed outcome is returned and no redirect or body read occurs.
  expect(result).toEqual({ outcome: expected, status });
  expect(calls).toBe(1);
  expect(read).not.toHaveBeenCalled();
});

test("provider exceptions and unexpected redirects never become returned diagnostics", async () => {
  // Given: a provider failure may contain private endpoint or authorization details.
  const failing = createPushPort(env, async () => {
    throw new Error("private upstream diagnostics");
  })!;
  const response = new Response(null, { status: 201 });
  Object.defineProperty(response, "redirected", { value: true });
  const redirected = createPushPort(env, async () => response)!;

  // When: sending through an unavailable provider or a transport that followed a redirect.
  const outcomes = await Promise.all([
    failing.send(subscription(), INTENT, 60),
    redirected.send(subscription(), INTENT, 60),
  ]);

  // Then: both failures return fixed metadata only.
  expect(outcomes).toEqual([
    { outcome: "failed", failure: "network" },
    { outcome: "failed", failure: "redirect" },
  ]);
});

test("invalid intent, TTL, subscription or encryption point never reaches fetch", async () => {
  // Given: invalid data cannot be silently stringified or widened into a push request.
  let calls = 0;
  const port = createPushPort(env, async () => {
    calls++;
    return new Response();
  })!;
  const invalidPoint = new Uint8Array(65);
  invalidPoint[0] = 4;

  // When: invalid wake-up data or a point outside the P-256 curve is supplied.
  for (const [intent, ttl] of [
    ["private page URL", 60],
    [INTENT, -1],
    [INTENT, 181],
    [INTENT, NaN],
    [INTENT, 1.5],
  ] as const)
    expect(await port.send(subscription(), intent, ttl)).toEqual({
      outcome: "failed",
      failure: "invalid_input",
    });
  expect(
    await port.send({ ...subscription(), endpoint: "https://localhost/private" }, INTENT, 60),
  ).toEqual({ outcome: "failed", failure: "invalid_input" });
  expect(
    await port.send(
      { ...subscription(), keys: { auth: encode(auth), p256dh: encode(invalidPoint) } },
      INTENT,
      60,
    ),
  ).toEqual({ outcome: "failed", failure: "crypto" });

  // Then: no arbitrary or malformed data was sent.
  expect(calls).toBe(0);
});

test("send snapshots subscription and configuration before asynchronous encryption", async () => {
  // Given: the caller retains mutable objects used to start a push.
  const options = { ...env };
  const value = subscription();
  let sent: RequestInit | undefined;
  const port = createPushPort(options, async (endpoint, init) => {
    expect(endpoint).toBe(ENDPOINT);
    sent = init;
    return new Response(null, { status: 201 });
  })!;

  // When: those objects change while cryptographic work is pending.
  const pending = port.send(value, INTENT, 60);
  value.endpoint = "https://localhost/private";
  value.keys.auth = "private";
  options.WEB_PUSH_PRIVATE_KEY = "private";

  // Then: only the validated snapshots are used.
  expect(await pending).toEqual({ outcome: "accepted", status: 201 });
  expect(await decrypt(new Uint8Array(sent!.body as Uint8Array))).toEqual({ v: 1, intent: INTENT });
});

test("a request withdrawn during encryption cannot start a provider push", async () => {
  // Given: the room permits this pending request when encryption starts.
  let current = true;
  let calls = 0;
  const port = createPushPort(env, async () => {
    calls++;
    return new Response(null, { status: 201 });
  })!;

  // When: expiry, disconnect or notification disable withdraws it during encryption.
  const pending = port.send(subscription(), INTENT, 60, () => current);
  current = false;

  // Then: the provider never receives a stale wake-up intent.
  expect(await pending).toEqual({ outcome: "failed", failure: "fenced" });
  expect(calls).toBe(0);
});

test("timeout returns fixed failure and suppresses late network delivery", async () => {
  // Given: the transport has a finite deadline independent of encryption or fetch completion.
  let timeout!: () => void;
  const timer = spyOn(globalThis, "setTimeout").mockImplementationOnce(((callback: () => void) => {
    timeout = callback as () => void;
    return 0 as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout);
  let calls = 0;
  const port = createPushPort(env, async () => {
    calls++;
    return new Response();
  })!;

  // When: the deadline arrives while encryption is pending.
  const pending = port.send(subscription(), INTENT, 60);
  timer.mockRestore();
  timeout();

  // Then: the caller gets no private diagnostics and no late request is started.
  expect(await pending).toEqual({ outcome: "failed", failure: "timeout" });
  expect(calls).toBe(0);
});

test("the default fetch transport returns metadata even when response cancellation fails", async () => {
  // Given: the default sender is configured without a custom transport.
  const body = new ReadableStream({
    cancel() {
      throw new Error("private provider stream failure");
    },
  });
  const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
    new Response(body, { status: 201 }),
  );
  const port = createPushPort({
    WEB_PUSH_PUBLIC_KEY: env.WEB_PUSH_PUBLIC_KEY,
    WEB_PUSH_PRIVATE_KEY: env.WEB_PUSH_PRIVATE_KEY,
  })!;

  try {
    // When: the provider accepts the push but closing its unread body fails.
    const outcome = await port.send(subscription(), INTENT, 60);

    // Then: stream diagnostics are suppressed and only acceptance is returned.
    expect(outcome).toEqual({ outcome: "accepted", status: 201 });
    expect(transport).toHaveBeenCalledTimes(1);
  } finally {
    transport.mockRestore();
  }
});

test("timeout aborts a pending provider request without waiting for its response", async () => {
  // Given: a provider does not finish responding to an otherwise valid push.
  let timeout!: () => void;
  let signal: AbortSignal | undefined;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const timer = spyOn(globalThis, "setTimeout").mockImplementationOnce(((callback: () => void) => {
    timeout = callback;
    return 0 as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout);
  const port = createPushPort(env, async (_endpoint, init) => {
    signal = init.signal as AbortSignal;
    entered();
    return new Promise<Response>(() => {});
  })!;
  const pending = port.send(subscription(), INTENT, 60);
  timer.mockRestore();

  // When: the bounded deadline expires while the provider request is pending.
  await started;
  timeout();

  // Then: delivery is aborted and returns fixed failure promptly.
  expect(await pending).toEqual({ outcome: "failed", failure: "timeout" });
  expect(signal!.aborted).toBe(true);
});

test("informational automatic-request push encrypts only its factual metadata flag", async () => {
  // Given: a real RFC 8291 subscriber and the existing synthetic VAPID test configuration.
  let sent: RequestInit | undefined;
  const port = createPushPort(env, async (_endpoint, init) => {
    sent = init;
    return new Response(null, { status: 201 });
  })!;
  // When: an automatic request sends its read-only activity notice.
  expect(await port.send(subscription(), INTENT, 120, () => true, { informational: true })).toEqual(
    { outcome: "accepted", status: 201 },
  );
  // Then: only intent/version/informational metadata is encrypted, with no login outcome claim.
  expect(await decrypt(new Uint8Array(sent!.body as Uint8Array))).toEqual({
    v: 1,
    intent: INTENT,
    informational: true,
  });
});

test("an unset VAPID subject names the deployment's own public origin when it is a public host", async () => {
  // Given: self-hosted push settings without a contact subject, on a public and a loopback origin
  const { WEB_PUSH_SUBJECT: _unset, ...withoutSubject } = env;
  const subjects: string[] = [];
  const capture = (publicOrigin: string) =>
    createPushPort({ ...withoutSubject, PUBLIC_ORIGIN: publicOrigin }, async (_endpoint, init) => {
      const authorization = new Headers(init.headers).get("authorization")!;
      const claims = /^vapid t=[^.]+\.([^.]+)\./.exec(authorization)![1]!;
      subjects.push(JSON.parse(new TextDecoder().decode(decode(claims))).sub);
      return new Response(null, { status: 201 });
    })!;

  // When: each deployment sends one wake-up intent
  await capture("https://vault.example.com").send(subscription(), INTENT, 60);
  await capture("http://127.0.0.1:8787").send(subscription(), INTENT, 60);

  // Then: the public deployment names itself, and loopback development keeps the project contact
  expect(subjects).toEqual(["https://vault.example.com/", "https://gbb.salir.one/"]);
});
