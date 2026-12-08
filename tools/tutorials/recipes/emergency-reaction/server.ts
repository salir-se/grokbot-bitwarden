import { resolve } from "node:path";

import { fixture } from "./latest-fixture.ts";
import { runDirectory } from "./runtime.ts";
const root = runDirectory();
Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.GBB_TUTORIAL_PORT ?? 44984),
  websocket: fixture.websocket,
  async fetch(request, server) {
    const pathname = new URL(request.url).pathname;
    if (
      pathname.startsWith("/pair/") ||
      pathname.startsWith("/fixture/") ||
      pathname.startsWith("/notifications/")
    )
      return fixture.handle(request, server) ?? new Response(null, { status: 404 });
    const path = pathname === "/" ? "index.html" : pathname.replace(/^\//, "");
    const file = resolve(root, path);
    if (
      !file.startsWith(root + "/") ||
      (!path.startsWith("assets/") && path !== "index.html" && path !== "branding.html")
    )
      return new Response(null, { status: 404 });
    return new Response(Bun.file(file), { headers: { "cache-control": "no-store" } });
  },
});
console.log("Illustrated video + actual local access-page fixture on loopback.");
