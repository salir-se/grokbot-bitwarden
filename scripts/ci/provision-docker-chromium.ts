import { DOCKER_CHROMIUM_IMAGE } from "../docker-chromium.ts";

/** Prepare the exact visual-test image before runners that intentionally use --pull=never. */
export async function provisionDockerChromium(
  command: (binary: string, args: readonly string[], timeout: number) => Promise<unknown> = async (
    binary,
    args,
    timeout,
  ) => {
    const child = Bun.spawn([binary, ...args], {
      stdout: "ignore",
      stderr: "ignore",
      timeout,
      killSignal: "SIGKILL",
    });
    if ((await child.exited) !== 0) throw new Error("Docker Chrome provisioning failed");
  },
): Promise<void> {
  await command("docker", ["pull", DOCKER_CHROMIUM_IMAGE], 180_000);
}

if (import.meta.main) {
  try {
    await provisionDockerChromium();
  } catch {
    console.error("Docker Chrome provisioning failed");
    process.exitCode = 1;
  }
}
