import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  ABRUPT_LOSS_CEILING_MS,
  decideBitwardenRelease,
  RESERVED_UNLOCK_KINDS,
  selectLongTermCli,
  type SourcePresence,
  type UnlockKind,
} from "../src/access-unlock.ts";
import { decideBitwardenRelease as decideFromPackage } from "../src/index.ts";

const NOW = 1_700_000_000_000;
const SECRET_TEXT = {
  masterPassword: "fixture-master-password",
  vaultKey: "fixture-vault-key",
  password: "fixture-released-password",
  totpSeed: "fixture-totp-seed",
};

function webpage(overrides: Partial<SourcePresence> = {}): SourcePresence {
  return {
    mode: "webpage",
    generation: 1,
    authoritative: true,
    explicitlySelected: false,
    closed: false,
    locked: false,
    unlockWithdrawn: false,
    lastProofAtMs: NOW,
    fenced: false,
    ...overrides,
  };
}

function cli(overrides: Partial<SourcePresence> = {}): SourcePresence {
  return {
    mode: "cli",
    generation: 2,
    authoritative: false,
    explicitlySelected: false,
    closed: false,
    locked: false,
    unlockWithdrawn: false,
    lastProofAtMs: null,
    fenced: false,
    ...overrides,
  };
}

function request(
  overrides: Partial<Parameters<typeof decideBitwardenRelease>[0]> = {},
): Parameters<typeof decideBitwardenRelease>[0] {
  return {
    nowMs: NOW,
    retained: {
      connectionId: "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      sourceMode: "webpage",
      sourceGeneration: 1,
      submitted: false,
    },
    mcpTokenPresent: false,
    reconnected: false,
    sources: [webpage()],
    unlockProof: { kind: "live_source", current: true },
    ...overrides,
  };
}

