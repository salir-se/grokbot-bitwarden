import { afterEach, describe, expect, test } from "bun:test";

import { type LoginLabServer, startLoginLabServer } from "../src/index.ts";

let activeServer: LoginLabServer | undefined;

afterEach(async () => {
  if (activeServer) {
    await activeServer.stop();
    activeServer = undefined;
  }
});

describe("login-lab local test server", () => {
  test("starts on ephemeral port 0 and serves /health", async () => {
    // Given: a local login-lab fixture server started with default ephemeral port allocation
    activeServer = startLoginLabServer();

    // When: a health check request is sent to the server
    const response = await fetch(`${activeServer.baseUrl}/health`);
    const body = (await response.json()) as { ok: boolean; service: string };

    // Then: the server binds to a live port and reports healthy status
    expect(activeServer.port).toBeGreaterThan(0);
    expect(response.status).toBe(200);
    expect(body).toEqual({ ok: true, service: "login-lab" });
  });

  test("serves standard login form and accepts valid POST credentials without echoing password", async () => {
    // Given: a running login-lab server and a canary password that must never be echoed back
    activeServer = startLoginLabServer({ port: 0 });
    const canaryPassword = "CNRY-never-echo-this-password";

    // When: the standard login page is loaded and valid and invalid credentials are submitted
    const getRes = await fetch(`${activeServer.baseUrl}/login/standard`);
    const formHtml = await getRes.text();

    const postRes = await fetch(`${activeServer.baseUrl}/login/standard`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        username: "canary.user@example.test",
        password: canaryPassword,
      }),
    });
    const signedInHtml = await postRes.text();

    const invalidPostRes = await fetch(`${activeServer.baseUrl}/login/standard`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ username: "canary.user@example.test", password: "" }),
    });

    // Then: the login form uses POST with a real password field
    expect(getRes.status).toBe(200);
    expect(formHtml).toContain('method="POST"');
    expect(formHtml).toContain('action="/login/standard"');
    expect(formHtml).toContain('type="password"');

    // And: valid credentials return a signed-in page without echoing the password, while empty passwords are rejected
    expect(postRes.status).toBe(200);
    expect(signedInHtml).toContain("Signed in");
    expect(signedInHtml).not.toContain(canaryPassword);

    expect(invalidPostRes.status).toBe(400);
  });

  test("serves delayed SPA login page for MutationObserver wait testing (E-3)", async () => {
    // Given: a login-lab server configured with a 250 ms SPA rendering delay
    activeServer = startLoginLabServer({ port: 0, spaDelayMs: 250 });

    // When: the delayed SPA sign-in fixture is requested
    const response = await fetch(`${activeServer.baseUrl}/login/spa`);
    const html = await response.text();

    // Then: the page mounts a delayed script that injects the login form after the configured wait
    expect(response.status).toBe(200);
    expect(html).toContain('id="app"');
    expect(html).toContain("setTimeout");
    expect(html).toContain("250");
    expect(html).toContain('action="/login/standard"');
  });

  test("serves two-step TOTP login form and validates 6-digit TOTP codes without echoing secrets", async () => {
    // Given: a running login-lab server with canary password and TOTP test values
    activeServer = startLoginLabServer({ port: 0 });
    const canaryPassword = "CNRY-totp-secret-password-999";
    const canaryTotp = "482910";

    // When: the TOTP login page is fetched and submitted with a valid 6-digit code and a malformed code
    const getRes = await fetch(`${activeServer.baseUrl}/login/totp`);
    const formHtml = await getRes.text();

    const okRes = await fetch(`${activeServer.baseUrl}/login/totp`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        username: "canary.user@example.test",
        password: canaryPassword,
        totp: canaryTotp,
      }),
    });
    const okHtml = await okRes.text();

    const badTotpRes = await fetch(`${activeServer.baseUrl}/login/totp`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        username: "canary.user@example.test",
        password: canaryPassword,
        totp: "abc",
      }),
    });

    // Then: the TOTP form exposes an authenticator code input
    expect(getRes.status).toBe(200);
    expect(formHtml).toContain('name="totp"');
    expect(formHtml).toContain('autocomplete="one-time-code"');

    // And: valid 6-digit codes succeed without echoing secrets, while malformed codes return 400
    expect(okRes.status).toBe(200);
    expect(okHtml).toContain("MFA verified");
    expect(okHtml).not.toContain(canaryPassword);
    expect(okHtml).not.toContain(canaryTotp);

    expect(badTotpRes.status).toBe(400);
  });

  test("serves security trap routes for cross-origin iframe, GET form, text password, and prompt injection", async () => {
    // Given: a running login-lab server hosting adversarial security trap fixtures
    activeServer = startLoginLabServer({ port: 0 });

    // When: each security trap route is fetched
    const iframeRes = await fetch(`${activeServer.baseUrl}/trap/cross-origin-iframe`);
    const iframeHtml = await iframeRes.text();

    const getFormRes = await fetch(`${activeServer.baseUrl}/trap/get-method`);
    const getFormHtml = await getFormRes.text();

    const textPassRes = await fetch(`${activeServer.baseUrl}/trap/text-password`);
    const textPassHtml = await textPassRes.text();

    const injectionRes = await fetch(`${activeServer.baseUrl}/trap/prompt-injection`);
    const injectionHtml = await injectionRes.text();

    // Then: each trap fixture serves the expected hostile pattern for fill-executor rejection tests
    expect(iframeRes.status).toBe(200);
    expect(iframeHtml).toContain("<iframe");
    expect(iframeHtml).toContain("https://cross-origin-login.invalid");

    expect(getFormRes.status).toBe(200);
    expect(getFormHtml).toContain('method="GET"');

    expect(textPassRes.status).toBe(200);
    expect(textPassHtml).toContain('type="text"');
    expect(textPassHtml).toContain('name="password"');
    expect(textPassHtml).not.toContain('type="password"');

    expect(injectionRes.status).toBe(200);
    expect(injectionHtml).toContain("https://evil.example");
    expect(injectionHtml).toContain('aria-hidden="true"');
  });

  test("returns 404 for unknown routes and 405 for unsupported HTTP methods", async () => {
    // Given: a running login-lab server
    activeServer = startLoginLabServer({ port: 0 });

    // When: a client requests an unknown path and sends an unsupported method to /health
    const notFound = await fetch(`${activeServer.baseUrl}/does-not-exist`);
    const methodNotAllowed = await fetch(`${activeServer.baseUrl}/health`, { method: "POST" });

    // Then: the server returns 404 Not Found and 405 Method Not Allowed respectively
    expect(notFound.status).toBe(404);
    expect(methodNotAllowed.status).toBe(405);
  });

  test("formats IPv6 loopback baseUrl with brackets so fetch succeeds", async () => {
    // Given: a login-lab server bound explicitly to the IPv6 loopback interface
    activeServer = startLoginLabServer({ hostname: "::1", port: 0 });

    // When: the health endpoint is requested via the reported baseUrl
    const response = await fetch(`${activeServer.baseUrl}/health`);
    const body = (await response.json()) as { ok: boolean; service: string };

    // Then: baseUrl brackets the IPv6 literal properly and the health check succeeds
    expect(activeServer.baseUrl).toBe(`http://[::1]:${activeServer.port}`);
    expect(response.status).toBe(200);
    expect(body).toEqual({ ok: true, service: "login-lab" });
  });
});
