import { expect, test } from "bun:test";

import type { FieldRole } from "../src/trusted-fields.ts";
import type { TechnologyScenario } from "./fixtures/technology-content.ts";
import { withTrustedFieldsBrowser } from "./trusted-fields-browser.ts";

// Versions sharing a field shape run together. Keep site intent separate from known refusals.
const login = ["username", "password"] as const;
type Controls = readonly (FieldRole | null)[];
const intended = {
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
  casToken: ["totp"],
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
  unrelated: [null, null, null],
} satisfies Record<TechnologyScenario, Controls>;

const defaultGet = new Set<TechnologyScenario>([
  "autheliaDefaultGet",
  "authentikIdentifier",
  "authentikEmail",
  "authentikPassword",
  "authentikCode",
  "zitadelV2Login",
  "zitadelV2Password",
  "zitadelV2Totp",
]);
const unrecognized = new Set<TechnologyScenario>(["casToken", "zitadelTotp"]);
const conditional = new Set<TechnologyScenario>([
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
      username: [23, 19, 23],
      password: [27, 24, 27],
      totp: [6, 4, 8],
      unrelated: [0, 0, 13],
    });
  });
}, 60_000);
