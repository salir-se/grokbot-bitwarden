import { expect, test } from "bun:test";

import {
  DOCKER_VAULT_JOURNEY_TEST,
  DOCKER_VAULTWARDEN_IMAGE,
  type DockerVaultJourneyRuntime,
  runDockerVaultJourney,
} from "../docker-vault-journey.ts";

async function settle() {
  for (let turn = 0; turn < 40; turn++) await Promise.resolve();
}

function fixture(
  options: {
    unhealthy?: boolean;
    pending?: boolean;
    failedTest?: boolean;
    mapping?: string;
    startFails?: boolean;
  } = {},
) {
  const commands: string[][] = [];
  const deadlines = new Map<number, () => void>();
  const environments: NodeJS.ProcessEnv[] = [];
  const tests: string[] = [];
  let signal: (value: "SIGINT" | "SIGTERM") => void = () => {};
  let childStops = 0;
  let chromeStops = 0;
  let detachedSignals = 0;
  let finish: (code: number) => void = () => {};
  const runtime: DockerVaultJourneyRuntime = {
    command: async (args) => {
      commands.push([...args]);
      if (args[0] === "image") return "sha256:" + "a".repeat(64);
      if (args[0] === "run") {
        if (options.startFails) throw new Error("private daemon detail");
        return "b".repeat(64);
      }
      if (args[0] === "port") return options.mapping ?? "127.0.0.1:49123";
      return "";
    },
    chrome: async () => ({
      env: { CHROMIUM_BIN: "/owned/chrome-wrapper", TMPDIR: "/owned/chrome-scratch" },
      stop: async () => {
        chromeStops++;
      },
    }),
    test: (file, environment) => {
      tests.push(file);
      environments.push(environment);
      return {
        exited: options.pending
          ? new Promise<number>((resolve) => {
              finish = resolve;
            })
          : Promise.resolve(options.failedTest ? 1 : 0),
        stop: async () => {
          childStops++;
          finish(1);
        },
      };
    },
    fetch: async (_url, init) => {
      expect(init.signal).toBeInstanceOf(AbortSignal);
      return options.unhealthy
        ? new Promise<Response>(() => {})
        : new Response(null, { status: 200 });
    },
    pause: async () => {},
    deadline: (milliseconds, callback) => {
      deadlines.set(milliseconds, callback);
      return () => {
        deadlines.delete(milliseconds);
      };
    },
    onSignal: (listener) => {
      signal = listener;
      return () => {
        detachedSignals++;
      };
    },
  };
  return {
    runtime,
    commands,
    deadlines,
    environments,
    tests,
    signal: (value: "SIGINT" | "SIGTERM") => signal(value),
    childStops: () => childStops,
    chromeStops: () => chromeStops,
    detachedSignals: () => detachedSignals,
  };
}

