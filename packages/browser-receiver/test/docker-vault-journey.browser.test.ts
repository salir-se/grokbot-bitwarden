import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ExtensionFillBinding } from "@salir/gbb-common/browser";

import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { ExtensionFillCoordinator } from "../../mcp-plugin/src/extension-coordinator.ts";
import { EXTENSION_FILL_SCOPE } from "../../mcp-plugin/src/extension-fill.ts";
import { handleMcpPostRequest } from "../../mcp-plugin/src/protocol.ts";
import {
  bearerFor,
  createLoginItem,
  profileId,
  registerAccount,
} from "../../mcp-plugin/test/fixtures/vault-account.ts";
import { launchChromium } from "./chromium.ts";

type Browser = Awaited<ReturnType<typeof launchChromium>>;
const enabled = process.env.GBB_DOCKER_VAULT_JOURNEY === "1" && !!process.env.E2E_VAULTWARDEN_URL;
const roles = ["username", "password", "totp"] as const;
const connection = "c.abcdefghijklmnopqrstuv";
const requestId = () => "r." + crypto.randomUUID().replaceAll("-", "").slice(0, 22);

// A broken response contract must not print credential canaries in assertion diagnostics.
function expectMetadata(actual: unknown, expected: unknown) {
  expect(JSON.stringify(actual) === JSON.stringify(expected)).toBe(true);
}

async function build(
  entry: string,
  outdir: string,
  naming: string,
  format: "esm" | "iife" = "esm",
) {
  const result = await Bun.build({
    entrypoints: [entry],
    outdir,
    naming,
    target: "browser",
    format,
  });
  if (!result.success) throw new Error("DOCKER_JOURNEY_BUILD_FAILED");
}

async function openPage(browser: Browser, url: string) {
  const { targetId } = await browser.call("Target.createTarget", { url });
  await browser.call("Target.activateTarget", { targetId });
  const { sessionId } = await browser.call("Target.attachToTarget", { targetId, flatten: true });
  return { targetId, sessionId };
}

async function waitFor<T>(check: () => Promise<T | undefined>): Promise<T> {
  const end = Date.now() + 8_000;
  while (Date.now() < end) {
    try {
      const result = await check();
      if (result !== undefined) return result;
    } catch {
      /* Wait for the new document only. */
    }
    await Bun.sleep(20);
  }
  throw new Error("DOCKER_JOURNEY_READINESS_FAILED");
}

