import type { FieldRole } from "@salir/gbb-common/browser";

const LOGIN_ID =
  /^(?:user|user[-_]?(?:name|id|login)|e[-_]?mail|login|login[-_]?(?:id|field|fmt)|identifier|identifierId|input[._]username)$/i;
const CODE_ID =
  /^(?:t?otp(?:[-_]?code)?|totp[-_]?token|app[-_]?totp|one[-_]?time[-_]?code|authenticator(?:[-_]?app)?[-_]?code|input[._]TwoFactorCode)$/i;
const OTHER_DELIVERY_METHOD =
  /sms|e[-_\s]?mail|phone|mobile|text[-_\s]?message|whats[-_\s]?app|recovery|back[-_\s]?up/i;
// A password input masks many kinds of data. Include nested Rails and ASP.NET names.
const MASKED_CODE =
  /(?:^|[^a-z0-9])(?:(?:recovery|back[-_\s]?up|sms|e[-_\s]?mail|phone|verification|security|authenticator|one[-_\s]?time|pass)[-_\s]?)?(?:pin|code|token|t?otp)(?![a-z0-9])/i;
const ONE_TIME_PASSWORD = /one[-_\s]?time[-_\s]?password/i;
const CARD_CODE =
  /(?:^|[^a-z0-9])(?:card[-_\s]?)?(?:cvv2?|cvc2?|csc|security[-_\s]?code)(?![a-z0-9])/i;
const NEW_PASSWORD =
  /(?:^|[^a-z0-9])(?:(?:new|confirm|repeat)[-_\s]?(?:your )?password[12]?|password[12]|password[-_\s]?confirm(?:ation)?)(?![a-z0-9])/i;

const OTHER_PURPOSE =
  /(?:password|user[-_\s]?name|payment|credit[-_\s]?card|postal|zip[-_\s]?code|(?:^|[^a-z])pin(?:$|[^a-z]))/i;
const AUTHENTICATOR_LABEL =
  /^(?:enter (?:your |the )?)?(?:authenticator(?: app)?(?: code)?|totp(?: code)?)$/i;
const GROUP = 'fieldset,[role="group"]';

// Read bounded label references in this root only. No page text leaves the receiver.
function conflictingReferences(
  element: Element,
  conflict: (value: string | null) => boolean,
): boolean {
  const root = element.getRootNode() as Document | ShadowRoot;
  for (const attr of ["aria-labelledby", "aria-describedby"]) {
    const references = element.getAttribute(attr);
    if (!references) continue;
    if (references.length > 512) return true;
    const ids = references.trim().split(/\s+/);
    if (
      ids.length > 8 ||
      ids.some((id) => conflict(root.getElementById?.(id)?.textContent ?? null))
    )
      return true;
  }
  return false;
}
function legend(group: Element) {
  return group.querySelector(":scope > legend")?.textContent ?? null;
}

function conflictingField(input: HTMLInputElement, role: "password" | "totp"): boolean {
  const conflict = (value: string | null) =>
    !!value &&
    (value.length > 512 ||
      CARD_CODE.test(value) ||
      (role === "totp"
        ? OTHER_DELIVERY_METHOD.test(value) ||
          OTHER_PURPOSE.test(value.replace(/one[-_\s]?time[-_\s]?password/gi, ""))
        : MASKED_CODE.test(value) || ONE_TIME_PASSWORD.test(value) || NEW_PASSWORD.test(value)));
  if (
    [input.name, input.id, input.placeholder, input.title, input.getAttribute("aria-label")].some(
      conflict,
    )
  )
    return true;
  const labels = input.labels;
  if (
    labels &&
    (labels.length > 4 || Array.from(labels).some((label) => conflict(label.textContent)))
  )
    return true;
  if (conflictingReferences(input, conflict)) return true;
  if (role === "totp") {
    const group = input.closest(GROUP);
    if (
      group &&
      (conflict(legend(group)) ||
        conflict(group.getAttribute("aria-label")) ||
        conflict(group.getAttribute("title")) ||
        conflictingReferences(group, conflict))
    )
      return true;
  }
  return false;
}

