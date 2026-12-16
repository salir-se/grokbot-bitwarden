/// <reference lib="dom" />
import { formControls } from "./dom-controls.ts";
import { loginRole, type ScriptLogin } from "./login-role.ts";

export interface RecoveryBinding {
  controls: Element[];
  login: HTMLButtonElement;
}

// Ubuntu One's existing-account form has two native POST destinations. Match
// the whole layout and both fixed relative routes, never just a button label.
export function recoveryLogin(
  form: HTMLFormElement,
): (ScriptLogin & { recovery: RecoveryBinding }) | null {
  const doc = form.ownerDocument;
  if (
    !form.isConnected ||
    form.getRootNode() !== doc ||
    doc.defaultView !== doc.defaultView?.top ||
    form.getAttribute("method")?.toLowerCase() !== "post" ||
    form.getAttribute("action") !== "/+login" ||
    form.matches("[target],[enctype],[novalidate]") ||
    doc.querySelector("base[href],base[target]")
  )
    return null;
  const controls = formControls(form);
  const [context, account, create, existing, password, login, recover, extra] = controls;
  if (
    controls.length !== 8 ||
    controls.some(
      (c) =>
        !form.contains(c) ||
        c.matches("[form],[formtarget],[formmethod],[formenctype],[dirname],:disabled") ||
        (c !== recover && c.matches("[formaction],[formnovalidate]")),
    ) ||
    !(context instanceof HTMLInputElement && context.type === "hidden") ||
    !(
      account instanceof HTMLInputElement &&
      account.type === "email" &&
      loginRole(account) === "username"
    ) ||
    !(create instanceof HTMLInputElement && create.type === "radio" && !create.checked) ||
    !(existing instanceof HTMLInputElement && existing.type === "radio" && existing.checked) ||
    !existing.name ||
    existing.name !== create.name ||
    !(
      password instanceof HTMLInputElement &&
      password.type === "password" &&
      loginRole(password) === "password"
    ) ||
    !(
      login instanceof HTMLButtonElement &&
      login.type === "submit" &&
      /^log in$/i.test(login.textContent.trim())
    ) ||
    !(
      recover instanceof HTMLInputElement &&
      recover.type === "submit" &&
      recover.value === "Forgot your password?" &&
      recover.getAttribute("formaction") === "/+forgot_password"
    ) ||
    !(
      extra instanceof HTMLInputElement &&
      extra.type === "text" &&
      !extra.checkVisibility({ checkVisibilityCSS: true })
    )
  )
    return null;
  // Image submitters are not in HTMLFormElement.elements.
  for (const image of doc.querySelectorAll<HTMLInputElement>('input[type="image" i]'))
    if (image.form === form) return null;
  return { account, password, pairedLabel: false, recovery: { controls, login } };
}

export function sameRecovery(a?: RecoveryBinding, b?: RecoveryBinding): boolean {
  return a === b || !!(a && b && a.controls.every((control, i) => control === b.controls[i]));
}

const guarded = new WeakMap<HTMLFormElement, RecoveryBinding>();

function current(form: HTMLFormElement, binding: RecoveryBinding) {
  try {
    return sameRecovery(binding, recoveryLogin(form)?.recovery);
  } catch {
    return false;
  }
}

// A click or requestSubmit() must name the original Log In button. A native
// submit() bypasses this event, so check the destination again at serialization.
function restrictSubmit(event: SubmitEvent) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const binding = guarded.get(form);
  if (binding && (event.submitter !== binding.login || !current(form, binding))) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}

function restrictData(event: FormDataEvent) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const binding = guarded.get(form);
  if (binding && !current(form, binding))
    for (const key of new Set(event.formData.keys())) event.formData.delete(key);
}

export function guardRecovery(form: HTMLFormElement, binding: RecoveryBinding) {
  const view = form.ownerDocument.defaultView!;
  view.addEventListener("submit", restrictSubmit, true);
  view.addEventListener("formdata", restrictData, true);
  guarded.set(form, binding);
}
