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
  } finally {
    await browser?.stop();
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
  }
});