for (const [kdf, digits, path] of [
  [0, 6, "/standard"],
  [1, 8, "/same-frame-shadow"],
] as const) {
  test.skipIf(!enabled)(
    `Docker vault to actual extension: KDF ${kdf}, ${digits}-digit TOTP and ${path}`,
    async () => {
      // Given: two disposable Docker Chrome profiles, an actual encrypted vault and an independent HTTPS verifier.
      const scratch = await mkdtemp(join(tmpdir(), "gbb-docker-vault-proof-"));
      const seed = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
      const lab = await startHttpsLoginLab({
        totp: { secret: new TextEncoder().encode("12345678901234567890"), digits },
      });
      const database = new Database(join(scratch, "operations.sqlite"));
      database.exec(
        "CREATE TABLE operations (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, outcome TEXT)",
      );
      let ownerBrowser: Browser | undefined;
      let agentBrowser: Browser | undefined;
      let server: ReturnType<typeof Bun.serve> | undefined;
      let account: Awaited<ReturnType<typeof registerAccount>> | undefined;
      let phase: string | undefined;
      let port: ExtensionFillCoordinator | undefined;
      const transcripts: unknown[] = [];
      const deliveries: unknown[] = [];
      let releaseCount = 0;
      let inputCount = 0;
      const context = {
        conversationId: "docker-test-driver",
        agentId: "docker-test-agent",
        browserId: "docker-test-browser",
      };
      try {
        const extension = join(scratch, "receiver");
        const ownerExtension = join(scratch, "owner-extension");
        await mkdir(extension);
        await mkdir(ownerExtension);
        await build(join(import.meta.dir, "fixtures/docker-receiver.ts"), extension, "worker.js");
        const contentEntry = join(scratch, "content.ts");
        await writeFile(
          contentEntry,
          `import { installTrustedFieldContent } from ${JSON.stringify(join(import.meta.dir, "../src/trusted-field-content.ts"))};\ninstallTrustedFieldContent(chrome.runtime, document, 'worker.js');
`,
        );
        await build(contentEntry, extension, "content.js", "iife");
        await build(join(import.meta.dir, "fixtures/docker-owner.ts"), scratch, "owner.js");
        await writeFile(
          join(extension, "manifest.json"),
          JSON.stringify({
            manifest_version: 3,
            name: "Private Docker trusted receiver qualification",
            version: "0.1.0",
            permissions: ["tabs", "webNavigation"],
            host_permissions: ["https://login.example.test/*"],
            background: { service_worker: "worker.js", type: "module" },
            content_scripts: [
              { matches: ["https://login.example.test/*"], js: ["content.js"], all_frames: true },
            ],
          }),
        );
        await writeFile(
          join(ownerExtension, "manifest.json"),
          JSON.stringify({
            manifest_version: 3,
            name: "Private owner qualification",
            version: "0.1.0",
          }),
        );
        const base = process.env.E2E_VAULTWARDEN_URL!;
        account = await registerAccount(
          `${base}/identity`,
          kdf === 0
            ? { kdf: 0, iterations: 600_000, memoryMiB: null, parallelism: null }
            : { kdf: 1, iterations: 3, memoryMiB: 16, parallelism: 2 },
        );
        const bearer = await bearerFor(base, account);
        await createLoginItem(
          `${base}/api`,
          bearer,
          account.userKey,
          await profileId(`${base}/api`, bearer),
          {
            name: "Disposable Docker login",
            ...lab.sample(),
            uri: lab.origin,
            totp: `otpauth://totp/Docker?secret=${seed}&digits=${digits}`,
          },
        );
        server = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          async fetch(request) {
            const url = new URL(request.url);
            try {
              if (url.pathname === "/")
                return new Response(
                  '<!doctype html><title>Private owner fixture</title><script type="module" src="/owner.js"></script>',
                  { headers: { "content-type": "text/html" } },
                );
              if (url.pathname === "/owner.js")
                return new Response(Bun.file(join(scratch, "owner.js")), {
                  headers: { "content-type": "application/javascript" },
                });
              if (
                url.pathname.startsWith("/vault/identity/") ||
                url.pathname.startsWith("/vault/api/")
              ) {
                // Fixed local-only test adapter: this is not an arbitrary self-hosted production proxy.
                const headers = new Headers(request.headers);
                for (const name of ["host", "origin", "x-vault-region", "content-length"])
                  headers.delete(name);
                return fetch(base + url.pathname.slice("/vault".length) + url.search, {
                  method: request.method,
                  headers,
                  body: ["GET", "HEAD"].includes(request.method)
                    ? null
                    : await request.arrayBuffer(),
                });
              }
              if (url.pathname === "/mcp")
                return handleMcpPostRequest(request, port ? { extensionFillPort: port } : {}, {
                  // Explicit privileged fixture principal, not a claim about Grok's production authentication.
                  overrideAuthContext: {
                    authenticated: true,
                    userId: "docker-owner",
                    scopes: new Set([EXTENSION_FILL_SCOPE]),
                    issuedAt: 1,
                    expiresAt: Math.floor(Date.now() / 1_000) + 60,
                    trustedContext: context,
                  },
                });
              return new Response(null, { status: 404 });
            } catch {
              return Response.json({ error: "DOCKER_FIXTURE_FAILED" }, { status: 502 });
            }
          },
        });
        ownerBrowser = await launchChromium(ownerExtension, join(scratch, "owner-profile"));
        agentBrowser = await launchChromium(extension, join(scratch, "agent-profile"), undefined, {
          hosts: ["login.example.test", "other.example.test"],
          spki: lab.spki,
        });
        expect((await agentBrowser.call("Browser.getVersion")).product).toBe("Chrome/159.0.8154.6");
        const ownerPage = await openPage(ownerBrowser, `http://127.0.0.1:${server.port}/`);
        await waitFor(async () => {
          const result = await ownerBrowser!.call(
            "Runtime.evaluate",
            {
              expression: "typeof globalThis.__gbbReceiverProof?.dispatch === 'function'",
              returnByValue: true,
            },
            ownerPage.sessionId,
          );
          return result.result.value === true ? true : undefined;
        });
        const worker = await agentBrowser.worker();
        const owner = (command: unknown) => ownerBrowser!.dispatch(ownerPage.sessionId, command);
        const receiver = (command: unknown) => agentBrowser!.dispatch(worker.sessionId, command);
        phase = (await owner({ type: "unlock", email: account.email, password: account.password }))
          .phase;
        expect(phase).toBe("unlocked");
        const enrollment = await receiver({ type: "offer" });
        expect(
          await owner({ type: "enroll", connection, ...enrollment, fingerprint: "0".repeat(64) }),
        ).toEqual({ error: "OWNER_PROOF_REFUSED" });
        const source = await owner({ type: "enroll", connection, ...enrollment });
        expect(typeof source.source_generation).toBe("string");
        expect(await receiver({ type: "enroll", connection, ...source })).toEqual({
          enrolled: true,
        });
        const agentPage = await openPage(agentBrowser, lab.origin + path);
        const discover = () =>
          waitFor(async () => {
            const result = await receiver({ type: "discover", website: lab.origin });
            return result.frames?.find((entry: any) =>
              entry.discovery.frames.some((frame: any) =>
                frame.fields.some((field: any) => field.role_hints.includes("totp")),
              ),
            );
          });
        let selected = await discover();
        let lastBinding: ExtensionFillBinding | undefined;
        let lastDelivery: unknown;
        port = new ExtensionFillCoordinator(
          {
            userId: "docker-owner",
            trustedContext: context,
            connection,
            sourceGeneration: source.source_generation,
            receiverEpoch: enrollment.offer.receiver_epoch,
            async current() {
              return phase === "unlocked";
            },
            async prepare(command) {
              const mask = { login: 3, username: 1, password: 2, totp: 4 }[command.mode];
              const frame = selected.discovery.frames[0];
              const fields = roles
                .filter((_, index) => (mask & (1 << index)) !== 0)
                .map((role) => {
                  const candidates = frame.fields.filter((field: any) =>
                    field.role_hints.includes(role),
                  );
                  if (candidates.length !== 1) throw new Error("AMBIGUOUS_FIELD");
                  return { field_handle: candidates[0].field_handle, role };
                });
              const now = Date.now();
              const binding: ExtensionFillBinding = {
                version: 1,
                purpose: "extension_fill",
                connection,
                source_generation: source.source_generation,
                receiver_epoch: enrollment.offer.receiver_epoch,
                operation_id: command.idempotencyKey,
                request_id: command.request,
                target: selected.target,
                fields: mask,
                issued_at_ms: now,
                expires_at_ms: now + 5_000,
              };
              const prepared = await receiver({
                type: "prepare",
                binding,
                selection: {
                  discovery_id: selected.discovery.discovery_id,
                  frame_handle: frame.frame_handle,
                  fields,
                },
              });
              if (!prepared.prepared) throw new Error("PREPARE_REFUSED");
              lastBinding = binding;
              return binding;
            },
            async release(binding) {
              const result = await owner({ type: "release", binding });
              if (!result?.body || typeof result.signature !== "string")
                throw new Error("SOURCE_REFUSED");
              releaseCount++;
              deliveries.push(result);
              lastDelivery = result;
              return result;
            },
            async deliver(delivery, binding) {
              const result = await receiver({ type: "deliver", delivery, binding });
              if (result.state === "filled") inputCount++;
              return result;
            },
          },
          {
            async claim(id, fingerprint) {
              const row = database
                .query("SELECT fingerprint,outcome FROM operations WHERE id=?")
                .get(id) as { fingerprint: string; outcome: string | null } | null;
              if (row)
                return row.fingerprint !== fingerprint
                  ? { state: "conflict" as const }
                  : {
                      state: "existing" as const,
                      outcome: row.outcome ? JSON.parse(row.outcome) : null,
                    };
              database
                .query("INSERT INTO operations (id,fingerprint) VALUES (?,?)")
                .run(id, fingerprint);
              return { state: "claimed" as const };
            },
            async finish(id, fingerprint, outcome) {
              database
                .query("UPDATE operations SET outcome=? WHERE id=? AND fingerprint=?")
                .run(JSON.stringify(outcome), id, fingerprint);
            },
          },
        );
        const call = async (mode: string, request: string, operation = crypto.randomUUID()) => {
          const response = await fetch(`http://127.0.0.1:${server!.port}/mcp`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: {
                name: "bitwarden_fill_request",
                arguments: {
                  connection,
                  request,
                  website: lab.origin,
                  mode,
                  idempotency_key: operation,
                },
              },
            }),
          });
          const result = (await response.json()) as any;
          transcripts.push(result);
          return result.result?.structuredContent;
        };

        // When: MCP requests a password without the scripted owner's fresh approval.
        expectMetadata(await call("password", requestId()), {
          state: "refused",
          fields_filled: [],
        });
        expect({ releaseCount, inputCount }).toEqual({ releaseCount: 0, inputCount: 0 });

        // And: the owner approves a login and scoped MCP requests insertion through the real extension.
        const loginRequest = requestId();
        expect(
          await owner({ type: "approve", request: loginRequest, website: lab.origin, fields: 3 }),
        ).toEqual({ approved: true });
        const operation = crypto.randomUUID();
        expectMetadata(await call("login", loginRequest, operation), {
          state: "filled",
          fields_filled: ["username", "password"],
        });
        expectMetadata(await call("login", loginRequest, operation), {
          state: "filled",
          fields_filled: ["username", "password"],
        });
        expect({ releaseCount, inputCount }).toEqual({ releaseCount: 1, inputCount: 1 });

        // And: a second fresh owner decision releases only the seed; the receiver generates the current code.
        selected = await discover();
        const totpRequest = requestId();
        expect(
          await owner({ type: "approve", request: totpRequest, website: lab.origin, fields: 4 }),
        ).toEqual({ approved: true });
        // Avoid measuring a browser round trip across a counter boundary; expiry itself has a deterministic regression test.
        if (Date.now() % 30_000 > 27_000) await Bun.sleep(3_100);
        expectMetadata(await call("totp", totpRequest), {
          state: "filled",
          fields_filled: ["totp"],
        });
        expect({ releaseCount, inputCount }).toEqual({ releaseCount: 2, inputCount: 2 });

        // Then: the independent website accepts all three real DOM values; no field values are read back over CDP.
        const frame = selected.target;
        const { executionContextId } = await agentBrowser.call(
          "Page.createIsolatedWorld",
          {
            frameId: (await agentBrowser.call("Page.getFrameTree", {}, agentPage.sessionId))
              .frameTree.frame.id,
            worldName: "private-submit-only",
          },
          agentPage.sessionId,
        );
        if (path === "/standard")
          await agentBrowser.call(
            "Runtime.evaluate",
            {
              expression: "document.querySelector('form').requestSubmit(); true",
              contextId: executionContextId,
              returnByValue: true,
            },
            agentPage.sessionId,
          );
        else {
          const tree = await agentBrowser.call("Page.getFrameTree", {}, agentPage.sessionId);
          const child = tree.frameTree.childFrames[0].frame.id;
          const isolated = await agentBrowser.call(
            "Page.createIsolatedWorld",
            { frameId: child, worldName: "private-submit-only" },
            agentPage.sessionId,
          );
          await agentBrowser.call(
            "Runtime.evaluate",
            {
              expression:
                "document.querySelector('#shadow-host').shadowRoot.querySelector('form').requestSubmit(); true",
              contextId: isolated.executionContextId,
              returnByValue: true,
            },
            agentPage.sessionId,
          );
        }
        await waitFor(async () => (lab.counters.matchingTotpPosts === 1 ? true : undefined));
        expect(lab.counters.matchingPosts).toBe(1);
        expect(lab.counters.matchingTotpPosts).toBe(1);
        expect(lab.counters.crossOriginPosts).toBe(0);
        expect(
          await receiver({ type: "deliver", delivery: lastDelivery, binding: lastBinding }),
        ).toEqual({ state: "refused", fields_filled: [] });

        // And: disconnect prevents another MCP release, while transcripts, ciphertext and durable journal remain non-secret.
        phase = (await owner({ type: "lock" })).phase;
        expectMetadata(await call("password", requestId()), {
          state: "refused",
          fields_filled: [],
        });
        expect(releaseCount).toBe(2);
        const serialized = JSON.stringify([
          transcripts,
          deliveries,
          database.query("SELECT * FROM operations").all(),
        ]);
        expect(
          [account.password, lab.sample().username, lab.sample().password, seed].every(
            (value) => !serialized.includes(value),
          ),
        ).toBe(true);
        expect(frame.document_id.length > 0).toBe(true);
      } finally {
        await Promise.allSettled([ownerBrowser?.stop(), agentBrowser?.stop()]);
        await server?.stop(true);
        await lab.stop();
        account?.userKey.fill(0);
        database.close();
        await rm(scratch, { recursive: true, force: true });
      }
    },
    120_000,
  );
}
