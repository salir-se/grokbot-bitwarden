import {
  type FieldRole,
  parseUsernamePattern,
  type UsernamePattern,
} from "@salir/gbb-common/browser";

import { formControls } from "./dom-controls.ts";

const LOGIN_ID =
  /^(?:user|user[-_]?(?:name|id|login)|e[-_]?mail|login|login[-_]?(?:id|field|fmt|name)|identifier|identifierId|input[._](?:username|email)|j_username|user\[(?:login|email|username)\])$/i;
const CODE_ID =
  /^(?:t?otp(?:[-_]?code)?|totp[-_]?token|app[-_]?totp|one[-_]?time[-_]?code|authenticator(?:[-_]?app)?[-_]?code|input[._]TwoFactorCode)$/i;
// A recovery or backup code is a different secret from the rotating authenticator code.
// A coupon, promo or discount code is not a credential at all, and costs nothing to rule out.
const OTHER_DELIVERY_METHOD = /recovery|back[-_\s]?up|coupon|promo(?:tional)?|discount/i;
// Segmented boxes have no password-manager precedent, so they keep the full list of
// competing purposes.
const SEGMENT_DELIVERY_METHOD =
  /sms|e[-_\s]?mail|phone|mobile|text[-_\s]?message|whats[-_\s]?app|recovery|back[-_\s]?up/i;
const SEGMENT_OTHER_PURPOSE =
  /(?:password|user[-_\s]?name|payment|credit[-_\s]?card|postal|zip[-_\s]?code|(?:coupon|promo(?:tional)?|discount)[-_\s]?code|(?:^|[^a-z])pin(?:$|[^a-z]))/i;
// A password input masks many kinds of data. Include nested Rails and ASP.NET names.
const MASKED_CODE =
  /(?:^|[^a-z0-9])(?:(?:recovery|back[-_\s]?up|sms|e[-_\s]?mail|phone|verification|security|authenticator|one[-_\s]?time|pass|two[-_\s]?factor|2fa|mfa|access|transaction|user)[-_\s]?)?(?:pin|code|token|t?otp)(?![a-z0-9])/i;
// Compared after removing whitespace, underscores and hyphens, as an installed
// password manager would. Each entry must appear inside the cleaned text.
const USERNAME_WORDS = [
  "username",
  "userid",
  "customerid",
  "loginid",
  "benutzername",
  "benutzerid",
  "email",
  "emailaddress",
  "emailadresse",
];
const TOTP_WORDS = [
  "2facode",
  "approvalscode",
  "mfacode",
  "onetimecode",
  "onetimepassword",
  "otccode",
  "otpcode",
  "secondfactor",
  "securitycode",
  "totp",
  "totpcode",
  "twofa",
  "twofactor",
  "twofactorcode",
  "verificationcode",
  "otcconfirmation",
];
const ABBREVIATED_TOTP = new Set(["otc", "otp", "2fa", "mfa"]);
const SEARCH_WORDS = new Set(["search", "query", "find", "go"]);
// Names that mark a control as a decoy or a helper, never a credential.
const IGNORED_NAMES = ["captcha", "findanything", "forgot", "hint"];
const ACCOUNT_CREATION_WORDS = [
  "register",
  "registration",
  "createpassword",
  "createapassword",
  "createanaccount",
  "createaccountpassword",
  "createuserpassword",
  "confirmpassword",
  "confirmaccountpassword",
  "confirmuserpassword",
  "newuser",
  "newemail",
  "newpassword",
  "neuerbenutzer",
  "neuespasswort",
  "neueemail",
  "pwdcheck",
];
const ONE_TIME_PASSWORD = /one[-_\s]?time[-_\s]?password/i;
const CARD_CODE =
  /(?:^|[^a-z0-9])(?:card[-_\s]?)?(?:cvv2?|cvc2?|csc|security[-_\s]?code)(?![a-z0-9])/i;
const NEW_PASSWORD =
  /(?:^|[^a-z0-9])(?:(?:new|confirm|repeat|retype|verify)[-_\s]?(?:your )?password[12]?|password[12]|(?:new[-_\s]?)?password[-_\s]?(?:confirm(?:ation)?|again))(?![a-z0-9])/i;

const AUTHENTICATOR_LABEL =
  /^(?:enter (?:your |the )?)?(?:authenticator(?: app)?(?: code)?|totp(?: code)?)$/i;
const MARKETING = /newsletter|mailing[-_\s]?list/i;
const GROUP = 'fieldset,[role="group"]';

// Scope exclusions to the native owner, including external controls. A separate
// newsletter on the same page must not suppress the actual login.
function nonLoginForm(form: HTMLFormElement | null): boolean {
  if (!form) return false;
  if (form.getAttribute("role")?.trim().toLowerCase() === "search") return true;
  return ["id", "name", "aria-label", "class", "action"].some((attribute) =>
    MARKETING.test((form.getAttribute(attribute) ?? "").slice(0, SCAN_LIMIT)),
  );
}

// A marketing signup box names a mailbox but not an account. Look at the field, the other
// controls of its form and, through nonLoginForm, the form itself. Bounded and name-only.
function marketingField(input: HTMLInputElement): boolean {
  const own = (control: Element) =>
    ["name", "id", "placeholder", "aria-label", "title"].some((attribute) =>
      MARKETING.test((control.getAttribute(attribute) ?? "").slice(0, SCAN_LIMIT)),
    );
  if (
    own(input) ||
    Array.from(input.labels ?? [])
      .slice(0, 8)
      .some((label) => MARKETING.test((label.textContent ?? "").slice(0, SCAN_LIMIT)))
  )
    return true;
  return !!input.form && formControls(input.form).slice(0, 64).some(own);
}

