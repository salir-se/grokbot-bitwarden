import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildProbe } from "../../../scripts/website-smoke.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { launchChromium } from "./chromium.ts";

// Real form controls are needed for the position-based and page-wide checks.
test("a text box directly before the form's password is the account, wherever else it appears", async () => {
  // Given: the receiver's role check running inside a real page.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-role-"));
  const lab = await startHttpsLoginLab();
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const built = await Bun.build({
      entrypoints: ["role-entry.ts"],
      files: {
        "role-entry.ts": `import { loginRole } from ${JSON.stringify(join(import.meta.dir, "..", "src", "login-role.ts"))};
(globalThis as any).__loginRole = loginRole;`,
      },
      target: "browser",
      format: "iife",
    });
    expect(built.success).toBe(true);
    const source = await built.outputs[0]!.text();
    const extension = join(scratch, "extension");
    await buildProbe(extension);
    browser = await launchChromium(extension, join(scratch, "profile"), undefined, {
      hosts: ["login.example.test"],
      spki: lab.spki,
    });
    const { targetId } = await browser.call("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await browser.call("Target.attachToTarget", { targetId, flatten: true });
    const roles = async (markup: string) =>
      (
        await browser!.call(
          "Runtime.evaluate",
          {
            expression: `document.body.innerHTML=${JSON.stringify(markup)};${source};
              JSON.stringify([...document.querySelectorAll("input")].map((i) => window.__loginRole(i)))`,
            returnByValue: true,
          },
          sessionId,
        )
      ).result.value;

    // When: the account has an unrelated name but sits right before the password.
    // Then: it is the username and the password follows.
    expect(await roles('<form><input name="q1"><input type="password" name="pw"></form>')).toBe(
      '["username","password"]',
    );

    // And: a field that is not adjacent to the password is not guessed.
    expect(
      await roles(
        '<form><input name="q1"><input name="q2"><input type="password" name="pw"></form>',
      ),
    ).toBe('[null,"username","password"]');

    // And: a field before a password that names a different purpose stays unassigned.
    expect(
      await roles(
        '<form><input name="q1" autocomplete="postal-code"><input type="password"></form>',
      ),
    ).toBe('[null,"password"]');

    // And: a bare code or pin is a one-time code only on a page with no password.
    expect(await roles('<form><input name="code"></form>')).toBe('["totp"]');
    expect(await roles('<form><input name="code"></form><input type="password" name="pw">')).toBe(
      '[null,"password"]',
    );

    // And: a search or newsletter form never supplies an account.
    expect(await roles('<form role="search"><input name="q1"><input type="password"></form>')).toBe(
      "[null,null]",
    );

    // And: marketing wording on the field, a sibling or the form keeps the account away.
    for (const markup of [
      '<form><input type="email" placeholder="Newsletter email"></form>',
      '<form class="newsletter-signup" action="/newsletter"><input type="email" name="email"></form>',
      '<form action="/join-newsletter"><input type="email" name="email"></form>',
      '<form><input name="email"><input name="newsletter_optin"></form>',
      '<input name="email" placeholder="Subscribe to our newsletter">',
    ])
      expect(JSON.parse(await roles(markup))[0]).toBeNull();

    // And: a captcha or forgotten-password helper is never the account, even beside the password.
    expect(
      await roles('<form><input name="captcha"><input type="password" name="pw"></form>'),
    ).toBe('[null,"password"]');
    expect(
      await roles(
        '<form><input name="user"><input name="captcha_answer"><input type="password"></form>',
      ),
    ).toBe('["username",null,"password"]');
    expect(await roles('<form><input name="forgot"><input type="password" name="pw"></form>')).toBe(
      '[null,"password"]',
    );

    // And: a masked field naming a card purpose never receives the password.
    expect(await roles('<input type="password" name="x" autocomplete="cc-csc">')).toBe("[null]");
    expect(await roles('<input type="password" name="x" autocomplete="cc-number">')).toBe("[null]");

    // And: a bare code inside a shadow root still sees the password of the surrounding page.
    expect(
      (
        await browser.call(
          "Runtime.evaluate",
          {
            expression: `document.body.innerHTML='<div id="h"></div><input type="password">';
              const root=document.getElementById("h").attachShadow({mode:"open"});
              root.innerHTML='<input name="code">';
              JSON.stringify([window.__loginRole(root.querySelector("input"))])`,
            returnByValue: true,
          },
          sessionId,
        )
      ).result.value,
    ).toBe("[null]");
  } finally {
    await browser?.stop();
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
  }
});
