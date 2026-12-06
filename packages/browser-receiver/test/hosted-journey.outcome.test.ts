import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { hashBytes } from "@salir/gbb-common/browser";

import { startLocalWrangler } from "../../../scripts/test/wrangler-harness.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import {
  bearerFor,
  createLoginItem,
  profileId,
  registerAccount,
} from "../../mcp-plugin/test/fixtures/vault-account.ts";
import { buildHostedReceiver } from "../build-hosted.ts";
import { launchChromium } from "./chromium.ts";

type Browser = Awaited<ReturnType<typeof launchChromium>>;
const enabled = process.env.GBB_DOCKER_VAULT_JOURNEY === "1" && !!process.env.E2E_VAULTWARDEN_URL;
async function until<T>(read: () => Promise<T | undefined>): Promise<T> {
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    const value = await read();
    if (value !== undefined) return value;
    await Bun.sleep(25);
  }
  throw new Error("HOSTED_JOURNEY_DEADLINE");
}
async function evaluate(browser: Browser, sessionId: string, expression: string) {
  const value = await browser.call(
    "Runtime.evaluate",
    { expression, awaitPromise: true, returnByValue: true },
    sessionId,
  );
  if (value.exceptionDetails) throw new Error("HOSTED_JOURNEY_PAGE_REFUSED");
  return value.result.value;
}
async function page(browser: Browser, url: string) {
  const { targetId } = await browser.call("Target.createTarget", { url });
  await browser.call("Target.activateTarget", { targetId });
  const { sessionId } = await browser.call("Target.attachToTarget", { targetId, flatten: true });
  return { targetId, sessionId };
}

