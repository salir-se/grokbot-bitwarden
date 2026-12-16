import { expect, test } from "bun:test";

import { loginRole } from "../src/login-role.ts";

// Only supply public field metadata. Classification must never inspect the entered value.
function field(type: string, name: string, attributes: Record<string, string> = {}) {
  const hints = new Map(Object.entries(attributes));
  const input = {
    type,
    name,
    id: "",
    labels: [],
    maxLength: -1,
    get value(): never {
      throw new Error("UNEXPECTED_VALUE_READ");
    },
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
