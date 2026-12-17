import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { reviewScreenshot } from "../../../scripts/review-compatibility.ts";
import { buildProbe, validateObservation } from "../../../scripts/website-smoke.ts";
import { prepareCookies } from "../../../scripts/website-smoke/prepare-cookies.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { launchChromium } from "./chromium.ts";

test("the public website probe can observe visible roles but cannot submit even a blank login", async () => {
  // Given: a disposable browser with only the discovery probe and an isolated HTTPS destination.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-probe-"));
  const lab = await startHttpsLoginLab();
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = join(scratch, "extension");
    await buildProbe(extension);
    browser = await launchChromium(extension, join(scratch, "profile"), undefined, {
      hosts: ["login.example.test"],
      spki: lab.spki,
    });
    const worker = await browser.worker();
    // When: the destination shows the username step.
    const { targetId } = await browser.call("Target.createTarget", { url: "about:blank" });
    await browser.call("Target.activateTarget", { targetId });
    const { sessionId } = await browser.call("Target.attachToTarget", { targetId, flatten: true });
    expect(await browser.dispatch(worker.sessionId, "guard")).toBe(true);
    await browser.call("Page.navigate", { url: lab.origin + "/username" }, sessionId);
    const deadline = Date.now() + 5000;
    let result;
    do {
      await Bun.sleep(50);
      result = validateObservation(await browser.dispatch(worker.sessionId, {}));
    } while (result.status !== "observed" && Date.now() < deadline);
    // Then: only role categories leave discovery and no input is produced.
    expect(result).toEqual({
      status: "observed",
      hints: ["username"],
      markers: ["username"],
      conditions: [],
      unavailable: [],
    });
    // Given: cookie choices can be duplicated, obscured or mixed with a submit control.
    const setup = async (markup: string) => {
      await browser!.call(
        "Runtime.evaluate",
        {
          expression: `document.body.innerHTML=${JSON.stringify(markup)}; window.actions=0; document.body.onclick=()=>window.actions++`,
        },
        sessionId,
      );
    };
    const decline = '<button type="button">Decline all</button>';
    const confirm = async () =>
      (await browser!.call("Runtime.evaluate", { expression: "window.actions" }, sessionId)).result
        .value;
    for (const html of [
      decline + decline,
      '<button type="button">Accept all</button>',
      "<form><button>Decline all</button></form>",
      '<a role="button" href="/other">Decline all</a>',
      '<button type="button" aria-label="Accept all">Decline all</button>',
      decline + '<div style="position:fixed;inset:0;background:white"></div>',
    ]) {
      await setup(html);
      // When: the test browser looks for a uniquely reviewed decline action.
      // Then: unclear, obscured and unsafe choices are left untouched.
      expect(await prepareCookies(browser, sessionId, lab.origin, ["Decline all"])).toBe(false);
      expect(await confirm()).toBe(0);
    }
    // And: an explicit cookie refusal can prepare a signed-out page without accepting optional cookies.
    for (const [choice, markup] of [
      ["Decline Cookies", '<div id="cookie-banner"><button>Decline Cookies</button></div>'],
      ["Reject all", '<div role="dialog">Cookies <a role="button">Reject all</a></div>'],
    ] as const) {
      await setup(markup + '<button type="button">Accept all</button>');
      expect(await prepareCookies(browser, sessionId, lab.origin, [choice])).toBe(true);
      expect(await confirm()).toBe(1);
    }
    // And: never click a generic rejection, a navigation or an associated submitter.
    for (const html of [
      '<a role="button">Reject all</a>',
      '<div role="dialog">Cookies <a href="/" role="button">Reject all</a></div>',
      '<div role="dialog">Invitations<a role="button">Reject all</a></div>',
      '<form id="f"></form><div id="cookie-banner"><button form="f">Decline Cookies</button></div>',
    ]) {
      await setup(html);
      expect(
        await prepareCookies(browser, sessionId, lab.origin, [
          html.includes("Decline") ? "Decline Cookies" : "Reject all",
        ]),
      ).toBe(false);
      expect(await confirm()).toBe(0);
    }
    // And: only a matching origin and a single explicit decline followed by a shadow dialog close qualify.
    await setup(decline + '<div id="modal"></div>');
    await browser.call(
      "Runtime.evaluate",
      {
        expression: `document.querySelector("#modal").attachShadow({mode:"open"}).innerHTML='<a href="#" role="button">Close</a>'`,
      },
      sessionId,
    );
    expect(
      await prepareCookies(browser, sessionId, "https://other.example.test", ["Decline all"]),
    ).toBe(false);
    expect(await prepareCookies(browser, sessionId, lab.origin, ["Accept all"])).toBe(false);
    // And: an unrelated Close in another component is never clicked.
    expect(await prepareCookies(browser, sessionId, lab.origin, ["Decline all", "Close"])).toBe(
      false,
    );
    expect(await confirm()).toBe(0);
    await setup('<div id="consent"></div>');
    await browser.call(
      "Runtime.evaluate",
      {
        expression: `const root=document.querySelector("#consent").attachShadow({mode:"open"});
      root.innerHTML='<a href="#" role="button">DECLINE ALL</a>';
      root.querySelector("a").onclick=()=>{root.innerHTML='<a href="#" role="button">close</a>'}`,
      },
      sessionId,
    );
    expect(await prepareCookies(browser, sessionId, lab.origin, ["Decline all", "Close"])).toBe(
      true,
    );
    expect(await confirm()).toBe(2);

    // Given: the test browser can decline optional cookies through a preference manager.
    const save = ["Cookie Consent Manager.", "Save Settings"];
    const choices = '<input type="checkbox">'.repeat(6);
    const manager =
      '<div id="cookie-notice"><a href="javascript:void(0);">Cookie Consent Manager.</a>';
    const saveButton = "<button>Save Settings</button></div>";
    // When: a default opts in, a control disappears or saving could submit a form.
    // Then: the test never saves preferences or sends a form.
    for (const html of [
      choices.replace('type="checkbox"', 'type="checkbox" checked'),
      choices.slice(0, choices.lastIndexOf("<")),
      choices + "<form>",
    ]) {
      await setup(manager + html + saveButton);
      expect(await prepareCookies(browser, sessionId, lab.origin, save)).toBe(false);
      expect(await confirm()).toBeLessThanOrEqual(1);
    }
    // And: only a complete set of unchecked controls or an explicit necessary-only action qualifies.
    await setup(manager + choices + saveButton);
    expect(await prepareCookies(browser, sessionId, lab.origin, save)).toBe(true);
    expect(await confirm()).toBe(2);
    await setup(
      '<div id="onetrust-banner-sdk"><button>Customize settings</button><button>Allow necessary</button></div>',
    );
    expect(
      await prepareCookies(browser, sessionId, lab.origin, [
        "Customize settings",
        "Allow necessary",
      ]),
    ).toBe(true);
    expect(await confirm()).toBe(2);

    // When: a reviewer requests evidence of a recognized but blocked form.
    await browser.call(
      "Runtime.evaluate",
      {
        expression: `document.body.innerHTML='<form><input type="email" placeholder="private"></form>'`,
      },
      sessionId,
    );
    expect(await browser.dispatch(worker.sessionId, "review")).toEqual([
      { role: "username", state: "non_post" },
    ]);

    // Then: the outline is visible with no page copy or field contents in the report.
    const host = await browser.call(
      "Runtime.evaluate",
      {
        expression: '!!document.querySelector("[data-gbb-field-preview]")',
      },
      sessionId,
    );
    expect(host.result.value).toBe(true);
    expect(await browser.dispatch(worker.sessionId, "confirm")).toBe(true);

    const screenshot = await reviewScreenshot(browser, worker.sessionId, sessionId);
    expect(screenshot.fields).toEqual([{ role: "username", state: "non_post" }]);
    expect(screenshot.image.byteLength).toBeGreaterThan(1000);

    // And: replacing the form invalidates the screenshot before it can be retained.
    await browser.call(
      "Runtime.evaluate",
      { expression: "document.body.replaceChildren()" },
      sessionId,
    );
    expect(await browser.dispatch(worker.sessionId, "confirm")).toBe(false);

    // When: a native GET, a missing method with named controls and an override look alike.
    await browser.call(
      "Runtime.evaluate",
      {
        expression: `document.body.innerHTML='<form method="get"><input type="email"></form><form id="other"><input type="email"></form><textarea form="other" name="extra"></textarea><form><input type="email"><button formmethod="post">Continue</button></form><form action="/support"><input type="email"></form>'`,
      },
      sessionId,
    );

    // Then: the reviewer sees why each form was withheld, without a control name or target URL.
    expect(await browser.dispatch(worker.sessionId, "review")).toEqual([
      { role: "username", state: "explicit_get" },
      { role: "username", state: "named_control" },
      { role: "username", state: "override" },
      { role: "username", state: "destination" },
    ]);

    // And: diagnostics alone cannot make any of those fields selectable.
    expect(validateObservation(await browser.dispatch(worker.sessionId, {}))).toMatchObject({
      status: "observed",
      hints: [],
      unavailable: ["username"],
    });

    // When: an overlay masks a login and a password-manager helper has only padding.
    await browser.call(
      "Runtime.evaluate",
      {
        expression: `document.body.innerHTML='<form method="post" aria-hidden="true"><input autocomplete="username webauthn"><input type="password" style="width:0;height:0;padding:10px"></form>'`,
      },
      sessionId,
    );
    const blockedRoles = validateObservation(await browser.dispatch(worker.sessionId, {}));

    // Then: the broad comparator records the helper but the receiver provides no handles.
    expect(blockedRoles).toEqual({
      status: "observed",
      hints: ["webauthn"],
      markers: ["username", "webauthn", "password"],
      unavailable: ["username"],
      conditions: ["aria_hidden", "empty_content"],
    });

    // When: an entry page contains a generic text box and a separate embedded panel.
    await browser.call(
      "Runtime.evaluate",
      {
        expression: `document.body.innerHTML='<iframe width="350" height="250"></iframe><form><input type="text"></form>'`,
      },
      sessionId,
    );
    // Then: the check can explain the scope without inferring an account role or inspecting the panel.
    expect(validateObservation(await browser.dispatch(worker.sessionId, {}))).toMatchObject({
      status: "observed",
      hints: [],
      markers: [],
      unavailable: [],
      conditions: expect.arrayContaining(["embedded_panel", "text_control", "non_post"]),
    });

    // And: a synthetic same-origin POST issued by the local page is blocked before the server.
    const blocked = await browser.call(
      "Runtime.evaluate",
      {
        expression: "fetch(location.href,{method:'POST'}).then(()=>false,()=>true)",
        awaitPromise: true,
        returnByValue: true,
      },
      sessionId,
    );
    expect(blocked.result.value).toBe(true);
    expect(lab.counters.posts).toBe(0);
    // When: the destination displays an email box on an HTTP error page.
    // The response code can arrive before Chrome has committed the new page.
    await browser.call("Page.enable", {}, sessionId);
    let loaded = false;
    const unsubscribe = browser.onEvent!((event) => {
      if (event.sessionId === sessionId && event.method === "Page.loadEventFired") loaded = true;
    });
    await browser.call("Page.navigate", { url: lab.origin + "/fixture/denied" }, sessionId);
    const until = Date.now() + 3000;
    while (
      (!loaded || (await browser.dispatch(worker.sessionId, {})).status !== "http_error") &&
      Date.now() < until
    )
      await Bun.sleep(50);
    unsubscribe();
    expect(loaded).toBe(true);
    const failed = await reviewScreenshot(browser, worker.sessionId, sessionId, 403);

    // Then: the evidence preserves the response without attributing fields to an error page.
    expect(failed.code).toBe(403);
    expect(failed.fields).toEqual([]);
    expect(failed.image.byteLength).toBeGreaterThan(1000);

    // And: an unrelated foreground tab cannot replace the original observation.
    const other = await browser.call("Target.createTarget", { url: lab.origin + "/standard" });
    await browser.call("Target.activateTarget", { targetId: other.targetId });
    await Bun.sleep(200);
    expect(await browser.dispatch(worker.sessionId, {})).toEqual({ status: "navigation_error" });
    expect(await browser.dispatch(worker.sessionId, "review")).toEqual({
      status: "navigation_error",
    });
  } finally {
    await browser?.stop();
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 20000);

test("the signed-out provider review only opens the unique GitHub choice at the Travis CI entry", async () => {
  // Given: Chrome serves a synthetic provider screen locally even for the public entry URL.
  const { chooseGitHub } = await import("../../../scripts/review-entries.ts");
  const scratch = await mkdtemp(join(tmpdir(), "gbb-provider-"));
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = join(scratch, "extension");
    await buildProbe(extension);
    const chrome = (browser = await launchChromium(extension, join(scratch, "profile")));
    const worker = await chrome.worker();
    const { targetId } = await chrome.call("Target.createTarget", { url: "about:blank" });
    await chrome.call("Target.activateTarget", { targetId });
    const { sessionId: page } = await chrome.call("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    expect(await chrome.dispatch(worker.sessionId, "guard")).toBe(true);
    chrome.onEvent!(({ method, sessionId, params }) => {
      if (sessionId === page && method === "Fetch.requestPaused")
        void chrome.call(
          "Fetch.fulfillRequest",
          {
            requestId: params!.requestId,
            responseCode: 200,
            responseHeaders: [{ name: "content-type", value: "text/html" }],
            body: Buffer.from('<!doctype html><link rel="icon" href="data:,"><body>Ready').toString(
              "base64",
            ),
          },
          page,
        );
    });
    await chrome.call("Fetch.enable", {}, page);
    await chrome.call("Page.navigate", { url: "https://app.travis-ci.com/signin" }, page);
    const evaluate = async (expression: string) =>
      (await chrome.call("Runtime.evaluate", { expression }, page)).result.value;
    for (let i = 0; i < 60 && !(await evaluate("document.body?.innerText==='Ready'")); i++)
      await Bun.sleep(50);
    expect(await evaluate("document.body?.innerText")).toBe("Ready");
    const button = '<button type="button">Sign in with GitHub</button>';
    for (const html of [
      button + button,
      "<form>" + button + "</form>",
      button.replace('button"', 'submit"'),
      button.replace('button"', 'button" aria-label="Authorize"'),
      button + '<div style="position:fixed;inset:0"></div>',
      button + "Verify you are human",
      button + "<iframe></iframe>",
      button + "<input>",
      button + '<div role="dialog">Continue</div>',
    ]) {
      await evaluate(
        `document.body.innerHTML=${JSON.stringify(html)}; window.actions=0;document.body.onclick=()=>window.actions++`,
      );
      // When: a provider choice is ambiguous, obscured or appears alongside a human check.
      // Then: the browser leaves all controls untouched.
      expect(await chooseGitHub(chrome, page)).toBe(false);
      expect(await evaluate("window.actions")).toBe(0);
    }
    // And: the same non-submit control on another route cannot authorize a click.
    await evaluate(
      `document.body.innerHTML=${JSON.stringify(button)}; history.replaceState(null,"","/other")`,
    );
    expect(await chooseGitHub(chrome, page)).toBe(false);
    expect(await evaluate("window.actions")).toBe(0);
    await evaluate(
      'history.replaceState(null,"","/signin"); document.body.insertAdjacentHTML("beforeend", \'<div role="dialog">Cookie settings</div>\')',
    );
    expect(await chooseGitHub(chrome, page)).toBe(true);
    expect(await evaluate("window.actions")).toBe(1);
  } finally {
    await browser?.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 20000);
