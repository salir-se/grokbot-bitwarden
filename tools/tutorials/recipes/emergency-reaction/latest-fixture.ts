import { repoFile } from "./runtime.ts";
const { accessPage, pairingAsset } = await import(
  repoFile("packages/mcp-plugin/src/pairing-page.ts")
);
const { notificationAsset } = await import(
  repoFile("packages/mcp-plugin/src/notification-assets.ts")
);
export const actualPath = "/pair/s.illustratedlocalexample22";
let revision = 0,
  state = "active";
const sockets = new Set<any>();
const requestId = "r.abcdefghijklmnopqrstuv";
const context = () => ({
  channel: "gbb-hosted-v1",
  kind: "context",
  connection: "c.abcdefghijklmnopqrstuv",
  accountRevision: revision,
  receiver: null,
  source: null,
  requests:
    state === "active"
      ? [
          {
            operation_id: "12345678-1234-4234-8234-123456789012",
            request_id: requestId,
            website: "https://login.example.test",
            reason: "Illustrated local test activity",
            fields: 3,
            mode: "login",
            expires_at_ms: Date.now() + 120000,
            state: "delivering",
            fields_filled: [],
            allowance_revision: 3,
          },
        ]
      : [],
  receipts: [],
});
const snapshot = () => ({
  type: "state",
  accountRevision: revision,
  openPages: 1,
  handoffSvgPath: null,
  handoffExpiresInMs: 0,
  pairingExpiresInMs: state === "active" ? null : 600000,
  terminalReason: null,
  state,
  account: state === "active" ? "Demo vault" : null,
  challenge: null,
  boundAt: state === "active" ? new Date().toISOString() : null,
  policy: state === "active" ? { allowance: { expiresAtMs: Date.now() + 3600000 } } : null,
  mode: state === "active" ? "allow_all_timed" : "ask_every_time",
  requests: [],
});
function broadcast() {
  for (const ws of sockets) {
    ws.send(JSON.stringify(snapshot()));
    ws.send(JSON.stringify(context()));
  }
}
export const fixture = {
  handle(request: Request, server: any): Response | undefined | null {
    const path = new URL(request.url).pathname;
    if (path === actualPath + "/ws")
      return server.upgrade(request) ? undefined : new Response(null, { status: 500 });
    if (path === "/fixture/reset") {
      revision = 0;
      state = "active";
      broadcast();
      return Response.json({ fixture: true });
    }
    if (path === "/fixture/activity") {
      broadcast();
      return Response.json({ fixture: true });
    }
    if (path === actualPath) {
      const response = accessPage();
      const headers = new Headers(response.headers);
      const csp = headers.get("content-security-policy");
      if (csp)
        headers.set(
          "content-security-policy",
          csp.replace("frame-ancestors 'none'", "frame-ancestors 'self'"),
        );
      headers.delete("x-frame-options");
      return new Response(response.body, { status: response.status, headers });
    }
    if (path === actualPath + "/notifications")
      return Response.json({
        available: false,
        enabled: false,
        publicKey: "",
        accountRevision: revision,
      });
    const asset = pairingAsset(path) ?? notificationAsset(path);
    return asset;
  },
  websocket: {
    open(ws: any) {
      sockets.add(ws);
      ws.send(JSON.stringify(snapshot()));
    },
    message(ws: any, message: any) {
      let command: any;
      try {
        command = JSON.parse(String(message));
      } catch {
        return;
      }
      if (command.type === "poll") {
        ws.send(JSON.stringify(snapshot()));
        return;
      }
      if (command.type === "account.disconnect" && command.accountRevision === revision) {
        revision++;
        state = "opened";
        broadcast();
      }
    },
    close(ws: any) {
      sockets.delete(ws);
    },
  },
};
