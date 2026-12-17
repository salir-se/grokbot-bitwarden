import { expect, test } from "bun:test";

import { loginRole } from "../src/login-role.ts";

// Only supply public field metadata. Classification must never inspect the entered value.
function field(
  type: string,
  name: string,
  attributes: Record<string, string> = {},
  extra: { id?: string; placeholder?: string; label?: string; maxLength?: number } = {},
) {
  const hints = new Map(Object.entries(attributes));
  const input = {
    type,
    name,
    id: extra.id ?? "",
    placeholder: extra.placeholder ?? "",
    title: "",
    inputMode: "",
    labels: extra.label ? [{ textContent: extra.label }] : [],
    maxLength: extra.maxLength ?? -1,
    get value(): never {
      throw new Error("UNEXPECTED_VALUE_READ");
    },
    closest: () => null,
    getAttribute: (key: string) => hints.get(key) ?? null,
    getRootNode: () => ({
      getElementById: (id: string) => (id === "help" ? { textContent: "Recovery code" } : null),
    }),
  };
  return input as unknown as HTMLInputElement;
}

test("existing-account fields remain identifiable without reading either value", () => {
  // Given: an email field and a masked password with autocomplete turned off.
  const account = field("email", "email");
  const password = field("password", "password", { autocomplete: "off" });

  // When: the receiver checks the two purposes independently.
  const roles = [loginRole(account), loginRole(password)];

  // Then: the existing-account pair has exactly the roles needed for login.
  expect(roles).toEqual(["username", "password"]);
});

test.each([
  ["a recovery hint", "password", { "aria-describedby": "help" }],
  ["a masked one-time code", "verificationCode", { autocomplete: "current-password" }],
  ["a new password", "password", { autocomplete: "new-password" }],
  ["a confirmation field", "confirm_password", { autocomplete: "off" }],
  ["a card security code", "password", { "aria-label": "Card security code" }],
] as const)("a sign-in prompt cannot turn %s into a login password", (_, name, hints) => {
  // Given: a masked field has evidence of a separate purpose on the same page as a login.
  const input = field("password", name, hints);

  // When: the receiver rechecks the role before releasing a login.
  const role = loginRole(input);

  // Then: the masked control receives no credential role.
  expect(role).toBeNull();
});

test.each([
  ["a bracketed username-or-email name", "session[username_or_email]", {}],
  ["an email prefixed with login", "login_email", {}],
  ["a camel-case email address", "emailAddress", {}],
  ["a hyphenated sign-in email", "signin-email", {}],
  ["a German user name", "Benutzername", {}],
  ["a customer id", "customer-id", {}],
  ["a plain field named by its placeholder", "q1", { placeholder: "Email" }],
  ["a plain field named by its label", "q1", { label: "User ID" }],
] as const)(
  "%s is offered as the account like an installed password manager does",
  (_, name, extra) => {
    // Given: a text box whose public evidence names the account.
    const input = field("text", name, {}, extra);

    // When: the receiver classifies the field.
    const role = loginRole(input);

    // Then: it is the username.
    expect(role).toBe("username");
  },
);

test.each([
  ["a search box", field("text", "search_email")],
  ["a captcha", field("text", "captcha")],
  ["a new-account email", field("text", "new_email")],
  ["a one-time code named for email", field("text", "email_verification_code")],
  ["a postal code", field("text", "postal", { autocomplete: "postal-code" }, { label: "Email" })],
] as const)("%s is never offered as the account", (_, input) => {
  // Given: evidence that looks like an account name but has a contrary purpose.
  // When: the receiver classifies the field.
  const role = loginRole(input);

  // Then: it is not the username.
  expect(role).not.toBe("username");
});

