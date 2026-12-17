/// <reference lib="dom" />
import { CLICKUP_ORIGIN } from "@salir/gbb-common/browser";

import { loginRole, type ScriptLogin } from "./login-role.ts";

// ClickUp resolves relative assets against its CDN. A form without an action
// must still resolve to this document. Never authorize even a relative action.
export function clickUpLogin(
  form: HTMLFormElement,
  controls: Element[],
  base: Element,
): ScriptLogin | null {
  const doc = form.ownerDocument;
  const [account, password, toggle, submit] = controls;
  const cdn = "https://app-cdn.clickup.com/";
  if (
    doc.location.href !== CLICKUP_ORIGIN + "/login" ||
    doc.querySelectorAll("base").length !== 1 ||
    base.getAttribute("href") !== cdn ||
    doc.baseURI !== cdn ||
    form.matches("[action],[is]") ||
    form.closest("dialog") ||
    form.action !== doc.location.href ||
    controls.length !== 4 ||
    controls.some(
      (c) =>
        !form.contains(c) ||
        c.matches(
          "[name],[form],[is],[readonly],[multiple],[popovertarget],[commandfor],[formnovalidate],[aria-labelledby],[hidden]",
        ) ||
        !(c instanceof HTMLButtonElement || c instanceof HTMLInputElement),
    ) ||
    !(account instanceof HTMLInputElement) ||
    !(password instanceof HTMLInputElement) ||
    !(toggle instanceof HTMLButtonElement) ||
    !(submit instanceof HTMLButtonElement) ||
    account.type !== "email" ||
    account.id !== "login-email-input" ||
    account.placeholder !== "Work email" ||
    loginRole(account) !== "username" ||
    password.type !== "password" ||
    password.id !== "password-input" ||
    password.placeholder !== "Password" ||
    loginRole(password) !== "password" ||
    [account, password].some(
      (input) =>
        !input.required ||
        input.labels?.length !== 0 ||
        input.matches(":disabled,[autocomplete],[aria-label],[aria-disabled=true],[title]") ||
        doc.querySelectorAll("#" + input.id).length !== 1,
    ) ||
    toggle.type !== "button" ||
    toggle.disabled ||
    !toggle.getAttribute("aria-label")?.trim() ||
    toggle.innerText.trim() !== "" ||
    submit.type !== "submit" ||
    submit.hasAttribute("aria-label") ||
    submit.innerText.trim() !== "Log In" ||
    [toggle, submit].some(
      (button) =>
        !button.getClientRects().length || getComputedStyle(button).visibility !== "visible",
    )
  )
    return null;
  return {
    account,
    password,
    submit,
    pairedLabel: false,
    base,
    baseURI: doc.baseURI,
    ownerScope: "owner_clickup",
    guardedControls: controls.map((element) => ({ element, name: null })),
  };
}
