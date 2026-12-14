import { expect } from "bun:test";

import type { FieldDiscovery, FieldRole } from "@salir/gbb-common/browser";

import type { startHttpsLoginLab } from "../../../login-lab/src/https-fixture.ts";
import type { launchChromium } from "../chromium.ts";

export async function runOidcJourney({
  agent,
  lab,
  fields,
  fill,
  tool,
  selectProviderAccount,
  connection,
}: {
  agent: Awaited<ReturnType<typeof launchChromium>>;
  lab: Awaited<ReturnType<typeof startHttpsLoginLab>>;
  fields: (role: FieldRole) => Promise<FieldDiscovery>;
  fill: (mode: "login" | FieldRole, automatic: boolean) => Promise<void>;
  tool: (
    name: string,
    args: object,
  ) => Promise<{ state: string; count?: number; candidates?: FieldDiscovery[] }>;
  selectProviderAccount: () => Promise<void>;
  connection: string;
}) {
  // Given: the relying party rejects an anonymous request on its own site.
  const application = "https://workspace.company.test:" + lab.port;
  const { targetId } = await agent.call("Target.createTarget", {
    url: application + "/oidc/session",
  });
  await agent.call("Target.activateTarget", { targetId });
  const { sessionId } = await agent.call("Target.attachToTarget", { targetId, flatten: true });
  // Only booleans leave the page. Never return the callback address, headers, DOM or input values.
  const check = async (expression: string) => {
    const value = await agent.call(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
    );
    return value.result?.value === true;
  };
  const wait = async (expression: string, stage: string) => {
    const end = Date.now() + 12000;
    do {
      if (await check(expression).catch(() => false)) return;
      await Bun.sleep(75);
    } while (Date.now() < end);
    throw new Error("OIDC_" + stage);
  };
  const verifySession = (status: number) =>
    `location.href===${JSON.stringify(application + "/oidc/session")}&&fetch('/oidc/session',{cache:'no-store'}).then(r=>r.status===${status}&&!r.redirected)`;
  await wait(verifySession(401), "ANONYMOUS");

  // When: the agent finds no workspace account, it follows the application's organization picker.
  await agent.call("Page.navigate", { url: application + "/oidc/organizations" }, sessionId);
  await wait(
    `location.origin===${JSON.stringify(application)}&&!!document.querySelector("select[name=organization]")`,
    "ORGANIZATION",
  );
  const accounts = await tool("bitwarden_browser_accounts", { connection, website: application });
  if (accounts.state !== "ready" || accounts.count !== 0)
    throw new Error("OIDC_WORKSPACE_ACCOUNTS");
  // An absent document listener also yields an empty candidate list. Require a positive observation.
  const deadline = Date.now() + 5000;
  for (;;) {
    const picker = await tool("bitwarden_browser_fields", { connection, website: application });
    if (picker.state === "ready" && picker.candidates?.length) {
      expect(picker.candidates.length).toBe(1);
      const observed = picker.candidates[0]!;
      expect(observed.top_origin).toBe(application);
      expect(observed.frames.length).toBe(1);
      const frame = observed.frames[0]!;
      expect(frame.origin_chain).toEqual([application]);
      expect(frame.fields.length).toBe(0);
      expect(frame.unavailable_roles).toBeUndefined();
      expect(frame.webauthn_autocomplete).toBeUndefined();
      break;
    }
    if (Date.now() >= deadline) throw new Error("OIDC_PICKER_DISCOVERY");
    await Bun.sleep(75);
  }
  expect(
    await check(
      "(()=>{const picker=document.querySelector('select');picker.value='gbb';picker.form.requestSubmit();return true})()",
    ),
  ).toBe(true);

  // Then: the provider has distinct eligible accounts and the owner approves a login there.
  const provider = `location.origin===${JSON.stringify(lab.origin)}&&document.readyState==='complete'`;
  await wait(
    provider + "&&!!document.querySelector('#kc-form-login input[type=password]')",
    "LOGIN",
  );
  await selectProviderAccount();
  const login = await fields("username");
  expect(login.frames[0]!.fields.some((field) => field.role_hints.includes("password"))).toBe(true);
  await fill("login", false);
  expect(await check(provider + "&&(document.querySelector('#kc-login').click(),true)")).toBe(true);

  // Then: a new provider document needs a separate authenticator decision.
  await wait(provider + "&&!!document.querySelector('input[name=otp]')", "AUTHENTICATOR");
  const otp = await fields("totp");
  expect(otp.discovery_id !== login.discovery_id).toBe(true);
  expect(otp.frames[0]!.fields.some((field) => field.role_hints.includes("password"))).toBe(false);
  await fill("totp", false);
  expect(
    await check(
      provider + "&&(document.querySelector('input[name=otp]').form.requestSubmit(),true)",
    ),
  ).toBe(true);

  // And: an independent application request succeeds only after the signed identity was verified.
  await wait(verifySession(200), "SESSION");
  expect((await tool("bitwarden_browser_fields", { connection, website: lab.origin })).state).toBe(
    "unavailable",
  );
}