test.each([
  ["a revealed password by name", field("text", "password")],
  ["a revealed password by placeholder", field("text", "pw", {}, { placeholder: "Password" })],
  ["a revealed password by label", field("text", "pw", {}, { label: "Your password" })],
  [
    "a revealed password by autocomplete",
    field("text", "pw", { autocomplete: "current-password" }),
  ],
  ["a password with an unusual autocomplete", field("password", "pw", { autocomplete: "foo" })],
  [
    "a password with a long crowded label",
    field("password", "pw", {}, { label: "Password ".repeat(100) }),
  ],
] as const)("%s is offered as the password", (_, input) => {
  // Given: a field that a password manager treats as a current password.
  // When: the receiver classifies the field.
  const role = loginRole(input);

  // Then: it is the password.
  expect(role).toBe("password");
});

test.each([
  ["a captcha", field("password", "captcha")],
  ["a forgotten-password helper", field("text", "forgot_password")],
  ["a hint", field("text", "password_hint")],
  ["a revealed new password", field("text", "password", { autocomplete: "new-password" })],
  ["a registration password", field("password", "registration_password")],
  ["a one-time code field", field("password", "otp-code")],
  ["a one-time-code purpose", field("password", "pw", { autocomplete: "one-time-code" })],
] as const)("%s never receives the password", (_, input) => {
  // Given: evidence of a different purpose on a password-like field.
  // When: the receiver rechecks the role.
  const role = loginRole(input);

  // Then: the password role is withheld.
  expect(role).not.toBe("password");
});

test.each([
  ["twofactor", "text", {}, {}],
  ["mfacode", "text", {}, {}],
  ["verification-code", "text", {}, {}],
  ["x", "text", {}, { label: "Verification code" }],
  ["otp", "text", {}, {}],
  ["2fa", "tel", {}, {}],
  ["pin", "number", {}, {}],
  ["x", "number", { autocomplete: "one-time-code" }, {}],
  ["code", "text", {}, {}],
] as const)(
  "%s (%s) is a one-time code on a page without a password",
  (name, type, hints, extra) => {
    // Given: a code-like field and a page with no masked password.
    const input = field(type, name, hints, extra);

    // When: the receiver classifies the field.
    const role = loginRole(input);

    // Then: it is the one-time code.
    expect(role).toBe("totp");
  },
);

test.each([
  ["a recovery code", field("text", "recovery_otp")],
  ["a backup code", field("text", "backup-code")],
  ["a card security code", field("text", "card_security_code")],
  [
    "a bare security-code label that may be a card CVV",
    field("text", "x", {}, { label: "Security code" }),
  ],
  ["a segmented digit", field("text", "otp", {}, { maxLength: 1 })],
  ["a shipping line", field("text", "shipping")],
] as const)("%s is never offered as the authenticator code", (_, input) => {
  // Given: wording that names a different secret or an unrelated control.
  // When: the receiver classifies the field.
  const role = loginRole(input);

  // Then: no one-time code is offered.
  expect(role).not.toBe("totp");
});

test("a bare code is only a one-time code on a page with no password field", () => {
  // Given: the same bare "code" field on a page that also contains a masked password.
  const input = field("text", "code");
  (input as any).getRootNode = () => ({ querySelector: () => ({}) });

  // When: the receiver classifies the field.
  const role = loginRole(input);

  // Then: the ambiguous word is not enough.
  expect(role).toBeNull();
});

test("an abbreviation such as otp still counts beside a password", () => {
  // Given: a whole-token abbreviation on a page that also contains a masked password.
  const input = field("text", "user_otp");
  (input as any).getRootNode = () => ({ querySelector: () => ({}) });

  // When: the receiver classifies the field.
  const role = loginRole(input);

  // Then: the abbreviation is accepted as the code.
  expect(role).toBe("totp");
});

test.each(["cc-csc", "cc-number", "cc-exp"])(
  "a masked field with the card purpose %s never receives the password",
  (purpose) => {
    // Given: a masked control that the page declares as payment card data.
    const input = field("password", "x", { autocomplete: purpose });

    // When: the receiver classifies the field.
    const role = loginRole(input);

    // Then: no login role is offered.
    expect(role).toBeNull();
  },
);
