import type { ChromiumTransport } from "../../packages/fill-executor/src/chromium-pipe.ts";

export const hetznerEntry = "https://console.hetzner.com/";

export async function frame(browser: ChromiumTransport, page: string) {
  return (await browser.call("Page.getFrameTree", {}, page)).frameTree.frame;
}

// Only the browser-owned error page or the reviewed verification interstitial
// may be captured without the extension's normal review/confirm handshake.
export async function stoppedPage(
  browser: ChromiumTransport,
  page: string,
  origin: string,
  verification = false,
) {
  const first = await frame(browser, page);
  let checkVerification: (() => Promise<boolean>) | undefined;
  if (verification) {
    if (new URL(first.url).origin !== "https://accounts.hetzner.com") return;
    const { executionContextId } = await browser.call(
      "Page.createIsolatedWorld",
      { frameId: first.id, worldName: "review-verification" },
      page,
    );
    checkVerification = async () => {
      const check = await browser.call(
        "Runtime.evaluate",
        {
          contextId: executionContextId,
          expression: `/security check/i.test(document.title+" "+document.body?.innerText) && !document.querySelector("input:not([type=hidden]),textarea")`,
          returnByValue: true,
        },
        page,
      );
      return check.result?.value === true;
    };
    if (!(await checkVerification())) return;
  } else if (
    first.url !== "chrome-error://chromewebdata/" ||
    !first.unreachableUrl ||
    new URL(first.unreachableUrl).origin !== origin
  )
    return;
  const { data } = await browser.call(
    "Page.captureScreenshot",
    { format: "jpeg", quality: 88, fromSurface: true },
    page,
  );
  if (checkVerification && !(await checkVerification())) return;
  const last = await frame(browser, page);
  if (first.loaderId && first.loaderId === last.loaderId && first.url === last.url) {
    const image = Buffer.from(data, "base64");
    if (
      image.length >= 4 &&
      image.readUInt16BE() === 0xffd8 &&
      image.readUInt16BE(image.length - 2) === 0xffd9
    )
      return image;
  }
}

// A later browser error must not replace the first verified security screen.
export async function watchVerification(browser: ChromiumTransport, page: string) {
  let verification: Promise<Buffer | undefined> | undefined;
  const detach = browser.onEvent?.(({ sessionId, method }) => {
    if (sessionId !== page || method !== "Page.domContentEventFired") return;
    const earlier = verification;
    verification = stoppedPage(browser, page, "https://accounts.hetzner.com", true)
      .catch(() => undefined)
      .then((image) => image ?? earlier);
  });
  await browser.call("Page.enable", {}, page);
  return async () => {
    detach?.();
    return verification;
  };
}
