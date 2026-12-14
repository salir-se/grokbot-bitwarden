import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { launchChromium } from "../packages/browser-receiver/test/chromium.ts";
import { startHttpsLoginLab } from "../packages/login-lab/src/https-fixture.ts";
import {
  createDockerChromiumRunner,
  DOCKER_CHROMIUM_IMAGE,
  runDockerCommand,
} from "./docker-chromium.ts";

const providers = [
  "ghcr.io/dexidp/dex:v2.46.0@sha256:933fcd3f523338c847b88ef84a7145fb2fcb7b9917f08418612afeaaa2001777",
  "ghcr.io/dexidp/dex:v2.46.1@sha256:65b72ca0f4b0bf6d4ada84ec21da8851782563404ac7b8f926923d27ceced9ab",
];
const host = "login.example.test";
const fixture = join(import.meta.dir, "../packages/browser-receiver/test/fixtures/dex-content.ts");

async function pull(image: string) {
  const job = Bun.spawn(["docker", "pull", image], {
    stdout: "ignore",
    stderr: "ignore",
    timeout: 180_000,
    killSignal: "SIGKILL",
  });
  if ((await job.exited) !== 0) throw new Error();
}

export async function runDex(args: string[], runtime = { pull, check: exercise }) {
  if (args.length === 1 && args[0] === "--provision") {
    try {
      for (const image of [...providers, DOCKER_CHROMIUM_IMAGE]) await runtime.pull(image);
    } catch {
      throw new Error("Dex fixture provisioning failed");
    }
    return "Dex and Chromium images ready";
  }
  if (args.length) throw new Error("Use docker-dex.ts with no arguments or --provision");
  const results: string[] = [];
  for (const image of providers) {
    const version = image.split(":")[1]!.split("@")[0];
    try {
      await runtime.check(image);
    } catch {
      throw new Error(`Dex ${version} browser check failed`);
    }
    results.push(`Dex ${version} passed, username and password matched once, zero submissions`);
  }
  return results.join("\n");
}

if (import.meta.main) {
  try {
    console.log(await runDex(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Dex check failed");
    process.exitCode = 1;
  }
}

async function exercise(image: string) {
  // Given: a stock Dex server and an isolated browser, with no registered users.
  const runner = await createDockerChromiumRunner();
  try {
    const provider = await startDex(image, runner.root);
    try {
      const extension = join(runner.root, "extension");
      await mkdir(extension);
      const built = await Bun.build({
        entrypoints: [fixture],
        target: "browser",
        format: "iife",
        outdir: extension,
        naming: "content.js",
      });
      if (!built.success) throw new Error();
      await writeFile(
        join(extension, "manifest.json"),
        JSON.stringify({
          manifest_version: 3,
          name: "Local Dex input check",
          version: "1.0",
          content_scripts: [{ matches: [`https://${host}/dex/auth/local/*`], js: ["content.js"] }],
        }),
      );
      const browser = await launchChromium(
        extension,
        join(runner.root, "profile"),
        runner.env.CHROMIUM_BIN,
        { hosts: [host], spki: provider.spki },
      );
      try {
        // When: a local authorization request opens the provider's password form.
        const { targetId } = await browser.call("Target.createTarget", { url: "about:blank" });
        await browser.call("Target.activateTarget", { targetId });
        const { sessionId } = await browser.call("Target.attachToTarget", {
          targetId,
          flatten: true,
        });
        await browser.call("Page.navigate", { url: provider.authorization }, sessionId);
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline) {
          await Bun.sleep(100);
          const { result } = await browser.call(
            "Runtime.evaluate",
            {
              expression: `document.readyState==="complete" && location.origin===${JSON.stringify(provider.origin)} &&
              location.pathname.startsWith("/dex/auth/local/") &&
              document.querySelector("form[method=post] #login") && document.querySelector("#password") &&
              document.documentElement.dataset.dexInput==="matched"`,
              returnByValue: true,
            },
            sessionId,
          );
          if (result.value === true) {
            // Then: both fields receive the intended values once, without submitting anything.
            if (provider.writes() !== 0) throw new Error();
            return;
          }
        }
        throw new Error();
      } finally {
        await browser.stop();
      }
    } finally {
      await provider.stop();
    }
  } finally {
    await runner.stop();
  }
}

export function dexLoopback(endpoint: string) {
  const port = /^127\.0\.0\.1:([1-9]\d{0,4})$/.exec(endpoint)?.[1];
  if (!port || Number(port) > 65535) throw new Error("Dex loopback mapping refused");
  return "http://127.0.0.1:" + port;
}

// The lab handles TLS. Only GETs to our fixed loopback provider can pass through.
async function startDex(image: string, root: string) {
  let upstream = "";
  let writes = 0;
  const lab = await startHttpsLoginLab({
    async providerPage(request: Request): Promise<Response> {
      try {
        const url = new URL(request.url);
        if (request.method !== "GET") writes++;
        if (
          request.method !== "GET" ||
          url.origin !== origin ||
          !url.pathname.startsWith("/dex/") ||
          !upstream
        )
          return new Response(null, { status: 403 });
        const response = await fetch(upstream + url.pathname + url.search, {
          redirect: "manual",
          headers: { cookie: request.headers.get("cookie") ?? "" },
          signal: AbortSignal.timeout(3000),
        });
        const redirect = response.headers.get("location");
        if (redirect && new URL(redirect, url).origin !== origin)
          return new Response(null, { status: 403 });
        return response;
      } catch {
        return new Response(null, { status: 502 });
      }
    },
  });
  const { origin, spki } = lab;
  const issuer = origin + "/dex";
  const config = join(root, "dex.json");
  const redirect = origin + "/callback";
  const docker = Bun.which("docker")!;
  let container = "";
  const stop = async () => {
    try {
      if (container) await runDockerCommand(docker, ["rm", "--force", container]);
    } finally {
      await lab.stop();
    }
  };
  try {
    await writeFile(
      config,
      JSON.stringify({
        issuer,
        storage: { type: "memory" },
        web: { http: "0.0.0.0:5556" },
        enablePasswordDB: true,
        staticClients: [
          { id: "gbb", name: "Local browser check", public: true, redirectURIs: [redirect] },
        ],
      }),
      { mode: 0o644 },
    );
    const id = await runDockerCommand(docker, [
      "run",
      "--detach",
      "--pull=never",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--log-driver=none",
      "-p",
      "127.0.0.1::5556",
      "-v",
      config + ":/etc/dex/fixture.json:ro",
      "--entrypoint",
      "/usr/local/bin/dex",
      image,
      "serve",
      "/etc/dex/fixture.json",
    ]);
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Error();
    container = id;
    upstream = dexLoopback(await runDockerCommand(docker, ["port", container, "5556/tcp"]));
    for (let i = 0; i < 60; i++) {
      const ready = await fetch(upstream + "/dex/.well-known/openid-configuration", {
        redirect: "error",
        signal: AbortSignal.timeout(500),
      }).catch(() => null);
      if (ready?.ok && ((await ready.json()) as { issuer: string }).issuer === issuer) {
        const params = new URLSearchParams({
          client_id: "gbb",
          response_type: "code",
          scope: "openid",
          state: crypto.randomUUID(),
          redirect_uri: redirect,
        });
        return {
          stop,
          origin,
          spki,
          authorization: issuer + "/auth?" + params,
          writes: () => writes,
        };
      }
      await Bun.sleep(100);
    }
    throw new Error();
  } catch {
    await stop();
    throw new Error();
  }
}
