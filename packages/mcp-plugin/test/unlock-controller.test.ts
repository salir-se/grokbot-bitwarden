import { describe, expect, spyOn, test } from "bun:test";

import {
  type BitwardenKdfConfig,
  createRecipientKey,
  openRecipient,
  stretchMasterKey,
  wipeBytes,
} from "@salir/gbb-common/browser";

import {
  createUnlockController,
  maskEmail,
  type UnlockController,
  type UnlockStatus,
} from "../pairing-app/unlock/controller.ts";

/**
 * The page's Bitwarden unlock state machine, decided without a browser: every state,
 * every classified failure, the lock wiping, and the rule that no secret ever reaches
 * a message or a status. The relay and the key derivation are fakes; the key wrapping
 * uses the real primitives so the unlock step is exercised for real.
 */

const PASSWORD = "master-password-test-9f27";
const EMAIL = "joseph@example.com";

interface RecordedRequest {
  readonly path: string;
  readonly region: string | null;
  readonly body: string | null;
}

/** A scripted relay answer: status plus JSON body, or a raw Response. */
type ScriptedReply = { status: number; body: unknown } | Response;

/** A fake relay that answers the three allow-listed paths from a scripted queue. */
function fakeRelay(
  handlers: Array<(request: RecordedRequest) => ScriptedReply>,
  sync?: () => ScriptedReply,
): {
  fetch: typeof fetch;
  requests: RecordedRequest[];
} {
  const requests: RecordedRequest[] = [];
  const relayFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const request: RecordedRequest = {
      path: url,
      region: headers.get("x-vault-region"),
      body: typeof init?.body === "string" ? init.body : null,
    };
    requests.push(request);
    const handler = url === "/vault/api/sync" && sync ? sync : handlers.shift();
    if (!handler) throw new Error("NO_SCRIPTED_HANDLER");
    const scripted = handler(request);
    if (scripted instanceof Response) return scripted;
    return new Response(JSON.stringify(scripted.body), {
      status: scripted.status,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return { fetch: relayFetch, requests };
}

/** A fake derivation that returns a fixed 32-byte key. */
function fakeDerivation(keyByte = 0x11) {
  return async (
    password: Uint8Array,
    salt: string,
    config: BitwardenKdfConfig,
  ): Promise<Uint8Array> => {
    void password;
    void salt;
    void config;
    return new Uint8Array(32).fill(keyByte);
  };
}

const PBKDF2_REPLY = { status: 200, body: { kdf: 0, kdfIterations: 600_000 } };

/** Builds a token-response body whose wrapped keys the real primitives can unwrap. */
async function tokenResponseFor(masterKey: Uint8Array): Promise<Record<string, unknown>> {
  const userKey = new Uint8Array(64).fill(0x42);
  const stretched = await stretchMasterKey(masterKey);
  const wrappedKey = await encryptWithType2(stretched, userKey);
  wipeBytes(stretched);
  return {
    access_token: "fake-access-token",
    refresh_token: "fake-refresh-token",
    Key: wrappedKey,
  };
}

/** Independent type-2 encryption for the fake token response and fake vault items. */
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

/** One personal login cipher encrypted with the same user key the token response wraps. */
async function loginCipher(name: string, uri: string): Promise<Record<string, unknown>> {
  const key64 = new Uint8Array(64).fill(0x42);
  return {
    id: `cipher-${name.toLowerCase()}`,
    organizationId: null,
    key: null,
    name: await encryptWithType2(key64, new TextEncoder().encode(name)),
    login: {
      username: null,
      password: await encryptWithType2(key64, new TextEncoder().encode("site-password-value")),
      totp: null,
      uris: [{ uri: await encryptWithType2(key64, new TextEncoder().encode(uri)), match: null }],
    },
    notes: null,
  };
}

/** An organization item must never appear in findLogins results. */
async function organizationCipher(name: string, uri: string): Promise<Record<string, unknown>> {
  const cipher = await loginCipher(name, uri);
  return { ...cipher, organizationId: "org-1" };
}

interface Harness {
  readonly controller: UnlockController;
  readonly relay: ReturnType<typeof fakeRelay>;
}

/** Wires the controller with a fake relay that walks prelogin, token and sync. */
async function harness(options?: {
  tokenReply?: ScriptedReply;
  syncReply?: ScriptedReply;
}): Promise<Harness> {
  const tokenBody = await tokenResponseFor(new Uint8Array(32).fill(0x11));
  const relay = fakeRelay(
    [() => PBKDF2_REPLY, () => options?.tokenReply ?? { status: 200, body: tokenBody }],
    () => options?.syncReply ?? { status: 200, body: { ciphers: [] } },
  );
  const controller = createUnlockController({
    relayFetch: relay.fetch,
    deriveMasterKey: fakeDerivation(0x11),
  });
  return { controller, relay };
}

async function unlocked(controller: UnlockController): Promise<void> {
  const status = await controller.start({ region: "us", email: EMAIL, password: PASSWORD });
  expect(status.phase).toBe("unlocked");
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe("unlock cancellation", () => {
  for (const stage of [
    "prelogin",
    "derivation",
    "token",
    "sync",
    "second_factor",
    "new_device",
  ] as const) {
    test(`locking during ${stage} cannot restore the vault`, async () => {
      // Given: an unlock whose external work has not completed yet.
      const entered = deferred<void>();
      const resume = deferred<void>();
      const token = await tokenResponseFor(new Uint8Array(32).fill(0x11));
      const cipher = await loginCipher("Example", "https://example.com");
      const calls: string[] = [];
      let tokenCalls = 0;
      let derived: Uint8Array | undefined;
      let heldPassword: Uint8Array | undefined;
      const pause = async () => {
        entered.resolve();
        await resume.promise;
      };
      const controller = createUnlockController({
        deriveMasterKey: async (password) => {
          heldPassword = password;
          if (stage === "derivation") await pause();
          derived = new Uint8Array(32).fill(0x11);
          return derived;
        },
        relayFetch: async (input) => {
          const path = String(input);
          calls.push(path);
          if (path.endsWith("password")) {
            if (stage === "prelogin") await pause();
            return Response.json(PBKDF2_REPLY.body);
          }
          if (path.endsWith("token")) {
            tokenCalls += 1;
            if (tokenCalls === 1 && stage === "second_factor") {
              return Response.json({ TwoFactorProviders2: { 0: {} } }, { status: 400 });
            }
            if (tokenCalls === 1 && stage === "new_device") {
              return Response.json(
                { ErrorModel: { Message: "new device verification required" } },
                { status: 400 },
              );
            }
            if (stage === "token" || stage === "second_factor" || stage === "new_device")
              await pause();
            return Response.json(token);
          }
          if (stage === "sync") await pause();
          return Response.json({ ciphers: [cipher] });
        },
      });
      let result = controller.start({ region: "us", email: EMAIL, password: PASSWORD });
      if (stage === "second_factor" || stage === "new_device") {
        await result;
        result =
          stage === "second_factor"
            ? controller.submitSecondFactor("123456")
            : controller.submitNewDeviceCode("123456");
      }
      await entered.promise;

      // When: the owner locks before the outstanding answer arrives.
      controller.lock();
      expect(heldPassword === undefined || heldPassword.every((byte) => byte === 0)).toBe(true);
      const callsAtLock = calls.length;
      resume.resolve();
      await result;

      // Then: no late answer restores access or starts another vault operation.
      expect(controller.status.phase).toBe("locked");
      expect(await controller.findLogins("https://example.com")).toEqual([]);
      expect(calls.length).toBe(callsAtLock);
      expect(derived === undefined || derived.every((byte) => byte === 0)).toBe(true);
    });
  }

  test("a late error cannot overwrite a lock or a newer unlock", async () => {
    // Given: an old prelogin is still waiting while the owner starts a new session.
    const entered = deferred<void>();
    const old = deferred<Response>();
    const token = await tokenResponseFor(new Uint8Array(32).fill(0x11));
    let first = true;
    const controller = createUnlockController({
      deriveMasterKey: fakeDerivation(),
      relayFetch: async (input) => {
        if (first) {
          first = false;
          entered.resolve();
          return old.promise;
        }
        if (String(input).endsWith("password")) return Response.json(PBKDF2_REPLY.body);
        if (String(input).endsWith("token")) return Response.json(token);
        return Response.json({ ciphers: [] });
      },
    });
    const stale = controller.start({ region: "us", email: EMAIL, password: PASSWORD });
    await entered.promise;
    controller.lock();
    await unlocked(controller);

    // When: the cancelled operation fails after the replacement has unlocked.
    old.reject(new Error("synthetic transport failure"));
    await stale;

    // Then: the replacement keeps its own state and keys.
    expect(controller.status.phase).toBe("unlocked");
  });

  for (const phase of ["signing_in", "unlocking", "unlocked"] as const) {
    test(`locking from a ${phase} observer wins over the reported state`, async () => {
      // Given: the owner's observer immediately locks when it sees this transition.
      const h = await harness();
      h.controller.subscribe((status) => {
        if (status.phase === phase) h.controller.lock();
      });
      const laterObserver: UnlockStatus[] = [];
      h.controller.subscribe((status) => laterObserver.push(status));

      // When: the owner starts an unlock.
      const result = await h.controller.start({ region: "us", email: EMAIL, password: PASSWORD });

      // Then: neither the return value nor later listeners can revive the stale transition.
      expect(result.phase).toBe("locked");
      expect(h.controller.status.phase).toBe("locked");
      expect(laterObserver.at(-1)?.phase).toBe("locked");
    });
  }
});

describe("selected item delivery", () => {
  test("a website added on another device appears without unlocking again", async () => {
    // Given: the login initially matches only SaaSHub.
    const website = "https://accounts.google.com";
    const item = await loginCipher("Personal", "https://www.saashub.com");
    const h = await harness({ syncReply: { status: 200, body: { ciphers: [item] } } });
    await unlocked(h.controller);
    expect(await h.controller.findLogins(website)).toHaveLength(0);

    // When: another client adds Google to the same login and the owner repeats the lookup.
    const login = item.login as { uris: unknown[] };
    const google = await loginCipher("Personal", website);
    login.uris.push(...(google.login as typeof login).uris);
    const matches = await h.controller.findLogins(website);

    // Then: the existing session finds that login without signing in again.
    expect(matches.length === 1 && matches[0]?.id === item.id).toBe(true);
    expect(h.relay.requests.slice(3).map((request) => request.path)).toEqual([
      "/vault/api/sync",
      "/vault/api/sync",
    ]);
  });

  test("removing a website or trashing the login stops an already selected fill", async () => {
    // Given: an owner selected a matching login before editing it elsewhere.
    const website = "https://accounts.google.com";
    const item = await loginCipher("Personal", website);
    const ciphers = [item];
    const h = await harness({ syncReply: { status: 200, body: { ciphers } } });
    await unlocked(h.controller);
    expect(await h.controller.findLogins(website)).toHaveLength(1);
    const input = {
      website,
      itemId: String(item.id),
      recipientPublicKey: (await createRecipientKey()).publicKey,
      binding: new Uint8Array([1]),
      fields: ["password"] as const,
    };

    // When: the website is removed after selection.
    ciphers[0] = await loginCipher("Personal", "https://www.saashub.com");

    // Then: release fails even without another lookup.
    await expect(h.controller.sealLoginForReceiver(input)).rejects.toThrow("RELEASE_REFUSED");

    // And: a trashed login still present in sync cannot be offered or released.
    ciphers[0] = { ...item, deletedDate: "2026-01-01T00:00:00Z" };
    expect(await h.controller.findLogins(website)).toHaveLength(0);
    await expect(h.controller.sealLoginForReceiver(input)).rejects.toThrow("RELEASE_REFUSED");
  });

  test("failed sync cannot masquerade as an empty vault or allow stale delivery", async () => {
    // Given: a previously available login in an unlocked vault.
    const website = "https://accounts.google.com";
    const item = await loginCipher("Personal", website);
    const options = { syncReply: { status: 200, body: { ciphers: [item] } } as ScriptedReply };
    const h = await harness(options);
    await unlocked(h.controller);

    // When: the service returns an invalid vault, then refuses a refresh.
    options.syncReply = { status: 200, body: {} };
    const lookup = h.controller.findLogins(website);

    // Then: the caller learns the vault is unavailable and cannot use the old item.
    await expect(lookup).rejects.toThrow("VAULT_UNREACHABLE");
    options.syncReply = { status: 401, body: {} };
    await expect(
      h.controller.sealLoginForReceiver({
        website,
        itemId: String(item.id),
        recipientPublicKey: (await createRecipientKey()).publicKey,
        binding: new Uint8Array([1]),
        fields: ["password"],
      }),
    ).rejects.toThrow("RELEASE_REFUSED");
  });

  test("bare hostname lookup remains compatible without authorizing a bare destination", async () => {
    // Given: a personal login saved for the website used by the real Argon2id outcome fixture.
    const item = await loginCipher("Bare-host lookup", "https://argon2.example.invalid/sign-in");
    const h = await harness({ syncReply: { status: 200, body: { ciphers: [item] } } });
    await unlocked(h.controller);
    const recipient = await createRecipientKey();
    try {
      // When: a local lookup supplies a hostname instead of a complete HTTPS URL.
      const matches = await h.controller.findLogins("argon2.example.invalid");

      // Then: lookup finds the same item while selected delivery still requires a canonical HTTPS origin.
      expect(matches.length === 1 && matches[0]?.id === item.id).toBe(true);
      expect((await h.controller.findLogins("ARGON2.Example.Invalid")).length).toBe(1);
      const input = {
        website: "argon2.example.invalid",
        itemId: String(item.id),
        recipientPublicKey: recipient.publicKey,
        binding: new Uint8Array([5]),
        fields: ["password"] as const,
      };
      await expect(h.controller.sealLoginForReceiver(input)).rejects.toThrow("RELEASE_REFUSED");

      // And: malformed hosts, bare paths, insecure URLs, userinfo, local addresses and ports cannot enter this compatibility path.
      for (const website of [
        "argon2.example.invalid/sign-in",
        "argon2.example.invalid?next=1",
        "argon2.example.invalid#login",
        "owner@argon2.example.invalid",
        "//argon2.example.invalid",
        "argon2.example.invalid:8443",
        " argon2.example.invalid",
        "argon2.example.invalid\n",
        "argon2.example.invalid.",
        "http://argon2.example.invalid",
        "https:argon2.example.invalid",
        "argon2.example.invalid\\login",
        "127.0.0.1",
        "2130706433",
        "[::1]",
        "localhost",
        "bad..argon2.example.invalid",
      ])
        expect(await h.controller.findLogins(website)).toEqual([]);
    } finally {
      h.controller.lock();
    }
  });

  test("a Never URI does not erase another explicit Base domain URI on the same item", async () => {
    // Given: one item with a forbidden URI and a separate permitted sibling-domain URI.
    const item = await loginCipher("Multiple URIs", "https://login.docker.com");
    const login = item.login as { uris: Array<{ uri: string; match: number | null }> };
    login.uris[0]!.match = 5;
    login.uris.push({
      uri: await encryptWithType2(
        new Uint8Array(64).fill(0x42),
        new TextEncoder().encode("https://hub.docker.com/login"),
      ),
      match: 0,
    });
    const h = await harness({ syncReply: { status: 200, body: { ciphers: [item] } } });
    await unlocked(h.controller);
    const recipient = await createRecipientKey();
    try {
      // When: discovery and release evaluate the rules independently.
      const matches = await h.controller.findLogins("https://login.docker.com");
      const sealed = await h.controller.sealLoginForReceiver({
        website: "https://login.docker.com",
        itemId: String(item.id),
        recipientPublicKey: recipient.publicKey,
        binding: new Uint8Array([2]),
        fields: ["password"],
      });
      const opened = await openRecipient(recipient, sealed, new Uint8Array([2]));
      try {
        // Then: the matching URI authorizes only this item's selected fields, despite another Never URI.
        expect(matches.length === 1 && matches[0]?.id === item.id).toBe(true);
        expect(
          opened.expose(
            (bytes) =>
              JSON.parse(new TextDecoder().decode(bytes)).password === "site-password-value",
          ),
        ).toBe(true);
      } finally {
        opened.zeroize();
      }
    } finally {
      h.controller.lock();
    }
  });

  test("a host-only login cannot release an Apple username into another host", async () => {
    // Given: the owner has a host-restricted login and a base-domain login.
    const website = "https://account.apple.com";
    const restricted = await loginCipher("Host", website);
    const shared = await loginCipher("Base", website);
    (restricted.login as { uris: { match: number }[] }).uris[0]!.match = 1;
    for (const entry of [restricted, shared])
      (entry.login as Record<string, unknown>).username = await encryptWithType2(
        new Uint8Array(64).fill(0x42),
        new TextEncoder().encode(crypto.randomUUID()),
      );
    const h = await harness({
      syncReply: { status: 200, body: { ciphers: [restricted, shared] } },
    });
    await unlocked(h.controller);
    const recipient = await createRecipientKey();
    try {
      // When: the top-level site and the actual sign-in frame both require a saved URI match.
      const request = {
        website,
        frameOrigin: "https://idmsa.apple.com",
        recipientPublicKey: recipient.publicKey,
        binding: new Uint8Array([9, 3]),
        fields: ["username"] as const,
      };
      // Then: the host-only rule cannot be silently extended to the child.
      await expect(
        h.controller.sealLoginForReceiver({ ...request, itemId: String(restricted.id) }),
      ).rejects.toThrow("RELEASE_REFUSED");
      await expect(
        h.controller.sealLoginForReceiver({ ...request, itemId: String(shared.id) }),
      ).resolves.toBeDefined();
    } finally {
      h.controller.lock();
    }
  });

  test("discovers and seals a sibling-domain login under its saved URI policy", async () => {
    // Given: two personal Docker entries, one without any website, and one with a saved sibling URI.
    const absent = await loginCipher("hub.docker.com", "https://hub.docker.com");
    (absent.login as Record<string, unknown>).uris = [];
    (absent.login as Record<string, unknown>).totp = await encryptWithType2(
      new Uint8Array(64).fill(0x42),
      new TextEncoder().encode("JBSWY3DPEHPK3PXP"),
    );
    const saved = await loginCipher("Docker", "https://hub.docker.com/account/signup-with-github");
    (saved.login as Record<string, unknown>).username = await encryptWithType2(
      new Uint8Array(64).fill(0x42),
      new TextEncoder().encode("synthetic-docker-user"),
    );
    const h = await harness({ syncReply: { status: 200, body: { ciphers: [absent, saved] } } });
    await unlocked(h.controller);
    const recipient = await createRecipientKey();
    const binding = new Uint8Array([9, 3]);

    // When: the actual HTTPS login origin requests username and password from the selected matching item.
    const matches = await h.controller.findLogins("https://login.docker.com", {
      fields: ["username", "password"],
    });
    const sealed = await h.controller.sealLoginForReceiver({
      website: "https://login.docker.com",
      itemId: String(saved.id),
      recipientPublicKey: recipient.publicKey,
      binding,
      fields: ["username", "password"],
    });
    const opened = await openRecipient(recipient, sealed, binding);
    try {
      const fields = opened.expose((bytes) => JSON.parse(new TextDecoder().decode(bytes)));

      // Then: discovery and release agree, only the receiver opens the selected credentials, and absent TOTP is not borrowed.
      expect(matches.length === 1 && matches[0]?.id === saved.id).toBe(true);
      expect(
        fields.username === "synthetic-docker-user" && fields.password === "site-password-value",
      ).toBe(true);
      expect(Object.keys(fields).sort()).toEqual(["password", "username"]);
      expect(
        await h.controller.findLogins("https://login.docker.com", {
          exactOrigin: true,
          fields: ["password"],
        }),
      ).toEqual([]);
      expect(
        await h.controller.findLogins("https://login.docker.com", { fields: ["totp"] }),
      ).toEqual([]);
      for (const itemId of [String(absent.id), String(saved.id)])
        await expect(
          h.controller.sealLoginForReceiver({
            website: "https://login.docker.com",
            itemId,
            recipientPublicKey: recipient.publicKey,
            binding,
            fields: ["totp"],
          }),
        ).rejects.toThrow("RELEASE_REFUSED");
    } finally {
      opened.zeroize();
      h.controller.lock();
    }
  });

  test("discovery and sealing both honor Never, Host, path-dependent and malformed URI policies", async () => {
    // Given: saved rules which must not qualify even when the requested origin itself matches.
    const modes: unknown[] = [1, 2, 3, 4, 5, "0", [0], {}, -1, 6];
    const items = await Promise.all(
      modes.map(async (match, index) => {
        const item = await loginCipher(
          `Restricted${index}`,
          match === 1 ? "https://docker.com:8443/path" : "https://docker.com",
        );
        const login = item.login as { uris: Array<{ match: unknown }> };
        login.uris[0]!.match = match;
        return item;
      }),
    );
    const h = await harness({ syncReply: { status: 200, body: { ciphers: items } } });
    await unlocked(h.controller);
    const recipient = await createRecipientKey();
    try {
      // When: both discovery and selected-item release inspect those rules independently.
      // Then: an exact origin shortcut never bypasses the saved restriction.
      expect(await h.controller.findLogins("https://docker.com")).toEqual([]);
      expect(await h.controller.findLogins("https://docker.com", { exactOrigin: true })).toEqual(
        [],
      );
      for (const item of items)
        await expect(
          h.controller.sealLoginForReceiver({
            website: "https://docker.com",
            itemId: String(item.id),
            recipientPublicKey: recipient.publicKey,
            binding: new Uint8Array([1]),
            fields: ["password"],
          }),
        ).rejects.toThrow("RELEASE_REFUSED");

      // And: a matching Host port qualifies under both discovery and the release recheck.
      expect((await h.controller.findLogins("https://docker.com:8443")).length).toBe(1);
      const sealed = await h.controller.sealLoginForReceiver({
        website: "https://docker.com:8443",
        itemId: String(items[0]!.id),
        recipientPublicKey: recipient.publicKey,
        binding: new Uint8Array([1]),
        fields: ["password"],
      });
      const opened = await openRecipient(recipient, sealed, new Uint8Array([1]));
      expect(
        opened.expose(
          (bytes) => JSON.parse(new TextDecoder().decode(bytes)).password === "site-password-value",
        ),
      ).toBe(true);
      opened.zeroize();
    } finally {
      h.controller.lock();
    }
  });

  test("seals only requested fields to the enrolled recipient and exact binding", async () => {
    // Given: the owner's unlocked personal item and a recipient whose private key stays separate.
    const item = await loginCipher("Example", "https://example.com/login");
    const login = item.login as Record<string, unknown>;
    login.username = await encryptWithType2(
      new Uint8Array(64).fill(0x42),
      new TextEncoder().encode("synthetic-user"),
    );
    login.totp = await encryptWithType2(
      new Uint8Array(64).fill(0x42),
      new TextEncoder().encode("JBSWY3DPEHPK3PXP"),
    );
    const h = await harness({ syncReply: { status: 200, body: { ciphers: [item] } } });
    await unlocked(h.controller);
    const recipient = await createRecipientKey();
    const binding = new TextEncoder().encode("synthetic-exact-request-binding");

    // When: the approved source releases the three requested field roles.
    const sealed = await h.controller.sealLoginForReceiver({
      website: "https://example.com",
      itemId: String(item.id),
      recipientPublicKey: recipient.publicKey,
      binding,
      fields: ["username", "password", "totp"],
    });
    const opened = await openRecipient(recipient, sealed, binding);
    const fields = opened.expose((bytes) => JSON.parse(new TextDecoder().decode(bytes)));
    opened.zeroize();

    // Then: only the selected fields decrypt, and wrong bindings and recipients cannot open it.
    expect(Object.keys(sealed).sort()).toEqual(["ciphertext", "enc"]);
    expect(Object.keys(fields).sort()).toEqual(["password", "totp", "username"]);
    expect(fields.username === "synthetic-user").toBe(true);
    expect(fields.password === "site-password-value").toBe(true);
    expect(fields.totp === "JBSWY3DPEHPK3PXP").toBe(true);
    expect(JSON.stringify(sealed).includes("site-password-value")).toBe(false);
    expect(
      await openRecipient(recipient, sealed, new Uint8Array([0])).then(
        () => false,
        () => true,
      ),
    ).toBe(true);
    expect(
      await openRecipient(await createRecipientKey(), sealed, binding).then(
        () => false,
        () => true,
      ),
    ).toBe(true);

    // And: a password-only release does not carry the username or TOTP seed.
    const passwordOnly = await h.controller.sealLoginForReceiver({
      website: "https://example.com",
      itemId: String(item.id),
      recipientPublicKey: recipient.publicKey,
      binding,
      fields: ["password"],
    });
    const selected = await openRecipient(recipient, passwordOnly, binding);
    expect(
      selected.expose((bytes) => Object.keys(JSON.parse(new TextDecoder().decode(bytes)))),
    ).toEqual(["password"]);
    selected.zeroize();
  });

  test("refuses unavailable, foreign-origin, invalid-field and locked item releases", async () => {
    // Given: a vault item for one domain, without a TOTP seed.
    const item = await loginCipher("Example", "https://example.com/login");
    const h = await harness({ syncReply: { status: 200, body: { ciphers: [item] } } });
    await unlocked(h.controller);
    const recipient = await createRecipientKey();
    const input = {
      website: "https://example.com",
      itemId: String(item.id),
      recipientPublicKey: recipient.publicKey,
      binding: new Uint8Array([1]),
      fields: ["password"] as readonly ("username" | "password" | "totp")[],
    };

    // When: a request selects another origin, absent item or field, or malformed roles.
    for (const change of [
      { website: "https://login.other.com" },
      { website: "http://example.com" },
      { itemId: "missing" },
      { fields: ["totp"] },
      { fields: [] },
      { fields: ["password", "password"] },
      { fields: ["notes"] },
      { binding: new Uint8Array(0) },
    ]) {
      const error = await h.controller
        .sealLoginForReceiver({ ...input, ...change } as typeof input)
        .then(
          () => null,
          (caught) => caught,
        );

      // Then: the refusal is fixed and never includes item or credential content.
      expect(error?.message).toBe("RELEASE_REFUSED");
    }
    h.controller.lock();
    await expect(h.controller.sealLoginForReceiver(input)).rejects.toThrow("RELEASE_REFUSED");
  });

  test("locking during selected-item decryption prevents release", async () => {
    // Given: an unlocked item whose decryption is asynchronous.
    const item = await loginCipher("Example", "https://example.com");
    const h = await harness({ syncReply: { status: 200, body: { ciphers: [item] } } });
    await unlocked(h.controller);
    const recipient = await createRecipientKey();

    // When: the owner locks immediately after the source begins release.
    const release = h.controller.sealLoginForReceiver({
      website: "https://example.com",
      itemId: String(item.id),
      recipientPublicKey: recipient.publicKey,
      binding: new Uint8Array([1]),
      fields: ["password"],
    });
    h.controller.lock();

    // Then: no sealed item can escape the cancelled source generation.
    await expect(release).rejects.toThrow("RELEASE_REFUSED");
  });

  test("locking during encryption prevents the completed envelope from escaping", async () => {
    // Given: an approved release whose recipient encryption is waiting on WebCrypto.
    const item = await loginCipher("Example", "https://example.com");
    const h = await harness({ syncReply: { status: 200, body: { ciphers: [item] } } });
    await unlocked(h.controller);
    const recipient = await createRecipientKey();
    const entered = deferred<void>();
    const resume = deferred<void>();
    const deriveBits = crypto.subtle.deriveBits.bind(crypto.subtle);
    const derivation = spyOn(crypto.subtle, "deriveBits").mockImplementation(
      async (algorithm, key, length) => {
        entered.resolve();
        await resume.promise;
        return deriveBits(algorithm, key, length);
      },
    );
    try {
      const release = h.controller.sealLoginForReceiver({
        website: "https://example.com",
        itemId: String(item.id),
        recipientPublicKey: recipient.publicKey,
        binding: new Uint8Array([1]),
        fields: ["password"],
      });
      await entered.promise;

      // When: the owner locks while the encryption is still in flight.
      h.controller.lock();
      resume.resolve();

      // Then: the late ciphertext is refused instead of being delivered.
      await expect(release).rejects.toThrow("RELEASE_REFUSED");
    } finally {
      derivation.mockRestore();
    }
  });

  test("asynchronous release keeps the originally selected recipient and fields", async () => {
    // Given: the owner's request is held while its chosen item decrypts.
    const item = await loginCipher("Example", "https://example.com");
    const login = item.login as Record<string, unknown>;
    login.username = await encryptWithType2(
      new Uint8Array(64).fill(0x42),
      new TextEncoder().encode("synthetic-user"),
    );
    const h = await harness({ syncReply: { status: 200, body: { ciphers: [item] } } });
    await unlocked(h.controller);
    const recipient = await createRecipientKey();
    const other = await createRecipientKey();
    const binding = new Uint8Array([1]);
    const input = {
      website: "https://example.com",
      itemId: String(item.id),
      recipientPublicKey: recipient.publicKey,
      binding: binding.slice(),
      fields: ["password"] as Array<"username" | "password" | "totp">,
    };

    // When: another caller mutates the shared argument object after the operation starts.
    const release = h.controller.sealLoginForReceiver(input);
    input.recipientPublicKey = other.publicKey;
    input.fields[0] = "username";
    input.binding[0] = 2;
    const sealed = await release;
    const opened = await openRecipient(recipient, sealed, binding);

    // Then: the envelope still belongs to the original approved selection.
    expect(
      opened.expose((bytes) => Object.keys(JSON.parse(new TextDecoder().decode(bytes)))),
    ).toEqual(["password"]);
    opened.zeroize();
  });
});

describe("the page unlock controller", () => {
  test("walks idle, signing in, unlocking, to unlocked with a masked account", async () => {
    // Given: a controller wired to a fake relay and a fake derivation
    const h = await harness();

    // When: the owner starts with a valid region, e-mail and master password
    const seen: UnlockStatus[] = [];
    h.controller.subscribe((status) => seen.push(status));
    const status = await h.controller.start({ region: "eu", email: EMAIL, password: PASSWORD });

    // Then: the account is unlocked, shown masked, and every state passed through
    expect(status.phase).toBe("unlocked");
    expect(status.account).toBe("jo***ph@example.com");
    expect(status.errorCode).toBeNull();
    const phases = new Set(seen.map((entry) => entry.phase));
    for (const phase of ["signing_in", "unlocking", "unlocked"] as const) {
      expect(phases.has(phase)).toBe(true);
    }
    // And: the relay saw the region header on the prelogin, the token and the sync call
    expect(h.relay.requests.map((request) => request.region)).toEqual(["eu", "eu", "eu"]);
  });

  test("refuses to start with a bad region, e-mail or empty password", async () => {
    // Given: a controller whose relay would answer anything
    const h = await harness();

    // When: starts with an unknown region, a broken e-mail, or an empty password
    const bad: ReadonlyArray<{
      region: "us" | "eu";
      email: string;
      password: string;
    }> = [
      { region: "apac" as unknown as "us", email: EMAIL, password: PASSWORD },
      { region: "us", email: "not-an-email", password: PASSWORD },
      { region: "us", email: EMAIL, password: "" },
    ];

    // Then: each attempt stays idle with the fixed input message and calls nothing
    for (const input of bad) {
      const status = await h.controller.start(input);
      expect(status.phase).toBe("idle");
      expect(status.errorCode).toBe("UNLOCK_INPUT_INVALID");
    }
    expect(h.relay.requests).toHaveLength(0);
  });

  test("continues a second-factor challenge only for the authenticator and e-mail providers", async () => {
    // Given: the token endpoint answers with an authenticator challenge
    const tokenBody = await tokenResponseFor(new Uint8Array(32).fill(0x11));
    const relay = fakeRelay([
      () => PBKDF2_REPLY,
      () => ({ status: 400, body: { TwoFactorProviders2: { 0: {} } } }),
      (request) => {
        // The resubmission carries the code and the provider id
        expect(request.body).toContain("twoFactorToken=1");
        expect(request.body).toContain("twoFactorProvider=0");
        return { status: 200, body: tokenBody };
      },
      () => ({ status: 200, body: { ciphers: [] } }),
    ]);
    const controller = createUnlockController({
      relayFetch: relay.fetch,
      deriveMasterKey: fakeDerivation(0x11),
    });

    // When: the owner signs in and then submits the authenticator code
    const asked = await controller.start({ region: "us", email: EMAIL, password: PASSWORD });

    // Then: the page asks for the authenticator code
    expect(asked.phase).toBe("second_factor");
    expect(asked.secondFactor).toBe("authenticator");

    // And: after the code, the vault unlocks
    const done = await controller.submitSecondFactor("123456");
    expect(done.phase).toBe("unlocked");
  });

  test("switches to the new-device flow when Bitwarden does not know this browser", async () => {
    // Given: the token endpoint demands new-device verification first
    const tokenBody = await tokenResponseFor(new Uint8Array(32).fill(0x11));
    const relay = fakeRelay([
      () => PBKDF2_REPLY,
      () => ({
        status: 400,
        body: { ErrorModel: { Message: "new device verification required" } },
      }),
      (request) => {
        expect(request.body).toContain("newDeviceOtp=");
        return { status: 200, body: tokenBody };
      },
      () => ({ status: 200, body: { ciphers: [] } }),
    ]);
    const controller = createUnlockController({
      relayFetch: relay.fetch,
      deriveMasterKey: fakeDerivation(0x11),
    });

    // When: the owner signs in and submits the e-mailed device code
    const asked = await controller.start({ region: "us", email: EMAIL, password: PASSWORD });

    // Then: the page asks for the new-device code and unlocks after it
    expect(asked.phase).toBe("new_device");
    expect(asked.secondFactor).toBeNull();
    const done = await controller.submitNewDeviceCode("654321");
    expect(done.phase).toBe("unlocked");
  });

  test("stops with a fixed message for SSO accounts and unsupported second factors", async () => {
    // Given: an SSO demand instead of a token
    const sso = await harness({
      tokenReply: { status: 400, body: { SsoOrganizationIdentifier: "acme" } },
    });
    const ssoStatus = await sso.controller.start({
      region: "us",
      email: EMAIL,
      password: PASSWORD,
    });

    // Then: the SSO refusal is fixed and carries no account detail
    expect(ssoStatus.phase).toBe("idle");
    expect(ssoStatus.errorCode).toBe("SSO_REQUIRED");

    // When: the challenge offers only a provider this client refuses
    const duo = await harness({
      tokenReply: { status: 400, body: { TwoFactorProviders2: { 7: {} } } },
    });
    const duoStatus = await duo.controller.start({
      region: "us",
      email: EMAIL,
      password: PASSWORD,
    });

    // Then: the unsupported-provider refusal is fixed as well
    expect(duoStatus.phase).toBe("idle");
    expect(duoStatus.errorCode).toBe("SECOND_FACTOR_UNSUPPORTED");
  });

  test("says the credentials are wrong without detail, and calls nothing further", async () => {
    // Given: the token endpoint refuses the credential
    const h = await harness({
      tokenReply: { status: 400, body: { error_description: "invalid_username_or_password" } },
    });

    // When: the owner signs in
    const status = await h.controller.start({ region: "us", email: EMAIL, password: PASSWORD });

    // Then: the page says which pair is wrong, with nothing else
    expect(status.phase).toBe("idle");
    expect(status.errorCode).toBe("INVALID_CREDENTIALS");
    expect(status.account).toBeNull();

    // And: no sync call ever happened
    expect(h.relay.requests).toHaveLength(2);
  });

  test("survives a transport failure and a relay refusal with one fixed message", async () => {
    // Given: a relay whose fetch throws
    const failing = createUnlockController({
      relayFetch: (async () => {
        throw new Error("internal socket detail");
      }) as unknown as typeof fetch,
      deriveMasterKey: fakeDerivation(),
    });

    // When: the owner tries to unlock Bitwarden during the outage.
    const thrown = await failing.start({ region: "us", email: EMAIL, password: PASSWORD });

    // Then: the fixed unreachable message hides the transport detail
    expect(thrown.phase).toBe("idle");
    expect(thrown.errorCode).toBe("VAULT_UNREACHABLE");
    expect(JSON.stringify(thrown)).not.toContain("internal socket detail");

    // And: given a relay that answers 502 with its fixed error shape
    const relay = fakeRelay([
      () =>
        new Response(JSON.stringify({ ok: false, error: { code: "VAULT_UPSTREAM_UNAVAILABLE" } }), {
          status: 502,
        }),
    ]);
    const refused = createUnlockController({
      relayFetch: relay.fetch,
      deriveMasterKey: fakeDerivation(),
    });
    const refusedStatus = await refused.start({ region: "us", email: EMAIL, password: PASSWORD });

    // Then: the same fixed message covers the upstream failure
    expect(refusedStatus.phase).toBe("idle");
    expect(refusedStatus.errorCode).toBe("VAULT_UNREACHABLE");
    expect(refusedStatus.message).toBe(thrown.message);
    expect(refusedStatus.account).toBeNull();
  });

  test("lock wipes the session so no login material is reachable afterwards", async () => {
    // Given: an unlocked controller with one matching login in the vault
    const h = await harness({
      syncReply: {
        status: 200,
        body: { ciphers: [await loginCipher("Example", "https://example.com/login")] },
      },
    });
    await unlocked(h.controller);
    const before = await h.controller.findLogins("https://example.com/profile");
    expect(before).toHaveLength(1);

    // When: the owner locks Bitwarden
    const status = h.controller.lock();

    // Then: nothing is reachable any more, and locking again is harmless
    expect(status.phase).toBe("locked");
    expect(status.account).toBeNull();
    expect(await h.controller.findLogins("https://example.com/profile")).toEqual([]);

    // And: submitting a code afterwards changes nothing and calls nothing
    const calls = h.relay.requests.length;
    const stale = await h.controller.submitSecondFactor("123456");
    expect(stale.phase).toBe("locked");
    expect(h.relay.requests).toHaveLength(calls);
    const again = h.controller.lock();
    expect(again.phase).toBe("locked");
  });

  test("account metadata reports empty encrypted fields as unavailable", async () => {
    // Given: a matching personal login stores empty encrypted values for every field.
    const cipher = await loginCipher("Empty", "https://example.com");
    const empty = await encryptWithType2(new Uint8Array(64).fill(0x42), new Uint8Array());
    Object.assign(cipher.login as Record<string, unknown>, {
      username: empty,
      password: empty,
      totp: empty,
    });
    const h = await harness({ syncReply: { status: 200, body: { ciphers: [cipher] } } });
    await unlocked(h.controller);
    // When: the owner source discovers the account's non-secret field availability.
    const matches = await h.controller.findLogins("https://example.com");
    // Then: no empty string advertises a usable username, password or TOTP seed.
    expect(
      matches.map((item) => ({
        username: item.hasUsername,
        password: item.hasPassword,
        totp: item.hasTotp,
      })),
    ).toEqual([{ username: false, password: false, totp: false }]);
    expect(await h.controller.findLogins("https://example.com", { fields: ["password"] })).toEqual(
      [],
    );
  });

  test("finds logins whose URI matches the website exactly or by registrable domain", async () => {
    // Given: a vault with an exact match, a subdomain match, and unrelated items
    const h = await harness({
      syncReply: {
        status: 200,
        body: {
          ciphers: [
            await loginCipher("Exact", "https://example.com/sign-in"),
            await loginCipher("Subdomain", "https://login.example.com/auth"),
            await loginCipher("Other", "https://other.invalid/"),
            await organizationCipher("Org", "https://example.com/secret"),
          ],
        },
      },
    });
    await unlocked(h.controller);

    // When: the owner's page looks up logins for the site
    const matches = await h.controller.findLogins("https://example.com/profile");

    // Then: the two same-site items are found with presence flags, nothing else
    const names = matches.map((match) => match.name).sort();
    expect(names).toEqual(["Exact", "Subdomain"]);
    expect(
      matches.every((match) => match.hasPassword && !match.hasUsername && !match.hasTotp),
    ).toBe(true);
    expect(matches.every((match) => typeof match.id === "string")).toBe(true);

    // And: actual delivery can narrow eligibility to exact origin and the requested roles.
    const exact = await h.controller.findLogins("https://example.com", {
      exactOrigin: true,
      fields: ["password"],
    });
    expect(exact.length === 1 && exact[0]?.name === "Exact").toBe(true);
    expect(
      await h.controller.findLogins("https://example.com", {
        exactOrigin: true,
        fields: ["username"],
      }),
    ).toEqual([]);

    // And: an unknown site finds nothing, and a locked controller finds nothing
    expect(await h.controller.findLogins("https://unrelated.invalid/")).toEqual([]);
    h.controller.lock();
    expect(await h.controller.findLogins("https://example.com/")).toEqual([]);
  });

  test("keeps duplicate login names distinguishable by username only on the owner's page", async () => {
    // Given: two personal logins have the same item name and different accounts for one site.
    const accounts = ["synthetic-first-account", "synthetic-second-account"];
    const items = await Promise.all(
      accounts.map(async (username, index) => {
        const item = await loginCipher("hub.docker.com", "https://hub.docker.com");
        item.id = `local-account-${index}`;
        (item.login as Record<string, unknown>).username = await encryptWithType2(
          new Uint8Array(64).fill(0x42),
          new TextEncoder().encode(username),
        );
        return item;
      }),
    );
    const h = await harness({ syncReply: { status: 200, body: { ciphers: items } } });
    await unlocked(h.controller);

    try {
      // When: the owner page asks for its local matching account choices.
      const matches = await h.controller.findLogins("https://login.docker.com", {
        fields: ["username"],
      });

      // Then: each local choice retains its account label without adding it to status or requests.
      expect(matches.length).toBe(2);
      expect(
        matches.every(
          (match, index) => match.name === "hub.docker.com" && match.username === accounts[index],
        ),
      ).toBe(true);
      const outward = JSON.stringify({ status: h.controller.status, requests: h.relay.requests });
      expect(accounts.every((username) => !outward.includes(username))).toBe(true);
    } finally {
      h.controller.lock();
    }
  });

  test("never puts a secret into a message, a status, or an error code", async () => {
    // Given: a full walk that fails at the credential check
    const h = await harness({
      tokenReply: { status: 400, body: { error_description: "invalid_username_or_password" } },
    });
    const seen: UnlockStatus[] = [];
    h.controller.subscribe((status) => seen.push(status));

    // When: the owner submits credentials that Bitwarden refuses.
    const result = await h.controller.start({ region: "us", email: EMAIL, password: PASSWORD });

    // Then: the page receives the refusal without the password or the plain e-mail.
    expect(result.errorCode).toBe("INVALID_CREDENTIALS");
    expect(seen.at(-1)).toEqual(result);
    for (const status of seen) {
      const text = JSON.stringify(status);
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain(EMAIL);
    }
  });

  test("stays on the code prompt with a fixed message when a submitted code is wrong", async () => {
    // Given: a second-factor challenge whose resubmission is refused with 400
    const relay = fakeRelay([
      () => PBKDF2_REPLY,
      () => ({ status: 400, body: { TwoFactorProviders2: { 1: {} } } }),
      () => ({ status: 400, body: { ErrorModel: { Message: "Two-factor token invalid" } } }),
    ]);
    const controller = createUnlockController({
      relayFetch: relay.fetch,
      deriveMasterKey: fakeDerivation(0x11),
    });

    // When: the owner signs in and submits a wrong code
    await controller.start({ region: "us", email: EMAIL, password: PASSWORD });
    const status = await controller.submitSecondFactor("000000");

    // Then: the page stays on the prompt with the fixed wrong-code message
    expect(status.phase).toBe("second_factor");
    expect(status.secondFactor).toBe("email");
    expect(status.errorCode).toBeNull();
    expect(status.message).toContain("not accepted");
  });
});

test("account labels reveal bounded nonoverlapping name fragments", () => {
  // Given: account addresses with long, short and single-character names.
  const cases = [
    ["kuro.name.alex@example.com", "ku***ex@example.com"],
    ["joseph@example.com", "jo***ph@example.com"],
    ["john@example.com", "j***n@example.com"],
    ["abc@example.com", "a***c@example.com"],
    ["ab@example.com", "a***@example.com"],
    ["a@example.com", "a***@example.com"],
    ["broken-address", "Bitwarden account"],
  ];
  // When: each address becomes an owner-facing display label.
  // Then: longer names retain both ends without revealing the middle or a whole short name.
  for (const [email, label] of cases) expect(maskEmail(email!)).toBe(label!);
  expect(maskEmail("name@" + "a".repeat(100) + ".com").length).toBeLessThanOrEqual(80);
});

test("only the chosen organization's saved login is offered and can be sealed", async () => {
  // Given: personal vault entries for two tenants at each provider, with the default URI policy.
  for (const provider of ["okta.com", "onelogin.com"]) {
    const site = "https://one." + provider;
    const sibling = "https://two." + provider;
    const one = await loginCipher("One", site + "/login");
    const two = await loginCipher("Two", sibling);
    const h = await harness({ syncReply: { status: 200, body: { ciphers: [one, two] } } });
    await unlocked(h.controller);
    const recipient = await createRecipientKey();
    try {
      // When: a paired browser is on the first organization's sign-in screen.
      const matches = await h.controller.findLogins(site);
      expect(matches.map((item) => item.name)).toEqual(["One"]);
      expect(
        await h.controller.findLogins(
          provider === "okta.com" ? "https://login.okta.com" : "https://app.onelogin.com",
        ),
      ).toHaveLength(0);

      // Then: reusing the choice after a host change cannot release it.
      const input = {
        website: site,
        itemId: String(one.id),
        recipientPublicKey: recipient.publicKey,
        binding: new Uint8Array([9, 3]),
        fields: ["password"] as const,
      };
      await expect(
        h.controller.sealLoginForReceiver({ ...input, website: sibling }),
      ).rejects.toThrow("RELEASE_REFUSED");
      await expect(h.controller.sealLoginForReceiver(input)).resolves.toBeDefined();
    } finally {
      h.controller.lock();
    }
  }
});
