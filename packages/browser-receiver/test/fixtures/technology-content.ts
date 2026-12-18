import { SecretBytes } from "@salir/gbb-common/browser";

import { type FieldRole, TrustedFields } from "../../src/trusted-fields.ts";
import { moreTechnologies } from "./more-technologies.ts";

declare const chrome: any;

// Independently constructed controls. The versioned sources and omissions are in
// docs/analysis/auth-technology-fixtures.md. No template code or remote assets are loaded.
const username = '<input name="username" autocomplete="username">';
const password = '<input type="password" name="password" autocomplete="current-password">';
const authelia =
  '<input id="username-textfield" autocomplete="username"><input id="password-textfield" type="password" autocomplete="current-password">';
const springUser = '<input name="username" id="username">';
const springPassword = '<input type="password" id="password" name="password">';
const namedUser = '<input type="text" name="username" id="username" autocomplete="username">';
const namedPassword =
  '<input type="password" name="password" id="password" autocomplete="current-password">';
const authgearHelper = 'style="position:absolute;width:0;height:0" aria-hidden="true" name=""';
const post = (body: string) => `<form method="post">${body}</form>`;
const cases = {
  ...moreTechnologies,
  wordpress: post(
    '<input name="log" id="user_login" autocomplete="username"><input type="password" name="pwd" id="user_pass" autocomplete="current-password">',
  ),
  drupal: post(
    '<input name="name" autocomplete="username"><input type="password" name="pass" autocomplete="current-password">',
  ),
  joomla: post(username + password),
  django: post('<input name="username" autofocus>' + password),
  woocommerce: post(
    '<input name="username" id="username" autocomplete="username"><input name="password" id="password" type="password" autocomplete="current-password">',
  ),
  wooRegisterPassword: post(
    '<input name="password" id="reg_password" type="password" autocomplete="new-password">',
  ),
  devise: post(
    '<input type="email" name="user[email]" autocomplete="email"><input type="password" name="user[password]" autocomplete="current-password">',
  ),
  breeze: post('<input name="email" type="email" autocomplete="username">' + password),
  aspIdentity: post(
    '<input type="email" name="Input.Email" autocomplete="username"><input type="password" name="Input.Password" autocomplete="current-password">',
  ),
  aspCode: post('<input name="Input.TwoFactorCode" id="Input_TwoFactorCode" autocomplete="off">'),
  duende: post(
    '<input type="text" name="Input.Username" id="Input_Username" placeholder="Username" autofocus><input type="password" name="Input.Password" id="Input_Password" placeholder="Password" autocomplete="off">',
  ),
  casToken: post(
    '<label for="token">Token: <input type="password" name="token" id="token" autocomplete="off" required></label>',
  ),
  casAndSimpleSaml: post(namedUser + namedPassword),
  casReadonly: post(
    '<input name="username" id="username" autocomplete="username" readonly>' + namedPassword,
  ),
  simpleSamlForced: post(
    '<input name="username" id="username" autocomplete="off" disabled>' + namedPassword,
  ),
  kratos: post('<input type="text" name="identifier" required>' + password),
  kratosPassword: post('<input type="hidden" name="identifier">' + password),
  kratosTotp: post('<input type="text" name="totp_code" required>'),
  zitadelLogin: post('<input type="text" name="loginName" id="loginName" autocomplete="username">'),
  zitadelPassword: post(
    '<input type="text" name="loginName" autocomplete="username" style="display:none">' +
      namedPassword,
  ),
  zitadelLdap: post(
    '<input name="ldapusername" id="ldapusername" autocomplete="username"><input name="ldappassword" id="ldappassword" type="password" autocomplete="current-password">',
  ),
  zitadelTotp: post(
    '<label for="code">Code</label><input id="code" name="code" type="text" autocomplete="off">',
  ),
  zitadelV2Login: '<form><input type="text" name="loginName" autocomplete="username"></form>',
  zitadelV2Password:
    '<form><input name="password" type="password" autocomplete="password"><input type="hidden" name="loginName" autocomplete="username"></form>',
  zitadelV2Totp:
    '<form><label>Code<input type="text" name="code" autocomplete="one-time-code"></label></form>',
  authgearLogin: post(
    `<input type="text" name="x_login_id" autocomplete="username webauthn"><input ${authgearHelper} type="password" autocomplete="current-password">`,
  ),
  authgearPassword: post(
    `<input ${authgearHelper} type="text" autocomplete="username"><input type="password" name="x_password" autocomplete="current-password">`,
  ),
  authgearTotp:
    '<form method="post" id="main-form"></form><input type="text" form="main-form" name="x_code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required>',
  keycloak: post('<input name="username" autocomplete="username webauthn">' + password),
  keycloakUsername: post(username),
  keycloakPassword: post('<input type="password" name="password" autocomplete="on">'),
  keycloakV2Password: post(namedPassword),
  keycloakOtp: post('<input id="otp" name="otp" autocomplete="one-time-code">'),
  spring: post(springUser + springPassword),
  springReadonly: post('<input name="username" id="username" readonly>' + springPassword),
  springConditional: post(
    springUser +
      '<input type="password" name="password" id="password" autocomplete="password webauthn">',
  ),
  autheliaFormless: authelia,
  autheliaDefaultGet: `<form>${authelia}</form>`,
  authentikIdentifier:
    '<form><input type="text" name="uidField" autocomplete="username webauthn" inputmode="text"></form>',
  authentikEmail:
    '<form><input type="email" name="uidField" autocomplete="email webauthn" inputmode="email"></form>',
  authentikPassword: `<form><input type="text" name="username" autocomplete="username" hidden readonly>${password}</form>`,
  authentikCode:
    '<form><input name="code" inputmode="numeric" autocomplete="one-time-code"></form>',
  unrelated: post(
    '<input name="code" inputmode="numeric"><input name="Input.RecoveryCode" autocomplete="off"><input name="Input.TwoFactorCode" autocomplete="cc-csc">',
  ),
};
export type TechnologyScenario = keyof typeof cases;

