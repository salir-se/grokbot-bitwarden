import { SITE_ORIGIN } from "./src/content.ts";
import { guidePaths, publicDocuments, publicIndexNowProof } from "./src/discovery.ts";

const paths = [...publicDocuments, ...guidePaths];
const live = (path: string, agent: string) =>
  fetch(SITE_ORIGIN + path, {
    redirect: "manual",
    headers: { "user-agent": agent + " GBB-Discovery-Check" },
    signal: AbortSignal.timeout(15000),
  });

export async function checkSearch(read = live) {
  async function get(path: string, agent = "GBB") {
    const response = await read(path, agent);
    if (
      response.status !== 200 ||
      response.headers.has("cf-mitigated") ||
      /\b(noindex|none)\b/i.test(response.headers.get("x-robots-tag") ?? "")
    )
      throw Error("Blocked or unavailable " + path + " (" + response.status + ")");
    const type = response.headers.get("content-type") ?? "";
    if (
      path === "/sitemap.xml"
        ? !/^(application|text)\/xml\b/i.test(type)
        : !path.endsWith(".txt") && !type.startsWith("text/html")
    )
      throw Error("Unexpected content type on " + path);
    return response.text();
  }
  const robots = await get("/robots.txt");
  if (
    !/^User-agent: \*\s+Allow: \/\s*$/im.test(robots) ||
    /^Disallow:\s*\S/im.test(robots) ||
    !robots.includes("Sitemap: " + SITE_ORIGIN + "/sitemap.xml")
  )
    throw Error("Unexpected /robots.txt");
  const xml = await get("/sitemap.xml");
  const urls = [...xml.matchAll(/<loc>(.*?)<\/loc>/gs)].map((m) => m[1]);
  if (
    !xml.includes("<urlset ") ||
    urls.length !== paths.length ||
    paths.some((path) => !urls.includes(SITE_ORIGIN + path))
  )
    throw Error("Unexpected public inventory in /sitemap.xml");
  // Only request reviewed paths. Never follow a URL supplied by a sitemap or a redirect.
  const keyPath = "/" + publicIndexNowProof + ".txt";
  if ((await get(keyPath)).trim() !== publicIndexNowProof) throw Error("Invalid " + keyPath);
  const notes = await get("/llms.txt");
  if (guidePaths.some((path) => !notes.includes(SITE_ORIGIN + path)))
    throw Error("Missing guide in /llms.txt");
  async function checkPage(path: string, agent?: string) {
    const html = await get(path, agent);
    if (
      !html.includes('rel="canonical" href="' + SITE_ORIGIN + path + '"') ||
      !html.includes('name="description"') ||
      !/<title>.+?<\/title>/.test(html) ||
      /<meta\b[^>]*\b(noindex|none)\b/i.test(html) ||
      (guidePaths.includes(path) && !html.includes('"BreadcrumbList"'))
    )
      throw Error("Search metadata missing or blocked on " + path);
  }
  await Promise.all(paths.filter((p) => p !== "/llms.txt").map((p) => checkPage(p)));
  for (const agent of [
    "Googlebot",
    "bingbot",
    "OAI-SearchBot",
    "Claude-SearchBot",
    "PerplexityBot",
  ])
    await checkPage("/", agent);
}

if (import.meta.main) {
  await checkSearch();
  console.log("Verified", paths.length, "public documents and five simulated crawler requests");
  if (Bun.argv.includes("--notify")) {
    const urlList = paths
      .filter((path) => path !== "/llms.txt" && path !== "/privacy")
      .map((path) => SITE_ORIGIN + path);
    const response = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ host: new URL(SITE_ORIGIN).host, key: publicIndexNowProof, urlList }),
      signal: AbortSignal.timeout(20000),
    });
    console.log("IndexNow", response.status, "for", urlList.length, "URLs");
    if (![200, 202].includes(response.status)) process.exitCode = 1;
  }
}
