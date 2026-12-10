import type { FetchLike } from "@salir/gbb-common/owner-source";

/** Local sources do not need the browser's CORS relay or expose tokens to that relay. */
export function createVaultFetch(upstream: FetchLike = fetch, signal?: AbortSignal): FetchLike {
  return async (input, init) => {
    const region = new Headers(init?.headers).get("x-vault-region");
    const path = String(input);
    const identity =
      path === "/vault/identity/accounts/prelogin/password" ||
      path === "/vault/identity/connect/token";
    const method = init?.method ?? "GET";
    if (
      !["us", "eu"].includes(region ?? "") ||
      (identity ? method !== "POST" : path !== "/vault/api/sync" || method !== "GET") ||
      (!identity && init?.body)
    )
      throw new Error("CLI_VAULT_REFUSED");
    const headers = new Headers({
      "bitwarden-client-name": "grokbot-bitwarden",
      "bitwarden-client-version": "0.1.0",
      accept: "application/json",
    });
    const source = new Headers(init?.headers);
    for (const name of ["content-type", "device-type", ...(!identity ? ["authorization"] : [])]) {
      const value = source.get(name);
      if (value) headers.set(name, value);
    }
    const host = identity ? "identity" : "api";
    const target = `https://${host}.bitwarden.${region === "eu" ? "eu" : "com"}/${path.slice(identity ? "/vault/identity/".length : "/vault/api/".length)}`;
    try {
      const response = await upstream(target, {
        method,
        headers,
        ...(init?.body ? { body: init.body } : {}),
        redirect: "error",
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(30_000)])
          : AbortSignal.timeout(30_000),
      });
      return response;
    } catch {
      throw new Error("CLI_VAULT_UNAVAILABLE");
    }
  };
}