// Read bounded label references in this root only. No page text leaves the receiver.
// Roles with strict evidence rules treat oversize or crowded references as a conflict.
// Relaxed roles only inspect a bounded prefix of them.
function conflictingReferences(
  element: Element,
  conflict: (value: string | null) => boolean,
  strict = true,
): boolean {
  const root = element.getRootNode() as Document | ShadowRoot;
  for (const attr of ["aria-labelledby", "aria-describedby"]) {
    const references = element.getAttribute(attr);
    if (!references) continue;
    if (strict && references.length > 512) return true;
    const ids = references.trim().split(/\s+/);
    if (strict && ids.length > 8) return true;
    if (ids.slice(0, 8).some((id) => conflict(root.getElementById?.(id)?.textContent ?? null)))
      return true;
  }
  return false;
}
function legend(group: Element) {
  return group.querySelector(":scope > legend")?.textContent ?? null;
}

// Only an unambiguous accessible name can supply missing role evidence.
// Descriptions can veto a role, but never grant it. Re-read the name on each check.
function matchesLabel(element: Element, fallback: string | null, expected: RegExp): boolean {
  const reference = element.getAttribute("aria-labelledby");
  let label = element.getAttribute("aria-label") ?? fallback;
  if (reference !== null) {
    const id = reference.trim();
    if (!id || id.length > 160 || /\s/.test(id)) return false;
    const root = element.getRootNode() as Document | ShadowRoot;
    const matches = root.querySelectorAll(`#${CSS.escape(id)}`);
    if (matches.length !== 1 || matches[0]!.id !== id) return false;
    label = matches[0]!.textContent;
  }
  return !!label && label.length <= 160 && expected.test(label.trim());
}

// Account and identity can also mean financial or government identifiers.
// Require a precise username label and reject competing descriptions.
function labelledAccount(input: HTMLInputElement): boolean {
  if (
    input.type !== "text" ||
    !/^(?:account|identity)$/i.test(input.name) ||
    (input.id && input.id !== input.name) ||
    input.hasAttribute("aria-describedby") ||
    !input.labels ||
    input.labels.length > 1
  )
    return false;
  const expected = /^(?:username|email or username|username or email)$/i;
  const label = input.labels[0]?.textContent ?? null;
  if (
    [label, input.getAttribute("aria-label"), input.placeholder, input.title].some(
      (hint) => hint && (hint.length > 160 || !expected.test(hint.trim())),
    )
  )
    return false;
  return matchesLabel(input, label, expected);
}

// Fixed-size text that is safe to scan. Evidence beyond the prefix is ignored.
const SCAN_LIMIT = 512;
function clean(value: string | null | undefined): string {
  return (value ?? "")
    .slice(0, SCAN_LIMIT)
    .toLowerCase()
    .replace(/[\s_-]/g, "");
}
function includesAny(value: string | null | undefined, words: readonly string[]): boolean {
  const text = clean(value);
  return !!text && words.some((word) => text.includes(word));
}

export function conflictingField(
  input: HTMLInputElement,
  role: FieldRole,
  segment = false,
): boolean {
  if (role === "totp" && input.inputMode === "email") return true;
  // Account steps and segmented boxes keep the strict evidence rules. Password and
  // single code fields follow the password-manager baseline and only reject specific
  // contrary wording.
  const strict = role === "username" || segment;
  const conflict = (value: string | null) =>
    !!value &&
    ((strict && value.length > SCAN_LIMIT) ||
      CARD_CODE.test(value) ||
      (role === "totp"
        ? segment
          ? SEGMENT_DELIVERY_METHOD.test(value) ||
            SEGMENT_OTHER_PURPOSE.test(value.replace(/one[-_\s]?time[-_\s]?password/gi, ""))
          : OTHER_DELIVERY_METHOD.test(value)
        : role === "password"
          ? OTHER_DELIVERY_METHOD.test(value) ||
            includesAny(value, TOTP_WORDS) ||
            ONE_TIME_PASSWORD.test(value) ||
            NEW_PASSWORD.test(value)
          : MASKED_CODE.test(value) || ONE_TIME_PASSWORD.test(value) || NEW_PASSWORD.test(value)));
  if (
    [input.name, input.id, input.placeholder, input.title, input.getAttribute("aria-label")].some(
      conflict,
    )
  )
    return true;
  if (
    role === "password" &&
    [input.name, input.id, input.placeholder].some((value) => includesAny(value, IGNORED_NAMES))
  )
    return true;
  const labels = input.labels;
  if (
    labels &&
    ((strict && labels.length > 4) ||
      Array.from(labels)
        .slice(0, 8)
        .some((label) => conflict(label.textContent)))
  )
    return true;
  if (conflictingReferences(input, conflict, strict)) return true;
  if (role === "totp") {
    const group = input.closest(GROUP);
    if (
      group &&
      (conflict(legend(group)) ||
        conflict(group.getAttribute("aria-label")) ||
        conflict(group.getAttribute("title")) ||
        conflictingReferences(group, conflict, strict))
    )
      return true;
  }
  return false;
}