test("the single journey command uses only disposable pinned services and the explicit local test environment", async () => {
  // Given: a local pinned Vaultwarden image and a healthy random loopback port.
  const h = fixture();

  // When: the combined Docker journey runs.
  expect(await runDockerVaultJourney(h.runtime)).toBe(0);

  // Then: no image is pulled, no data volume or credentials are provided, and only the dedicated test executes.
  const start = h.commands.find((args) => args[0] === "run")!;
  expect(start).toContain(DOCKER_VAULTWARDEN_IMAGE);
  expect(start).toContain("--pull=never");
  expect(start).toContain("--rm");
  expect(start).toContain("127.0.0.1::80");
  expect(start[start.indexOf("--tmpfs") + 1]).toBe("/data:rw,nosuid,nodev");
  expect(start).toContain("I_REALLY_WANT_VOLATILE_STORAGE=true");
  expect(start).toContain("SIGNUPS_ALLOWED=true");
  expect(start).toContain("INVITATIONS_ALLOWED=false");
  expect(start).toContain("LOG_LEVEL=error");
  expect(start.some((arg) => /--volume|--mount|--privileged/.test(arg))).toBe(false);
  expect(h.tests).toEqual([DOCKER_VAULT_JOURNEY_TEST]);
  const environment = h.environments[0]!;
  expect(environment.E2E_VAULTWARDEN_URL).toBe("http://127.0.0.1:49123");
  expect(environment.GBB_DOCKER_VAULT_JOURNEY).toBe("1");
  expect(environment.CHROMIUM_BIN).toBe("/owned/chrome-wrapper");
  expect(environment.TMPDIR).toBe("/owned/chrome-scratch");
  expect(environment.CONFIG_PROFILE).toBe("local");
  expect(environment.APP_ENV).toBe("ci");
  expect(h.chromeStops()).toBe(1);
  expect(h.childStops()).toBe(1);
  const name = start[start.indexOf("--name") + 1]!;
  expect(h.commands.filter((args) => args[0] === "rm")).toEqual([
    ["rm", "--force", "--volumes", name],
  ]);
  expect(h.deadlines.size).toBe(0);
  expect(h.detachedSignals()).toBe(1);
});

test("a failed journey still stops only its owned test, Chrome runner and Vaultwarden container", async () => {
  // Given: the dedicated browser journey fails after services become ready.
  const h = fixture({ failedTest: true });

  // When: its test subprocess exits unsuccessfully.
  expect(await runDockerVaultJourney(h.runtime)).toBe(1);

  // Then: failure cannot skip service cleanup or broaden its removal target.
  expect(h.chromeStops()).toBe(1);
  expect(h.childStops()).toBe(1);
  const removed = h.commands.find((args) => args[0] === "rm")!;
  expect(removed).toHaveLength(4);
  expect(removed[2]).toBe("--volumes");
  expect(removed[3]).toMatch(/^gbb-vault-journey-[a-f0-9]{32}$/);
});

test.each(["SIGINT", "SIGTERM"] as const)(
  "signal %s interrupts the journey and cleans all owned resources",
  async (signal) => {
    // Given: the browser journey is waiting indefinitely in its owned subprocess.
    const h = fixture({ pending: true });
    const running = runDockerVaultJourney(h.runtime);
    await settle();
    expect(h.tests).toHaveLength(1);

    // When: the operator interrupts the command.
    h.signal(signal);

    // Then: only fixed diagnostics escape and every owned resource is stopped.
    await expect(running).rejects.toThrow("Docker vault journey interrupted");
    expect(h.childStops()).toBe(1);
    expect(h.chromeStops()).toBe(1);
    expect(h.commands.filter((args) => args[0] === "rm")).toHaveLength(1);
    expect(h.deadlines.size).toBe(0);
  },
);

test("the overall 180-second deadline stops a stalled test and cleans its containers", async () => {
  // Given: services are ready but the dedicated journey never exits.
  const h = fixture({ pending: true });
  const running = runDockerVaultJourney(h.runtime);
  await settle();

  // When: the fixed overall deadline is reached.
  h.deadlines.get(180000)!();

  // Then: no private subprocess detail is reported and both containers are cleaned.
  await expect(running).rejects.toThrow("Docker vault journey deadline");
  expect(h.childStops()).toBe(1);
  expect(h.chromeStops()).toBe(1);
  expect(h.commands.some((args) => args[0] === "rm")).toBe(true);
});

test("unhealthy Vaultwarden has a separate bounded readiness failure before Chrome or tests start", async () => {
  // Given: the owned loopback service never becomes healthy.
  const h = fixture({ unhealthy: true });
  const running = runDockerVaultJourney(h.runtime);
  await settle();

  // When: the thirty-second startup deadline is reached.
  h.deadlines.get(30000)!();

  // Then: Vaultwarden is removed and no browser or test is started.
  await expect(running).rejects.toThrow("Docker vault journey readiness deadline");
  expect(h.tests).toHaveLength(0);
  expect(h.chromeStops()).toBe(0);
  expect(h.commands.some((args) => args[0] === "rm")).toBe(true);
});

