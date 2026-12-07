import { parseArgs } from "node:util";

const DEFAULT_ENDPOINT = "https://gbb.salir.one/admin/notifications/test";
type TestFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Server-side resolution keeps the developer script independent of pairing internals. */
export async function sendAdminTestNotification(
  pageUrl: string,
  token: string,
  endpoint = DEFAULT_ENDPOINT,
  request: TestFetch = fetch,
): Promise<{ requestState: string; notificationDelivery: "not_verified" }> {
  let url: URL;
  try {
    url = new URL(endpoint);
    // The page must live on the admin endpoint's own origin: the hosted domain by default, or a
    // self-hosted deployment's public origin. A page anywhere else is never sent.
    const page = /^\/pair\/s\.[A-Za-z0-9_-]{16,128}$/;
    if (
      !pageUrl.startsWith(url.origin + "/") ||
      !page.test(pageUrl.slice(url.origin.length)) ||
      !/^[A-Za-z0-9_-]{32,256}$/.test(token) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/admin/notifications/test" ||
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
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ pageUrl }),
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status !== 202 || response.redirected) throw new Error();
    const result = (await response.json()) as {
      requestState?: unknown;
      notificationDelivery?: unknown;
    } | null;
    if (
      !result ||
      Object.keys(result).length !== 2 ||
      typeof result.requestState !== "string" ||
      !/^(?:pending|auto_approved|approved|denied|expired)$/.test(result.requestState) ||
      result.notificationDelivery !== "not_verified"
    )
      throw new Error();
    return { requestState: result.requestState, notificationDelivery: "not_verified" };
  } catch {
    throw new Error("TEST_NOTIFICATION_FAILED");
  }
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({
      options: { endpoint: { type: "string" }, help: { type: "boolean" } },
    });
    if (values.help)
      console.log(
        "bun scripts/test-admin-notification.ts [--endpoint https://gbb.salir.one/admin/notifications/test]\nReads one private access-page URL on the endpoint's own origin from stdin and MCP_ADMIN_TOKEN from the environment. A self-hosted deployment passes its own /admin/notifications/test endpoint. Paste the URL, then press Ctrl-D. Keep both out of shell arguments/history.\nEnable notifications on the paired page first. Sends one decision-only test request under normal quotas; no vault access or fill. No automatic retries. API acceptance is not provider acceptance or phone receipt.",
      );
    else {
      const reader = Bun.stdin.stream().getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 1024) {
            void reader.cancel().catch(() => {});
            throw new Error("TEST_NOTIFICATION_INPUT");
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const pageUrl = new TextDecoder("utf-8", { fatal: true })
        .decode(Buffer.concat(chunks))
        .trim();
      console.log(
        JSON.stringify(
          await sendAdminTestNotification(
            pageUrl,
            process.env.MCP_ADMIN_TOKEN ?? "",
            values.endpoint,
          ),
        ),
      );
    }
  } catch (error) {
    console.error(
      error instanceof Error && error.message === "TEST_NOTIFICATION_INPUT"
        ? "TEST_NOTIFICATION_INPUT: provide one canonical private page URL on stdin, MCP_ADMIN_TOKEN in the environment, and an HTTPS admin endpoint (loopback HTTP allowed)."
        : "TEST_NOTIFICATION_FAILED: check the token, connection and notification settings. A test request may exist already; inspect the page before retrying.",
    );
    process.exitCode = 1;
  }
}
