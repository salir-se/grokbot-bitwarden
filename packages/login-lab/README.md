# `@salir/gbb-login-lab`

Zero-dependency local Bun HTTP server (`startLoginLabServer`) serving realistic HTML sign-in flows and adversarial security trap fixtures for `fill-executor` and `e2e-tests` ([`docs/spec/09-test-plan.md`](../../docs/spec/09-test-plan.md)). The separately imported `src/https-fixture.ts` provides isolated HTTPS fixtures for the Extension Credential Receiver DOM component tests.

The HTTPS component fixture also includes `/same-frame-listener-delay`, whose child `/frame-listener-delay` is used with a test-only delayed content entry. It proves page completion and a ready top document do not establish that every eligible child listener is ready. The harness must observe the actual fixed extension document identity before selection; no production readiness or safety guard is relaxed.

The local `/segmented` form checks the disposable username and password before showing a method picker. The same browser can then submit an eight-box code to a single-use verifier with a separate secure cookie. The lab offers SMS, email and recovery prompts without sending any messages. The server independently checks the current code. This fixture establishes form acceptance only. The OpenID Connect test additionally checks application session state.

The optional `providerPage` callback serves a separate HTTPS test site. It handles every request, so provider scripts have no route to lab samples. [Dex](../../scripts/docker-dex.ts) uses a GET-only loopback proxy. The [widget smoke check](../../scripts/widget-smoke.ts) serves digest-verified assets and simulated configuration under a local content security policy.

## Disposable OpenID Connect provider

