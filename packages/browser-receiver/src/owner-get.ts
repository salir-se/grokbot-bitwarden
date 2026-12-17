/// <reference lib="dom" />
import { ownerGetAction } from "@salir/gbb-common/browser";

import { loginRole, type ScriptLogin } from "./login-role.ts";

// Only after the top-level, form ownership and submission checks. Unlike
// script-only logins this form keeps native GET, so no other role may qualify.
export function reviewedGetLogin(form: HTMLFormElement, controls: Element[]): ScriptLogin | null {
  const { location } = form.ownerDocument;
  const path = ownerGetAction(location.origin);
  const [account, submit] = controls;
  if (
    !path ||
    location.href !== location.origin + "/login" ||
    !form.hasAttribute("action") ||
    form.action !== location.origin + path ||
    controls.length !== 2 ||
    !(account instanceof HTMLInputElement) ||
    !(submit instanceof HTMLButtonElement) ||
    controls.some(
      (control) =>
        !form.contains(control) ||
        control.matches("[form],:disabled,[aria-disabled=true],[formnovalidate]"),
    ) ||
    submit.type !== "submit" ||
    submit.matches("[popovertarget],[commandfor],[aria-labelledby],[aria-label]") ||
    account.matches("[multiple],[aria-labelledby],[aria-label]") ||
    loginRole(account) !== "username" ||
    !submit.getClientRects().length ||
    getComputedStyle(submit).visibility !== "visible"
  )
    return null;
  const terraform = location.origin === "https://app.terraform.io";
  if (
    terraform
      ? account.type !== "text" ||
        account.name !== "login-id" ||
        account.labels?.length !== 1 ||
        account.labels[0]!.textContent?.trim() !== "Email or Username" ||
        submit.hasAttribute("name") ||
        submit.innerText.trim() !== "Continue"
      : account.type !== "email" ||
        account.name !== "login[email]" ||
        account.id !== "login_email" ||
        submit.id !== "login_submit" ||
        submit.name !== "button" ||
        submit.innerText.trim() !== "Next"
  )
    return null;
  return { account, submit, pairedLabel: false, ownerScope: "owner_get" };
}
