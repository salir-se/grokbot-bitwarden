/// <reference lib="dom" />
import { conflictingField, loginRole, type ScriptLogin } from "./login-role.ts";

// Only the caller's top-level, override-free forms reach this check. A matched
// layout still needs approval and the native form-data guard before any input.
function labelled(input: HTMLInputElement, pattern: RegExp) {
  const labels = input.labels;
  if (!labels || labels.length > 1 || input.hasAttribute("aria-labelledby")) return false;
  const evidence = [labels[0]?.textContent, input.getAttribute("aria-label")].filter(
    (v) => v != null,
  );
  return evidence.length > 0 && evidence.every((v) => v.length <= 100 && pattern.test(v.trim()));
}

function submitText(button: HTMLButtonElement, pattern: RegExp) {
  const text = button.innerText.trim();
  const accessible = button.getAttribute("aria-label");
  return (
    text.length <= 64 &&
    pattern.test(text) &&
    !button.hasAttribute("aria-labelledby") &&
    (accessible === null || pattern.test(accessible.trim()))
  );
}

const email = /^(?:enter your )?email(?: address)?:?$/i;
const identity = /^email or username$/i;
const password = /^(?:enter your )?password:?$/i;
const signIn = /^(?:log in|sign in|login)$/i;
const continueEmail = /^continue with email$/i;
const example = /^[a-z0-9._+-]+@[a-z0-9.-]+$/i;

function accountStep(
  account: HTMLInputElement,
  controls: Element[],
  submit: HTMLButtonElement,
  dialog: boolean,
  action: string | null,
) {
  const hint = account.autocomplete;
  const placeholder = account.placeholder;
  if (dialog)
    return (
      action === "" &&
      controls.length === 3 &&
      controls[0] === account &&
      controls[1] === submit &&
      controls[2] instanceof HTMLButtonElement &&
      account.type === "email" &&
      !account.hasAttribute("name") &&
      account.required &&
      hint === "email" &&
      labelled(account, email) &&
      /^enter your email$/i.test(placeholder) &&
      submitText(submit, continueEmail)
    );
  if (action !== null) return false;
  const [first, second, last] = controls;
  if (controls.length === 2 && first === account && second === submit) {
    if (account.type === "email")
      return (
        account.name === "email" &&
        account.required &&
        hint === "email" &&
        labelled(account, email) &&
        email.test(placeholder) &&
        submitText(submit, continueEmail)
      );
    if (account.name === "login")
      return (
        !hint &&
        identity.test(placeholder) &&
        labelled(account, identity) &&
        submitText(submit, signIn)
      );
    return (
      account.name === "email" &&
      hint === "username" &&
      example.test(placeholder) &&
      labelled(account, /^email\s*forgot password\?$/i) &&
      submitText(submit, /^$/) &&
      !submit.getClientRects().length
    );
  }
  if (controls.length !== 3 || last !== submit) return false;
  if (first instanceof HTMLFieldSetElement)
    return (
      second === account &&
      account.type === "text" &&
      account.name === "email" &&
      hint === "username" &&
      !placeholder &&
      !account.labels?.length &&
      !account.hasAttribute("aria-label") &&
      !first.matches("[name],[aria-label],[aria-labelledby]") &&
      !first.querySelector("legend") &&
      first.contains(account) &&
      !first.contains(submit) &&
      submitText(submit, signIn)
    );
  if (account.type !== "email") return false;
  if (first instanceof HTMLInputElement && first.type === "hidden")
    return (
      !!first.name &&
      second === account &&
      account.name === "email" &&
      !hint &&
      labelled(account, email) &&
      example.test(placeholder) &&
      submitText(submit, /^continue$/i)
    );
  if (first !== account || !(second instanceof HTMLInputElement)) return false;
  if (second.type === "checkbox")
    return (
      !second.name &&
      labelled(second, /^remember me$/i) &&
      account.name === "email" &&
      hint === "on" &&
      labelled(account, email) &&
      example.test(placeholder) &&
      submitText(submit, signIn)
    );
  return (
    second.type === "hidden" &&
    !!second.name &&
    !account.hasAttribute("name") &&
    hint === "off" &&
    !account.labels?.length &&
    !account.hasAttribute("aria-label") &&
    /^enter your email address…$/i.test(placeholder) &&
    submitText(submit, continueEmail)
  );
}

