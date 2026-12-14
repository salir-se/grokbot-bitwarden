import { expect, test } from "bun:test";

import { DOCKER_CHROMIUM_IMAGE } from "../docker-chromium.ts";
import { dexLoopback, runDex } from "../docker-dex.ts";

const pins = [
  "ghcr.io/dexidp/dex:v2.46.0@sha256:933fcd3f523338c847b88ef84a7145fb2fcb7b9917f08418612afeaaa2001777",
  "ghcr.io/dexidp/dex:v2.46.1@sha256:65b72ca0f4b0bf6d4ada84ec21da8851782563404ac7b8f926923d27ceced9ab",
];

function fixture() {
  const commands: string[][] = [];
  return {
    commands,
    async pull(image: string) {
      commands.push(["pull", image]);
    },
    async check(image: string) {
      commands.push(["check", image]);
    },
  };
}

test("Dex provisions pinned dependencies separately from its two local browser checks", async () => {
  // Given: an operator provisions the disposable provider and browser images.
  const provision = fixture();
  expect(await runDex(["--provision"], provision)).toBe("Dex and Chromium images ready");
  expect(provision.commands).toEqual(
    [...pins, DOCKER_CHROMIUM_IMAGE].map((image) => ["pull", image]),
  );

  // When: the ordinary local command runs.
  const local = fixture();
  const summary = await runDex([], local);

  // Then: both verified tags run in order, without pulling or selecting any other image.
  expect(local.commands).toEqual(pins.map((image) => ["check", image]));
  expect(summary.split("\n")).toEqual([
    "Dex v2.46.0 passed, username and password matched once, zero submissions",
    "Dex v2.46.1 passed, username and password matched once, zero submissions",
  ]);
});

test("Dex rejects custom targets and unknown flags before Docker starts", async () => {
  // Given: a caller tries to replace the fixed local target.
  const local = fixture();

  // When: unexpected arguments reach the launcher.
  for (const args of [["https://outside.example"], ["--provision", "--provision"], ["--skip"]]) {
    await expect(runDex(args, local)).rejects.toThrow(
      "Use docker-dex.ts with no arguments or --provision",
    );
  }

  // Then: the launcher has neither provisioned nor exercised any image.
  expect(local.commands).toEqual([]);
});

test("Dex refuses non-loopback, ambiguous or invalid provider port mappings", () => {
  // Given: Docker should publish one ephemeral loopback port.
  expect(dexLoopback("127.0.0.1:49123")).toBe("http://127.0.0.1:49123");

  // When: an unexpected host, extra binding, port or path is supplied.
  for (const mapping of [
    "0.0.0.0:1234",
    "127.0.0.1:49123\n[::]:49123",
    "127.0.0.1:0",
    "127.0.0.1:65536",
    "127.0.0.1:443/path",
  ]) {
    // Then: none can become an upstream for the local browser.
    expect(() => dexLoopback(mapping)).toThrow("Dex loopback mapping refused");
  }
});

test("Dex fails the command without exposing provider or browser diagnostics", async () => {
  // Given: a Docker or browser operation fails with sensitive details.
  const fail = async () => {
    throw new Error("private diagnostic");
  };

  // When: either provisioning or the second local provider fails.
  const runtime = fixture();
  runtime.pull = fail;
  runtime.check = async (image) => {
    if (image === pins[1]) await fail();
  };

  // Then: only the operation and fixed release label are disclosed.
  await expect(runDex(["--provision"], runtime)).rejects.toThrow(
    /^Dex fixture provisioning failed$/,
  );
  await expect(runDex([], runtime)).rejects.toThrow(/^Dex v2.46.1 browser check failed$/);
});