// Only an explicitly labeled authenticator group is eligible as one logical code.
// Isolated boxes and numeric keyboards are insufficient evidence.
export function authenticatorSegments(first: HTMLInputElement): HTMLInputElement[] | undefined {
  if (first.maxLength !== 1 || first.autocomplete !== "one-time-code" || nonLoginForm(first.form))
    return;
  const group = first.closest(GROUP);
  if (
    !group ||
    group.parentElement?.closest(GROUP) ||
    group.querySelector('fieldset,[role="group"],textarea,select,[contenteditable]')
  )
    return;
  if (!matchesLabel(group, legend(group), AUTHENTICATOR_LABEL)) return;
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
        conflictingField(input, "totp", true),
    )
  )
    return;
  return inputs;
}

// Chrome drops invalid lists on Zoho and Logto. Only the exact Zoho pattern
// also signals conditional WebAuthn.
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

/** Reduce the label and identifiers locally. Only fixed categories can cross the receiver boundary. */
export function usernamePattern(input: HTMLInputElement): UsernamePattern | null {
  const hint = input.labels?.length === 1 ? (input.labels[0]!.textContent?.trim() ?? "") : "";
  const match = /^(member|customer|employee|subscriber|client) (id|number)$/i.exec(hint);
  if (!match) return null;
  const family = match[1]!.toLowerCase();
  const shape = (raw: string) => {
    if (!raw) return "absent";
    const value = raw.toLowerCase();
    if (value === family) return "stem";
    if (!value.startsWith(family)) return null;
    const suffix = value.slice(family.length).replace(/^[-_]/, "");
    return suffix === "id" || suffix === "number" ? suffix : null;
  };
  const name_shape = shape(input.name),
    id_shape = shape(input.id);
  if (!name_shape || !id_shape) return null;
  return parseUsernamePattern({ family, suffix: match[2]!.toLowerCase(), name_shape, id_shape });
}

/** Owner review is limited to an otherwise unknown, explicitly labelled account identifier. */
export function reviewPasswordPartner(input: HTMLInputElement): HTMLInputElement | null {
  const form = input.form;
  if (
    !form ||
    nonLoginForm(form) ||
    input.type !== "text" ||
    input.maxLength === 1 ||
    loginRole(input) !== null ||
    input.hasAttribute("autocomplete") ||
    input.hasAttribute("aria-labelledby") ||
    input.hasAttribute("aria-describedby") ||
    input.labels?.length !== 1 ||
    conflictingField(input, "username")
  )
    return null;
  const label = input.labels[0]!;
  const hint = label.textContent?.trim() ?? "";
  if (
    !usernamePattern(input) ||
    !form.contains(label) ||
    !form.contains(input) ||
    [input.placeholder, input.title, input.getAttribute("aria-label")].some(
      (text) => text && text.trim() !== hint,
    )
  )
    return null;
  const controls = formControls(form).filter(
    (control) => !control.matches("button,input[type=hidden],input[type=submit]"),
  );
  if (controls.length !== 2 || !controls.includes(input)) return null;
  const partner = controls.find((control) => control !== input);
  return partner instanceof HTMLInputElement &&
    partner.type === "password" &&
    form.contains(partner) &&
    partner.autocomplete === "current-password" &&
    loginRole(partner) === "password"
    ? partner
    : null;
}

// Public evidence only. Never read the value. Bound the label scan.
function evidence(input: HTMLInputElement): string[] {
  return [
    input.name,
    input.id,
    input.title,
    input.placeholder,
    input.getAttribute("aria-label"),
    ...Array.from(input.labels ?? [])
      .slice(0, 8)
      .map((label) => label.textContent),
  ].filter((value): value is string => typeof value === "string" && value !== "");
}

function wholeTokens(values: (string | null | undefined)[], camelCase = true): Set<string> {
  const tokens = new Set<string>();
  for (const value of values) {
    if (!value) continue;
    const prefix = value.slice(0, SCAN_LIMIT);
    const separated = (
      camelCase ? prefix.replace(/([a-z])([A-Z])/g, "$1 $2") : prefix
    ).toLowerCase();
    for (const token of separated.split(/[^\p{L}\d]+/u)) if (token) tokens.add(token);
  }
  return tokens;
}

function searchField(input: HTMLInputElement): boolean {
  const tokens = wholeTokens([input.type, input.name, input.id, input.placeholder]);
  return [...tokens].some((token) => SEARCH_WORDS.has(token));
}

// Only a page without any masked password makes a bare code or pin a one-time code.
function pageHasPassword(input: HTMLInputElement): boolean {
  // A field inside a shadow root still shares the page with the surrounding document.
  const root = input.getRootNode() as Partial<Document>;
  return [root, input.ownerDocument as Partial<Document> | null].some(
    (scope) => !!scope?.querySelector?.('input[type="password"]'),
  );
}

// A text box directly before the form's password is the account, whatever it is called.
function precedesPassword(input: HTMLInputElement): boolean {
  const form = input.form;
  if (!form) return false;
  const fields = formControls(form).filter(
    (control): control is HTMLInputElement =>
      control instanceof HTMLInputElement &&
      ["text", "email", "tel", "number", "password"].includes(control.type) &&
      !control.disabled,
  );
  const next = fields[fields.indexOf(input) + 1];
  return !!next && fields.includes(input) && next.type === "password" && passwordRole(next);
}

function purposeTokens(input: HTMLInputElement): string[] {
  return (input.getAttribute("autocomplete") ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token && !token.startsWith("section-") && token !== "webauthn");
}