describe("user-side unlock boundary", () => {
  test("refuses a release from a persisted record, MCP token, or reconnect alone", () => {
    // Given: the service still holds a connection record and the caller reconnects with an MCP token
    const poisoned = {
      ...request().retained,
      ...SECRET_TEXT,
    };
    const storedOnly = request({
      retained: poisoned,
      mcpTokenPresent: true,
      reconnected: true,
      sources: [],
      unlockProof: null,
    });

    // When: the access decision runs from that retained state
    const decision = decideFromPackage(storedOnly);

    // Then: nothing new is released and the stored secrets are not returned
    expect(decision).toEqual({
      allowed: false,
      code: "UNLOCK_REQUIRED",
      newRelease: false,
      submittedRetained: false,
    });
    expect(JSON.stringify(decision)).not.toContain("fixture-");
    expect(decideFromPackage).toBe(decideBitwardenRelease);
  });

  test("allows a webpage release only while its current unlock proof is inside the five-second ceiling", () => {
    // Given: the owner webpage is the sole source and its proof is exactly at the ceiling
    const inside = request({
      sources: [webpage({ lastProofAtMs: NOW - ABRUPT_LOSS_CEILING_MS })],
    });

    // When: the decision evaluates that live proof
    const decision = decideBitwardenRelease(inside);

    // Then: one new release is allowed for that webpage generation
    expect(decision).toEqual({
      allowed: true,
      newRelease: true,
      submittedRetained: false,
      sourceMode: "webpage",
      sourceGeneration: 1,
    });
  });

  test("fences an observed webpage close, vault lock, or unlock withdrawal immediately", () => {
    // Given: three otherwise fresh webpage sources, each with one observed withdrawal
    const cases = [
      { source: webpage({ closed: true, lastProofAtMs: NOW }), code: "SOURCE_CLOSED" },
      { source: webpage({ locked: true, lastProofAtMs: NOW }), code: "VAULT_LOCKED" },
      {
        source: webpage({ unlockWithdrawn: true, lastProofAtMs: NOW }),
        code: "UNLOCK_WITHDRAWN",
      },
    ] as const;

    for (const item of cases) {
      // When: a release is requested while the proof timestamp is still current
      const decision = decideBitwardenRelease(
        request({
          sources: [item.source],
          unlockProof: { kind: "live_source", current: true },
        }),
      );

      // Then: the observed withdrawal fences the release before the ceiling can expire
      expect(decision).toEqual({
        allowed: false,
        code: item.code,
        newRelease: false,
        submittedRetained: false,
      });
    }
  });

  test("expires an abrupt webpage loss after the five-second ceiling and keeps an earlier proof usable", () => {
    // Given: the page vanished without a close, lock, or withdrawal event
    const justInside = request({
      sources: [webpage({ lastProofAtMs: NOW - ABRUPT_LOSS_CEILING_MS })],
    });
    const pastCeiling = request({
      sources: [webpage({ lastProofAtMs: NOW - ABRUPT_LOSS_CEILING_MS - 1 })],
    });
    const neverProved = request({
      sources: [webpage({ lastProofAtMs: null })],
    });

    // When: the decision compares each last proof with the same clock
    const stillLive = decideBitwardenRelease(justInside);
    const expired = decideBitwardenRelease(pastCeiling);
    const absent = decideBitwardenRelease(neverProved);

    // Then: authority lasts through the ceiling and is gone past it
    expect(stillLive.allowed).toBe(true);
    expect(expired).toMatchObject({ allowed: false, code: "SOURCE_EXPIRED", newRelease: false });
    expect(absent).toMatchObject({ allowed: false, code: "SOURCE_EXPIRED", newRelease: false });
  });

  test("leaves an already submitted website login submitted", () => {
    // Given: the webpage could still prove a live source, and this login was already submitted
    const submitted = request({
      retained: { ...request().retained, submitted: true },
      sources: [webpage({ closed: true })],
    });

    // When: another release is requested for that same login
    const decision = decideBitwardenRelease(submitted);

    // Then: the submitted login stays submitted and no further release starts
    expect(decision).toEqual({
      allowed: false,
      code: "SUBMITTED_RETAINED",
      newRelease: false,
      submittedRetained: true,
    });
    expect(JSON.stringify(decision)).not.toContain("sign-out");
  });

  test("keeps an explicitly selected CLI authoritative after the webpage closes", () => {
    // Given: the owner selects the long-term CLI and then closes the webpage
    const selected = selectLongTermCli([
      webpage(),
      cli({ lastProofAtMs: NOW, explicitlySelected: false }),
    ]);
    const afterClose = selected.sources.map((source) =>
      source.mode === "webpage" ? { ...source, closed: true } : source,
    );

    // When: a release is requested with a current CLI unlock proof
    const decision = decideBitwardenRelease(
      request({
        retained: {
          connectionId: "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAV",
          sourceMode: "cli",
          sourceGeneration: 2,
          submitted: false,
        },
        sources: afterClose,
        unlockProof: { kind: "live_source", current: true },
      }),
    );

    // Then: closing the page does not withdraw the selected CLI
    expect(decision).toEqual({
      allowed: true,
      newRelease: true,
      submittedRetained: false,
      sourceMode: "cli",
      sourceGeneration: 2,
    });
  });

  test("refuses the long-term CLI when its own unlock proof is missing", () => {
    // Given: the CLI is the selected source and the webpage is already closed
    const sources = [
      webpage({ authoritative: false, closed: true, fenced: true }),
      cli({ authoritative: true, explicitlySelected: true, lastProofAtMs: NOW }),
    ];

    // When: the caller reconnects without a current user-side proof
    const decision = decideBitwardenRelease(
      request({
        retained: {
          connectionId: "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAV",
          sourceMode: "cli",
          sourceGeneration: 2,
          submitted: false,
        },
        mcpTokenPresent: true,
        reconnected: true,
        sources,
        unlockProof: null,
      }),
    );

    // Then: the CLI cannot release from the stored connection alone
    expect(decision).toMatchObject({
      allowed: false,
      code: "UNLOCK_REQUIRED",
      newRelease: false,
    });
  });

  test("fences the webpage before the CLI becomes the only authoritative source", () => {
    // Given: the webpage is still authoritative and a CLI candidate is present
    const poisoned = webpage({
      ...SECRET_TEXT,
    } as Partial<SourcePresence>);

    // When: the owner explicitly selects long-term CLI access
    const selected = selectLongTermCli([poisoned, cli()]);

    // Then: the page is fenced first, and exactly one CLI source remains authoritative
    expect(selected.beforeCliAuthoritative.every((source) => source.authoritative === false)).toBe(
      true,
    );
    expect(
      selected.beforeCliAuthoritative.some((source) => source.mode === "webpage" && source.fenced),
    ).toBe(true);
    expect(
      selected.sources.filter((source) => source.authoritative).map((source) => source.mode),
    ).toEqual(["cli"]);
    expect(selected.authoritativeMode).toBe("cli");
    expect(JSON.stringify(selected)).not.toContain("fixture-");

    // And: a state that still marks both sources authoritative cannot release
    const both = decideBitwardenRelease(
      request({
        sources: [
          webpage(),
          cli({ authoritative: true, explicitlySelected: true, lastProofAtMs: NOW }),
        ],
      }),
    );
    expect(both).toMatchObject({
      allowed: false,
      code: "MULTIPLE_AUTHORITATIVE_SOURCES",
      newRelease: false,
    });
  });

  test("rejects the three reserved unlock kinds without calling a provider", () => {
    // Given: each reserved kind claims a live vendor verification
    const calls: UnlockKind[] = [];

    // When: a caller requests release based on one of those unimplemented proofs.
    for (const kind of RESERVED_UNLOCK_KINDS) {
      const decision = decideBitwardenRelease(
        request({
          requiredUnlockKind: kind,
          unlockProof: {
            kind,
            current: true,
            providerClaim: {
              verified: true,
              invoke: () => {
                calls.push(kind);
              },
            },
          },
        }),
      );

      // Then: the same boundary refuses the kind and does not invoke the provider
      expect(decision).toEqual({
        allowed: false,
        code: "UNLOCK_KIND_RESERVED",
        newRelease: false,
        submittedRetained: false,
      });
    }

    // And: a reserved requirement also refuses an otherwise current live-source proof
    const requiredHardware = decideBitwardenRelease(
      request({
        requiredUnlockKind: "hardware_key",
        unlockProof: {
          kind: "live_source",
          current: true,
          providerClaim: {
            verified: true,
            invoke: () => {
              calls.push("hardware_key");
            },
          },
        },
      }),
    );
    expect(requiredHardware.allowed).toBe(false);
    if (!requiredHardware.allowed) {
      expect(requiredHardware.code).toBe("UNLOCK_KIND_RESERVED");
    }
    const presentedOnly = decideBitwardenRelease(
      request({
        unlockProof: {
          kind: "google_authentication",
          current: true,
          providerClaim: {
            verified: true,
            invoke: () => {
              calls.push("google_authentication");
            },
          },
        },
      }),
    );
    expect(presentedOnly).toMatchObject({ allowed: false, code: "UNLOCK_KIND_RESERVED" });
    expect(calls).toEqual([]);
    expect(RESERVED_UNLOCK_KINDS).toEqual([
      "hardware_key",
      "google_authentication",
      "bitwarden_authenticator",
    ]);

    // And: the shipped module does not import a hardware, Google, or authenticator provider
    const source = readFileSync(resolve(import.meta.dir, "../src/access-unlock.ts"), "utf8");
    expect(source).not.toMatch(/from ["'](@simplewebauthn|@yubico|googleapis|otpauth)/);
  });

  test("refuses a stale, unselected, or non-finite source before any release", () => {
    // Given: a fenced webpage, an unselected CLI, a stale generation, and a withdrawn proof
    const fenced = decideBitwardenRelease(request({ sources: [webpage({ fenced: true })] }));
    const unselectedCli = decideBitwardenRelease(
      request({
        retained: { ...request().retained, sourceMode: "cli", sourceGeneration: 2 },
        sources: [cli({ authoritative: true, explicitlySelected: false, lastProofAtMs: NOW })],
      }),
    );
    const staleGeneration = decideBitwardenRelease(
      request({
        retained: { ...request().retained, sourceGeneration: 9 },
      }),
    );
    const withdrawnProof = decideBitwardenRelease(
      request({ unlockProof: { kind: "live_source", current: false } }),
    );
    const badClock = decideBitwardenRelease(request({ nowMs: Number.NaN }));

    // When: each request is decided and a webpage-only selection creates the CLI
    const created = selectLongTermCli([webpage({ generation: 0, lastProofAtMs: Number.NaN })]);
    const createdFromLivePage = selectLongTermCli([webpage({ generation: 4 })]);

    // Then: none of those states can start a release, and the new CLI is not yet proved
    expect(fenced).toMatchObject({ allowed: false, code: "SOURCE_NOT_AUTHORITATIVE" });
    expect(unselectedCli).toMatchObject({ allowed: false, code: "SOURCE_NOT_AUTHORITATIVE" });
    expect(staleGeneration).toMatchObject({ allowed: false, code: "SOURCE_NOT_AUTHORITATIVE" });
    expect(withdrawnProof).toMatchObject({ allowed: false, code: "UNLOCK_WITHDRAWN" });
    expect(badClock).toMatchObject({ allowed: false, code: "UNLOCK_REQUIRED" });
    expect(created.sources.filter((source) => source.authoritative)).toEqual([
      expect.objectContaining({
        mode: "cli",
        generation: 1,
        explicitlySelected: true,
        lastProofAtMs: null,
      }),
    ]);
    expect(created.beforeCliAuthoritative.every((source) => source.authoritative === false)).toBe(
      true,
    );
    expect(createdFromLivePage.sources).toContainEqual(
      expect.objectContaining({ mode: "cli", generation: 5, authoritative: true }),
    );
  });
});
