/** Browser capability evidence only: an attached proxy does not qualify a passkey signer. */
export interface PasskeyCapabilityReport {
  readonly available: false;
  readonly proxy: "unavailable" | "attach_detach_verified";
  readonly reason:
    "api_unavailable" | "proxy_unavailable" | "cleanup_failed" | "signer_unqualified";
}

interface WebAuthenticationProxy {
  attach(): Promise<unknown>;
  detach(): Promise<unknown>;
}

function browserProxy(browser: unknown): WebAuthenticationProxy | null {
  try {
    if (browser === null || typeof browser !== "object") return null;
    const proxy = (browser as { webAuthenticationProxy?: unknown }).webAuthenticationProxy;
    if (proxy === null || typeof proxy !== "object") return null;
    const candidate = proxy as Partial<WebAuthenticationProxy>;
    return typeof candidate.attach === "function" && typeof candidate.detach === "function"
      ? (candidate as WebAuthenticationProxy)
      : null;
  } catch {
    return null;
  }
}

function report(
  reason: PasskeyCapabilityReport["reason"],
  proxy: PasskeyCapabilityReport["proxy"] = "unavailable",
): PasskeyCapabilityReport {
  return { available: false, proxy, reason };
}

/**
 * Explicit idle-receiver check only: temporarily attach and release our own proxy.
 * Supply the real Chrome API, never a model-provided readiness flag. Importing is inert.
 */
export async function probePasskeyCapabilities(
  browser: unknown = (globalThis as { chrome?: unknown }).chrome,
): Promise<PasskeyCapabilityReport> {
  const proxy = browserProxy(browser);
  if (!proxy) return report("api_unavailable");

  try {
    if ((await proxy.attach()) !== undefined) return report("proxy_unavailable");
  } catch {
    // A refusal, including another attached extension, grants us no ownership to release.
    return report("proxy_unavailable");
  }

  try {
    if ((await proxy.detach()) !== undefined) return report("cleanup_failed");
  } catch {
    return report("cleanup_failed");
  }

  return report("signer_unqualified", "attach_detach_verified");
}
