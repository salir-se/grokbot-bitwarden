import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildProbe } from "../../../scripts/website-smoke.ts";
import type { ChromiumTransport } from "../../fill-executor/src/chromium-pipe.ts";
import { launchChromium } from "./chromium.ts";
async function evaluate(browser: ChromiumTransport, session: string, expression: string) {
  const reply = await browser.call(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    session,
  );
  if (reply.exceptionDetails) throw Error("LAB_SCRIPT_FAILED");
  return reply.result.value;
}

async function until(read: () => Promise<boolean>) {
  const deadline = Date.now() + 3000;
  do {
    if (await read()) return;
    await Bun.sleep(20);
  } while (Date.now() < deadline);
  throw Error("LAB_CONDITION_MISSING");
}

test("owner-only logins require the reviewed origin and controls and never auto-submit", async () => {
  // Given: Chrome intercepts every request locally before navigating to the exact synthetic origins.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-owner-get-"));
  let chrome: ChromiumTransport | undefined;
  try {
    const extension = join(scratch, "extension");
    await buildProbe(extension);
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, "fixtures/owner-get.ts")],
      target: "browser",
      format: "iife",
    });
    const source = await built.outputs[0]!.text();
    const browser = (chrome = await launchChromium(extension, join(scratch, "profile")));
    const { sessionId: worker } = await browser.worker();
    const { targetId } = await browser.call("Target.createTarget", { url: "about:blank" });
    await browser.call("Target.activateTarget", { targetId });
    const { sessionId: page } = await browser.call("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    expect(await browser.dispatch(worker, "guard")).toBe(true);
    let expected = "",
      html = "",
      unexpected = 0;
    browser.onEvent!(({ method, sessionId, params }) => {
      if (method !== "Fetch.requestPaused" || sessionId !== page) return;
      const allowed =
        params!.request.url === expected &&
        params!.request.method === "GET" &&
        params!.resourceType === "Document";
      if (!allowed) unexpected++;
      expected = "";
      void browser.call(
        "Fetch.fulfillRequest",
        {
          requestId: params!.requestId,
          responseCode: allowed ? 200 : 403,
          responseHeaders: [{ name: "content-type", value: "text/html" }],
          body: Buffer.from(
            allowed ? '<!doctype html><link rel="icon" href="data:,">' + html : "",
          ).toString("base64"),
        },
        page,
      );
    });
    await browser.call("Fetch.enable", {}, page);
    for (const [url, markup] of [
      [
        "https://app.terraform.io/login",
        '<form method="get" action="/session/tf_standalone_check"><label>Email or Username<input name="login-id" type="text"></label><button type="submit">Continue</button></form>',
      ],
      [
        "https://login.newrelic.com/login",
        '<form method="get" action="/login"><div>Email</div><input name="login[email]" id="login_email" type="email"><button id="login_submit" type="submit" name="button">Next</button></form>',
      ],
      [
        "https://app.clickup.com/login",
        '<body><base href="https://app-cdn.clickup.com/"><form><input type=email id="login-email-input" required placeholder="Work email"><input type=password id="password-input" required placeholder="Password"><button type=button aria-label="Reveal"></button><button type=submit disabled aria-disabled=true>Log In</button></form>',
      ],
    ] as const) {
      const pair = url === "https://app.clickup.com/login";
      const roles = pair ? ["username", "password"] : ["username"];
      html = markup;
      // And: identical markup on a lookalike origin has no selectable field.
      const other = new URL(url);
      other.hostname += ".example.test";
      expected = other.href;
      await browser.call("Page.navigate", { url: expected }, page);
      await until(() =>
        evaluate(
          browser,
          page,
          `location.href===${JSON.stringify(other.href)}&&document.readyState==="complete"&&!!document.forms.length`,
        ).catch(() => false),
      );
      expect(await browser.dispatch(worker, {})).toMatchObject({
        status: "observed",
        hints: [],
        unavailable: roles,
      });
      expected = url;
      const { frameId } = await browser.call("Page.navigate", { url }, page);
      await until(() =>
        evaluate(
          browser,
          page,
          `location.href===${JSON.stringify(url)}&&document.readyState==="complete"&&!!document.forms.length`,
        ).catch(() => false),
      );
      const { executionContextId } = await browser.call(
        "Page.createIsolatedWorld",
        { frameId, worldName: "review-get" },
        page,
      );
      async function read(expression: string) {
        const response = await browser.call(
          "Runtime.evaluate",
          { expression, contextId: executionContextId, returnByValue: true },
          page,
        );
        if (response.exceptionDetails) throw Error("GET_LAB_FAILED");
        return response.result.value;
      }
      await read(source);
      // When: the discovery probe and the hosted receiver inspect the same form.
      expect(await browser.dispatch(worker, {})).toMatchObject({
        status: "observed",
        hints: roles,
        unavailable: [],
      });
      await read(
        'window.submissions=0;document.addEventListener("submit",event=>{window.submissions++;event.preventDefault()},true)',
      );
      async function run(mode: string, change = "") {
        return read(
          `document.body.innerHTML=${JSON.stringify(markup)};${change};${pair ? "clickUpTrial" : "trial"}(${JSON.stringify(mode)})`,
        );
      }
      // Then: changing the destination, adding controls or overriding submission never qualifies.
      for (const change of [
        'document.forms[0].action="/other"',
        'document.forms[0].action+="?q=1"',
        'document.forms[0].action="https://other.example.test/login"',
        'document.forms[0].target="_blank"',
        'document.forms[0].insertAdjacentHTML("beforeend","<input type=hidden>")',
        'document.forms[0].insertAdjacentHTML("beforeend","<input type=image>")',
        'document.forms[0].id="login";document.body.insertAdjacentHTML("beforeend","<button form=login>Next</button>")',
        'document.querySelector("input").name="search"',
        'document.querySelector("input").autocomplete="one-time-code"',
        'document.forms[0].insertAdjacentHTML("beforeend","<input type=password>")',
        'document.querySelector("button").formMethod="post"',
        'document.querySelector("button").textContent="Reset password"',
        'history.replaceState(null,"",location.origin+"/different")',
      ])
        expect(await run("normal", change), change).toBe("blocked");
      await read('history.replaceState(null,"",location.origin+"/login")');
      if (pair) {
        for (const change of [
          'document.querySelector("base").href="https://other.example.test/"',
          'document.querySelector("base").href+="login"',
          'document.body.appendChild(document.createElement("base"))',
          'document.forms[0].setAttribute("action","")',
          'document.forms[0].method="get"',
          'document.forms[0].method="dialog"',
          'document.querySelector("input").id="other"',
          'document.querySelector("input[type=password]").name="password"',
          'document.querySelector("input[type=password]").placeholder="New password"',
          'document.querySelector("input[type=password]").style.display="none"',
          'document.querySelector("button[type=submit]").textContent="Reset password"',
        ])
          expect(await run("normal", change), change).toBe("blocked");
        for (const mode of ["denied", "unhosted", "swap", "focus", "base"])
          expect(await run(mode), mode).toBe(mode === "unhosted" ? "blocked" : "refused");
        for (const mode of ["input", "reset", "override", "changedBase"])
          expect(await run(mode), mode).toBe("uncertain");
        // And: the navigation guard is present before each edit, even as the button becomes enabled.
        expect(await run("normal")).toBe("filled");
        expect(await read("window.submissions")).toBe(0);
        await read("HTMLFormElement.prototype.submit.call(document.forms[0])");
        await Bun.sleep(125);
        expect(unexpected).toBe(0);
        expect(await read("location.href")).toBe(url);
        // And: even if script adds names and resets the method, no native data entries survive.
        expect(
          await read(
            '(()=>{const f=document.forms[0];f.elements[0].name="email";f.elements[1].name="password";f.method="get";return [...new FormData(f).keys()].length})()',
          ),
        ).toBe(0);
        continue;
      }
      expect(await run("unhosted")).toBe("blocked");
      for (const mode of ["denied", "extra", "swap", "focus"])
        expect(await run(mode), mode).toBe("refused");
      expect(await run("input")).toBe("uncertain");
      // And: approved input leaves the GET method intact and triggers no navigation or submission.
      expect(await run("normal")).toBe("filled");
      expect(await read("window.submissions")).toBe(0);
      expect(unexpected).toBe(0);
    }
  } finally {
    await chrome?.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 20000);
