import { expect, test } from "bun:test";

import { createConnectionId } from "@salir/gbb-common";

import { type ControllerOptions, OpaqueController } from "../src/index.ts";

function observeControllerStartup() {
  const effects: string[] = [];
  function denied(effect: string): never {
    effects.push(effect);
    throw new Error("Unexpected controller activity");
  }
  return {
    effects,
    dependencies: {
      journal: () => denied("opened the journal"),
      authority: { status: () => denied("queried the key authority") },
      bridge: { command: () => denied("contacted the browser") },
    },
  };
}

test("refuses an unavailable production profile before opening metadata or contacting a key authority", () => {
  // Given: deployment has not qualified platform identity, key delivery or fresh human approval.
  const { effects, dependencies } = observeControllerStartup();
  const options = {
    profile: "production",
    ...dependencies,
  } as unknown as ControllerOptions;

  // When: a caller attempts to construct the production native controller.
  expect(() => new OpaqueController(options)).toThrow("FEATURE_UNAVAILABLE");

  // Then: no mutable storage or private transport is touched before the gate refuses activation.
  expect(effects).toEqual([]);
});

test("refuses unqualified real environment profiles before opening the local controller", () => {
  // Given: a library caller bypasses the CLI while the deployment environment is staging.
  const previous = process.env.APP_ENV;
  process.env.APP_ENV = "staging";
  const { effects, dependencies } = observeControllerStartup();
  try {
    const options = {
      profile: "local-sealed-v1",
      user_id: "owner",
      connection_id: createConnectionId(),
      enrollment_ref: crypto.randomUUID(),
      artifact_sha256: "a".repeat(64),
      ...dependencies,
    } as unknown as ControllerOptions;

    // When: it attempts to use the development receiver profile inside that environment.
    expect(() => new OpaqueController(options)).toThrow("FEATURE_UNAVAILABLE");

    // Then: unsupported real profiles fail before storage or authority calls.
    expect(effects).toEqual([]);
  } finally {
    if (previous === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = previous;
  }
});
