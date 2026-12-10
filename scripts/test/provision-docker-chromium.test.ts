import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

import { provisionDockerChromium } from "../ci/provision-docker-chromium.ts";
import { createDockerChromiumRunner, DOCKER_CHROMIUM_IMAGE } from "../docker-chromium.ts";

const root = new URL("../../", import.meta.url);
const provisionCommand = "bun scripts/ci/provision-docker-chromium.ts";

test("the scheduled E2E suite provisions its pinned Docker image before browser tests", async () => {
  // Given: the E2E workflow runs layout tests that require the pinned image on a fresh runner
  const workflow = Bun.YAML.parse(
    await Bun.file(new URL(".github/workflows/e2e.yml", root)).text(),
  ) as any;
  const steps = workflow.jobs.e2e.steps;

  // When: the image setup and test-suite steps are located
  const provision = steps.findIndex((step: any) => step.run === provisionCommand);
  const suite = steps.findIndex((step: any) => step.run === "bun run test:e2e");

  // Then: setup must run first, so an empty Docker image cache cannot break layout startup
  expect(provision).toBeGreaterThanOrEqual(0);
  expect(suite).toBeGreaterThan(provision);
});

test("every workflow that runs Docker layout tests uses the shared image provisioner", async () => {
  // Given: split CI and reusable source verification need the same pinned visual fixture
  for (const file of ["ci.yml", "verify-source.yml"]) {
    const workflow = Bun.YAML.parse(
      await Bun.file(new URL(".github/workflows/" + file, root)).text(),
    ) as any;
    const job = file === "ci.yml" ? workflow.jobs["pyramid-tests"] : workflow.jobs.verify;

    // When: each workflow's image setup is read
    const step = job.steps.find((entry: any) => entry.run === provisionCommand);

    // Then: both invoke the shared script, and split CI provisions only its browser lane
    expect(step).toBeDefined();
    expect(step.if).toBe(file === "ci.yml" ? "matrix.layer == 'browser'" : undefined);
  }
});

test("provisioning a fresh fake Docker daemon makes the existing browser runner available", async () => {
  // Given: the daemon initially has no visual-test image
  let available = false;
  const calls: Array<{ args: string[]; timeout: number | undefined }> = [];
  const command = async (_binary: string, args: readonly string[], timeout?: number) => {
    calls.push({ args: [...args], timeout });
    if (args[0] === "pull") {
      expect(args).toEqual(["pull", DOCKER_CHROMIUM_IMAGE]);
      available = true;
      return "";
    }
    if (args[0] === "image") {
      if (!available) throw new Error("Image not installed");
      return "sha256:" + "a".repeat(64);
    }
    if (args[0] === "ps") return "";
    throw new Error("Unexpected fake Docker command");
  };
  const options = {
    docker: "/usr/bin/docker",
    command: (args: readonly string[]) => command("docker", args),
  };
  await expect(createDockerChromiumRunner(options)).rejects.toThrow("Docker Chrome unavailable");

  // When: CI provisions the digest-pinned image before starting the same runner
  await provisionDockerChromium(command);
  const runner = await createDockerChromiumRunner(options);
  try {
    // Then: startup succeeds without any real Docker call or change to the no-pull runtime contract
    expect(runner.env.CHROMIUM_BIN).toStartWith(runner.root + "/");
    expect(calls.filter((call) => call.args[0] === "pull")).toEqual([
      { args: ["pull", DOCKER_CHROMIUM_IMAGE], timeout: 180_000 },
    ]);
  } finally {
    await runner.stop();
  }
});

for (const failing of [false, true])
  test(
    failing
      ? "the provisioning CLI fails privately when its Docker pull fails"
      : "the provisioning CLI accepts a successful pull with more than sixteen KiB of output",
    async () => {
      // Given: isolated fake Docker either emits a large successful progress stream or refuses the pull
      const directory = await mkdtemp(join(tmpdir(), "gbb-ci-docker-"));
      try {
        const argsFile = join(directory, "args.txt");
        await writeFile(
          join(directory, "docker"),
          '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$GBB_DOCKER_ARGS_FILE"\nif [ "$GBB_DOCKER_FAIL" = 1 ]; then\n  printf \'synthetic daemon diagnostic\\n\' >&2\n  exit 7\nfi\nhead -c 17000 /dev/zero\nhead -c 17000 /dev/zero >&2\nexit 0\n',
          { mode: 0o700 },
        );

        // When: the real CLI uses that executable through its normal command adapter
        const child = Bun.spawn(
          [
            process.execPath,
            fileURLToPath(new URL("../ci/provision-docker-chromium.ts", import.meta.url)),
          ],
          {
            cwd: fileURLToPath(root),
            env: {
              ...process.env,
              PATH: directory + delimiter + (process.env.PATH ?? ""),
              GBB_DOCKER_ARGS_FILE: argsFile,
              GBB_DOCKER_FAIL: failing ? "1" : "0",
            },
            stdout: "pipe",
            stderr: "pipe",
          },
        );
        const [exit, stdout, stderr] = await Promise.all([
          child.exited,
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
        ]);

        // Then: only the pull exit status decides success, and neither progress nor diagnostics escape
        expect(exit).toBe(failing ? 1 : 0);
        expect(stdout).toBe("");
        expect(stderr).toBe(failing ? "Docker Chrome provisioning failed\n" : "");
        expect(await readFile(argsFile, "utf8")).toBe("pull\n" + DOCKER_CHROMIUM_IMAGE + "\n");
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  );
