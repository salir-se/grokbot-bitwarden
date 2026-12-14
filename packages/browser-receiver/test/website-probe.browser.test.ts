import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildProbe, validateObservation } from "../../../scripts/website-smoke.ts";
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
    // And: an unrelated foreground tab cannot replace the original observation.
    const other = await browser.call("Target.createTarget", { url: lab.origin + "/standard" });
    await browser.call("Target.activateTarget", { targetId: other.targetId });
    await Bun.sleep(200);
    expect(await browser.dispatch(worker.sessionId, {})).toEqual({ status: "navigation_error" });
  } finally {
    await browser?.stop();
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 20000);
