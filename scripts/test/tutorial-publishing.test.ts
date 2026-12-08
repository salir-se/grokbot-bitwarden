import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { publishTutorial } from "../../tools/tutorials/publication.ts";

const scratch: string[] = [];
afterEach(async () => {
  await Promise.all(scratch.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});
const credentials = {
  clientId: "offline-client",
  clientSecret: "offline-secret",
  refreshToken: "offline-refresh",
};

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "gbb-publish-"));
  scratch.push(root);
  await mkdir(join(root, "production"));
  await writeFile(join(root, "production/video.mp4"), "approved-media");
  await writeFile(join(root, "captions.srt"), "1\n00:00:00,000 --> 00:00:01,000\nGBB\n");
  await writeFile(
    join(root, "release.json"),
    JSON.stringify({
      approved: true,
      media: "production/video.mp4",
      sha256: createHash("sha256").update("approved-media").digest("hex"),
      captions: "captions.srt",
      title: "GBB tutorial",
      description: "Synthetic tutorial; no real push delivery.",
    }),
  );
  return root;
}

function youtube(
  options: {
    wrongChannel?: boolean;
    processing?: boolean;
    badSession?: boolean;
    failedCaption?: boolean;
  } = {},
) {
  let visibility = "private",
    uploaded = false,
    captions = false,
    member = false;
  const requests: Array<{ url: string; method: string; body: string }> = [];
  const fetcher = async (input: string, init?: RequestInit) => {
    const url = new URL(input),
      method = init?.method ?? "GET",
      body = typeof init?.body === "string" ? init.body : "";
    requests.push({ url: input, method, body });
    if (url.hostname === "oauth2.googleapis.com")
      return Response.json({ access_token: "offline-access-token" });
    if (url.pathname.endsWith("/channels"))
      return Response.json({
        items: [
          {
            id: options.wrongChannel ? "other" : "UCYmgV_dqR4qtPJgf7h8ntdw",
            snippet: { customUrl: "@salir-ai" },
          },
        ],
      });
    if (url.pathname.endsWith("/playlists"))
      return Response.json({
        items: [
          {
            id: "PLfR0QpPVIIAI",
            snippet: { channelId: "UCYmgV_dqR4qtPJgf7h8ntdw" },
            status: { privacyStatus: "public" },
          },
        ],
      });
    if (url.pathname.includes("/upload/") && url.pathname.endsWith("/videos") && method === "POST")
      return new Response(null, {
        headers: {
          location: options.badSession
            ? "https://untrusted.invalid/leak"
            : "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=offline",
        },
      });
    if (url.searchParams.has("upload_id")) {
      uploaded = true;
      return Response.json({ id: "Abcdef12345" });
    }
    if (url.pathname.endsWith("/videos") && method === "PUT") {
      visibility = "public";
      return Response.json({});
    }
    if (url.pathname.endsWith("/videos"))
      return Response.json({
        items: uploaded
          ? [
              {
                id: "Abcdef12345",
                snippet: { channelId: "UCYmgV_dqR4qtPJgf7h8ntdw" },
                status: {
                  privacyStatus: visibility,
                  uploadStatus: options.processing ? "uploaded" : "processed",
                },
              },
            ]
          : [],
      });
    if (url.pathname.endsWith("/captions") && method === "POST") {
      captions = true;
      return Response.json({ id: "caption" });
    }
    if (url.pathname.endsWith("/captions"))
      return Response.json({
        items: captions
          ? [
              {
                id: "caption",
                snippet: {
                  language: "en",
                  name: "English — GBB",
                  status: options.failedCaption ? "failed" : "serving",
                },
              },
            ]
          : [],
      });
    if (url.pathname.endsWith("/playlistItems") && method === "POST") {
      member = true;
      return Response.json({ id: "membership" });
    }
    if (url.pathname.endsWith("/playlistItems"))
      return Response.json({
        items: member
          ? [{ id: "membership", snippet: { resourceId: { videoId: "Abcdef12345" } } }]
          : [],
      });
    throw new Error("Unexpected offline route " + input);
  };
  return { fetcher, requests };
}

