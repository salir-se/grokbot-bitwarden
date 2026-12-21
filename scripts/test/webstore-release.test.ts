import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { WEB_STORE_ITEM_ID, WEB_STORE_URL } from "../../sites/gbb/src/content.ts";
import { deliver, readCandidate, storeAccessToken } from "../ci/publish-store-receiver.ts";

const root = resolve(import.meta.dir, "../..");
const read = (file: string) =>
  Bun.YAML.parse(readFileSync(join(root, ".github/workflows", file), "utf8")) as any;
const sha = "a".repeat(40);
const item = `publishers/publisher-1/items/${WEB_STORE_ITEM_ID}`;
const revision = (state: string, crxVersion: string) => ({
  state,
  distributionChannels: [{ deployPercentage: 100, crxVersion }],
});

/** A stand-in for the Chrome Web Store API that records what would change in the real store. */
function fakeStore(status: Record<string, unknown>, overrides: Record<string, unknown[]> = {}) {
  const calls: string[] = [];
  const bodies: Record<string, unknown> = {};
  const fetcher = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const operation = url.pathname.split(":").at(-1)!;
    calls.push(operation);
    bodies[operation] = init.body;
    expect(url.origin).toBe("https://chromewebstore.googleapis.com");
    expect(url.pathname).toBe(`${operation === "upload" ? "/upload" : ""}/v2/${item}:${operation}`);
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer store-token");
    const next = overrides[operation]?.shift();
    if (next instanceof Response) return next;
    return Response.json(
      next ??
        {
          fetchStatus: status,
          upload: { uploadState: "SUCCEEDED", crxVersion: "0.2.3" },
          publish: { state: "PENDING_REVIEW" },
        }[operation],
    );
  }) as typeof fetch;
  return { calls, bodies, fetcher };
}

const run = (store: ReturnType<typeof fakeStore>, version = "0.2.3") =>
  deliver({
    publisherId: "publisher-1",
    token: "store-token",
    version,
    zip: new Uint8Array([1, 2, 3]),
    fetcher: store.fetcher,
    sleep: async () => {},
  });

test("a newer receiver is uploaded and submitted for review", async () => {
  // Given: users have 0.2.0 and nothing is waiting for review
  const store = fakeStore({ publishedItemRevisionStatus: revision("PUBLISHED", "0.2.0") });

  // When: the release delivers 0.2.3
  const result = await run(store);

  // Then: the exact package is uploaded, then submitted to go live once Google approves it
  expect(store.calls).toEqual(["fetchStatus", "upload", "publish"]);
  expect(store.bodies.upload).toEqual(new Uint8Array([1, 2, 3]));
  expect(JSON.parse(String(store.bodies.publish))).toEqual({ publishType: "DEFAULT_PUBLISH" });
  expect(result).toContain("submitted");
});

test.each([
  ["already live", { publishedItemRevisionStatus: revision("PUBLISHED", "0.2.3") }],
  ["older than the live version", { publishedItemRevisionStatus: revision("PUBLISHED", "0.3.0") }],
  [
    "already in review",
    {
      publishedItemRevisionStatus: revision("PUBLISHED", "0.2.0"),
      submittedItemRevisionStatus: revision("PENDING_REVIEW", "0.2.3"),
    },
  ],
])("a release whose receiver is %s changes nothing in the store", async (_, status) => {
  // Given: many releases keep the receiver version, and a run can be repeated
  const store = fakeStore(status);

  // When: the release runs
  await run(store);

  // Then: it succeeds without uploading or submitting anything
  expect(store.calls).toEqual(["fetchStatus"]);
});

test.each([
  [
    "an older version still in review",
    { submittedItemRevisionStatus: revision("PENDING_REVIEW", "0.2.1") },
    "still in review",
  ],
  [
    "an approved version waiting to be published",
    { submittedItemRevisionStatus: revision("STAGED", "0.2.1") },
    "waiting to be published",
  ],
  [
    "the same version rejected by Google",
    { submittedItemRevisionStatus: revision("REJECTED", "0.2.3") },
    "new version",
  ],
  ["a listing taken down for policy", { takenDown: true }, "taken down"],
  [
    "a review state we do not know",
    { submittedItemRevisionStatus: revision("SOMETHING_NEW", "0.2.1") },
    "SOMETHING_NEW",
  ],
])("%s stops the release with a reason and leaves the store alone", async (_, status, reason) => {
  // Given: the store is in a state a person has to look at
  const store = fakeStore(status);

  // When: a newer release tries to deliver
  const failure = run(store);

  // Then: the run fails visibly, and never cancels or replaces what is there
  await expect(failure).rejects.toThrow(reason);
  expect(store.calls).toEqual(["fetchStatus"]);
});

