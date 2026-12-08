import { createHash } from "node:crypto";
import { readFile, realpath, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const CHANNEL = "UCYmgV_dqR4qtPJgf7h8ntdw",
  PLAYLIST = "PLfR0QpPVIIAI";
const API = "https://www.googleapis.com/youtube/v3";
type Credentials = { clientId: string; clientSecret: string; refreshToken: string };
type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
interface Ledger {
  sha256: string;
  upload_started?: boolean;
  video_id?: string;
  caption_started?: boolean;
  caption_id?: string;
  playlist_id?: string;
  state?: string;
}

export async function publishTutorial(
  run: string,
  credentials: Credentials,
  statusOnly = false,
  fetcher: Fetcher = fetch,
) {
  const lock = join(run, "youtube-publication.lock");
  try {
    await writeFile(lock, "publication in progress\n", { flag: "wx", mode: 0o600 });
  } catch {
    throw new Error("YOUTUBE_PUBLICATION_BUSY");
  }
  try {
    return await publishLocked(run, credentials, statusOnly, fetcher);
  } finally {
    await unlink(lock);
  }
}

async function publishLocked(
  run: string,
  credentials: Credentials,
  statusOnly: boolean,
  fetcher: Fetcher,
) {
  const release = await Bun.file(join(run, "release.json")).json();
  if (
    release.approved !== true ||
    !/^[a-f0-9]{64}$/.test(release.sha256) ||
    typeof release.title !== "string" ||
    !release.title.trim() ||
    release.title.length > 100 ||
    typeof release.description !== "string" ||
    release.description.length > 5000
  )
    throw new Error("VIDEO_RELEASE_INVALID");
  const canonicalRun = await realpath(run);
  const media = await realpath(resolve(run, release.media)),
    captions = await realpath(resolve(run, release.captions));
  if (
    !media.startsWith(join(canonicalRun, "production") + "/") ||
    !media.endsWith(".mp4") ||
    !captions.startsWith(canonicalRun + "/") ||
    !captions.endsWith(".srt")
  )
    throw new Error("VIDEO_RELEASE_PATH_INVALID");
  const bytes = await readFile(media),
    srt = await readFile(captions, "utf8");
  if (createHash("sha256").update(bytes).digest("hex") !== release.sha256)
    throw new Error("APPROVED_MEDIA_CHANGED");
  if (!srt.includes(" --> ")) throw new Error("VIDEO_CAPTIONS_INVALID");
  if (!credentials.clientId || !credentials.clientSecret || !credentials.refreshToken)
    throw new Error("YOUTUBE_CREDENTIALS_REQUIRED");
  const path = join(run, "youtube-publication.json");
  let state: Ledger = (await Bun.file(path).exists())
    ? await Bun.file(path).json()
    : { sha256: release.sha256 };
  if (state.sha256 !== release.sha256) throw new Error("PUBLICATION_MEDIA_MISMATCH");
  if (statusOnly && !state.video_id) throw new Error("YOUTUBE_UPLOAD_NOT_STARTED");
  const save = () => writeFile(path, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
  const json = async (url: string, init?: RequestInit): Promise<any> => {
    let response: Response;
    try {
      response = await fetcher(url, { ...init, redirect: "error" });
    } catch {
      throw new Error("YOUTUBE_TRANSPORT_FAILED");
    }
    if (!response.ok) throw new Error("YOUTUBE_HTTP_" + response.status);
    try {
      return await response.json();
    } catch {
      throw new Error("YOUTUBE_RESPONSE_INVALID");
    }
  };
  const token = await json("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: credentials.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (typeof token.access_token !== "string" || !token.access_token)
    throw new Error("YOUTUBE_TOKEN_INVALID");
  const headers = {
    authorization: "Bearer " + token.access_token,
    "content-type": "application/json",
  };
  const api = (resource: string, init?: RequestInit) =>
    json(API + "/" + resource, { ...init, headers: { ...headers, ...init?.headers } });
  const channel = (await api("channels?part=id,snippet&mine=true")).items?.[0];
  if (channel?.id !== CHANNEL || channel?.snippet?.customUrl?.toLowerCase() !== "@salir-ai")
    throw new Error("YOUTUBE_CHANNEL_MISMATCH");
  const playlist = (await api("playlists?part=snippet,status&id=" + PLAYLIST)).items?.[0];
  if (
    playlist?.id !== PLAYLIST ||
    playlist.snippet?.channelId !== CHANNEL ||
    playlist.status?.privacyStatus !== "public"
  )
    throw new Error("YOUTUBE_PLAYLIST_MISMATCH");
  if (!state.video_id) {
    if (state.upload_started) throw new Error("YOUTUBE_UPLOAD_UNCERTAIN");
    state.upload_started = true;
    await save();
    const response = await fetcher(
      "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
      {
        method: "POST",
        redirect: "error",
        headers: {
          ...headers,
          "X-Upload-Content-Length": String(bytes.length),
          "X-Upload-Content-Type": "video/mp4",
        },
        body: JSON.stringify({
          snippet: { title: release.title, description: release.description, categoryId: "28" },
          status: { privacyStatus: "private", selfDeclaredMadeForKids: false, embeddable: true },
        }),
      },
    );
    if (!response.ok) throw new Error("YOUTUBE_UPLOAD_INIT_FAILED");
    let session: URL;
    try {
      session = new URL(response.headers.get("location") ?? "");
    } catch {
      throw new Error("YOUTUBE_UPLOAD_SESSION_INVALID");
    }
    if (
      session.origin !== "https://www.googleapis.com" ||
      session.pathname !== "/upload/youtube/v3/videos" ||
      !session.searchParams.has("upload_id")
    )
      throw new Error("YOUTUBE_UPLOAD_SESSION_INVALID");
    const uploaded = await json(session.href, {
      method: "PUT",
      headers: { "content-type": "video/mp4", "content-length": String(bytes.length) },
      body: bytes,
    });
    if (!/^[\w-]{11}$/.test(uploaded.id)) throw new Error("YOUTUBE_VIDEO_ID_INVALID");
    state.video_id = uploaded.id;
    await save();
  }
  if (!/^[\w-]{11}$/.test(state.video_id!)) throw new Error("YOUTUBE_VIDEO_ID_INVALID");
  const videoId = state.video_id!;
  const readVideo = async () => {
    const video = (await api("videos?part=snippet,status&id=" + videoId)).items?.[0];
    if (video?.id !== videoId || video.snippet?.channelId !== CHANNEL)
      throw new Error("YOUTUBE_VIDEO_MISMATCH");
    return video;
  };
  let video = await readVideo();
  const result = async (value: string) => {
    state.state = value;
    await save();
    return { state: value, video_id: videoId, url: "https://www.youtube.com/watch?v=" + videoId };
  };
  if (video.status?.uploadStatus !== "processed") {
    if (["failed", "rejected", "deleted"].includes(video.status?.uploadStatus))
      throw new Error("YOUTUBE_PROCESSING_FAILED");
    return result("processing");
  }
  const readCaption = async () =>
    (await api("captions?part=snippet&videoId=" + videoId)).items?.find(
      (item: any) => item.snippet?.language === "en" && item.snippet?.name === "English — GBB",
    );
  let caption = await readCaption();
  if (!caption && !statusOnly) {
    if (state.caption_started) throw new Error("YOUTUBE_CAPTION_UNCERTAIN");
    state.caption_started = true;
    await save();
    const boundary = "gbb_" + release.sha256.slice(0, 20);
    const body = [
      "--" + boundary,
      "Content-Type: application/json; charset=UTF-8",
      "",
      JSON.stringify({ snippet: { videoId, language: "en", name: "English — GBB" } }),
      "--" + boundary,
      "Content-Type: text/plain; charset=UTF-8",
      "",
      srt.replace(/\r?\n/g, "\r\n").trimEnd(),
      "--" + boundary + "--",
      "",
    ].join("\r\n");
    await json(
      "https://www.googleapis.com/upload/youtube/v3/captions?part=snippet&uploadType=multipart",
      {
        method: "POST",
        headers: {
          authorization: headers.authorization,
          "content-type": "multipart/related; boundary=" + boundary,
        },
        body,
      },
    );
    caption = await readCaption();
  }
  if (caption?.snippet.status === "failed") throw new Error("YOUTUBE_CAPTION_PROCESSING_FAILED");
  if (!caption || caption.snippet.status !== "serving") return result("caption_processing");
  state.caption_id = caption.id;
  let member: any, page: string | undefined;
  do {
    const data = await api(
      "playlistItems?part=snippet&playlistId=" +
        PLAYLIST +
        "&maxResults=50" +
        (page ? "&pageToken=" + encodeURIComponent(page) : ""),
    );
    member = data.items?.find((item: any) => item.snippet?.resourceId?.videoId === videoId);
    page = data.nextPageToken;
  } while (!member && page);
  if (!member && !statusOnly) {
    await api("playlistItems?part=snippet", {
      method: "POST",
      body: JSON.stringify({
        snippet: { playlistId: PLAYLIST, resourceId: { kind: "youtube#video", videoId } },
      }),
    });
    const confirmed = await api(
      "playlistItems?part=snippet&playlistId=" + PLAYLIST + "&maxResults=50",
    );
    member = confirmed.items?.find((item: any) => item.snippet?.resourceId?.videoId === videoId);
  }
  if (!member?.id) return result("playlist_pending");
  state.playlist_id = member.id;
  await save();
  if (video.status.privacyStatus !== "public" && !statusOnly) {
    await api("videos?part=status", {
      method: "PUT",
      body: JSON.stringify({
        id: videoId,
        status: { privacyStatus: "public", selfDeclaredMadeForKids: false, embeddable: true },
      }),
    });
    video = await readVideo();
  }
  return result(video.status.privacyStatus === "public" ? "public_verified" : "private");
}
