/// <reference lib="dom" />
import { APPLE_ACCOUNT, APPLE_SIGN_IN } from "@salir/gbb-common/browser";

export function appleChild(page: Document): boolean {
  const view = page.defaultView;
  return (
    !!view &&
    view !== view.top &&
    view.parent === view.top &&
    view.origin === APPLE_SIGN_IN &&
    page.location.origin === APPLE_SIGN_IN &&
    page.location.ancestorOrigins.length === 1 &&
    page.location.ancestorOrigins[0] === APPLE_ACCOUNT
  );
}

// A staged account prompt can have an accessible name without a name attribute,
// native label or username autocomplete. Never infer a login from nearby text.
export function accountPrompt(page: Document): { input: HTMLInputElement; label: Element } | null {
  const inputs = page.querySelectorAll("input");
  if (inputs.length > 2) return null;
  const [input, password] = inputs;
  if (
    !input ||
    input.type !== "text" ||
    !input.required ||
    input.autocomplete !== "off" ||
    !/^account(?:[-_]?name)?(?:[-_](?:text[-_]?)?field|[-_]entry)?$/i.test(input.id) ||
    input.form ||
    input.matches(
      "[name],[form],[aria-label],[aria-describedby],[placeholder],[title],[readonly],:disabled,[list]",
    ) ||
    input.labels?.length ||
    input.maxLength === 1 ||
    (password &&
      (password.type !== "password" ||
        password.form ||
        password.autocomplete !== "current-password" ||
        !password.closest('[aria-hidden="true"]')))
  )
    return null;
  const id = input.getAttribute("aria-labelledby")?.trim();
  if (!id || id.length > 160 || /\s/.test(id)) return null;
  const labels = page.querySelectorAll("#" + page.defaultView!.CSS.escape(id));
  // A visible floating label can itself be aria-hidden while explicitly
  // referenced by the input. The input and its ancestors still require full visibility.
  const label = labels[0];
  if (
    labels.length !== 1 ||
    !label ||
    label.id !== id ||
    label.parentElement !== input.parentElement ||
    !label.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) ||
    label.closest("[hidden],[inert]") ||
    !/^email or phone number$/i.test(label.textContent.trim())
  )
    return null;
  return { input, label };
}
