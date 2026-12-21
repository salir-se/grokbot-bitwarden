/**
 * Sends one packaged receiver to its existing Chrome Web Store item and submits it for review.
 *
 * Usage: bun --no-install --no-env-file scripts/ci/publish-store-receiver.ts <candidate directory>
 *   The directory holds the ZIP and receipt written by `sites/gbb/store-receiver.ts --candidate`.
 *
 * It never cancels a review or replaces an approved version. When a person has to decide, it fails
 * and says why. Imports stay free of npm packages, because this runs with store identity.
 * Setup and recovery: docs/architecture/chrome-web-store-publishing.md
 */
import { appendFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import { compareReceiverVersions } from "../../packages/common/src/receiver-version.ts";
import { SITE_ORIGIN, WEB_STORE_ITEM_ID } from "../../sites/gbb/src/content.ts";

const API = "https://chromewebstore.googleapis.com";
const UPLOADING = new Set(["IN_PROGRESS", "UPLOAD_IN_PROGRESS"]);
const POLLS = 30;
const POLL_MS = 5000;

interface Revision {
  state?: string;
  distributionChannels?: Array<{ crxVersion?: string }>;
}
interface StoreStatus {
  publishedItemRevisionStatus?: Revision;
  submittedItemRevisionStatus?: Revision;
  lastAsyncUploadState?: string;
  takenDown?: boolean;
}

/** One line, bounded, and unable to issue a GitHub workflow command. */
function plain(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .replaceAll("::", ":")
    .slice(0, 300);
}

async function request(fetcher: typeof fetch, step: string, url: string, init: RequestInit) {
  const response = await fetcher(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(120_000),
  });
  const body = (await response.json().catch(() => ({}))) as any;
  if (!response.ok) {
    const { status, message } = body?.error ?? {};
    throw new Error(plain(`${step} failed: ${response.status} ${status ?? ""}: ${message ?? ""}`));
  }
  return body;
}

