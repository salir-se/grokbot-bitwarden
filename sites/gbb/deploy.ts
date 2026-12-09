import { tmpdir } from "node:os";

import { writeSite } from "./build.ts";

const token = process.env.CLOUDFLARE_API_TOKEN ?? "";

function redact(text: string) {
  return token ? text.replaceAll(token, "[redacted]") : text;
}

if (import.meta.main) {
  await writeSite();
  const child = Bun.spawn(["wrangler", "deploy"], {
    cwd: import.meta.dir,
    stdout: "pipe",
    stderr: "pipe",
    env: process.env,
  });
  const stdout = redact(await new Response(child.stdout).text());
  const stderr = redact(await new Response(child.stderr).text());
  const code = await child.exited;
  if (code !== 0) {
    const scratch = process.env.TMPDIR ?? tmpdir();
    await Bun.write(`${scratch}/gbb-install-deploy.err`, `${stdout}\n${stderr}`.slice(0, 8000));
    console.error("install site deploy failed");
    throw new Error("install site deploy failed");
  }
  if (token && (stdout.includes(token) || stderr.includes(token))) {
    throw new Error("install site deploy failed");
  }
  console.log("install site: https://gbb.salir.one");
}
