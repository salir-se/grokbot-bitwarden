import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { visitWithOwner } from "../../../scripts/assisted-check.ts";
import { buildProbe, validateObservation } from "../../../scripts/website-smoke.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { launchChromium } from "./chromium.ts";

const login =
  '<form method="post"><input type="email" autocomplete="username"><input type="password" autocomplete="current-password"><button>Sign in</button></form>';
// The form an owner reaches after the check, with the private details a live page can hold.
const reached = `<p>Welcome</p><form method="post" action="/session?t=visit-token">
  <input type="hidden" name="csrf" value="secret-hidden">
  <label>Work email<input type="email" name="account" autocomplete="username" value="typed@example.test"></label>
  <input type="password" name="password" autocomplete="current-password">
  <input name="trap" style="display:none"><button>Sign in</button></form>`;
const panel = (url: string, size: string) => `<iframe src="${url}" style="${size}"></iframe>`;
const checkbox = panel(
  "https://www.google.com/recaptcha/api2/anchor?size=normal",
  "width:304px;height:78px",
);
const cloudflare =
  '<script src="/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1"></script>';

// Reduced from the pages observed on 21 December 2026. No vendor code runs here.
const screens: Record<string, { html: string; check: boolean; hints?: string[] }> = {
  "/cloudflare": {
    html: `<h1>Performing security verification</h1>${cloudflare}`,
    check: true,
  },
  "/datadome": {
    html: panel("https://geo.captcha-delivery.com/captcha/", "width:100vw;height:100vh;border:0"),
    check: true,
  },
  "/fastly": {
    html: '<script src="/_fs-ch-1T1wmsGaOgGaSxcX/script.js"></script><form><label>Answer<input type="text" name="answer"></label><button>Submit</button></form>',
    check: true,
  },
  "/recaptcha": { html: `<h1>Prove your humanity</h1>${checkbox}`, check: true },
  "/login-with-widget": {
    html: login + checkbox,
    check: false,
    hints: ["password", "username"],
  },
  "/login-with-script": {
    html: login + cloudflare,
    check: false,
    hints: ["password", "username"],
  },
  "/choices": { html: '<button type="button">Continue with email</button>', check: false },
};

function document(body: string) {
  return new Response(`<!doctype html><link rel="icon" href="data:,"><body>${body}</body>`, {
    headers: { "content-type": "text/html" },
  });
}

test("discovery separates a bot check from a login page that only contains a widget", async () => {
  // Given: local copies of the check pages and of ordinary sign-in pages.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-human-check-"));
  const lab = await startHttpsLoginLab({
    providerPage: (request) => document(screens[new URL(request.url).pathname]?.html ?? ""),
  });
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = join(scratch, "extension");
    await buildProbe(extension);
    const chrome = (browser = await launchChromium(extension, join(scratch, "profile"), undefined, {
      hosts: ["login.example.test"],
      spki: lab.spki,
    }));
    const worker = await chrome.worker();
    const { targetId } = await chrome.call("Target.createTarget", { url: "about:blank" });
    await chrome.call("Target.activateTarget", { targetId });
    const { sessionId } = await chrome.call("Target.attachToTarget", { targetId, flatten: true });
    expect(await chrome.dispatch(worker.sessionId, "guard")).toBe(true);

    for (const [path, { check, hints = [] }] of Object.entries(screens)) {
      // When: the production field discovery reads the page.
      await chrome.call("Page.navigate", { url: lab.origin + path }, sessionId);
      let row = validateObservation(null);
      for (let i = 0; i < 60 && row.status !== "observed"; i++) {
        await Bun.sleep(50);
        const url = await chrome.call(
          "Runtime.evaluate",
          { expression: "document.readyState==='loading'?'':location.pathname" },
          sessionId,
        );
        if (url.result.value === path)
          row = validateObservation(await chrome.dispatch(worker.sessionId, {}));
      }

      // Then: only a page without usable fields asks for the owner.
      expect([path, row.status]).toEqual([path, "observed"]);
      if (!("hints" in row)) throw Error("Unexpected observation");
      expect([path, row.conditions!.includes("human_check")]).toEqual([path, check]);
      expect(path + " " + [...row.hints].sort()).toBe(path + " " + hints);
    }
  } finally {
    await browser?.stop();
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 30000);

test("an assisted visit reports the form the owner reaches and sends nothing", async () => {
  // Given: a check that clears on its own page after the owner acts, simulated by a short delay.
  let sent = 0;
  const lab = await startHttpsLoginLab({
    providerPage(request) {
      if (request.method !== "GET") sent++;
      return document(
        `<main>${screens["/recaptcha"]!.html}</main><script>setTimeout(()=>{document.querySelector("main").innerHTML=${JSON.stringify(reached)}},3000)</script>`,
      );
    },
  });
  try {
    // When: the assisted command waits beside them.
    let draft = "";
    const result = await visitWithOwner(lab.origin + "/signin", {
      headed: false,
      network: { hosts: ["login.example.test"], spki: lab.spki },
      saveForm: async (html) => void (draft = html),
    });

    // Then: it records the roles on the real form, without submitting anything.
    expect(result).toMatchObject({ status: "observed", conditions: [] });
    expect("hints" in result && [...result.hints].sort()).toEqual(["password", "username"]);
    expect(sent).toBe(0);

    // And: the draft keeps the form's structure for a person to label, without anything typed,
    // the visit's tokens or the page's own code.
    expect(draft).toContain('name="account"');
    expect(draft.match(/data-expect="review"/g)).toHaveLength(3);
    expect(draft).toContain("Work email");
    expect(draft).toContain('style="display:none"');
    expect(draft).toContain('action="/session"');
    for (const left of ["typed@example.test", "visit-token", "secret-hidden", "<script", "Welcome"])
      expect(draft).not.toContain(left);
  } finally {
    await lab.stop();
  }
}, 30000);