// Outcome test: actual staging-mode Worker/DO, owner page, unpacked receiver and encrypted Vaultwarden data.
// outcome-flags: APP_ENV=staging enables the trusted hosted transport; no protected-host authority is fabricated.
test.skipIf(!enabled)(
  "hosted journey discovers accounts and fills login and TOTP with manual and timed consent",
  async () => {
    // Given: disposable Docker Chrome profiles and a real vault; only the fixed vault upstream is adapted locally.
    const scratch = await mkdtemp(join(tmpdir(), "gbb-hosted-journey-"));
    const lab = await startHttpsLoginLab({
      totp: { secret: new TextEncoder().encode("12345678901234567890"), digits: 8 },
    });
    let worker: Awaited<ReturnType<typeof startLocalWrangler>> | undefined;
    let owner: Browser | undefined;
    let agent: Browser | undefined;
    let account: Awaited<ReturnType<typeof registerAccount>> | undefined;
    const transcripts: unknown[] = [];
    const relayRequests: string[] = [];
    let phase = "setup";
    try {
      const config = join(scratch, "wrangler.toml");
      await writeFile(
        config,
        `name = "gbb-hosted-test"\nmain = ${JSON.stringify(resolve("packages/mcp-plugin/src/worker.ts"))}\ncompatibility_date = "2026-12-01"\ncompatibility_flags = ["nodejs_compat"]\n[vars]\nAPP_ENV = "staging"\n[[durable_objects.bindings]]\nname = "PAIRING_SESSIONS"\nclass_name = "PairingSessionDurableObject"\n[[migrations]]\ntag = "v1"\nnew_sqlite_classes = ["PairingSessionDurableObject"]\n`,
      );
      const deployed = process.env.GBB_HOSTED_SERVICE_URL;
      if (deployed && deployed !== "https://gbb.salir.one")
        throw new Error("STAGING_TARGET_REFUSED");
      worker = deployed
        ? { url: deployed, stop: async () => {} }
        : await startLocalWrangler(config);
      let rpc = 0;
      const tool = async (name: string, args: object) => {
        const response = await fetch(worker!.url + "/mcp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: ++rpc,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        });
        const body = (await response.json()) as any;
        transcripts.push(body);
        if (body.error || body.result?.isError)
          throw new Error("HOSTED_JOURNEY_TOOL_REFUSED:" + name);
        return body.result.structuredContent;
      };
      let extension: string;
      let distribution: any;
      if (deployed) {
        phase = "verify-deployed-distribution";
        const [archive, receipt] = await Promise.all([
          fetch(deployed + "/downloads/gbb-trusted-receiver.zip"),
          fetch(deployed + "/downloads/gbb-trusted-receiver.receipt.json"),
        ]);
        if (!archive.ok || !receipt.ok) throw new Error("STAGING_DISTRIBUTION_UNAVAILABLE");
        distribution = await receipt.json();
        const bytes = new Uint8Array(await archive.arrayBuffer());
        if (
          distribution.service_origin !== deployed ||
          distribution.source_sha !== process.env.GBB_VERIFY_SHA ||
          distribution.zip_sha256 !== hashBytes(bytes)
        )
          throw new Error("STAGING_DISTRIBUTION_REFUSED");
        extension = join(scratch, "receiver");
        const archivePath = join(scratch, "receiver.zip");
        await writeFile(archivePath, bytes);
        const extracted = Bun.spawn(["unzip", "-qq", archivePath, "-d", extension], {
          stdout: "ignore",
          stderr: "ignore",
        });
        if (await extracted.exited) throw new Error("STAGING_DISTRIBUTION_REFUSED");
        const embedded = await Bun.file(join(extension, "build-receipt.json")).arrayBuffer();
        if (hashBytes(new Uint8Array(embedded)) !== distribution.receipt_sha256)
          throw new Error("STAGING_DISTRIBUTION_REFUSED");
        for (const [name, digest] of Object.entries(distribution.resources)) {
          if (
            !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) ||
            hashBytes(new Uint8Array(await Bun.file(join(extension, name)).arrayBuffer())) !==
              digest
          )
            throw new Error("STAGING_DISTRIBUTION_REFUSED");
        }
      } else
        extension = await buildHostedReceiver(join(scratch, "receiver"), {
          serviceOrigin: worker.url,
        });
      const ownerExtension = join(scratch, "owner-extension");
      await mkdir(ownerExtension);
      await writeFile(
        join(ownerExtension, "manifest.json"),
        JSON.stringify({ manifest_version: 3, name: "Owner browser test", version: "0.1.0" }),
      );
      const base = process.env.E2E_VAULTWARDEN_URL!;
      account = await registerAccount(base + "/identity", {
        kdf: 0,
        iterations: 600000,
        memoryMiB: null,
        parallelism: null,
      });
      const bearer = await bearerFor(base, account);
      const sample = lab.sample();
      await createLoginItem(
        base + "/api",
        bearer,
        account.userKey,
        await profileId(base + "/api", bearer),
        {
          name: "Disposable hosted login",
          ...sample,
          uri: lab.origin,
          totp: "otpauth://totp/Hosted?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&digits=8",
        },
      );
      // And: a second eligible account has no authenticator, so discovery must preserve item boundaries.
      await createLoginItem(
        base + "/api",
        bearer,
        account.userKey,
        await profileId(base + "/api", bearer),
        {
          name: "Other disposable login",
          username: "other-disposable-account",
          password: "other-disposable-password",
          uri: lab.origin,
          totp: "",
        },
      );
      owner = await launchChromium(ownerExtension, join(scratch, "owner-profile"));
      agent = await launchChromium(extension, join(scratch, "agent-profile"), undefined, {
        hosts: ["login.example.test", "other.example.test"],
        spki: lab.spki,
      });

      phase = "owner-admission";
      const guide = await tool("bitwarden_pairing_guide", {});
      phase = "claim-bootstrap";
      const claimed = await fetch(worker.url + new URL(guide.pageUrl).pathname, {
        redirect: "manual",
      });
      phase = "claim-cookie-" + claimed.status;
      const cookie = claimed.headers.get("set-cookie")!.split(";")[0]!;
      const split = cookie.indexOf("=");
      phase = "set-owner-cookie";
      await owner.call("Storage.setCookies", {
        cookies: [
          {
            url: worker.url,
            name: cookie.slice(0, split),
            value: cookie.slice(split + 1),
            path: "/",
            httpOnly: true,
            secure: true,
          },
        ],
      });
      phase = "open-owner-page";
      const ownerPage = await page(
        owner,
        worker.url + new URL(claimed.headers.get("location")!).pathname,
      );
      await owner.call(
        "Emulation.setDeviceMetricsOverride",
        { width: 390, height: 844, deviceScaleFactor: 1, mobile: true },
        ownerPage.sessionId,
      );
      phase = "intercept-vault";
      await owner.call(
        "Fetch.enable",
        { patterns: [{ urlPattern: "*/vault/*" }] },
        ownerPage.sessionId,
      );
      const relayWork = new Set<Promise<void>>();
      const detach = owner.onEvent!((event) => {
        if (event.method !== "Fetch.requestPaused" || event.sessionId !== ownerPage.sessionId)
          return;
        const job = (async () => {
          const params = event.params!;
          const url = new URL(params.request.url);
          if (!/^\/vault\/(identity|api)\//.test(url.pathname))
            throw new Error("HOSTED_TEST_RELAY_REFUSED");
          relayRequests.push(url.pathname);
          const headers = new Headers(params.request.headers);
          for (const name of ["host", "origin", "x-vault-region", "content-length"])
            headers.delete(name);
          const response = await fetch(base + url.pathname.slice("/vault".length) + url.search, {
            method: params.request.method,
            headers,
            body: ["GET", "HEAD"].includes(params.request.method) ? null : params.request.postData,
          });
          await owner!.call(
            "Fetch.fulfillRequest",
            {
              requestId: params.requestId,
              responseCode: response.status,
              responseHeaders: [
                {
                  name: "content-type",
                  value: response.headers.get("content-type") ?? "application/json",
                },
              ],
              body: Buffer.from(await response.arrayBuffer()).toString("base64"),
            },
            ownerPage.sessionId,
          );
        })().catch(() => {
          throw new Error("HOSTED_TEST_RELAY_FAILED");
        });
        relayWork.add(job);
        void job.finally(() => relayWork.delete(job));
      });
      try {
        phase = "owner-socket";
        await until(async () =>
          (await evaluate(
            owner!,
            ownerPage.sessionId,
            "document.querySelector('#connection')?.textContent === 'Connected'",
          ))
            ? true
            : undefined,
        );
        phase = "owner-unlock";
        await evaluate(
          owner,
          ownerPage.sessionId,
          `document.querySelector('#unlock-email').value=${JSON.stringify(account.email)};document.querySelector('#unlock-password').value=${JSON.stringify(account.password)};document.querySelector('#unlock-form').requestSubmit();true`,
        );
        await until(async () => {
          const state = await evaluate(
            owner!,
            ownerPage.sessionId,
            "({done:!document.querySelector('#disconnect').hidden,message:document.querySelector('#unlock-status').textContent})",
          );
          if (/could not|refused|not correct|does not know|requires/.test(state.message))
            throw new Error(
              "SAFE_OWNER_UNLOCK_" +
                (/key derivation/.test(state.message)
                  ? "KDF"
                  : /could not be reached/.test(state.message)
                    ? "UPSTREAM"
                    : /does not know/.test(state.message)
                      ? "NEW_DEVICE"
                      : "REFUSED"),
            );
          return state.done ? true : undefined;
        });
        phase = "confirmation-code";
        const code = await until(async () => {
          const displayed = await evaluate(
            owner!,
            ownerPage.sessionId,
            "document.querySelector('#challenge-code').textContent",
          );
          const code = String(displayed).replace(/\D/g, "");
          return /^\d{6}$/.test(code) ? code : undefined;
        });
        expect(
          await tool("bitwarden_pairing_confirm", { connection: guide.connection, code }),
        ).toEqual({ status: "bound" });

        phase = "receiver-pairing";
        const invitation = await tool("bitwarden_browser_pair", { connection: guide.connection });
        const target = await until(async () => {
          const { targetInfos } = await agent!.call("Target.getTargets");
          for (const entry of targetInfos) {
            if (
              !entry.url.startsWith("chrome-extension://") ||
              !entry.url.endsWith("/background.js")
            )
              continue;
            const attached = await agent!.call("Target.attachToTarget", {
              targetId: entry.targetId,
              flatten: true,
            });
            const ours = await evaluate(
              agent!,
              attached.sessionId,
              "chrome.runtime.getManifest().name === 'Grok Bot Bitwarden Receiver'",
            );
            await agent!.call("Target.detachFromTarget", { sessionId: attached.sessionId });
            if (ours) return entry;
          }
          return undefined;
        });
        phase = "open-action-popup";
        await page(agent, "about:blank");
        const workerSession = await agent.call("Target.attachToTarget", {
          targetId: target.targetId,
          flatten: true,
        });
        await agent.call("Runtime.runIfWaitingForDebugger", {}, workerSession.sessionId);
        await until(async () => {
          try {
            const result = await evaluate(
              agent!,
              workerSession.sessionId,
              "chrome.action.openPopup().then(()=>({ok:true}),e=>({ok:false,message:String(e.message)}))",
            );
            return result.ok ? true : undefined;
          } catch {
            return undefined;
          }
        });
        phase = "find-action-popup";
        const popupTarget = await until(async () => {
          const { targetInfos } = await agent!.call("Target.getTargets");
          return targetInfos.find(
            (entry: any) => entry.url === new URL("popup.html", target.url).href,
          );
        });
        const popupSession = await agent.call("Target.attachToTarget", {
          targetId: popupTarget.targetId,
          flatten: true,
        });
        const popup = { targetId: popupTarget.targetId, sessionId: popupSession.sessionId };
        const popupCall = (kind: string, extra: object = {}) =>
          evaluate(
            agent!,
            popup.sessionId,
            `chrome.runtime.sendMessage(${JSON.stringify({ channel: "gbb-hosted-receiver-v1", kind, ...extra })})`,
          );
        await until(async () => ((await popupCall("offer"))?.ok ? true : undefined));
        phase = "connect-receiver";
        expect((await popupCall("connect", { invitation: invitation.invitation })).ok).toBe(true);
        phase = "automatic-code-authorized-binding";
        await until(async () => ((await popupCall("offer")).state === "ready" ? true : undefined));
        expect(
          await evaluate(
            owner,
            ownerPage.sessionId,
            "document.querySelector('#receiver-approve') === null",
          ),
        ).toBe(true);
        await agent.call("Target.closeTarget", { targetId: popup.targetId });
        const destination = await page(agent, lab.origin + "/same-frame-shadow");
        await until(async () =>
          (await evaluate(
            agent!,
            destination.sessionId,
            "!!document.querySelector('iframe')?.contentDocument?.querySelector('#shadow-host')?.shadowRoot?.querySelector('input')",
          ))
            ? true
            : undefined,
        );
        await evaluate(
          agent,
          destination.sessionId,
          "(()=>{const d=document.querySelector('iframe').contentDocument;d.defaultView.__delegatedInputs=0;d.addEventListener('input',()=>d.defaultView.__delegatedInputs++);return true})()",
        );
        const fields = async () =>
          until(async () => {
            const found = await tool("bitwarden_browser_fields", {
              connection: guide.connection,
              website: lab.origin,
            });
            const discovery = found.candidates?.find((entry: any) =>
              entry.frames[0].fields.some((field: any) => field.role_hints.includes("totp")),
            );
            return discovery;
          });
        phase = "discover-fields";
        await fields();
        // When: Grok asks for eligible accounts, it receives only temporary choices and capabilities.
        phase = "discover-accounts";
        const accounts = await until(async () => {
          const result = await tool("bitwarden_browser_accounts", {
            connection: guide.connection,
            website: lab.origin,
          });
          return result.state === "ready" ? result : undefined;
        });
        expect(accounts.count).toBe(2);
        expect(accounts.accounts.every((entry: any) => /^Account [12]$/.test(entry.label))).toBe(
          true,
        );
        const accountHandle = accounts.accounts.find((entry: any) =>
          entry.fields_available.includes("totp"),
        )?.account_handle;
        expect(typeof accountHandle).toBe("string");
        // Then: the selected handle binds both login steps to the same item, including its authenticator.
        const request = (mode: string, key: string, selection?: object) =>
          tool("bitwarden_browser_fill", {
            connection: guide.connection,
            website: lab.origin,
            mode,
            idempotency_key: key,
            account_handle: accountHandle,
            ...(selection ? { selection } : {}),
          });
        for (const automatic of [false, true]) {
          if (automatic) {
            // Given: a new empty login form; the receiver correctly refuses overwriting filled inputs.
            await evaluate(
              agent,
              destination.sessionId,
              "document.querySelector('iframe').contentDocument.querySelector('#shadow-host').shadowRoot.querySelectorAll('input').forEach(i=>{i.value='';i.removeAttribute('value')});true",
            );
            phase = "confirm-empty-form";
            expect(
              await evaluate(
                agent,
                destination.sessionId,
                "Array.from(document.querySelector('iframe').contentDocument.querySelector('#shadow-host').shadowRoot.querySelectorAll('input')).every(i=>i.value==='')",
              ),
            ).toBe(true);
            phase = "enable-timed-allowance";
            await evaluate(
              owner,
              ownerPage.sessionId,
              "document.querySelector('#mode-timed').click();document.querySelector('#duration-1-hour').click();true",
            );
            await until(async () =>
              (await evaluate(
                owner!,
                ownerPage.sessionId,
                "!document.querySelector('#stop-allowance').hidden",
              ))
                ? true
                : undefined,
            );
          }
          for (const mode of ["login", "totp"] as const) {
            phase = (automatic ? "automatic-" : "manual-") + "approve-" + mode;
            const key = crypto.randomUUID();
            const initial = await request(mode, key);
            expect(["pending", ...(automatic ? ["ready"] : [])]).toContain(initial.state);
            if (!automatic) {
              await until(async () =>
                (await evaluate(
                  owner!,
                  ownerPage.sessionId,
                  "Array.from(document.querySelectorAll('#hosted-fill-list button')).some(b=>b.textContent === 'Allow fill' && !b.disabled)",
                ))
                  ? true
                  : undefined,
              );
              await evaluate(
                owner,
                ownerPage.sessionId,
                "Array.from(document.querySelectorAll('#hosted-fill-list button')).find(b=>b.textContent === 'Allow fill' && !b.disabled).click();true",
              );
            }
            await until(async () =>
              (await request(mode, key)).state === "ready" ? true : undefined,
            );
            if (automatic) {
              expect(
                await evaluate(
                  owner,
                  ownerPage.sessionId,
                  "Array.from(document.querySelectorAll('#hosted-fill-list button')).some(b=>['Allow fill','Deny'].includes(b.textContent))",
                ),
              ).toBe(false);
            }
            const discovery = await fields();
            const frame = discovery.frames[0];
            const roles = mode === "login" ? ["username", "password"] : ["totp"];
            const selection = {
              discovery_id: discovery.discovery_id,
              frame_handle: frame.frame_handle,
              fields: roles.map((role) => ({
                role,
                field_handle: frame.fields.find((field: any) => field.role_hints.includes(role))
                  .field_handle,
              })),
            };
            phase = (automatic ? "automatic-" : "manual-") + "deliver-" + mode;
            const dispatched = await request(mode, key, selection);
            phase += "-" + dispatched.state;
            const receipt = await until(async () => {
              const result = await request(mode, key);
              if (["refused", "expired", "input_unknown", "unavailable"].includes(result.state))
                throw new Error("HOSTED_JOURNEY_DELIVERY_" + result.state);
              return result.state === "filled" ? result : undefined;
            });
            expect(receipt.fields_filled).toEqual(roles);
            await until(async () =>
              (await evaluate(
                owner!,
                ownerPage.sessionId,
                "document.querySelector('#hosted-fill-list').textContent.includes('Requested fields filled')",
              ))
                ? true
                : undefined,
            );
            expect(await request(mode, key)).toEqual(receipt);
          }
        }
        phase = "verify-input";
        const result = await evaluate(
          agent,
          destination.sessionId,
          `(()=>{const root=document.querySelector('iframe').contentDocument.querySelector('#shadow-host').shadowRoot;return {username:root.querySelector('[autocomplete=username]').value === ${JSON.stringify(sample.username)},password:root.querySelector('[autocomplete=current-password]').value === ${JSON.stringify(sample.password)},totp:/^\\d{8}$/.test(root.querySelector('[autocomplete=one-time-code]').value)}})()`,
        );
        expect(result).toEqual({ username: true, password: true, totp: true });
        expect(
          await evaluate(
            agent,
            destination.sessionId,
            "document.querySelector('iframe').contentWindow.__delegatedInputs",
          ),
        ).toBe(6);
        await evaluate(
          agent,
          destination.sessionId,
          "document.querySelector('iframe').contentDocument.querySelector('#shadow-host').shadowRoot.querySelector('form').requestSubmit();true",
        );
        await until(async () => (lab.counters.matchingTotpPosts === 1 ? true : undefined));
        expect(lab.counters.matchingPosts).toBe(1);
        expect(lab.counters.crossOriginPosts).toBe(0);
        // And: stopping the allowance restores explicit consent for the next operation.
        phase = "stop-timed-allowance";
        await evaluate(
          owner,
          ownerPage.sessionId,
          "document.querySelector('#stop-allowance').click();true",
        );
        await until(async () =>
          (await evaluate(
            owner!,
            ownerPage.sessionId,
            "document.querySelector('#stop-allowance').hidden",
          ))
            ? true
            : undefined,
        );
        const manualKey = crypto.randomUUID();
        expect((await request("username", manualKey)).state).toBe("pending");
        await until(async () =>
          (await evaluate(
            owner!,
            ownerPage.sessionId,
            "Array.from(document.querySelectorAll('#hosted-fill-list button')).some(b=>b.textContent === 'Allow fill' && !b.disabled)",
          ))
            ? true
            : undefined,
        );
        await evaluate(
          owner,
          ownerPage.sessionId,
          "Array.from(document.querySelectorAll('#hosted-fill-list button')).find(b=>b.textContent==='Deny').click();true",
        );
        expect(
          await evaluate(
            owner,
            ownerPage.sessionId,
            "document.documentElement.scrollWidth <= window.innerWidth",
          ),
        ).toBe(true);
        expect(relayRequests.some((path) => path.endsWith("/sync"))).toBe(true);
        const transcript = JSON.stringify(transcripts);
        expect(
          [
            account.password,
            sample.username,
            sample.password,
            "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
            "other-disposable-account",
            "other-disposable-password",
            "Disposable hosted login",
            "Other disposable login",
          ].every((secret) => !transcript.includes(secret)),
        ).toBe(true);
        if (deployed) {
          const evidence = {
            sourceSha: distribution.source_sha,
            serviceOrigin: deployed,
            extensionZipSha256: distribution.zip_sha256,
            controlPlane: "actual deployed Worker and Durable Object",
            vault:
              "actual disposable Vaultwarden through browser-local fixed upstream adapter; not Bitwarden Cloud",
            browser: "actual Docker Chrome",
            pairing: true,
            freshApprovals: 2,
            timedAutomaticFills: 2,
            readOnlyAutomaticActivity: true,
            eligibleAccounts: 2,
            stopRestoresManualConsent: true,
            filled: ["username", "password", "totp"],
            independentMatchingSubmission: true,
            metadataOnlyMcp: true,
            physicalPhone: false,
            grokSession: false,
            verifiedAt: new Date().toISOString(),
          };
          const output = resolve(".output/staging-design", distribution.source_sha.slice(0, 8));
          await mkdir(output, { recursive: true });
          await writeFile(
            join(output, "hosted-journey.json"),
            JSON.stringify(evidence, null, 2) + "\n",
          );
        }
        await evaluate(
          owner,
          ownerPage.sessionId,
          "document.querySelector('#disconnect').click();true",
        );
      } finally {
        detach();
        await Promise.allSettled(relayWork);
      }
    } catch (error) {
      const safe =
        error instanceof Error &&
        /^(?:SAFE_OWNER_UNLOCK|HOSTED_JOURNEY_DELIVERY)_[A-Z_a-z]+$/.test(error.message)
          ? error.message
          : "";
      throw new Error(
        "Hosted journey failed during " + phase + " " + safe + " routes=" + relayRequests.join(","),
      );
    } finally {
      account?.userKey.fill(0);
      await Promise.allSettled([owner?.stop(), agent?.stop()]);
      await worker?.stop();
      await lab.stop();
      await rm(scratch, { recursive: true, force: true });
    }
  },
  120000,
);
