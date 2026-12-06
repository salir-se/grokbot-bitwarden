import { parseArgs } from "node:util";

const DEFAULT_ENDPOINT = "https://gbb.salir.one/mcp";
type TestFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Use the real decision-only path, including its subscription, quota and lifetime checks. */
export async function sendTestNotification(
  connection: string,
  endpoint = DEFAULT_ENDPOINT,
  request: TestFetch = fetch,
): Promise<{ requestState: string; notificationDelivery: "not_verified" }> {
  let url: URL;
  try {
    url = new URL(endpoint);
    if (
      !/^c\.[0-9a-z]{22}$/.test(connection) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/mcp" ||
      !(
        url.protocol === "https:" ||
        (url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
      )
    )
      throw new Error();
  } catch {
    throw new Error("TEST_NOTIFICATION_INPUT");
  }

  try {
    const response = await request(url.href, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "bitwarden_request_login",
          arguments: {
            connection,
            website: "https://example.com",
            reason: "Developer notification test. No credentials are requested or released.",
          },
        },
      }),
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok || response.redirected) throw new Error();
    const rpc = (await response.json()) as {
      jsonrpc?: unknown;
      id?: unknown;
      result?: { isError?: unknown; content?: Array<{ type?: unknown; text?: unknown }> };
    } | null;
    const result = rpc?.result;
    const content = result?.content;
    if (
      rpc?.jsonrpc !== "2.0" ||
      rpc.id !== 1 ||
      result?.isError === true ||
      !Array.isArray(content) ||
      content.length !== 1 ||
      content[0]?.type !== "text" ||
      typeof content[0].text !== "string"
    )
      throw new Error();
    const payload = JSON.parse(content[0].text) as { request?: { state?: unknown } } | null;
    const state = payload?.request?.state;
    if (
      typeof state !== "string" ||
      !/^(?:pending|auto_approved|approved|denied|expired)$/.test(state)
    )
      throw new Error();
    return { requestState: state, notificationDelivery: "not_verified" };
  } catch {
    // Transport diagnostics can contain URLs or private server data; never reflect them.
    throw new Error("TEST_NOTIFICATION_FAILED");
  }
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({
      options: {
        connection: { type: "string" },
        endpoint: { type: "string" },
        help: { type: "boolean" },
      },
    });
    if (values.help) {
      console.log(
        "bun scripts/test-notification.ts --connection c.<handle> [--endpoint https://gbb.salir.one/mcp]\nUses the current connection handle from Grok Bot, not the private access-page URL.\nEnable notifications on its admitted access page first. Sends one decision-only test request; no credentials are filled.\nRequest acceptance is not provider acceptance or phone receipt. No automatic retries.",
      );
    } else {
      const result = await sendTestNotification(values.connection ?? "", values.endpoint);
      console.log(JSON.stringify(result));
    }
  } catch (error) {
    console.error(
      error instanceof Error && error.message === "TEST_NOTIFICATION_INPUT"
        ? "TEST_NOTIFICATION_INPUT: use a current connection handle and an HTTPS /mcp endpoint (loopback HTTP is allowed)."
        : "TEST_NOTIFICATION_FAILED: check the connection, notification settings and endpoint. The request may exist already; inspect the access page before retrying.",
    );
    process.exitCode = 1;
  }
}
