import { expect, test } from "bun:test";

import type { FieldRole } from "../src/trusted-fields.ts";
import type { TechnologyScenario } from "./fixtures/technology-content.ts";
import { withTrustedFieldsBrowser } from "./trusted-fields-browser.ts";

// Versions sharing a field shape run together. Keep site intent separate from known refusals.
const login = ["username", "password"] as const;
type Controls = readonly (FieldRole | null)[];
const intended = {
  giteaLogin: login,
  giteaTotp: ["totp"],
  giteaScratch: [null],
  kanidmLogin: ["username", null, null],
  kanidmPassword: ["password"],
  kanidmTotp: [null, "totp"],
  kanidmBackup: [null],
  nextcloudLogin: login,
  nextcloudOff: login,
  logtoIdentifier: ["username"],
  logtoConditional: ["username"],
  logtoPassword: [null, "password"],
  shibbolethLogin: login,
  tomcatLogin: login,
  wordpress: login,
  drupal: login,
  joomla: login,
  django: login,
  woocommerce: login,
  wooRegisterPassword: [null],
  devise: login,
  breeze: login,
  aspIdentity: login,
  duende: login,
  casAndSimpleSaml: login,
  casReadonly: [null, "password"],
  casToken: ["password"], // a masked token is a masked field, as in the Bitwarden extension
  simpleSamlForced: [null, "password"],
  kratos: login,
  kratosPassword: [null, "password"],
  kratosTotp: ["totp"],
  zitadelLogin: ["username"],
  zitadelPassword: [null, "password"],
  zitadelLdap: login,
  zitadelTotp: ["totp"],
  zitadelV2Login: ["username"],
  zitadelV2Password: ["password", null],
  zitadelV2Totp: ["totp"],
  authgearLogin: ["username", null],
  authgearPassword: [null, "password"],
  authgearTotp: ["totp"],
  aspCode: ["totp"],
  keycloak: login,
  keycloakUsername: ["username"],
  keycloakPassword: ["password"],
  keycloakV2Password: ["password"],
  keycloakOtp: ["totp"],
  spring: login,
  springReadonly: [null, "password"],
  springConditional: login,
  autheliaFormless: login,
  autheliaDefaultGet: login,
  authentikIdentifier: ["username"],
  authentikEmail: ["username"],
  authentikPassword: [null, "password"],
  authentikCode: ["totp"],
  unrelated: ["totp", null, null], // a bare code box on a page with no password is a code
} satisfies Record<TechnologyScenario, Controls>;

// Forms without a method or action that still get no input. A lone named account
// step (Logto, Authentik and ZITADEL identifiers) now fills behind the native
// navigation guard. Read-only, password-only and code-only steps stay withheld.
const defaultGet = new Set<TechnologyScenario>([
  "logtoPassword",
  "autheliaDefaultGet",
  "authentikPassword",
  "authentikCode",
  "zitadelV2Password",
  "zitadelV2Totp",
]);
const unrecognized = new Set<TechnologyScenario>();
const conditional = new Set<TechnologyScenario>([
  "logtoConditional",
  "keycloak",
  "springConditional",
  "authentikIdentifier",
  "authentikEmail",
  "authgearLogin",
]);

test("hosted discovery and input respect versioned login shapes and refusal boundaries", async () => {
  // Given: local Chrome pages with representative identity, CMS and framework controls.
  await withTrustedFieldsBrowser("technology-content.ts", async (run) => {
    const stats: Record<
      FieldRole | "unrelated",
      [recognized: number, filled: number, presented: number]
    > = {
      username: [0, 0, 0],
      password: [0, 0, 0],
      totp: [0, 0, 0],
      unrelated: [0, 0, 0],
    };
    for (const scenario of Object.keys(intended) as TechnologyScenario[]) {
      // When: a simulated client selects the roles the receiver advertises.
      const { handleCount, ...observed } = await run(scenario);
      const inputs = intended[scenario];
      const received =
        unrecognized.has(scenario) || defaultGet.has(scenario) ? inputs.map(() => null) : inputs;

      // Then: unsupported native forms expose no handles, even for roles recognized correctly.
      if (defaultGet.has(scenario))
        expect({ scenario, handleCount }).toEqual({ scenario, handleCount: 0 });

      // And: only the intended controls receive input, including no input on refused pages.
      // And: conditional WebAuthn metadata never becomes an extra fill role.
      expect<Record<string, unknown>>({ scenario, ...observed }).toEqual({
        scenario,
        received,
        unavailable: defaultGet.has(scenario) ? inputs.filter((role) => role !== null) : [],
        hints: received.filter((role) => role !== null),
        webauthn: conditional.has(scenario),
      });
      const recognized = [
        ...(observed.hints as FieldRole[]),
        ...(observed.unavailable as FieldRole[]),
      ];
      inputs.forEach((role, index) => {
        const tally = stats[role ?? "unrelated"];
        tally[2]++;
        if (role && recognized.includes(role)) tally[0]++;
        if ((observed.received as Controls)[index]) tally[1]++;
      });
    }
    // And: distinguish a recognized but unavailable role from a successful input.
    expect(stats).toEqual({
      username: [31, 30, 31],
      password: [35, 31, 35],
      totp: [10, 8, 10],
      unrelated: [0, 0, 18],
    });
  });
}, 60_000);

test("a passkey hint needs independent login evidence before a username can be filled", async () => {
  // Given: Chrome pages with conditional passkey controls and no username autocomplete token.
  await withTrustedFieldsBrowser("technology-content.ts", async (run) => {
    // When: the client requests only the roles advertised by the receiver.
    const login = await run("conditionalEmail");
    const get = await run("conditionalGet");
    const named = await run("conditionalNamed");
    const code = await run("conditionalCode");
    const recoveryLabel = await run("conditionalRecoveryLabel");
    const repeated = await run("conditionalRepeated");
    const card = await run("conditionalCard");

    // Then: the paired email and login identifiers allow input on a safe sign-in form.
    expect(login).toMatchObject({ hints: ["username"], received: ["username"], webauthn: true });

    // And: the same account step in a form without method or action fills behind the
    // native navigation guard instead of defaulting to GET.
    expect(get).toMatchObject({ handleCount: 1, unavailable: [], received: ["username"] });

    // And: an email-named field is an account like the Bitwarden extension, even beside code
    // wording or a repeated passkey token.
    for (const page of [named, recoveryLabel, repeated])
      expect(page).toMatchObject({ hints: ["username"], received: ["username"] });

    // But: a code identifier beside the email id, or a card purpose, gets no input.
    for (const page of [code, card]) expect(page).toMatchObject({ hints: [], received: [null] });
  });
}, 30_000);