/** Trades the job's short-lived GitHub identity for a ten-minute, store-only Google token. */
export async function storeAccessToken({
  requestUrl,
  requestToken,
  provider,
  serviceAccount,
  fetcher = fetch,
}: {
  requestUrl: string;
  requestToken: string;
  provider: string;
  serviceAccount: string;
  fetcher?: typeof fetch;
}): Promise<string> {
  const post = (step: string, url: string, body: unknown, token?: string) =>
    request(fetcher, step, url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });

  const identityUrl = new URL(requestUrl);
  identityUrl.searchParams.set("audience", `https://iam.googleapis.com/${provider}`);
  const identity = await request(fetcher, "GitHub identity", identityUrl.href, {
    headers: { authorization: `Bearer ${requestToken}` },
  });

  const federated = await post("Google identity exchange", "https://sts.googleapis.com/v1/token", {
    audience: `//iam.googleapis.com/${provider}`,
    grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
    requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
    scope: "https://www.googleapis.com/auth/cloud-platform",
    subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
    subjectToken: identity.value,
  });

  const access = await post(
    "Service account access",
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${serviceAccount}:generateAccessToken`,
    { scope: ["https://www.googleapis.com/auth/chromewebstore"], lifetime: "600s" },
    federated.access_token,
  );
  if (!access.accessToken) throw new Error("Service account access returned no token");
  return access.accessToken;
}

const versions = (revision?: Revision) =>
  (revision?.distributionChannels ?? []).flatMap(({ crxVersion }) => crxVersion ?? []);

/** Returns why nothing needs sending, or undefined when the version should be delivered. */
function alreadyDelivered(status: StoreStatus, version: string): string | undefined {
  if (status.takenDown)
    throw new Error("The listing was taken down for a policy violation. Check the dashboard.");

  const covers = (revision?: Revision) =>
    versions(revision).find((existing) => compareReceiverVersions(existing, version) >= 0);
  const live = covers(status.publishedItemRevisionStatus);
  if (live) return `Nothing to send: the store already has ${live}.`;

  const submitted = status.submittedItemRevisionStatus;
  if (!submitted?.state) return;
  const same = covers(submitted);
  const label = versions(submitted).join(", ") || "another version";
  switch (submitted.state) {
    case "PENDING_REVIEW":
      if (same) return `Nothing to send: ${same} is already in review.`;
      throw new Error(`${label} is still in review. Run this workflow again when it finishes.`);
    case "STAGED":
      throw new Error(`${label} is approved and waiting to be published in the dashboard.`);
    case "REJECTED":
    case "CANCELLED":
      if (same)
        throw new Error(`${same} was ${submitted.state.toLowerCase()}. Release a new version.`);
      return;
    case "PUBLISHED":
    case "PUBLISHED_TO_TESTERS":
      if (same) return `Nothing to send: the store already has ${same}.`;
      return;
    default:
      throw new Error(plain(`Unknown store review state ${submitted.state}. Check the dashboard.`));
  }
}

export async function deliver({
  publisherId,
  token,
  version,
  zip,
  fetcher = fetch,
  sleep = Bun.sleep,
}: {
  publisherId: string;
  token: string;
  version: string;
  zip: Uint8Array;
  fetcher?: typeof fetch;
  sleep?: (ms: number) => Promise<unknown>;
}): Promise<string> {
  const name = `publishers/${publisherId}/items/${WEB_STORE_ITEM_ID}`;
  const authorization = `Bearer ${token}`;
  const fetchStatus = (): Promise<StoreStatus> =>
    request(fetcher, "Store status", `${API}/v2/${name}:fetchStatus`, {
      headers: { authorization },
    });

  const done = alreadyDelivered(await fetchStatus(), version);
  if (done) return done;

  const upload = await request(fetcher, "Upload", `${API}/upload/v2/${name}:upload`, {
    method: "POST",
    headers: { authorization, "content-type": "application/zip" },
    body: zip as BodyInit,
  });
  let state: string | undefined = upload.uploadState;
  for (let poll = 0; UPLOADING.has(state ?? "") && poll < POLLS; poll++) {
    await sleep(POLL_MS);
    state = (await fetchStatus()).lastAsyncUploadState;
  }
  if (state !== "SUCCEEDED") throw new Error(plain(`Upload did not finish: ${state ?? "unknown"}`));
  if (upload.crxVersion && upload.crxVersion !== version)
    throw new Error(plain(`The store read version ${upload.crxVersion}, not ${version}.`));

  const submission = await request(fetcher, "Submission", `${API}/v2/${name}:publish`, {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    // Goes live once Google approves it, with the visibility chosen in the dashboard.
    body: JSON.stringify({ publishType: "DEFAULT_PUBLISH" }),
  });
  if (submission.state !== "PENDING_REVIEW" && submission.state !== "PUBLISHED")
    throw new Error(plain(`Unexpected state after submission: ${submission.state}`));
  const warnings = (submission.warningInfo?.warnings ?? []).map(
    (warning: { reason?: string; description?: string }) =>
      `\n- Warning ${plain(warning.reason)}: ${plain(warning.description)}`,
  );
  return `${version} was submitted (${submission.state}).${warnings.join("")}`;
}

/** Accepts only the receipt and bytes packaged from this exact commit for the public service. */
export async function readCandidate(directory: string, sourceSha: string) {
  const receipts = (await readdir(directory)).filter((file) => file.endsWith(".receipt.json"));
  if (receipts.length !== 1) throw new Error("Expected exactly one packaged receiver receipt.");
  const receipt = await Bun.file(join(directory, receipts[0]!)).json();

  const expectedZip = `gbb-trusted-receiver-v${receipt.version}-${sourceSha.slice(0, 8)}.zip`;
  if (
    receipt.profile !== "trusted-hosted-distribution-v1" ||
    receipt.source_sha !== sourceSha ||
    receipt.service_origin !== SITE_ORIGIN ||
    receipt.zip_filename !== expectedZip ||
    !/^[0-9.]+$/.test(receipt.version)
  )
    throw new Error("The packaged receiver does not belong to this release.");

  const zip = new Uint8Array(await Bun.file(join(directory, expectedZip)).arrayBuffer());
  if (new Bun.CryptoHasher("sha256").update(zip).digest("hex") !== receipt.zip_sha256)
    throw new Error("The packaged receiver does not match its receipt.");
  return { version: receipt.version as string, zip };
}

if (import.meta.main) {
  const setting = (name: string, format: RegExp) => {
    const value = process.env[name] ?? "";
    if (!format.test(value))
      throw new Error(
        `${name} is missing or malformed. See docs/architecture/chrome-web-store-publishing.md`,
      );
    return value;
  };
  try {
    const candidate = await readCandidate(
      process.argv[2] ?? "",
      setting("GITHUB_SHA", /^[a-f0-9]{40}$/),
    );
    const publisherId = setting("CWS_PUBLISHER_ID", /^[A-Za-z0-9_-]+$/);
    const token = await storeAccessToken({
      provider: setting(
        "CWS_IDENTITY_PROVIDER",
        /^projects\/\d+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/,
      ),
      serviceAccount: setting(
        "CWS_SERVICE_ACCOUNT",
        /^[a-z0-9-]+@[a-z0-9.-]+\.iam\.gserviceaccount\.com$/,
      ),
      requestUrl: setting("ACTIONS_ID_TOKEN_REQUEST_URL", /^https:\/\//),
      requestToken: setting("ACTIONS_ID_TOKEN_REQUEST_TOKEN", /./),
    });
    const result = await deliver({ publisherId, token, ...candidate });
    console.log(result);
    if (process.env.GITHUB_STEP_SUMMARY)
      await appendFile(
        process.env.GITHUB_STEP_SUMMARY,
        `### Release · 2c Publish Chrome extension\n\n${result}\n`,
      );
  } catch (error) {
    console.error(
      `::error title=Chrome Web Store delivery stopped::${plain((error as Error).message)}`,
    );
    process.exit(1);
  }
}