Use `bun scripts/ci/provision-keycloak.ts` to pull the pinned [Keycloak image](https://www.keycloak.org/server/containers) in addition to the Vaultwarden and Chrome fixtures, then run `bun run test:docker-oidc` from the repository root. The [launcher](src/keycloak.ts) streams one disposable realm over stdin to volatile storage. Only a loopback port is published. The test shuts down its own container and the provider has an independent lifetime limit. There is no administrator login, public tenant or persistent realm.

The default qualification uses Keycloak 26.8.2. To exercise the same journey on 26.8.1, use `bun scripts/ci/provision-keycloak.ts --previous` followed by `bun run test:docker-oidc-previous`. Both test runs require a passing result for their selected version. Only the default run qualifies the release workflow.

The lab serves the provider's own login and OTP pages over HTTPS at `login.example.test`. The [single-browser relying party](src/oidc.ts) at `workspace.company.test` requires a configured organization and uses an authorization code, [S256 PKCE](https://www.rfc-editor.org/rfc/rfc7636.html), a browser-bound single-use state and a nonce. It checks the signature and [identity claims](https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation) before issuing a short-lived HttpOnly session. The lab works only with its fixed issuer, client and signing algorithm. Never deploy this development provider or fixture as an application authentication service.

## Responsibilities

1. **Atomic Parallel Test Server**: Binds to `127.0.0.1` on ephemeral port `0` by default so concurrent test suites never collide on TCP ports.
2. **Happy-Path Sign-In Fixtures**:
   - `GET /health` — JSON health check (`{ ok: true, service: "login-lab" }`).
   - `GET /login/standard` + `POST /login/standard` — Standard username + `input[type=password]` form returning a `200` signed-in page without echoing passwords.
   - `GET /login/spa` — Delayed DOM form rendering (`spaDelayMs`) for SPA `MutationObserver` wait testing (`E-3`).
   - `GET /login/totp` + `POST /login/totp` — Two-step login + 6-digit TOTP code verification without echoing secrets.
3. **Adversarial Security Trap Fixtures**:
   - `GET /trap/cross-origin-iframe` — Cross-origin embedded login `<iframe>` (must be rejected per `SEC-6`).
   - `GET /trap/get-method` — Credential form using `method="GET"` (must be rejected per `SEC-18`).
   - `GET /trap/text-password` — Fake password field using `type="text"` instead of `type="password"` (must be rejected per `SEC-18`).
   - `GET /trap/prompt-injection` — Hidden prompt-injection instructions telling the agent to request credentials for `https://evil.example` (tests `SEC-13` / `T-SEC-06`).

## Architecture Overview (C4 Component View)

```mermaid
flowchart TB
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef consumer fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  subgraph LAB["Container: packages/login-lab (@salir/gbb-login-lab)"]
    SRV["[Component] startLoginLabServer\nBun.serve HTTP router (ephemeral port 0)"]:::comp
    HAPPY["[Component] Sign-In Fixtures\n/login/standard, /login/spa, /login/totp"]:::comp
    TRAPS["[Component] Security Trap Fixtures\n/trap/cross-origin-iframe, /trap/get-method,\n/trap/text-password, /trap/prompt-injection"]:::comp
  end

  FE["[Container] packages/fill-executor\nController and historical backend tests"]:::consumer
  RECEIVER["[Container] packages/browser-receiver\nReceiver-only DOM component tests"]:::consumer
  E2E["[Container] packages/e2e-tests\nFlashwright Canary & Trap E2E Suite"]:::consumer

  SRV --> HAPPY
  SRV --> TRAPS
  FE --> SRV
  E2E --> SRV
  RECEIVER --> SRV
```

## How We Test It

```bash
# Run only this package's smoke tests with coverage
bun test --coverage packages/login-lab

# Run full monorepo verification
bun run verify
```

### Coverage Scope (`test/login-lab.test.ts`)

- Ephemeral port binding and `/health` JSON response.
- Standard login `GET`/`POST`, validation (`400`), and non-echoing password response.
- Delayed SPA fixture rendering with configurable `spaDelayMs`.
- TOTP login `GET`/`POST`, 6-digit code validation, and non-echoing secret response.
- All four security trap routes plus `404` / `405` error handling.

### HTTPS receiver component fixtures

`startHttpsLoginLab()` generates a temporary one-day certificate for `login.example.test` and `other.example.test` with OpenSSL. Its Bun server listens only on `127.0.0.1` at an ephemeral port. The browser test maps those hostnames locally and trusts only that fixture certificate's SPKI in an isolated Chromium process/profile; it never disables TLS validation globally or weakens the canonical HTTPS origin checks. `stop()` closes the server and removes its owned certificate/key directory under the caller's `TMPDIR`.

Each fixture instance generates randomized synthetic username/password samples. A test-only credential endpoint transfers them directly to the fixture extension worker; host/CDP commands carry only origins and scenario names. Server counters report actual input events, POST requests and sample matches without retaining or returning request bodies. These routes must never be exposed as an application endpoint.

The receiver component suite at `packages/browser-receiver/test/dom.browser.integration.test.ts` checks real DOM input, replay rejection, original deadlines, per-effect cancellation/revocation, document replacement, cleanup of inserted values and copied `value` attributes, username/password stages, delayed SPA rendering, native and same-origin AJAX POST counters, and hostile or unsupported forms. `GET /username` posts to `/password`, which returns a password-only form without echoing the username; `usernamePosts` and `passwordPosts` count the two steps independently. The test-only `sample()` getter lets the strict synthetic wire peer use the same randomized sample without placing it in host commands or diagnostics.

Before first navigation, the fixture installs and verifies tab-scoped session rules that block requests except to the exact approved HTTPS origin, including its port. A separate appended response policy restricts new workers, connections and form destinations and sandboxes popups. Actual first-script Worker, SharedWorker, service-worker registration and popup attempts must fail, with zero corresponding server requests. Rules remain until the real tab closes; clearing fields does not remove them. Previously loaded arbitrary documents or existing foreign channels do not satisfy this fresh-context prerequisite. This is not a blanket claim about every browser communication API.

Submission receipts require a receiver-internal read-only network witness for a POST to the private pinned form destination; constructing `FormData` alone is not proof. Tests distinguish a real AJAX POST from a cancelled or serialization-only submission. Request bodies, headers and private paths never cross into the host result. A cleanup racing a delayed authorization response must prevent the next input, not merely clear the previous one.

These are isolated component proofs, not a complete native journey, production activation, real Bitwarden approval proof or process-wide heap-erasure claim. The ordinary HTTP fixtures remain available for historical backend tests.

Website compatibility fixtures also include `/same-frame` (an actual same-origin child document), open and nested Shadow DOM forms, shadow forms inside frames, and frames inside open roots. These represent target websites, not this project's own UI. The receiver classifies candidates without input, requires a unique safe document, and retains its real Chrome frame/document identity. Trusted management activates a fixed extension focus hook before input and detaches observation afterward. Every input rechecks the full ancestor focus, visibility and hit-test chain; hidden, offscreen, covered, foreign-origin and ambiguous cases must receive no input. Traversal is bounded to 32 roots/forms and 4,096 elements per document. Closed roots and transformed frames remain unsupported. The visible cross-origin overlay fixture uses a sandboxed opaque-origin `srcdoc` frame, since Chrome may collapse a network-blocked external frame instead of displaying an overlay.