export function guardedLogin(
  form: HTMLFormElement,
  controls: Element[],
  dialog: boolean,
  base: Element | null,
): ScriptLogin | null {
  if (
    form.closest("dialog") ||
    form.hasAttribute("is") ||
    controls.some(
      (c) =>
        !form.contains(c) ||
        c.matches("[form],[is],[readonly],[multiple],[popovertarget],[commandfor]") ||
        // An unnamed submit button can shadow form.submit by ID. The
        // receiver never calls that method or uses a control named submit.
        (c.id in HTMLFormElement.prototype &&
          !(
            c instanceof HTMLButtonElement &&
            c.type === "submit" &&
            c.id === "submit" &&
            controls.length === 2 &&
            controls[0] instanceof HTMLInputElement &&
            controls[0].name === "login"
          )) ||
        (c.getAttribute("name") ?? "") in HTMLFormElement.prototype ||
        (c instanceof HTMLButtonElement
          ? c.hasAttribute("name") ||
            !["button", "submit"].includes(c.type) ||
            (c.type !== "submit" && c.disabled)
          : !(c instanceof HTMLInputElement || c instanceof HTMLFieldSetElement) ||
            c.matches(":disabled")),
    )
  )
    return null;
  const inputs = controls.filter((e): e is HTMLInputElement => e instanceof HTMLInputElement);
  const names = inputs.filter((e) => e.hasAttribute("name")).map((e) => e.name);
  if (names.some((k) => !k.trim()) || new Set(names).size !== names.length) return null;
  const fields = inputs.filter((e) => e.type !== "hidden" && e.type !== "checkbox");
  const [account, secret] = fields;
  if (
    !account ||
    fields.length > 2 ||
    !["text", "email"].includes(account.type) ||
    loginRole(account) !== "username" ||
    !["email", "text"].includes(account.getAttribute("type")?.toLowerCase() ?? "text") ||
    conflictingField(account, "username") ||
    fields.some(
      (e) =>
        e.maxLength === 1 ||
        e.matches('[aria-labelledby],[aria-disabled="true" i],[title]:not([title=""])'),
    ) ||
    (secret &&
      (secret.type !== "password" ||
        loginRole(secret) !== "password" ||
        conflictingField(secret, "password") ||
        secret.name !== "password" ||
        !labelled(secret, password) ||
        (secret.placeholder && !password.test(secret.placeholder))))
  )
    return null;
  const submits = controls.filter(
    (c): c is HTMLButtonElement => c instanceof HTMLButtonElement && c.type === "submit",
  );
  if (submits.length > 1) return null;
  const submit = submits[0];
  const action = form.getAttribute("action");
  if (base) {
    const doc = form.ownerDocument;
    const url = new URL(doc.baseURI);
    const path = base.getAttribute("href");
    if (
      dialog ||
      doc.querySelectorAll("base[href]").length !== 1 ||
      url.origin !== doc.location.origin ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      path !== (action === "#" ? "./" : "/")
    )
      return null;
    if (!secret) {
      if (
        action !== null ||
        controls.length !== 1 ||
        account.type !== "text" ||
        account.name !== "emailOrUsername" ||
        account.autocomplete !== "username webauthn" ||
        !labelled(account, identity) ||
        !identity.test(account.placeholder)
      )
        return null;
    } else if (
      !submit ||
      controls[0] !== account ||
      controls[1] !== secret ||
      account.name !== "email" ||
      !labelled(account, email) ||
      !submitText(submit, signIn) ||
      inputs.length !== 2 ||
      controls.slice(2).some((c) => !(c instanceof HTMLButtonElement)) ||
      secret.autocomplete ||
      !(
        (action === "#" &&
          controls.length === 3 &&
          account.type === "email" &&
          account.autocomplete === "email" &&
          !account.placeholder &&
          secret.getAttribute("autocomplete") === "password") ||
        (action === null &&
          controls.length === 7 &&
          controls[3] === submit &&
          account.type === "text" &&
          !account.autocomplete &&
          email.test(account.placeholder) &&
          password.test(secret.placeholder))
      )
    )
      return null;
  } else if (!submit) return null;
  else if (!secret) {
    if (!accountStep(account, controls, submit, dialog, action)) return null;
  } else {
    if (
      action !== null ||
      account.type !== "email" ||
      account.name !== "email" ||
      account.autocomplete !== "email" ||
      !labelled(account, email) ||
      secret.autocomplete !== "current-password" ||
      controls[0] !== account ||
      controls[1] !== secret ||
      controls.at(-1) !== submit ||
      !(
        controls.length === 3 ||
        (controls.length === 4 && controls[2] instanceof HTMLButtonElement)
      )
    )
      return null;
    if (dialog) {
      if (
        controls.length !== 4 ||
        !example.test(account.placeholder) ||
        secret.placeholder ||
        !submitText(submit, signIn)
      )
        return null;
    } else if (
      !account.required ||
      !secret.required ||
      !email.test(account.placeholder) ||
      !password.test(secret.placeholder) ||
      !submitText(submit, /^(?:log in(?: to sentry)?|sign in)$/i)
    )
      return null;
  }
  return {
    account,
    ...(secret ? { password: secret } : {}),
    pairedLabel: false,
    guardedControls: controls.map((element) => ({ element, name: element.getAttribute("name") })),
    ...(base ? { base, baseURI: form.ownerDocument.baseURI } : {}),
    ...(submit ? { submit } : {}),
  };
}
