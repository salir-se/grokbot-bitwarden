import { expect, test } from "bun:test";

import { createConnectionId } from "@salir/gbb-common";

import { type ControllerOptions, OpaqueController } from "../src/index.ts";

test("refuses an unavailable production profile before opening metadata or contacting a key authority", () => {
  // Given: deployment has not qualified platform identity, key delivery or fresh human approval.
  let opened = false;
  const options = {
    profile: "production",
    journal: () => {
      opened = true;
      throw new Error("must not open");
    },
  } as unknown as ControllerOptions;

  // When: a caller attempts to construct the production native controller.
  expect(() => new OpaqueController(options)).toThrow("FEATURE_UNAVAILABLE");

  // Then: no mutable storage or private transport is touched before the gate refuses activation.
  expect(opened).toBe(false);
});

test("refuses unqualified real environment profiles before opening the local controller", () => {
  // Given: a library caller bypasses the CLI while the deployment environment is staging.
  const previous = process.env.APP_ENV;
  process.env.APP_ENV = "staging";
  let opened = false;
  try {
    const options = {
      profile: "local-sealed-v1",
      user_id: "owner",
      connection_id: createConnectionId(),
      enrollment_ref: crypto.randomUUID(),
      artifact_sha256: "a".repeat(64),
      journal: () => {
        opened = true;
        throw new Error("must not open");
      },
    } as unknown as ControllerOptions;

    // When: it attempts to use the development receiver profile inside that environment.
    expect(() => new OpaqueController(options)).toThrow("FEATURE_UNAVAILABLE");

    // Then: unsupported real profiles fail before storage or authority calls.
    expect(opened).toBe(false);
  } finally {
    if (previous === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = previous;
  }
});