test.each(["0.0.0.0:49123", "127.0.0.1:0", "example.invalid:49123"])(
  "unsafe mapped address %s cannot become a test backend",
  async (mapping) => {
    // Given: the daemon reports a mapping that is not one valid loopback-only port.
    const h = fixture({ mapping });

    // When: setup tries to select the disposable vault.
    await expect(runDockerVaultJourney(h.runtime)).rejects.toThrow(
      "Docker vault journey unavailable",
    );

    // Then: no caller-selected destination enters tests and the owned container is removed.
    expect(h.tests).toHaveLength(0);
    expect(h.commands.some((args) => args[0] === "rm")).toBe(true);
  },
);

test("an ambiguous container-start failure still cleans that exact owned name", async () => {
  // Given: Docker may have created the named container before its CLI failed.
  const h = fixture({ startFails: true });

  // When: setup cannot confirm successful startup.
  await expect(runDockerVaultJourney(h.runtime)).rejects.toThrow(
    "Docker vault journey unavailable",
  );

  // Then: cleanup targets only the name reserved for this invocation.
  const start = h.commands.find((args) => args[0] === "run")!;
  expect(h.commands.filter((args) => args[0] === "rm")).toEqual([
    ["rm", "--force", "--volumes", start[start.indexOf("--name") + 1]!],
  ]);
  expect(h.tests).toHaveLength(0);
});

test("Vaultwarden cleanup waits for exact owned-name absence when Docker removal is already in progress", async () => {
  // Given: the journey completed while Docker's automatic container removal is still settling.
  const h = fixture();
  const command = h.runtime.command;
  let inventories = 0;
  const listings: string[][] = [];
  h.runtime.command = async (args) => {
    if (args[0] === "rm") throw new Error("Removal in progress");
    if (args[0] === "ps") {
      listings.push([...args]);
      return ++inventories === 1 ? "b".repeat(64) : "";
    }
    return command(args);
  };

  // When: cleanup verifies the reserved name until the daemon finishes removing it.
  expect(await runDockerVaultJourney(h.runtime)).toBe(0);

  // Then: every read stays restricted to this invocation's exact name and owner label.
  expect(inventories).toBe(2);
  expect(
    listings.every((args) =>
      args.some((arg) => /^name=\^\/gbb-vault-journey-[a-f0-9]{32}\$$/.test(arg)),
    ),
  ).toBe(true);
  expect(
    listings.every((args) =>
      args.some((arg) => /^label=dev\.salir\.gbb\.docker-vault-journey=[a-f0-9]{32}$/.test(arg)),
    ),
  ).toBe(true);
});

test("the hosted journey command selects the actual network test with the same disposable services", async () => {
  // Given: the existing owned Docker service lifecycle.
  const h = fixture();
  // When: the operator selects hosted transport qualification.
  expect(await runDockerVaultJourney(h.runtime, true)).toBe(0);
  // Then: the actual Worker and owner-page journey runs, retaining deterministic cleanup.
  expect(h.tests).toEqual(["packages/browser-receiver/test/hosted-journey.outcome.test.ts"]);
  expect(h.chromeStops()).toBe(1);
  expect(h.childStops()).toBe(1);
});

test("the CLI journey selects the packed owner terminal with disposable services", async () => {
  // Given: the existing owned Docker service lifecycle.
  const h = fixture();
  // When: the operator selects actual CLI source qualification.
  expect(await runDockerVaultJourney(h.runtime, "cli")).toBe(0);
  // Then: the packed CLI journey runs and releases only its own services.
  expect(h.tests).toEqual(["packages/cli/test/cli-journey.browser.test.ts"]);
  expect(h.chromeStops()).toBe(1);
  expect(h.childStops()).toBe(1);
});
