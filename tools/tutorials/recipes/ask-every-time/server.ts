import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { repoFile, runDirectory } from "./runtime.ts";
const root = runDirectory();
const { accessPage, pairingAsset } = await import(
  repoFile("packages/mcp-plugin/src/pairing-page.ts")
);
const modules: Record<string, string> = {
  "gbb:common-browser": "packages/common/src/browser.ts",
  "gbb:hosted-owner": "packages/mcp-plugin/pairing-app/hosted-owner.ts",
  "gbb:notification-worker": "packages/mcp-plugin/pairing-app/notification-worker.ts",
};
const build = await Bun.build({
  entrypoints: [join(root, "fixture.ts")],
  target: "browser",
  minify: true,
  plugins: [
    {
      name: "gbb-fixture-source",
      setup(builder) {
        builder.onResolve({ filter: /^gbb:/ }, ({ path }) => {
          if (!modules[path]) throw new Error("VIDEO_FIXTURE_IMPORT_INVALID");
          return { path: fileURLToPath(repoFile(modules[path])) };
        });
      },
    },
  ],
});
if (!build.success) throw new Error("VIDEO_FIXTURE_BUILD_FAILED");
const js = "(async()=>{" + (await build.outputs[0]!.text()) + "})().catch(console.error);";
Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.GBB_TUTORIAL_PORT ?? 43991),
  fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/pair/s.abcdefghijklmnopqrstuv") return accessPage();
    if (path === "/pair/app.js")
      return new Response(js, {
        headers: { "content-type": "application/javascript", "cache-control": "no-store" },
      });
    return pairingAsset(path) ?? new Response(null, { status: 404 });
  },
});
console.log("Loopback-only real GBB UI with synthetic requests; no real vault or push delivery.");