// A type=text box can be a revealed password. Only name it so when the page says so.
function revealedPassword(input: HTMLInputElement, purposes: string[]): boolean {
  if (input.type !== "text" || searchField(input)) return false;
  if (purposes.some((token) => ["username", "email", "one-time-code"].includes(token)))
    return false;
  if (purposes.includes("current-password") || purposes.includes("new-password")) return true;
  const values = [input.id, input.name, input.placeholder, input.getAttribute("aria-label")];
  const labels = Array.from(input.labels ?? [])
    .slice(0, 8)
    .map((label) => label.textContent);
  return [...values, ...labels].some((value) => {
    const text = clean(value);
    return (
      (text.includes("password") || text.includes("passwd")) &&
      !includesAny(text, [...IGNORED_NAMES, ...TOTP_WORDS])
    );
  });
}

function passwordRole(input: HTMLInputElement): boolean {
  const purposes = purposeTokens(input);
  if (
    purposes.includes("new-password") ||
    purposes.includes("one-time-code") ||
    purposes.some((token) => token.startsWith("cc-")) ||
    CODE_ID.test(input.name) ||
    CODE_ID.test(input.id) ||
    evidence(input).some((value) => includesAny(value, ACCOUNT_CREATION_WORDS)) ||
    conflictingField(input, "password")
  )
    return false;
  return input.type === "password" || revealedPassword(input, purposes);
}

/** Match field evidence locally. A numeric keyboard alone says nothing about intent. */
export function loginRole(input: HTMLInputElement): FieldRole | null {
  if (input.maxLength === 1 || nonLoginForm(input.form)) return null;
  if (passwordRole(input)) return "password";
  if (input.type === "password") return null;
  if (!["text", "email", "tel", "number"].includes(input.type)) return null;

  const purposes = purposeTokens(input);
  const unspecified = purposes.every((token) => ["off", "on", "none"].includes(token));
  const accountPurpose = purposes.some((token) => ["username", "email"].includes(token));
  const codePurpose = purposes.includes("one-time-code");
  // An explicit different purpose, such as a postal code, outranks name guesses. So does a
  // list that mixes purposes: Chrome drops it, and the page has not said what the field is.
  const knownOnly = purposes.every((token) =>
    ["username", "email", "one-time-code", "off", "on", "none"].includes(token),
  );
  if (!unspecified && !accountPurpose && !codePurpose) return null;
  if ((accountPurpose || codePurpose) && (!knownOnly || (accountPurpose && codePurpose)))
    return null;
  if (searchField(input)) return null;
  // A captcha or helper box is never an account or a code, even right before the password.
  if ([input.name, input.id].some((value) => includesAny(value, IGNORED_NAMES))) return null;

  const text = evidence(input);
  const identifiers = [input.name, input.id];
  const codeId = identifiers.some((id) => CODE_ID.test(id));
  const recovery = text.some((value) => OTHER_DELIVERY_METHOD.test(value));
  const tokens = wholeTokens(text);
  const abbreviated = [...tokens].some((token) => ABBREVIATED_TOTP.has(token));
  // Same order as the password manager: code wording or purpose, then account wording,
  // then a short code identifier such as otp, then the weaker guesses.
  const labelledCode =
    identifiers.some((id) => /^(?:verification[-_]?)?code$/i.test(id)) &&
    matchesLabel(
      input,
      input.labels?.length === 1 ? input.labels[0]!.textContent : null,
      AUTHENTICATOR_LABEL,
    );
  const strongCode =
    !recovery &&
    input.type !== "email" &&
    (codePurpose || labelledCode || text.some((value) => includesAny(value, TOTP_WORDS)));
  const weakCode =
    !recovery &&
    input.type !== "email" &&
    (abbreviated ||
      // Whole words only, so "shipping" or "zipcode" never read as a pin or code.
      (!pageHasPassword(input) && (tokens.has("code") || tokens.has("pin"))));
  const newAccount = text.some((value) => includesAny(value, ACCOUNT_CREATION_WORDS));
  const loginId = identifiers.some((id) => LOGIN_ID.test(id));
  // An explicit one-time-code purpose can never also be the account, whatever its type.
  const unambiguousUsername =
    input.type !== "number" &&
    !codePurpose &&
    !newAccount &&
    (accountPurpose ||
      input.type === "email" ||
      loginId ||
      labelledAccount(input) ||
      text.some((value) => includesAny(value, USERNAME_WORDS)));
  const looseUsername =
    input.type !== "number" &&
    !codePurpose &&
    !newAccount &&
    // Whole word only: "OneLogin Domain" names a company box, not an account.
    (wholeTokens(text, false).has("login") || precedesPassword(input));

  const codeFits = () =>
    (input.type === "text" || input.type === "tel" || input.type === "number") &&
    (input.maxLength < 0 || input.maxLength >= 6) &&
    !conflictingField(input, "totp");
  if (strongCode) return !loginId && codeFits() ? "totp" : null;
  const shortCode = (codeId && !recovery && input.type !== "email") || (weakCode && abbreviated);
  // A code-like identifier beside account wording gives two stories. Name neither,
  // unless the page also states the account purpose.
  if (unambiguousUsername && shortCode && !accountPurpose) return null;
  if (unambiguousUsername) return marketingField(input) ? null : "username";
  if (shortCode) return codeFits() ? "totp" : null;
  if (looseUsername) return marketingField(input) ? null : "username";
  return weakCode && codeFits() ? "totp" : null;
}

// A missing method can fall back to GET. The caller must first rule out
// destination attributes, image submitters and submission overrides.
export interface ScriptLogin {
  ownerScope?: "owner_get" | "owner_clickup";
  account: HTMLInputElement;
  password?: HTMLInputElement;
  pairedLabel: boolean;
  nextButton?: HTMLButtonElement;
  base?: Element;
  baseURI?: string;
  submit?: HTMLButtonElement;
  deferredPassword?: HTMLInputElement;
  guardedControls?: { element: Element; name: string | null }[];
  emailStep?: {
    submit: HTMLButtonElement;
    formId: string;
    areas: { element: HTMLTextAreaElement; name: string }[];
  };
}