test("publishes only the hash-approved media and resumes without another upload", async () => {
  // Given: an approved cut and an entirely offline YouTube service.
  const run = await fixture(),
    api = youtube();

  // When: publication runs and is repeated after completion.
  const first = await publishTutorial(run, credentials, false, api.fetcher);
  const repeat = await publishTutorial(run, credentials, false, api.fetcher);

  // Then: the video is public with serving captions and playlist membership, uploaded once.
  expect(first.state).toBe("public_verified");
  expect(repeat.state).toBe("public_verified");
  expect(api.requests.filter((r) => r.url.includes("uploadType=resumable")).length).toBe(1);
  expect(api.requests.filter((r) => r.method === "DELETE")).toHaveLength(0);
  expect(
    api.requests.filter((r) => r.method === "PUT" && r.url.endsWith("part=status"))[0]?.body,
  ).toContain("Abcdef12345");
});

test("keeps processing uploads private and allows a read-only status check", async () => {
  // Given: YouTube has accepted the upload but has not processed it.
  const run = await fixture(),
    api = youtube({ processing: true });

  // When: publication is attempted and status is inspected.
  expect((await publishTutorial(run, credentials, false, api.fetcher)).state).toBe("processing");
  const writes = api.requests.filter(
    (r) => ["POST", "PUT"].includes(r.method) && !r.url.includes("oauth2"),
  ).length;
  expect((await publishTutorial(run, credentials, true, api.fetcher)).state).toBe("processing");

  // Then: status performs no external media or metadata writes.
  expect(
    api.requests.filter((r) => ["POST", "PUT"].includes(r.method) && !r.url.includes("oauth2"))
      .length,
  ).toBe(writes);
});

test("rejects changed media, wrong channels and untrusted upload destinations before publication", async () => {
  // Given: an approval that does not match the final local bytes.
  const run = await fixture();
  await writeFile(join(run, "production/video.mp4"), "changed");
  const api = youtube();

  // When: publication checks the trust boundary.
  await expect(publishTutorial(run, credentials, false, api.fetcher)).rejects.toThrow(
    "APPROVED_MEDIA_CHANGED",
  );
  expect(api.requests).toHaveLength(0);

  // Then: channel mismatch and a malicious upload redirect are also refused.
  await expect(
    publishTutorial(await fixture(), credentials, false, youtube({ wrongChannel: true }).fetcher),
  ).rejects.toThrow("YOUTUBE_CHANNEL_MISMATCH");
  await expect(
    publishTutorial(await fixture(), credentials, false, youtube({ badSession: true }).fetcher),
  ).rejects.toThrow("YOUTUBE_UPLOAD_SESSION_INVALID");
});

test("concurrent publishers cannot create duplicate uploads", async () => {
  // Given: an approved cut whose first publisher is authenticating.
  const run = await fixture(),
    api = youtube();
  let signal!: () => void, release!: () => void;
  const started = new Promise<void>((resolve) => {
    signal = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fetcher = async (url: string, init?: RequestInit) => {
    if (url.includes("oauth2")) {
      signal();
      await gate;
    }
    return api.fetcher(url, init);
  };

  // When: another publisher attempts the same run concurrently.
  const first = publishTutorial(run, credentials, false, fetcher);
  await started;
  await expect(publishTutorial(run, credentials, false, fetcher)).rejects.toThrow(
    "YOUTUBE_PUBLICATION_BUSY",
  );
  release();
  await first;

  // Then: the upload was accepted once and no existing video was removed.
  expect(api.requests.filter((r) => r.url.includes("uploadType=resumable"))).toHaveLength(1);
});

test("reports a failed caption conversion instead of waiting forever", async () => {
  // Given: YouTube processed the video but rejected its English caption track.
  const run = await fixture(),
    api = youtube({ failedCaption: true });

  // When: publication checks caption readiness.
  await expect(publishTutorial(run, credentials, false, api.fetcher)).rejects.toThrow(
    "YOUTUBE_CAPTION_PROCESSING_FAILED",
  );

  // Then: the video remains private and existing videos are untouched.
  expect(api.requests.some((r) => r.method === "PUT" && r.url.endsWith("part=status"))).toBe(false);
});
