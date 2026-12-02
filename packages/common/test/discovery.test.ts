import { expect, test } from "bun:test";

import { parseDiscoveryOutput, projectDiscoveryHosts } from "../src/discovery.ts";
import { createItemRef } from "../src/ids.ts";

test("accepts and copies only the canonical bounded public discovery projection", () => {
  // Given: an opted-in result contains opaque references, a plain display name and registrable hosts.
  const raw = {
    ok: true,
    items: [
      {
        item_ref: createItemRef(),
        name: "Work login",
        hosts: ["example.co.uk", "tenant.github.io"],
      },
    ],
    truncated: false,
  };

  // When: the public boundary validates and copies that projection.
  const parsed = parseDiscoveryOutput(raw);
  raw.items[0]!.hosts.push("other.test");

  // Then: caller mutation cannot change the accepted projection.
  expect(parsed.items[0]!.hosts).toEqual(["example.co.uk", "tenant.github.io"]);
  expect(Object.keys(parsed.items[0]!).sort()).toEqual(["hosts", "item_ref", "name"]);
});

test("rejects extra credential material and malformed public envelopes with fixed diagnostics", () => {
  // Given: a provider or caller tries to add private or malformed data to the public result.
  const marker = `private-${crypto.randomUUID()}`;
  const item = { item_ref: createItemRef(), name: "Login", hosts: ["example.test"] };
  const valid = { ok: true, items: [item], truncated: false };
  const cases: unknown[] = [
    null,
    [],
    { ...valid, credentialId: marker },
    { ...valid, ok: 1 },
    { ...valid, truncated: "false" },
    { ...valid, items: Array(11).fill(item) },
    { ...valid, items: [{ ...item, username: marker }] },
    { ...valid, items: [{ ...item, item_ref: "raw-vault-id" }] },
    { ...valid, items: [{ ...item, name: "" }] },
    { ...valid, items: [{ ...item, name: "a".repeat(121) }] },
    { ...valid, items: [{ ...item, name: "unsafe\nname" }] },
    { ...valid, items: [{ ...item, hosts: ["login.example.test"] }] },
    { ...valid, items: [{ ...item, hosts: ["https://example.test/private?token=" + marker] }] },
    { ...valid, items: [{ ...item, hosts: ["EXAMPLE.TEST"] }] },
    { ...valid, items: [{ ...item, hosts: ["example.test", "example.test"] }] },
    { ...valid, items: [{ ...item, hosts: Array(6).fill("example.test") }] },
  ];

  // When: each response crosses the strict public boundary.
  for (const raw of cases) {
    let message = "";
    try {
      parseDiscoveryOutput(raw);
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }

    // Then: rejection reveals neither private values nor attacker-selected property names.
    expect(message === "PROTOCOL_ERROR" && !message.includes(marker)).toBe(true);
  }
});

test("projects HTTPS URIs and hostnames without exposing paths, ports, queries or userinfo", () => {
  // Given: internal metadata includes subdomains and complete HTTPS URIs.
  const marker = crypto.randomUUID();
  const userinfo = new URL("https://example.test");
  userinfo.username = crypto.randomUUID();
  userinfo.password = crypto.randomUUID();

  // When: the receiver prepares only registrable host metadata.
  const hosts = projectDiscoveryHosts([
    "https://login.example.co.uk:8443/private/" + marker + "?secret=" + marker,
    "LOGIN.EXAMPLE.CO.UK",
    "https://tenant.github.io/account",
    "münich.example",
  ]);

  // Then: only normalized bounded domain names survive, with duplicate domains removed.
  expect(hosts).toEqual(["example.co.uk", "tenant.github.io", "xn--mnich-kva.example"]);
  expect(JSON.stringify(hosts).includes(marker)).toBe(false);
  for (const raw of [
    ["http://example.test"],
    [userinfo.href],
    ["localhost"],
    ["127.0.0.1"],
    ["example.test/private"],
    [1],
    Array(6).fill("example.test"),
    "example.test",
  ])
    expect(() => projectDiscoveryHosts(raw)).toThrow("PROTOCOL_ERROR");
});