// A single unnamed email input is absent from native form data. The two
// named text areas are owned by the page and must never receive input.
export function linkedEmailLogin(form: HTMLFormElement, controls: Element[]): ScriptLogin | null {
  const [account, first, second, submit] = controls;
  if (
    controls.length !== 4 ||
    !(account instanceof HTMLInputElement) ||
    account.type !== "text" ||
    account.autocomplete !== "username" ||
    account.matches("[name],[form],:disabled,[readonly],[multiple]") ||
    !form.contains(account) ||
    account.labels?.length !== 1 ||
    conflictingField(account, "username") ||
    loginRole(account) !== "username" ||
    !(first instanceof HTMLTextAreaElement) ||
    !(second instanceof HTMLTextAreaElement) ||
    first.name === second.name ||
    !(submit instanceof HTMLButtonElement) ||
    submit.type !== "submit" ||
    submit.matches("[name],:disabled,[aria-disabled=true],[popovertarget],[commandfor]") ||
    submit.closest("form") ||
    submit.form !== form ||
    !form.parentElement?.contains(submit) ||
    !form.id ||
    typeof form.id !== "string" ||
    form.id.length > 160 ||
    submit.getAttribute("form") !== form.id ||
    form.ownerDocument.querySelectorAll("#" + CSS.escape(form.id)).length !== 1
  )
    return null;
  const label = account.labels[0]!.textContent.trim();
  const email = /^enter (?:your )?email(?: address)?$/i;
  const continuation = /^continue with email$/i;
  if (
    !email.test(label) ||
    !matchesLabel(account, label, email) ||
    !continuation.test(submit.textContent.trim()) ||
    !matchesLabel(submit, submit.textContent, continuation) ||
    !submit.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  )
    return null;
  const areas = [first, second];
  if (
    areas.some(
      (area) =>
        !area.name.trim() ||
        area.name.length > 160 ||
        area.matches("[form],:disabled,[readonly]") ||
        !form.contains(area) ||
        getComputedStyle(area).display !== "none" ||
        area.getClientRects().length !== 0,
    )
  )
    return null;
  return {
    account,
    pairedLabel: false,
    emailStep: {
      submit,
      formId: form.id,
      areas: areas.map((element) => ({ element, name: element.name })),
    },
  };
}

// A required marker is decoration only when the field is required and a
// separate accessible name confirms the role. Never discard arbitrary text.
function loginLabel(input: HTMLInputElement): string {
  const text = input.labels?.[0]?.textContent.trim() ?? "";
  if (input.name && input.required && input.hasAttribute("aria-label") && text.endsWith("*"))
    return text.slice(0, -1).trimEnd();
  return text;
}

export function labelledLogin(controls: Element[]): ScriptLogin | null {
  const inputs = controls.filter((e) => !(e instanceof HTMLButtonElement));
  const [account, password] = inputs;
  if (
    inputs.length > 2 ||
    !(account instanceof HTMLInputElement) ||
    !["email", "text"].includes(account.type) ||
    nonLoginForm(account.form) ||
    inputs.some((e) => e.matches(":disabled,[readonly],[multiple]")) ||
    conflictingField(account, "username") ||
    account.maxLength === 1 ||
    account.labels?.length !== 1
  )
    return null;
  if (
    password &&
    (!(password instanceof HTMLInputElement) ||
      password.type !== "password" ||
      loginRole(password) !== "password")
  )
    return null;

  const label = loginLabel(account);
  const accountLabel =
    /^(?:e-?mail(?: address)?|username|username or e-?mail|e-?mail or username|e-?mail or phone number)$/i;
  const usernameHint = /^username(?: webauthn)?$/i.test(account.autocomplete);
  const pairedLabel =
    account.type === "text" &&
    !account.hasAttribute("autocomplete") &&
    !CODE_ID.test(account.id) &&
    /^sign in with account name$/i.test(label) &&
    matchesLabel(account, label, /^sign in with account name$/i) &&
    password instanceof HTMLInputElement &&
    password.labels?.length === 1 &&
    /^password$/i.test(password.labels[0]!.textContent.trim()) &&
    matchesLabel(password, password.labels[0]!.textContent, /^password$/i) &&
    controls.some(
      (e) =>
        e instanceof HTMLButtonElement &&
        e.type === "submit" &&
        /^sign in$/i.test(e.textContent.trim()),
    );
  if (!pairedLabel) {
    if (
      loginRole(account) !== "username" ||
      !accountLabel.test(label) ||
      !matchesLabel(account, label, accountLabel) ||
      !(LOGIN_ID.test(account.id) || usernameHint || account.autocomplete === "email") ||
      (password && password.autocomplete !== "current-password") ||
      (!password &&
        !usernameHint &&
        !controls.some(
          (e) =>
            e instanceof HTMLButtonElement &&
            e.type === "submit" &&
            /^(?:continue|next|sign in|log in)$/i.test(e.textContent.trim()),
        ))
    )
      return null;
  }
  return password ? { account, password, pairedLabel } : { account, pairedLabel };
}

