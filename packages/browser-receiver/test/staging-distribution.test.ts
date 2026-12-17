import { expect, test } from "bun:test";
import { createHash } from "node:crypto";

import manifest from "../package.json";
import { downloadReceiver } from "./fixtures/staging-distribution.ts";

const origin = "https://gbb.salir.one";
const sha = "a".repeat(40);
const stable = "/downloads/gbb-trusted-receiver";
const versioned = stable + "-v" + manifest.version + "-aaaaaaaa";
const zip = "current archive";
const receipt = {
  source_sha: sha,
  service_origin: origin,
  version: manifest.version,
  zip_filename: versioned.split("/").at(-1) + ".zip",
  receipt_filename: versioned.split("/").at(-1) + ".receipt.json",
  zip_sha256: createHash("sha256").update(zip).digest("hex"),
  receipt_sha256: "1".repeat(64),
  resources: { "manifest.json": "2".repeat(64) },
};

function deployment(change: (path: string, attempt: number) => Response | undefined) {
  const calls = new Map<string, number>();
  const files = new Map([
    [
      "/",
      '<a href="' + versioned + '.zip" download></a><a href="' + versioned + '.receipt.json"></a>',
    ],
    ...[stable, versioned].flatMap((base): [string, string][] => [
      [base + ".zip", zip],
      [base + ".receipt.json", JSON.stringify(receipt)],
    ]),
  ]);
  const run = () =>
    downloadReceiver(
      sha,
      async (url, init) => {
        const path = url.slice(origin.length);
        if (!url.startsWith(origin + "/") || !files.has(path) || init.redirect !== "manual")
          return new Response(null, { status: 403 });
        const attempt = (calls.get(path) ?? 0) + 1;
        calls.set(path, attempt);
        return change(path, attempt) ?? new Response(files.get(path));
      },
      async () => {},
    );
  return { calls, run };
}

test("a new homepage can precede the archive and both older download links", async () => {
  // Given: the versioned download becomes available before the stable aliases catch up.
  const { calls, run } = deployment((path, n) => {
    if (path === versioned + ".zip" && n === 1) return new Response(null, { status: 404 });
    if (path === stable + ".zip" && n === 1) return new Response("prior archive");
    if (path === stable + ".receipt.json" && n === 1)
      return Response.json({ ...receipt, source_sha: "b".repeat(40) });
  });
  // When: the smoke test prepares the receiver for the browser.
  const result = await run();
  // Then: it waits for both aliases and returns the verified versioned release.
  expect(new TextDecoder().decode(result.bytes)).toBe(zip);
  expect(result.distribution).toEqual(receipt);
  for (const path of [stable + ".zip", stable + ".receipt.json", versioned + ".zip"])
    expect(calls.get(path)).toBeGreaterThan(1);
});

test("even healthy aliases cannot hide a corrupt or misidentified versioned package", async () => {
  // Given: a published filename can match the short revision while full provenance differs.
  for (const [suffix, body, reason] of [
    [".zip", "wrong archive", "ZIP_HASH"],
    [
      ".receipt.json",
      JSON.stringify({
        ...receipt,
        source_sha: sha.slice(0, 8) + "b".repeat(32),
      }),
      "SOURCE",
    ],
    [
      ".receipt.json",
      JSON.stringify({ ...receipt, service_origin: "https://other.invalid" }),
      "ORIGIN",
    ],
    [".receipt.json", "private-response", "RECEIPT"],
  ] as const) {
    const target = versioned + suffix;
    const { calls, run } = deployment((path) => (path === target ? new Response(body) : undefined));
    // When: the versioned package fails an integrity check.
    // Then: the test stops on the first attempt with a fixed reason and no response data.
    await expect(run()).rejects.toThrow(new Error("STAGING_DISTRIBUTION_" + reason));
    expect(calls.get(target)).toBe(1);
  }
});

test("persistent rollout gaps stop before a browser loads the extension", async () => {
  // Given: the homepage, an older link, or a versioned resource never becomes current.
  for (const [path, status, reason] of [
    ["/", 200, "LINKS"],
    [stable + ".zip", 200, "ALIAS_ZIP"],
    [stable + ".receipt.json", 200, "ALIAS_RECEIPT"],
    [versioned + ".zip", 503, "UNAVAILABLE"],
    [versioned + ".zip", 403, "HTTP_403"],
  ] as const) {
    const { calls, run } = deployment((key) =>
      key === path ? new Response("private-response", { status }) : undefined,
    );
    // When: the verifier exhausts its bounded retries or encounters an access denial.
    // Then: it reports the precise stage and never retries a forbidden request.
    await expect(run()).rejects.toThrow(new Error("STAGING_DISTRIBUTION_" + reason));
    expect(calls.get(path)).toBe(status === 403 ? 1 : 4);
  }
});