test("a rejected older version does not block its fixed successor", async () => {
  // Given: Google rejected 0.2.2
  const store = fakeStore({ submittedItemRevisionStatus: revision("REJECTED", "0.2.2") });

  // When: 0.2.3 is released
  await run(store);

  // Then: it is submitted normally
  expect(store.calls).toEqual(["fetchStatus", "upload", "publish"]);
});

test.each(["IN_PROGRESS", "UPLOAD_IN_PROGRESS"])(
  "a package Google is still processing (%s) is submitted only when it is ready",
  async (uploadState) => {
    // Given: the upload is accepted but processed later
    const store = fakeStore(
      {},
      {
        upload: [{ uploadState }],
        fetchStatus: [
          {},
          { lastAsyncUploadState: uploadState },
          { lastAsyncUploadState: "SUCCEEDED" },
        ],
      },
    );

    // When: the release delivers it
    await run(store);

    // Then: the submission waits for processing to finish
    expect(store.calls).toEqual(["fetchStatus", "upload", "fetchStatus", "fetchStatus", "publish"]);
  },
);

test.each([
  ["a failed upload", { upload: [{ uploadState: "FAILED" }] }],
  [
    "a different version than the one released",
    { upload: [{ uploadState: "SUCCEEDED", crxVersion: "0.2.2" }] },
  ],
  ["processing that never finishes", { upload: [{ uploadState: "IN_PROGRESS" }] }],
])("%s is never submitted for review", async (_, overrides) => {
  // Given: the store did not accept the exact package
  const store = fakeStore({}, overrides);

  // When: the release tries to deliver it
  const failure = run(store);

  // Then: it fails before submission
  await expect(failure).rejects.toThrow();
  expect(store.calls).not.toContain("publish");
});

test("a store refusal explains itself without exposing the access token", async () => {
  // Given: Google refuses the upload with a multi-line message
  const store = fakeStore(
    {},
    {
      upload: [
        Response.json(
          { error: { status: "INVALID_ARGUMENT", message: "Bad version\n::set-output::x" } },
          { status: 400 },
        ),
      ],
    },
  );

  // When: the release fails
  const failure = await run(store).catch((error: Error) => error.message);

  // Then: the reason stays on one line, cannot issue workflow commands and holds no token
  expect(failure).toContain("400 INVALID_ARGUMENT: Bad version");
  expect(failure).not.toMatch(/\n|::|store-token/);
});