// Require all supplied names to agree. A description or placeholder alone
// cannot establish a role, and a duplicate label must independently match.
function consistentLabel(input: HTMLInputElement, expected: RegExp): boolean {
  const labels = Array.from(input.labels ?? []);
  return (
    labels.length <= 2 &&
    labels.every((label) => expected.test(label.textContent.trim())) &&
    (!input.hasAttribute("aria-label") ||
      expected.test(input.getAttribute("aria-label")!.trim())) &&
    matchesLabel(input, labels[0]?.textContent ?? null, expected)
  );
}

function loginButton(button: HTMLButtonElement | undefined, prompt: RegExp) {
  return (
    !!button &&
    prompt.test(button.textContent.trim()) &&
    matchesLabel(button, button.textContent, prompt) &&
    button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  );
}

// A password kept in the DOM for another step is never a fill target.
// Re-evaluate the actual hiding mechanism, not just an accessibility flag.
function identifierStep(
  account: HTMLInputElement,
  password: HTMLInputElement,
  buttons: HTMLButtonElement[],
  submit: HTMLButtonElement | undefined,
): ScriptLogin | null {
  if (password.labels?.length || loginRole(account) !== "username" || password.value) return null;
  if (
    account.type === "email" &&
    account.name === "username" &&
    password.autocomplete === "current-password" &&
    getComputedStyle(password).visibility === "hidden" &&
    loginButton(submit, /^continue$/i)
  ) {
    const email =
      account.autocomplete === "email webauthn" &&
      !account.placeholder &&
      consistentLabel(account, /^email address$/i) &&
      password.name === "passwd" &&
      password.matches('[aria-hidden="true"][tabindex="-1"]') &&
      /^password$/i.test(password.placeholder);
    const required =
      account.autocomplete === "username" &&
      (!account.placeholder || /^enter your email$/i.test(account.placeholder)) &&
      account.required &&
      consistentLabel(account, /^email\s*\*$/i) &&
      password.name === "password" &&
      matchesLabel(password, null, /^password$/i);
    if (email || required) return { account, pairedLabel: false, deferredPassword: password };
  }
  if (
    account.type !== "text" ||
    account.name !== "account" ||
    account.id !== "email" ||
    account.placeholder ||
    account.autocomplete !== "off" ||
    !consistentLabel(account, /^enter email, zoom mail or phone number$/i) ||
    password.name !== "password" ||
    password.autocomplete !== "off" ||
    password.tabIndex !== -1 ||
    !password.closest('[aria-hidden="true"]') ||
    password.getClientRects().length ||
    buttons.length !== 1 ||
    submit ||
    buttons[0]!.getClientRects().length ||
    !matchesLabel(buttons[0]!, null, /^show password$/i)
  )
    return null;

  // This control is outside the form. It corroborates the step only.
  const next = Array.from(
    account.ownerDocument.querySelectorAll<HTMLButtonElement>('button[type="button"]:not([form])'),
  ).filter(
    (b) =>
      !b.form &&
      !b.matches(
        ":disabled,[aria-disabled=true],[formaction],[formmethod],[formtarget],[formenctype],[popovertarget],[commandfor]",
      ) &&
      loginButton(b, /^next$/i),
  );
  return next.length === 1
    ? { account, pairedLabel: false, deferredPassword: password, nextButton: next[0]! }
    : null;
}

