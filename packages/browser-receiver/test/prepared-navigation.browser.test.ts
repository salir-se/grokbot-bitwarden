import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildProbe, validateObservation } from "../../../scripts/website-smoke.ts";
import { prepareNavigation } from "../../../scripts/website-smoke/prepared-navigation.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { launchChromium } from "./chromium.ts";

test("only a prepared, signed-out top-level handoff may reach the local server once", async () => {
  // Given: a synthetic provider redirects after an automatic session check. It counts every POST.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-prepared-"));
  const path = "/users/auth/hcp?silent_auth=true";
  const posts: string[] = [];
  let scenario = "normal";
  const lab = await startHttpsLoginLab({
    providerPage(request) {
      const url = new URL(request.url);
      if (request.method !== "GET") {
        posts.push(url.pathname + url.search);
        return Response.redirect(url.origin + "/account", 303);
      }
      const form = `<form method="post" action="${path}"><input type="hidden" name="_method" value="post"><input type="hidden" name="authenticity_token" value="fixture">${scenario === "login" ? '<input name="username"><input type="password" name="password">' : ""}</form>`;
      const html =
        url.pathname === "/account"
          ? '<form method="post"><label>Email<input type="email" name="email" autocomplete="username"></label></form>'
          : scenario === "iframe" && url.pathname === "/login"
            ? '<iframe src="/child"></iframe>'
            : form +
              (scenario === "changed"
                ? '<script>history.replaceState(null,"","/other");history.replaceState(null,"","/login")</script>'
                : '<script>history.replaceState(null,"",location.href)</script>') +
              '<script>fetch("/analytics",{method:"POST"}).catch(()=>{});document.forms[0].submit()</script>';
      return new Response(html, {
        headers: { "Content-Type": "text/html", "Cache-Control": "no-store" },
      });
    },
  });
  try {
    const extension = join(scratch, "extension");
    await buildProbe(extension);
    for (const mode of [
      "standard",
      "verification",
      "login",
      "iframe",
      "other",
      "changed",
      "normal",
    ] as const) {
      scenario = mode;
      const browser = await launchChromium(extension, join(scratch, mode), undefined, {
        hosts: ["login.example.test"],
        spki: lab.spki,
      });
      try {
        const { sessionId: worker } = await browser.worker();
        const { targetId } = await browser.call("Target.createTarget", { url: "about:blank" });
        await browser.call("Target.activateTarget", { targetId });
        const { sessionId: page } = await browser.call("Target.attachToTarget", {
          targetId,
          flatten: true,
        });
        expect(await browser.dispatch(worker, "guard")).toBe(true);
        const entry = lab.origin + "/login";
        const state =
          mode === "standard"
            ? null
            : await prepareNavigation(
                browser,
                worker,
                page,
                entry,
                mode === "verification" ? "verification" : "terraform",
              );
        const navigate = async (url: string) => {
          await browser.call(
            "Runtime.evaluate",
            {
              expression: `globalThis.denied=false;
            chrome.webNavigation.onErrorOccurred.addListener(e=>{if(e.error==="net::ERR_BLOCKED_BY_CLIENT")globalThis.denied=true});true`,
            },
            worker,
          );
          await browser.call("Page.navigate", { url }, page);
          const until = Date.now() + 4000;
          while (Date.now() < until) {
            const { frameTree } = await browser.call("Page.getFrameTree", {}, page);
            const failed = await browser.call(
              "Runtime.evaluate",
              { expression: "globalThis.denied", returnByValue: true },
              worker,
            );
            if (
              failed.result.value ||
              frameTree.frame.url === lab.origin + "/account" ||
              frameTree.frame.url === "chrome-error://chromewebdata/"
            )
              return;
            await Bun.sleep(30);
          }
          throw Error("LAB_NAVIGATION_MISSING " + mode + " posts " + posts.length);
        };
        // When: the site tries to navigate without the owner touching any control.
        await navigate(mode === "other" ? lab.origin + "/other" : entry);
        // Then: the ordinary survey, verification pages, subframes and login posts remain blocked.
        expect(posts, mode).toEqual(mode === "normal" ? [path] : []);
        if (mode === "normal") {
          expect(state?.allowed).toBe(true);
          await Bun.sleep(350);
          expect(validateObservation(await browser.dispatch(worker, {}))).toMatchObject({
            status: "observed",
            hints: ["username"],
          });
          // And: the temporary rule is already gone while this profile is still running.
          const rules = await browser.call(
            "Runtime.evaluate",
            {
              expression:
                "chrome.declarativeNetRequest.getSessionRules().then(r=>r.map(x=>x.id).sort())",
              awaitPromise: true,
              returnByValue: true,
            },
            worker,
          );
          expect(rules.result.value).toEqual([1, 2]);
          // And: neither a repeated handoff nor background traffic reaches the server.
          await navigate(entry);
          expect(posts).toEqual([path]);
        }
      } finally {
        await browser.stop();
      }
    }
  } finally {
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 45000);