test("store access comes from the run's own GitHub identity, limited to the Web Store", async () => {
  // Given: GitHub's identity service and Google's two exchange steps
  const seen: Array<{ url: string; authorization: string | null; body: any }> = [];
  const replies = [
    { value: "github-identity" },
    { access_token: "federated" },
    { accessToken: "store-token" },
  ];
  const fetcher = (async (input: string | URL | Request, init: RequestInit = {}) => {
    seen.push({
      url: String(input),
      authorization: new Headers(init.headers).get("authorization"),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    return Response.json(replies[seen.length - 1]);
  }) as typeof fetch;
  const provider = "projects/123/locations/global/workloadIdentityPools/github/providers/gbb";

  // When: the job asks for access
  const token = await storeAccessToken({
    requestUrl: "https://identity.example/token?run=1",
    requestToken: "request-token",
    provider,
    serviceAccount: "store@project.iam.gserviceaccount.com",
    fetcher,
  });

  // Then: each step presents only the identity it was given
  expect(token).toBe("store-token");
  expect(new URL(seen[0]!.url).searchParams.get("audience")).toBe(
    `https://iam.googleapis.com/${provider}`,
  );
  expect(seen[0]!.authorization).toBe("Bearer request-token");
  expect(seen[1]!.url).toBe("https://sts.googleapis.com/v1/token");
  expect(seen[1]!.body.audience).toBe(`//iam.googleapis.com/${provider}`);
  expect(seen[1]!.body.subjectToken).toBe("github-identity");
  expect(seen[2]!.authorization).toBe("Bearer federated");

  // And: the final token lasts ten minutes and can only manage Web Store items
  expect(seen[2]!.body).toEqual({
    scope: ["https://www.googleapis.com/auth/chromewebstore"],
    lifetime: "600s",
  });
});

test("only the verified package for this exact release commit can be sent", async () => {
  // Given: a packaged candidate and its receipt
  const directory = await mkdtemp(join(tmpdir(), "gbb-store-candidate-"));
  const zip = new Uint8Array([7, 7, 7]);
  const name = `gbb-trusted-receiver-v0.2.3-${sha.slice(0, 8)}`;
  const receipt = {
    profile: "trusted-hosted-distribution-v1",
    service_origin: "https://gbb.salir.one",
    source_sha: sha,
    version: "0.2.3",
    zip_filename: `${name}.zip`,
    zip_sha256: new Bun.CryptoHasher("sha256").update(zip).digest("hex"),
  };
  const save = (value: unknown) =>
    Bun.write(join(directory, `${name}.receipt.json`), JSON.stringify(value));
  try {
    await Bun.write(join(directory, `${name}.zip`), zip);
    await save(receipt);

    // When: the publish job reads it
    const candidate = await readCandidate(directory, sha);

    // Then: version and bytes come from the matching receipt
    expect(candidate.version).toBe("0.2.3");
    expect(candidate.zip).toEqual(zip);

    // And: another commit, another service or altered bytes are refused
    // (even a commit sharing the short prefix used in the file name)
    await expect(readCandidate(directory, sha.slice(0, 8) + "b".repeat(32))).rejects.toThrow();
    await save({ ...receipt, service_origin: "https://other.example" });
    await expect(readCandidate(directory, sha)).rejects.toThrow();
    await save({ ...receipt, zip_sha256: "0".repeat(64) });
    await expect(readCandidate(directory, sha)).rejects.toThrow();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the one-time setup grants access to exactly the job that publishes", () => {
  // Given: the OpenTofu setup and the workflow job it is written for
  const setup = readFileSync(join(root, "infra/google/webstore/main.tf"), "utf8");
  const { store } = read("webstore-release.yml").jobs;

  // When: the names on both sides are compared
  const environment = /environment\s+= "([^"]+)"/.exec(setup)![1];
  const provided = [...setup.matchAll(/^\s+(CWS_[A-Z_]+)\s+=/gm)].map((match) => match[1]);

  // Then: the trusted environment and its variables are the ones the job uses
  expect(environment).toBe(store.environment);
  expect(provided.toSorted()).toEqual(Object.keys(store.steps.at(-1).env).toSorted());

  // And: only release tags of this repository are trusted, and no key is created
  expect(setup).toContain(
    "assertion.repository_id == '${local.repository_id}' && assertion.ref.startsWith('refs/tags/v')",
  );
  expect(setup).toContain('tag_pattern = "v*"');
  expect(setup).not.toContain("google_service_account_key");
});

test("the store job runs on a release tag, after verification, without stored keys or dependencies", () => {
  // Given: the Chrome Web Store release workflow
  const workflow = read("webstore-release.yml");
  const { verify, package: pack, store } = workflow.jobs;
  const setup = (job: any) =>
    job.steps.find((step: any) => step.uses === "./.github/actions/setup-bun-workspace");

  // When: its triggers and jobs are read
  // Then: only release tags lead to the store, and the full gate runs first
  expect(workflow.on.push.tags).toEqual(["v*.*.*"]);
  expect(workflow.on.pull_request).toBeUndefined();
  expect(verify.if).toBe("startsWith(github.ref, 'refs/tags/v')");
  expect(verify.uses).toBe("./.github/workflows/verify-source.yml");
  expect(verify.with.staging).toBeUndefined();
  expect(pack.needs).toBe("verify");
  expect(store.needs).toBe("package");

  // And: the build cannot reach the store, and the store job installs no dependencies
  expect(pack.permissions).toEqual({ contents: "read" });
  expect(setup(pack).with).toEqual({ "mise-cache": "false", "bun-cache": "false" });
  expect(store.permissions).toEqual({ contents: "read", "id-token": "write" });
  expect(store.environment).toBe("chrome-web-store");
  expect(setup(store).with).toEqual({
    "mise-cache": "false",
    "bun-cache": "false",
    install: "false",
  });
  expect(JSON.stringify(workflow)).not.toContain("secrets.");
  expect(store.steps.at(-1).run).toContain(
    "bun --no-install --no-env-file scripts/ci/publish-store-receiver.ts",
  );

  // And: the public link points at the same item the workflow updates
  expect(WEB_STORE_URL).toEndWith(`/${WEB_STORE_ITEM_ID}`);
});
