import { describe, expect, test } from "bun:test";

import { parseClientMessage } from "../src/core/protocol.ts";
import worker from "../src/worker.ts";
import { relayFixture } from "./runtime-fixture.ts";

const origin = "https://relay.example.test";
const endpoint = `${origin}/control/presence`;
const cert = "a".repeat(64);
async function controller() {
  const keys = (await crypto.subtle.generateKey("Ed25519", true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const publicKey = Buffer.from(await crypto.subtle.exportKey("raw", keys.publicKey)).toString(
    "base64",
  );
  return {
    keys,
    config: JSON.stringify({
      controllerA: { public_key: publicKey, cert_sha256: cert, users: ["tenantA:owner"] },
    }),
  };
}
function command() {
  return {
    version: 1,
    action: "register",
    controller_id: "controllerA",
    user_id: "tenantA:owner",
    connection_id: "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    receiver: "b".repeat(64),
    peer: "c".repeat(64),
    epoch: "epoch-0123456789abcdef",
    relay_session: "d".repeat(64),
    generation: 1,
    issued_at: Date.now(),
    expires_at: Date.now() + 90_000,
    nonce: crypto.randomUUID(),
    audience: origin,
  };
}
async function signedRequest(keys: CryptoKeyPair, body: unknown, mtls = true, audience = origin) {
  const text = JSON.stringify(body);
  const digest = Buffer.from(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  ).toString("hex");
  const signature = await crypto.subtle.sign(
    "Ed25519",
    keys.privateKey,
    new TextEncoder().encode(`POST\n/control/presence\n${audience}\n${digest}`),
  );
  const request = new Request(`${audience}/control/presence`, {
    method: "POST",
    body: text,
    headers: {
      "content-type": "application/json",
      "x-relay-signature": Buffer.from(signature).toString("base64"),
      "CF-Client-Cert-Sha256": cert,
      "X-Client-Cert-Verified": "SUCCESS",
    },
  });
  // Synthetic trusted-runtime metadata for this unit boundary; no production HTTP test bypass exists.
  if (mtls)
    Object.defineProperty(request, "cf", {
      value: {
        tlsClientAuth: {
          certPresented: "1",
          certVerified: "SUCCESS",
          certRevoked: "0",
          certFingerprintSHA256: cert,
        },
      },
    });
  return request;
}

describe("private controller presence authority", () => {
  test("rejects an insecure deployment audience even with matching certificate and signature", async () => {
    // Given: a misconfigured controller root tries to authorize an HTTP rather than HTTPS audience
    const identity = await controller(),
      fixture = relayFixture(),
      audience = "http://relay.example.test";
    let dispatched = false;
    const env = {
      ...fixture.env,
      PRESENCE_AUDIENCE: audience,
      PRESENCE_CONTROLLERS: identity.config,
      PRESENCE_BINDING_DO: {
        ...fixture.env.PRESENCE_BINDING_DO!,
        get: () => ({
          fetch: async () => {
            dispatched = true;
            return new Response(null, { status: 204 });
          },
        }),
      },
    };

    // When: an otherwise correctly signed command names that insecure origin
    const response = await worker.fetch(
      await signedRequest(identity.keys, { ...command(), audience }, true, audience),
      env,
    );

    // Then: configuration fails closed before dispatching authority
    expect(response.status).toBe(403);
    expect(dispatched).toBe(false);
  });
  test.each([false, true])(
    "cancels oversized control uploads even if cancellation rejects=%s",
    async (rejectCancel) => {
      // Given: a verified transport sends an unbounded upload without a trustworthy content length
      const identity = await controller(),
        fixture = relayFixture();
      let reads = 0,
        cancelled = false;
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            reads++;
            if (reads > 3) throw new Error("Unbounded control read");
            controller.enqueue(new Uint8Array(4096));
          },
          cancel() {
            cancelled = true;
            if (rejectCancel) throw new Error("CNRY-cancel-diagnostic");
          },
        },
        { highWaterMark: 0 },
      );
      const request = new Request(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": "1",
          "x-relay-signature": "A".repeat(86) + "==",
        },
        body,
      });
      Object.defineProperty(request, "cf", {
        value: {
          tlsClientAuth: {
            certPresented: "1",
            certVerified: "SUCCESS",
            certRevoked: "0",
            certFingerprintSHA256: cert,
          },
        },
      });

      // When: the actual body crosses the eight-KiB control limit
      const response = await worker.fetch(request, {
        ...fixture.env,
        PRESENCE_CONTROLLERS: identity.config,
        PRESENCE_AUDIENCE: origin,
      });

      // Then: no further upload is read and no untrusted diagnostic is reflected
      expect(response.status).toBe(413);
      expect(await response.text()).toBe("");
      expect(reads).toBe(3);
      expect(cancelled).toBe(true);
    },
  );
  test("dispatches only correctly signed owner-authorized runtime-mTLS commands", async () => {
    // Given: a trusted controller, certificate and an independent private authority binding
    const identity = await controller(),
      fixture = relayFixture();
    const received: unknown[] = [];
    const env = {
      ...fixture.env,
      PRESENCE_CONTROLLERS: identity.config,
      PRESENCE_AUDIENCE: origin,
      PRESENCE_BINDING_DO: {
        ...fixture.env.PRESENCE_BINDING_DO!,
        get: () => ({
          fetch: async (r: Request | string) => {
            received.push(await (typeof r === "string" ? new Request(r) : r).json());
            return new Response(null, { status: 204 });
          },
        }),
      },
    };
    const c = command();

    // When: the configured identity registers its own receiver binding
    const response = await worker.fetch(await signedRequest(identity.keys, c), env);

    // Then: only the verified exact command crosses the private binding
    expect(response.status).toBe(204);
    expect(received).toEqual([c]);

    // And: neither a bad signature nor a stale command reaches the owner's binding again.
    const altered = await signedRequest(identity.keys, c);
    altered.headers.set("x-relay-signature", Buffer.alloc(64).toString("base64"));
    expect((await worker.fetch(altered, env)).status).toBe(403);
    const expired = await signedRequest(identity.keys, { ...c, issued_at: Date.now() - 31_000 });
    expect((await worker.fetch(expired, env)).status).toBe(403);
    expect(received).toEqual([c]);
  });
  test.each(["controller_id", "connection_id", "epoch", "nonce"])(
    "rejects signed array-valued %s before private dispatch",
    async (field) => {
      // Given: a valid controller with a private authority that records every dispatched command
      const identity = await controller(),
        fixture = relayFixture();
      let dispatched = false;
      const env = {
        ...fixture.env,
        PRESENCE_CONTROLLERS: identity.config,
        PRESENCE_AUDIENCE: origin,
        PRESENCE_BINDING_DO: {
          ...fixture.env.PRESENCE_BINDING_DO!,
          get: () => ({
            fetch: async () => {
              dispatched = true;
              return new Response(null, { status: 204 });
            },
          }),
        },
      };
      const c = command();

      // When: a signed JSON array would coerce into an otherwise valid field string
      const response = await worker.fetch(
        await signedRequest(identity.keys, { ...c, [field]: [c[field as keyof typeof c]] }),
        env,
      );

      // Then: noncanonical types are refused instead of entering durable authority metadata
      expect(response.status).toBe(403);
      expect(dispatched).toBe(false);
    },
  );
  test("accepts only the canonical managed receiver query without changing stock frames", () => {
    // Given: a managed receiver uses the configured presence profile
    const frame = {
      type: "PeerStatus",
      profile: "grokbot-presence-v1",
      request_id: "query-1",
      fingerprint: "b".repeat(64),
    } as const;

    // When: its outer relay message is parsed
    const parsed = parseClientMessage(JSON.stringify(frame));

    // Then: correlation and the paired peer remain unchanged
    expect(parsed).toEqual(frame);
  });
  test("rejects spoofed certificate headers despite a valid controller signature", async () => {
    // Given: a configured signing identity with no Cloudflare-verified client certificate
    const identity = await controller();
    const env = {
      ...relayFixture().env,
      PRESENCE_CONTROLLERS: identity.config,
      PRESENCE_AUDIENCE: origin,
    };

    // When: a public caller copies certificate headers and signs a registration
    const response = await worker.fetch(await signedRequest(identity.keys, command(), false), env);

    // Then: the unverified transport cannot register authority or disclose a peer
    expect(response.status).toBe(403);
    expect(await response.text()).toBe("");
  });

  test("rejects another tenant even when its certificate and signature are valid", async () => {
    // Given: a controller authorized only for tenant A's owner
    const identity = await controller();
    const fixture = relayFixture();
    const env = {
      ...fixture.env,
      PRESENCE_CONTROLLERS: identity.config,
      PRESENCE_AUDIENCE: origin,
    };

    // When: its signed command claims tenant B's connection owner
    const response = await worker.fetch(
      await signedRequest(identity.keys, { ...command(), user_id: "tenantB:owner" }),
      env,
    );

    // Then: ownership is refused before any private binding is called
    expect(response.status).toBe(403);
    expect(await response.text()).toBe("");
    expect(fixture.bindingContexts.size).toBe(0);
  });

  test.each([
    {
      label: "missing x-relay-signature",
      headers: { "content-type": "application/json" },
      status: 403,
    },
    {
      label: "malformed x-relay-signature",
      headers: { "content-type": "application/json", "x-relay-signature": "not-valid-base64" },
      status: 403,
    },
    {
      label: "non-digit content-length",
      headers: {
        "content-type": "application/json",
        "content-length": "12abc",
        "x-relay-signature": "A".repeat(86) + "==",
      },
      status: 403,
    },
    {
      label: "content-length above 8192 bytes",
      headers: {
        "content-type": "application/json",
        "content-length": "8193",
        "x-relay-signature": "A".repeat(86) + "==",
      },
      status: 413,
    },
  ])(
    "pre-stream check rejects $label without consuming request.body",
    async ({ headers, status }) => {
      // Given: a verified mTLS request whose stream fails if read
      const identity = await controller();
      const env = {
        ...relayFixture().env,
        PRESENCE_CONTROLLERS: identity.config,
        PRESENCE_AUDIENCE: origin,
      };
      let reads = 0;
      const body = new ReadableStream<Uint8Array>(
        {
          pull(streamController) {
            reads++;
            streamController.enqueue(new TextEncoder().encode("{}"));
          },
        },
        { highWaterMark: 0 },
      );
      const request = new Request(endpoint, { method: "POST", headers, body });
      Object.defineProperty(request, "cf", {
        value: {
          tlsClientAuth: {
            certPresented: "1",
            certVerified: "SUCCESS",
            certRevoked: "0",
            certFingerprintSHA256: cert,
          },
        },
      });

      // When: the request hits controlPresence pre-stream validation
      const response = await worker.fetch(request, env);

      // Then: the expected rejection is returned without reading or locking request.body
      expect(response.status).toBe(status);
      expect(await response.text()).toBe("");
      expect(reads).toBe(0);
      expect(request.bodyUsed).toBe(false);
    },
  );
});