function corroboratedLogin(
  fields: HTMLInputElement[],
  checks: HTMLInputElement[],
  buttons: HTMLButtonElement[],
  submit: HTMLButtonElement | undefined,
): ScriptLogin | null {
  const tenant = fields.length === 3 ? fields[0] : undefined;
  const account = fields[tenant ? 1 : 0];
  const password = fields[tenant ? 2 : 1];
  if (
    !account ||
    fields.length > 3 ||
    fields.some((input) => input.matches('[aria-disabled="true" i]')) ||
    account.maxLength === 1 ||
    nonLoginForm(account.form) ||
    conflictingField(account, "username") ||
    CODE_ID.test(account.id) ||
    (password && (password.type !== "password" || loginRole(password) !== "password"))
  )
    return null;

  // Only an inert, non-submitting sign-in button may start aria-disabled.
  if (
    !tenant &&
    password &&
    account.type === "email" &&
    account.name === "email" &&
    account.id === "email" &&
    account.required &&
    !account.placeholder &&
    !password.placeholder &&
    account.getAttribute("autocomplete") === "username email" &&
    password.name === "password" &&
    password.autocomplete === "current-password" &&
    buttons.length === 1 &&
    !submit &&
    loginButton(buttons[0], /^sign in$/i) &&
    checks.length === 1 &&
    !checks[0]!.name &&
    consistentLabel(checks[0]!, /^remember me on this device$/i) &&
    account.labels?.length === 2 &&
    password.labels?.length === 2 &&
    consistentLabel(account, /^email(?: input)?$/i) &&
    consistentLabel(password, /^password(?: input|\s*forgot your password\?)?$/i) &&
    matchesLabel(account, null, /^email input$/i) &&
    matchesLabel(password, null, /^password input$/i)
  )
    return { account, password, pairedLabel: false };

  if (buttons.some((b) => b.matches("[aria-disabled=true]"))) return null;
  if (tenant) {
    if (
      tenant.type !== "text" ||
      tenant.name !== "account" ||
      tenant.id !== "account" ||
      tenant.autocomplete !== "on" ||
      !consistentLabel(tenant, /^account id or alias(?:\s*\(don['’]t have\?\))?$/i) ||
      account.type !== "text" ||
      account.name !== "username" ||
      account.id !== "username" ||
      account.autocomplete !== "on" ||
      account.placeholder ||
      password?.placeholder ||
      !consistentLabel(account, /^iam username$/i) ||
      password?.name !== "password" ||
      password.id !== "password" ||
      password.autocomplete !== "on" ||
      !consistentLabel(password, /^password$/i) ||
      checks.length !== 2 ||
      checks.some((c) => c.name) ||
      !consistentLabel(checks[0]!, /^remember this account$/i) ||
      !consistentLabel(checks[1]!, /^show password$/i) ||
      !loginButton(submit, /^sign in$/i)
    )
      return null;
    return { account, password, pairedLabel: false };
  }
  if (checks.some((c) => !c.name)) return null;
  if (!password) {
    return account.type === "text" &&
      account.name === "username" &&
      account.required &&
      !account.placeholder &&
      !account.hasAttribute("autocomplete") &&
      !checks.length &&
      buttons.length === 1 &&
      consistentLabel(account, /^red hat login$/i) &&
      loginButton(submit, /^next$/i)
      ? { account, pairedLabel: false }
      : null;
  }
  if (
    account.type === "text" &&
    /^loginid$/i.test(account.name) &&
    /^loginid[-_]*\d+$/i.test(account.id) &&
    account.getAttribute("autocomplete") === "webauthn" &&
    /^kakaomail id, email, phone number$/i.test(account.placeholder) &&
    consistentLabel(account, /^enter account information$/i) &&
    password.name === "password" &&
    password.autocomplete === "off" &&
    /^password$/i.test(password.placeholder) &&
    consistentLabel(password, /^enter password$/i) &&
    loginButton(submit, /^log in$/i)
  )
    return { account, password, pairedLabel: false };

  return identifierStep(account, password, buttons, submit);
}

// Only run after the named-control and submission checks. Placeholder text
// alone never establishes a role. Both controls must agree on the second layout.
function fragmentLogin(fields: HTMLInputElement[], submit: HTMLButtonElement): ScriptLogin | null {
  const [account, password] = fields;
  if (
    !account ||
    account.id !== "email" ||
    account.name !== "email" ||
    nonLoginForm(account.form) ||
    fields.some(
      (c) =>
        c.maxLength === 1 ||
        c.labels?.length !== 1 ||
        c.matches('[aria-disabled="true" i],[aria-labelledby],[aria-describedby],[title]'),
    ) ||
    conflictingField(account, "username")
  )
    return null;

  if (!password) {
    const label = account.labels![0]!.textContent.trim();
    return account.type === "text" &&
      account.autocomplete === "username" &&
      (!label || /^email$/i.test(label)) &&
      matchesLabel(account, null, /^email$/i) &&
      /^email$/i.test(account.placeholder) &&
      loginButton(submit, /^continue$/i)
      ? { account, pairedLabel: false }
      : null;
  }

  if (
    account.type !== "email" ||
    password.type !== "password" ||
    password.name !== "password" ||
    password.id !== "password" ||
    fields.some((c) => !c.required || c.getAttribute("autocomplete") !== "none") ||
    !consistentLabel(account, /^email\s*\*$/i) ||
    !consistentLabel(password, /^password\s*\*$/i) ||
    !/^enter your email address$/i.test(account.placeholder) ||
    !/^enter your password$/i.test(password.placeholder) ||
    conflictingField(password, "password") ||
    !loginButton(submit, /^log in$/i)
  )
    return null;
  return { account, password, pairedLabel: false };
}

// Keep named forms narrower than ordinary login hints. Only an explicit
// account step, optionally followed by the current password, receives handles.
export function namedLogin(form: HTMLFormElement, controls: Element[]): ScriptLogin | null {
  if (
    form.closest("dialog") ||
    form.hasAttribute("is") ||
    controls.some(
      (c) =>
        c.matches("[form],[is],:disabled,[readonly],[multiple]") ||
        !form.contains(c) ||
        [c.id, c.getAttribute("name")].some((key) => key && key in HTMLFormElement.prototype),
    )
  )
    return null;
  const buttons = controls.filter((c) => c instanceof HTMLButtonElement);
  if (
    buttons.some(
      (b) =>
        b.matches("[name],[popovertarget],[commandfor]") ||
        (b.type !== "button" && b.type !== "submit"),
    )
  )
    return null;
  const submitters = buttons.filter((b) => b.type === "submit");
  const submit = submitters[0];
  if (submitters.length > 1) return null;
  const inputs = controls.filter((c): c is HTMLInputElement => c instanceof HTMLInputElement);
  const fields = inputs.filter((c) => c.type !== "checkbox");
  const checks = inputs.filter((c) => c.type === "checkbox");
  const names = inputs.filter((c) => c.hasAttribute("name")).map((c) => c.name);
  if (
    inputs.length + buttons.length !== controls.length ||
    checks.length > 2 ||
    fields.some((c) => !c.name) ||
    names.some((name) => !name.trim()) ||
    new Set(names).size !== names.length
  )
    return null;
  const guardedControls = controls.map((element) => ({
    element,
    name: element.getAttribute("name"),
  }));
  if (form.hasAttribute("action")) {
    if (
      form.getAttribute("action") !== "#" ||
      !submit ||
      controls.at(-1) !== submit ||
      buttons.length !== 1 ||
      checks.length ||
      fields.length > 2 ||
      submit.matches('[aria-disabled="true" i]')
    )
      return null;
    const login = fragmentLogin(fields, submit);
    return login && { ...login, guardedControls };
  }
  const corroborated = corroboratedLogin(fields, checks, buttons, submit);
  if (corroborated) return { ...corroborated, guardedControls };
  if (checks.some((c) => !c.name) || buttons.some((b) => b.matches("[aria-disabled=true]")))
    return null;
  // Some sign-ins ask for a tenant first. Never choose that extra text box.
  if (fields.length === 3) {
    const first = fields.shift();
    if (
      !(first instanceof HTMLInputElement) ||
      first.type !== "text" ||
      first.autocomplete !== "off" ||
      loginRole(first) !== null ||
      !(fields[1] instanceof HTMLInputElement) ||
      fields[1].type !== "password"
    )
      return null;
  }
  const first = fields[0];
  const prompt = /^enter your email address$/i;
  const passwordLabel = /^(?:current[- ]?)?password$/i;
  const emailStep = submit && /^sign in with email$/i.test(submit.textContent.trim());
  let login: ScriptLogin | null;
  if (emailStep) {
    if (
      controls.length !== 2 ||
      !(first instanceof HTMLInputElement) ||
      first.type !== "email" ||
      first.name !== "email" ||
      first.autocomplete !== "on" ||
      first.labels?.length !== 1 ||
      !prompt.test(loginLabel(first)) ||
      !matchesLabel(first, loginLabel(first), prompt) ||
      loginRole(first) !== "username" ||
      conflictingField(first, "username")
    )
      return null;
    login = { account: first, pairedLabel: false };
  } else {
    if (submit && !/^(?:continue|next|sign in|log in)$/i.test(submit.textContent.trim()))
      return null;
    login = labelledLogin([...fields, ...buttons]);
    if (
      !login ||
      login.pairedLabel ||
      (!submit &&
        (controls.length !== 1 ||
          login.account.type !== "email" ||
          login.account.autocomplete !== "username")) ||
      !/^(?:username|email)(?: webauthn)?$/i.test(login.account.autocomplete) ||
      (login.password &&
        (login.password.labels?.length !== 1 ||
          !passwordLabel.test(loginLabel(login.password)) ||
          !matchesLabel(login.password, loginLabel(login.password), passwordLabel)))
    )
      return null;
  }
  return {
    ...login,
    guardedControls,
  };
}

// The short identifier alone could also mean a transaction. Require the exact
// email/password pair and let the receiver check the partner's live visibility.
export function emailPasswordPartner(input: HTMLInputElement): HTMLInputElement | null {
  const form = input.form;
  if (
    input.name !== "tid" ||
    input.type !== "text" ||
    !/^email address$/i.test(input.placeholder) ||
    !form ||
    form.getAttribute("method")?.toLowerCase() !== "post" ||
    nonLoginForm(form)
  )
    return null;

  const controls = formControls(form).filter(
    (control) => !control.matches('input[type="hidden"], button, input[type="submit"], fieldset'),
  );
  const partner = controls[1];
  if (
    controls.length !== 2 ||
    controls[0] !== input ||
    !(partner instanceof HTMLInputElement) ||
    partner.type !== "password" ||
    partner.name !== "tpasswd" ||
    !/^password$/i.test(partner.placeholder) ||
    loginRole(partner) !== "password" ||
    [input, partner].some(
      (control) =>
        control.maxLength === 1 ||
        control.matches(
          ":disabled, [readonly], [form], [id], [autocomplete], [aria-label], [aria-labelledby], [aria-describedby], [title]",
        ) ||
        control.labels?.length !== 0 ||
        !form.contains(control),
    )
  )
    return null;
  return partner;
}

// Only report these weaker paired clues when the form was already refused.
// Input selection, preparation and focus checks must continue to use loginRole.
export function blockedFormRole(
  input: HTMLInputElement,
  requireRendered: (partner: HTMLInputElement) => void,
): FieldRole | null {
  const role = loginRole(input);
  const form = input.form;
  if (role || !form || nonLoginForm(form)) return role;

  const controls = formControls(form).filter(
    (control): control is HTMLInputElement =>
      control instanceof HTMLInputElement &&
      ["text", "email", "tel", "password"].includes(control.type),
  );
  if (
    controls.length !== 2 ||
    controls.some((field) => field.maxLength === 1 || field.matches(":disabled") || field.readOnly)
  )
    return null;
  const user = controls.find((field) => field.type !== "password");
  const password = controls.find((field) => field.type === "password");
  if (
    !user ||
    !password ||
    conflictingField(user, "username") ||
    conflictingField(password, "password")
  )
    return null;

  const email = user.type === "email" && user.name === "email" && user.id === "email";
  const purpose = user.getAttribute("autocomplete")?.trim().toLowerCase();
  const pairedOptOut =
    email &&
    purpose === "none" &&
    password.name === "password" &&
    password.getAttribute("autocomplete")?.trim().toLowerCase() === "none";
  const labelledName =
    user.type === "text" &&
    !user.name &&
    !purpose &&
    user.labels?.length === 1 &&
    matchesLabel(user, user.labels[0]!.textContent, /^(?:sign in with )?account name$/i);
  const conditionalLogin =
    user.type === "text" &&
    purpose === "webauthn" &&
    /^loginid$/i.test(user.name) &&
    /^loginid[-_]*\d+$/i.test(user.id) &&
    /\bemail\b/i.test(user.placeholder) &&
    password.name === "password";
  const pairedLogin =
    (labelledName || conditionalLogin || (email && purpose === "username email")) &&
    loginRole(password) === "password";
  if (!pairedOptOut && !pairedLogin) return null;

  // Hidden helpers and inactive steps cannot corroborate the visible field.
  requireRendered(input === user ? password : user);
  return input === user ? "username" : "password";
}
