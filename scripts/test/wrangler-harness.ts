import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Starts the approved CLI tool, buffers its logs, and keeps local test state out of the checkout. */
export async function startLocalWrangler(config: string) {
  const state = await mkdtemp(join(tmpdir(), "gbb-local-worker-"));
  let child: ReturnType<typeof spawnWrangler>;
  try {
    child = spawnWrangler(config, state);
  } catch (error) {
    // A missing or unstartable tool must not leave its state directory behind.
    await rm(state, { recursive: true, force: true });
    throw error;
  }
  let output = "";
  let ready: (url: string) => void = () => {};
  const started = new Promise<string>((resolve) => {
    ready = resolve;
  });
  const consume = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) {
      output = (output + decoder.decode(chunk)).slice(-12_000);
      const address = output.match(/Ready on (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
      if (address) ready(address);
    }
  };
  const readers = [consume(child.stdout), consume(child.stderr)];
  const stop = async () => {
    child.kill("SIGTERM");
    const deadline = setTimeout(() => child.kill("SIGKILL"), 2_000);
    await child.exited;
    clearTimeout(deadline);
    await Promise.all(readers);
    await rm(state, { recursive: true, force: true });
  };
  let timer: ReturnType<typeof setTimeout>;
  try {
    const url = await Promise.race([
      started,
      child.exited.then(() => {
        throw new Error(`Local Wrangler exited before readiness: ${output}`);
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Local Wrangler readiness deadline: ${output}`)),
          20_000,
        );
      }),
    ]);
    clearTimeout(timer!);
    return { url, stop, stateDirectory: state };
  } catch (error) {
    clearTimeout(timer!);
    await stop();
    throw error;
  }
}

function spawnWrangler(config: string, state: string) {
  return Bun.spawn(
    [
      "wrangler",
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      "0",
      "--inspector-port",
      "0",
      "--config",
      config,
      "--persist-to",
      state,
    ],
    {
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false" },
    },
  );
}
