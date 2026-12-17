/// <reference lib="dom" />
import { conflictingField, loginRole, type ScriptLogin } from "./login-role.ts";

// Wording that turns an apparent sign-in into account creation. Local veto only:
// a missing match proves nothing, so localized pages still rely on the field roles.
const ACCOUNT_CREATION =
  /regist|sign[-_\s]?up|create[-_\s]?(?:an?[-_\s]?)?account|new[-_\s]?account/i;
const SCAN_LIMIT = 512;

function creation(value: string | null | undefined): boolean {
  return !!value && ACCOUNT_CREATION.test(value.slice(0, SCAN_LIMIT));
}

function shadows(key: string | null): boolean {
  return !!key && key in HTMLFormElement.prototype;
}

/**
 * An ordinary script-driven sign-in: a form with no method and no action that the
 * page submits with its own requests. Run only after the caller has ruled out an
 * explicit method, destination attributes, a base URL, child documents, image
 * submitters, submission overrides and `dirname`, and has capped the control count.
 * The layout then only has to name exactly one account and at most one current
 * password, without a competing credential purpose. Fill installs the same
 * `method="dialog"` and form-data guard as every other named layout, so every
 * control, including hidden inputs, checkboxes and buttons, is bound here.
 */
export function scriptedLogin(form: HTMLFormElement, controls: Element[]): ScriptLogin | null {
  if (
    form.closest("dialog") ||
    form.matches("[is],[action]") ||
    ["id", "name", "aria-label"].some((key) => creation(form.getAttribute(key)))
  )
    return null;
  const names: string[] = [];
  const fields: HTMLInputElement[] = [];
  const submitters: Element[] = [];
  for (const control of controls) {
    const name = control.getAttribute("name");
    // External or [form]-associated controls and shadowing names or IDs could
    // change what the guard and the receiver's own form reads refer to.
    if (
      !form.contains(control) ||
      control.matches("[form],[is],[popovertarget],[commandfor]") ||
      shadows(control.id) ||
      shadows(name)
    )
      return null;
    if (name !== null) names.push(name);
    if (control instanceof HTMLFieldSetElement) continue;
    if (control instanceof HTMLButtonElement) {
      if (name !== null || (control.type !== "submit" && control.type !== "button")) return null;
      if (creation(control.textContent) || creation(control.getAttribute("aria-label")))
        return null;
      if (control.type === "submit") submitters.push(control);
      continue;
    }
    if (!(control instanceof HTMLInputElement) || control.matches("[readonly],[multiple]"))
      return null;
    if (control.type === "hidden" || control.type === "checkbox") continue;
    if (control.type === "submit" || control.type === "button") {
      if (name !== null || creation(control.getAttribute("value"))) return null;
      if (control.type === "submit") submitters.push(control);
      continue;
    }
    if (control.matches(":disabled")) return null;
    fields.push(control);
  }
  if (
    submitters.length > 1 ||
    names.some((name) => !name.trim()) ||
    new Set(names).size !== names.length
  )
    return null;

  const accounts = fields.filter((field) => field.type !== "password");
  const secrets = fields.filter((field) => field.type === "password");
  const account = accounts[0];
  const password = secrets[0];
  // A second password, a new-password purpose or any other text box means
  // registration, a password change or an unknown step: keep withholding.
  if (
    !account ||
    accounts.length !== 1 ||
    secrets.length > 1 ||
    !["text", "email"].includes(account.type) ||
    !["text", "email"].includes(account.getAttribute("type")?.toLowerCase() ?? "text") ||
    loginRole(account) !== "username" ||
    conflictingField(account, "username") ||
    (password && loginRole(password) !== "password") ||
    [account, password].some((field) =>
      Array.from(field?.labels ?? [])
        .slice(0, 8)
        .some((label) => creation(label.textContent)),
    )
  )
    return null;

  // A password kept for the next step is guarded but never selected. The live
  // rendering is checked again on every revalidation, so a reveal needs fresh discovery.
  const rendered =
    !!password &&
    password.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    !password.closest("[inert],[hidden]");
  const submit = submitters[0];
  return {
    account,
    ...(rendered ? { password } : {}),
    pairedLabel: false,
    guardedControls: controls.map((element) => ({ element, name: element.getAttribute("name") })),
    ...(submit instanceof HTMLButtonElement ? { submit } : {}),
  };
}