// Only an explicitly labeled authenticator group is eligible as one logical code.
// Isolated boxes and numeric keyboards are insufficient evidence.
export function authenticatorSegments(first: HTMLInputElement): HTMLInputElement[] | undefined {
  if (first.maxLength !== 1 || first.autocomplete !== "one-time-code") return;
  const group = first.closest(GROUP);
  if (
    !group ||
    group.parentElement?.closest(GROUP) ||
    group.querySelector('fieldset,[role="group"],textarea,select,[contenteditable]')
  )
    return;
  const label = group.getAttribute("aria-label") ?? legend(group);
  if (!label || label.length > 160 || !AUTHENTICATOR_LABEL.test(label.trim())) return;
  const inputs = Array.from(group.querySelectorAll("input"));
  if ((inputs.length !== 6 && inputs.length !== 8) || inputs[0] !== first) return;
  if (
    inputs.some(
      (input, index) =>
        input.type !== first.type ||
        !["text", "tel"].includes(input.type) ||
        input.maxLength !== 1 ||
        input.inputMode !== "numeric" ||
        (index > 0 &&
          !["", "off"].includes((input.getAttribute("autocomplete") ?? "").toLowerCase())) ||
        input.hasAttribute("form") ||
        input.form !== first.form ||
        LOGIN_ID.test(input.name) ||
        LOGIN_ID.test(input.id) ||
        conflictingField(input, "totp"),
    )
  )
    return;
  return inputs;
}

// Chrome drops the whole invalid list on Zoho's identifier step. Require both
// login identifiers and the exact observed purposes rather than ignoring unknown tokens.
function combinedIdentifier(input: HTMLInputElement): boolean {
  return (
    input.type === "text" &&
    /^login_?id$/i.test(input.name) &&
    /^login_?id$/i.test(input.id) &&
    /^webauthn\s+username\s+email$/i.test(input.getAttribute("autocomplete")?.trim() ?? "")
  );
}

export function advertisesPasskey(input: HTMLInputElement): boolean {
  if (input.autocomplete.split(/\s+/).at(-1) === "webauthn") return true;
  return (
    combinedIdentifier(input) ||
    (input.type === "password" &&
      input.name === "password" &&
      /^password\s+webauthn$/i.test(input.getAttribute("autocomplete")?.trim() ?? "") &&
      loginRole(input) === "password")
  );
}

/** Match complete field identifiers locally. A numeric keyboard alone says nothing about intent. */
export function loginRole(input: HTMLInputElement): FieldRole | null {
  if (input.maxLength === 1) return null;
  const purpose = (input.getAttribute("autocomplete") ?? "")
    .trim()
    .toLowerCase()
    .replace(/^section-\S+\s+/, "")
    .replace(/\s+webauthn$/, "");
  const identifiers = [input.name, input.id];
  const unspecified = !purpose || purpose === "off" || purpose === "on";
  const codeId = identifiers.some((id) => CODE_ID.test(id));
  if (input.type === "password") {
    if (codeId || conflictingField(input, "password")) return null;
    // ZITADEL and Spring Security use a nonstandard password token.
    if (
      input.name === "password" &&
      /^password(?:\s+webauthn)?$/i.test(input.getAttribute("autocomplete")?.trim() ?? "")
    )
      return "password";
    return unspecified || purpose === "current-password" ? "password" : null;
  }

  const username = unspecified
    ? input.type === "email" || identifiers.some((id) => LOGIN_ID.test(id))
    : purpose === "username" || purpose === "email" || combinedIdentifier(input);
  const code = unspecified ? codeId : purpose === "one-time-code";

  if (username && !code && (input.type === "text" || input.type === "email")) return "username";
  if (
    code &&
    !username &&
    (input.type === "text" || input.type === "tel") &&
    (input.maxLength < 0 || input.maxLength >= 6) &&
    !conflictingField(input, "totp")
  )
    return "totp";
  return null;
}
