import { expect, test } from "bun:test";
import { createContext, Script } from "node:vm";

import vectors from "./fixtures/protocol-v0-vectors.json";

test("runs pinned protocol vectors with only browser globals", async () => {
  // Given: a browser-targeted bundle that cannot import host storage or Node compatibility APIs.
  const build = await Bun.build({
    entrypoints: [new URL("../src/browser.ts", import.meta.url).pathname],
    target: "browser",
    format: "esm",
  });
  expect(build.success).toBe(true);
  const bundle = await build.outputs[0]!.text();
  const body = bundle.replace(/export\s*\{[^}]*\};?\s*$/, "");
  const context = createContext({
    crypto,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    atob,
    btoa,
    vectors,
  });

  // When: the same public pairing and handshake fixture is evaluated without Bun, Buffer or process.
  const result = new Script(`${body}\n(() => {
    const unhex = value => Uint8Array.from(value.match(/../g), byte => parseInt(byte, 16));
    const psk = SecretBytes.fromBytes(unhex(vectors.psk));
    const token = SecretBytes.fromUtf8(vectors.psk + '_' + vectors.auth.fingerprint);
    const parsed = parsePskToken(token);
    const initiator = new NoiseHandshake('initiator', psk, {
      now: () => vectors.timestamp,
      randomBytes: () => unhex(vectors.initiatorSeed)
    });
    const start = initiator.writeMessage();
    initiator.readMessage(unhex(vectors.finish));
    const transport = initiator.finish();
    const packet = decodeProtocolMessage(encodeProtocolMessage({type:'credential-request',encrypted:'AQ=='}));
    const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');
    const output = { start:hex(start), fingerprint:initiator.fingerprint, pskId:parsed.pskId, packet };
    psk.zeroize(); parsed.psk.zeroize(); token.zeroize(); transport.zeroize();
    return output;
  })()`).runInContext(context);

  // Then: browser execution matches the independent source-pinned oracle and public envelope.
  expect(result.start).toBe(vectors.start);
  expect(result.fingerprint).toBe(vectors.fingerprint);
  expect(result.pskId).toBe("630dcd2966c43366");
  expect(result.packet).toEqual({ type: "credential-request", encrypted: "AQ==" });
  expect(bundle).not.toContain('from "bun:');
  expect(bundle).not.toContain('from "node:');
});

test("opens recipient-sealed bootstrap bytes using browser globals without host crypto imports", async () => {
  // Given: the browser export surface bundled into an environment without Node or Bun globals.
  const build = await Bun.build({
    entrypoints: [new URL("../src/browser.ts", import.meta.url).pathname],
    target: "browser",
    format: "esm",
  });
  expect(build.success).toBe(true);
  const body = (await build.outputs[0]!.text()).replace(/export\s*\{[^}]*\};?\s*$/, "");
  const context = createContext({
    crypto,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    atob,
    btoa,
  });

  // When: the authority seals randomized bytes and that receiver opens its context-bound capsule.
  const result = await new Script(`${body}\n(async () => {
    const receiver = await createRecipientKey();
    const secret = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
    const binding = new TextEncoder().encode('owned-local-bootstrap');
    try {
      const sealed = await sealRecipient(receiver.publicKey, secret, binding);
      const opened = await openRecipient(receiver, sealed, binding);
      try { return { same: opened.expose(bytes => secret.expose(expected => bytes.every((b,i) => b === expected[i]))), extractable: receiver.privateKey.extractable, node: typeof process, bun: typeof Bun }; }
      finally { opened.zeroize(); }
    } finally { secret.zeroize(); }
  })()`).runInContext(context);

  // Then: the browser implementation decrypts without exporting the receiver key or requiring a host runtime.
  expect(result).toEqual({ same: true, extractable: false, node: "undefined", bun: "undefined" });
});
