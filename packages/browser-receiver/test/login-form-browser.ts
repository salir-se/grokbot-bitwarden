import { expect } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchChromium } from "./chromium.ts";
import type { FormScan } from "./login-form-score.ts";

type Scan = (url: string, body: string) => Promise<FormScan>;

/** Show saved forms at their real address in Chrome. Every other request fails, so no site is contacted. */
export async function withOfflineForms(exercise: (scan: Scan) => Promise<void>) {
  const scratch = await mkdtemp(join(tmpdir(), "gbb-login-forms-"));
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = join(scratch, "extension");
    await mkdir(extension);
    for (const [file, naming] of [
      ["login-form-worker.ts", "worker.js"],
      ["login-form-content.ts", "content.js"],
    ] as const) {
      const built = await Bun.build({
        entrypoints: [join(import.meta.dir, "fixtures", file)],
        outdir: extension,
        naming,
        target: "browser",
        format: "iife",
      });
      expect(built.success).toBe(true);
    }
    await writeFile(
      join(extension, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "Offline login forms",
        version: "0.1.0",
        permissions: ["tabs"],
        host_permissions: ["https://*/*"],
        background: { service_worker: "worker.js" },
        content_scripts: [{ matches: ["https://*/*"], js: ["content.js"] }],
      }),
    );

    const chrome = (browser = await launchChromium(extension, join(scratch, "profile")));
    const worker = await chrome.worker();
    const { targetId } = await chrome.call("Target.createTarget", { url: "about:blank" });
    await chrome.call("Target.activateTarget", { targetId });
    const { sessionId: page } = await chrome.call("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    await chrome.call(
      "Emulation.setDeviceMetricsOverride",
      { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false },
      page,
    );

    let current = { url: "", body: "" };
    chrome.onEvent!(({ method, sessionId, params }) => {
      if (sessionId !== page || method !== "Fetch.requestPaused") return;
      const { requestId, request } = params as any;
      void (
        request.url === current.url
          ? chrome.call(
              "Fetch.fulfillRequest",
              {
                requestId,
                responseCode: 200,
                responseHeaders: [{ name: "content-type", value: "text/html; charset=utf-8" }],
                body: Buffer.from(
                  "<!doctype html><style>input,button,label{display:block;margin:2px}input{width:240px;height:24px}</style><body>" +
                    current.body,
                ).toString("base64"),
              },
              page,
            )
          : chrome.call("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, page)
      ).catch(() => {});
    });
    await chrome.call("Fetch.enable", {}, page);

    await exercise(async (url, body) => {
      current = { url, body };
      await chrome.call("Page.navigate", { url }, page);
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const scan = await chrome.dispatch(worker.sessionId, url);
        if (scan) return scan as FormScan;
        await Bun.sleep(10);
      }
      throw new Error("LOGIN_FORM_UNAVAILABLE");
    });
  } finally {
    await browser?.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}