// Public page regressions are separate from the versioned technology matrix.
const conditionalEmail = '<input name="email" id="ap_email_login" autocomplete="webauthn">';
const scenarios = {
  ...cases,
  conditionalEmail: post(`<label>Email or mobile number${conditionalEmail}</label>`),
  conditionalGet: `<form>${conditionalEmail}</form>`,
  // One control per page, so each can be judged on its own.
  conditionalNamed: post('<input name="email" autocomplete="webauthn">'),
  conditionalCode: post('<input name="otp" id="ap_email_login" autocomplete="webauthn">'),
  conditionalRecoveryLabel: post(`<label>Recovery code${conditionalEmail}</label>`),
  conditionalRepeated: post(
    '<input name="email" id="ap_email_login" autocomplete="webauthn webauthn">',
  ),
  conditionalCard: post(
    '<input name="email" id="ap_email_login" autocomplete="cc-number webauthn">',
  ),
};

function exercise(scenario: keyof typeof scenarios) {
  document.body.innerHTML = scenarios[scenario];
  const receiver = new TrustedFields(document);
  const discovery = receiver.discover();
  const frame = discovery.frames[0]!;
  const selected = frame.fields.flatMap((field) =>
    field.role_hints.map((role) => ({ field_handle: field.field_handle, role })),
  );
  const samples: Record<FieldRole, string> = {
    username: `${crypto.randomUUID()}@example.test`,
    password: crypto.randomUUID(),
    totp: "001234",
  };
  if (selected.length) {
    const operation = crypto.randomUUID();
    receiver.prepare(
      {
        discovery_id: discovery.discovery_id,
        frame_handle: frame.frame_handle,
        fields: selected,
      },
      operation,
      Date.now() + 5000,
    );
    const values = Object.fromEntries(selected.map(({ role }) => [role, samples[role]]));
    receiver.fill(operation, SecretBytes.fromUtf8(JSON.stringify(values)), () => true);
  }
  // Inspect the destination locally and report only the roles each input actually received.
  const received = Array.from(document.querySelectorAll("input"), (input) =>
    input.value === ""
      ? null
      : (Object.keys(samples).find((key) => samples[key as FieldRole] === input.value) ??
        "unexpected"),
  );
  return {
    received,
    handleCount: frame.fields.length,
    unavailable: frame.unavailable_roles ?? [],
    hints: frame.fields.flatMap((field) => field.role_hints),
    webauthn: frame.webauthn_autocomplete === true,
  };
}

chrome.runtime.onMessage.addListener(
  (message: any, sender: any, reply: (value: unknown) => void) => {
    if (
      sender.id !== chrome.runtime.id ||
      sender.tab ||
      message?.channel !== "fixture-trusted-fields"
    )
      return;
    if (message.kind === "ready") return reply({ ready: true });
    if (message.kind !== "run" || !Object.hasOwn(scenarios, message.scenario)) return;
    reply(exercise(message.scenario));
  },
);
