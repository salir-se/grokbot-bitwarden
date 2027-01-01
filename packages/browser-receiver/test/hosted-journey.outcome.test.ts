import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  type FieldDiscovery,
  type FieldRole,
  hashBytes,
  parsePreloginReply,
} from "@salir/gbb-common/browser";

import { startLocalWrangler } from "../../../scripts/test/wrangler-harness.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { providerLabel } from "../../login-lab/src/keycloak.ts";
import {
  bearerFor,
  createLoginItem,
  profileId,
  registerAccount,
} from "../../mcp-plugin/test/fixtures/vault-account.ts";
import { buildHostedReceiver } from "../build-hosted.ts";
import { launchChromium } from "./chromium.ts";
import { DistributionFailure, downloadReceiver } from "./fixtures/staging-distribution.ts";

type Browser = Awaited<ReturnType<typeof launchChromium>>;
const enabled = process.env.GBB_DOCKER_VAULT_JOURNEY === "1" && !!process.env.E2E_VAULTWARDEN_URL;
const deployed = process.env.GBB_HOSTED_SERVICE_URL;
const oidc = process.env.GBB_OIDC_JOURNEY === "1" && !deployed;
async function until<T>(read: () => Promise<T | undefined>, intervalMs = 25): Promise<T> {
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    const value = await read();
    if (value !== undefined) return value;
    await Bun.sleep(intervalMs);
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
  oidc
    ? providerLabel(process.env.GBB_OIDC_PREVIOUS === "1") +
        "hosted login follows provider redirects and verifies the local application session"
    : "hosted login and TOTP resolve account ambiguity, follow synthetic SSO and respect denial and disconnect",
  async () => {
    // Given: disposable Docker Chrome profiles and a real vault; only the fixed vault upstream is adapted locally.
    let scratch: string | undefined;
    const lab = await startHttpsLoginLab({
      ...(oidc ? { oidc: true } : {}),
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
      scratch = await mkdtemp(join(tmpdir(), "gbb-hosted-journey-"));
      const config = join(scratch, "wrangler.toml");
      await writeFile(
        config,
        `name = "gbb-hosted-test"\nmain = ${JSON.stringify(resolve("packages/mcp-plugin/src/worker.ts"))}\ncompatibility_date = "2026-12-01"\ncompatibility_flags = ["nodejs_compat"]\n[vars]\nAPP_ENV = "staging"\nHOSTED_SITE_APPROVALS_ENABLED = "true"\nPAIRING_PAGE_V2_ENABLED = "true"\n[[durable_objects.bindings]]\nname = "PAIRING_SESSIONS"\nclass_name = "PairingSessionDurableObject"\n[[migrations]]\ntag = "v1"\nnew_sqlite_classes = ["PairingSessionDurableObject"]\n`,
      );
      if (deployed && deployed !== "https://gbb.salir.one")
        throw new Error("STAGING_TARGET_REFUSED");
      worker = deployed
        ? { url: deployed, stop: async () => {}, stateDirectory: "" }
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
        const download = await downloadReceiver(process.env.GBB_VERIFY_SHA ?? "");
        distribution = download.distribution;
        phase = "extract-deployed-receiver";
        extension = join(scratch, "receiver");
        const archivePath = join(scratch, "receiver.zip");
        await writeFile(archivePath, download.bytes);
        const extracted = Bun.spawn(["unzip", "-qq", archivePath, "-d", extension], {
          stdout: "ignore",
          stderr: "ignore",
        });
        if (await extracted.exited) throw new DistributionFailure("EXTRACTION");
        phase = "verify-embedded-receipt";
        const embedded = await Bun.file(join(extension, "build-receipt.json")).arrayBuffer();
        if (hashBytes(new Uint8Array(embedded)) !== distribution.receipt_sha256)
          throw new DistributionFailure("EMBEDDED_HASH");
        phase = "verify-deployed-resources";
        for (const [name, digest] of Object.entries(distribution.resources)) {
          if (
            !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) ||
            hashBytes(new Uint8Array(await Bun.file(join(extension, name)).arrayBuffer())) !==
              digest
          )
            throw new DistributionFailure("RESOURCE_HASH");
        }
      } else
        extension = await buildHostedReceiver(join(scratch, "receiver"), {
          serviceOrigin: worker.url,
        });
      phase = "setup-owner-and-vault";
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
      owner = await launchChromium(ownerExtension, join(scratch, "owner-profile"));
      agent = await launchChromium(extension, join(scratch, "agent-profile"), undefined, {
        hosts: ["login.example.test", "other.example.test", "workspace.company.test"],
        spki: lab.spki,
      });

      phase = "owner-admission";
      const guide = await tool("bitwarden_pairing_guide", {});
      // When: the chat renderer loads the QR twice before the owner scans it
      phase = "render-bootstrap-qr";
      expect(guide.qrSvgUrl === guide.pageUrl + "/qr.svg").toBe(true);
      for (let attempt = 0; attempt < 2; attempt++) {
        const image = await fetch(worker.url + new URL(guide.qrSvgUrl).pathname, {
          redirect: "manual",
        });
        expect(image.status).toBe(200);
        expect(image.headers.get("content-type")).toStartWith("image/svg+xml");
        expect(image.headers.has("set-cookie")).toBe(false);
        expect(image.headers.has("location")).toBe(false);
        expect((await image.text()).includes("<svg")).toBe(true);
      }

      // Then: only the owner's separate request claims the invitation and receives admission
      phase = "claim-bootstrap";
      const claimed = await fetch(worker.url + new URL(guide.pageUrl).pathname, {
        redirect: "manual",
      });
      phase = "claim-cookie-" + claimed.status;
      expect(claimed.status).toBe(302);
      expect(claimed.headers.has("set-cookie")).toBe(true);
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

      // And: before routing disposable credentials to Vaultwarden, exercise both real
      // staging routes with the admitted browser session and a synthetic email only.
      if (deployed) {
        for (const region of ["us", "eu"]) {
          phase = "staging-prelogin-" + region;
          const result = await evaluate(
            owner,
            ownerPage.sessionId,
            `
            (async () => {
              const response = await fetch("/vault/identity/accounts/prelogin/password", {
                method: "POST",
                headers: { "content-type": "application/json", "x-vault-region": "${region}" },
                body: JSON.stringify({ email: "gbb-prelogin@example.invalid" }),
                redirect: "error",
                signal: AbortSignal.timeout(20000),
              });
              return { status: response.status, settings: response.ok ? await response.json() : null };
            })()
          `,
          );
          phase += "-" + result.status;
          expect(result.status).toBe(200);
          parsePreloginReply(result.settings);
        }
      }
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
        const unlockAndPair = async () => {
          phase = "owner-unlock";
          await evaluate(
            owner!,
            ownerPage.sessionId,
            `document.querySelector('#unlock-email').value=${JSON.stringify(account!.email)};document.querySelector('#unlock-password').value=${JSON.stringify(account!.password)};document.querySelector('#unlock-form').requestSubmit();true`,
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
          return await tool("bitwarden_browser_pair", { connection: guide.connection });
        };
        const invitation = await unlockAndPair();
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
        const teachingPage = await page(agent, lab.origin + "/username");
        await until(
          async () =>
            (await evaluate(
              agent!,
              teachingPage.sessionId,
              "document.readyState==='complete' && !!document.querySelector('input')",
            )) || undefined,
        );
        const workerSession = await agent.call("Target.attachToTarget", {
          targetId: target.targetId,
          flatten: true,
        });
        await agent.call("Runtime.runIfWaitingForDebugger", {}, workerSession.sessionId);
        const openPopup = async () => {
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
          const popupSession = await agent!.call("Target.attachToTarget", {
            targetId: popupTarget.targetId,
            flatten: true,
          });
          return { targetId: popupTarget.targetId, sessionId: popupSession.sessionId };
        };
        let popup = await openPopup();
        const popupCall = (kind: string, extra: object = {}) =>
          evaluate(
            agent!,
            popup.sessionId,
            `chrome.runtime.sendMessage(${JSON.stringify({ channel: "gbb-hosted-receiver-v1", kind, ...extra })})`,
          );
        await until(async () => ((await popupCall("offer"))?.ok ? true : undefined));
        const connectReceiver = async (invitation: string) => {
          phase = "connect-receiver";
          expect((await popupCall("connect", { invitation })).ok).toBe(true);
          phase = "automatic-code-authorized-binding";
          await until(async () =>
            (await popupCall("offer")).state === "ready" ? true : undefined,
          );
          await until(
            async () =>
              (await evaluate(
                owner!,
                ownerPage.sessionId,
                "document.querySelector('#browser-binding')?.textContent === 'Grok Bot browser paired.'",
              )) || undefined,
          );
        };
        await connectReceiver(invitation.invitation);

        // When: the extension resets but the access page and vault remain online
        phase = "receiver-reset";
        expect((await popupCall("reset")).state).toBe("disconnected");

        // Then: the page withdraws its active claim and the old connection requires fresh consent
        await until(
          async () =>
            (await evaluate(
              owner!,
              ownerPage.sessionId,
              `document.querySelector('#connection').textContent === 'Connected'
          && document.querySelector('#binding').hidden
          && document.querySelector('#browser-binding').getClientRects().length > 0
          && document.querySelector('#browser-binding').textContent.includes('new six-digit code')`,
            )) || undefined,
        );
        const review = (expression: string) => evaluate(owner!, ownerPage.sessionId, expression);
        const mobileV2 = await review("document.body.classList.contains('mobile-v2')");
        const openPanel = async (name: "sessions" | "more" | "settings") => {
          if (!mobileV2) return;
          phase += "-" + name;
          expect(
            await review(`(()=> {
            const trigger = document.querySelector('#open-${name}');
            if (!trigger?.offsetWidth) return false;
            trigger.click();
            return !!document.querySelector('dialog[open]');
          })()`),
          ).toBe(true);
        };
        const closePanel = async () => {
          if (mobileV2)
            await review("document.querySelector('dialog[open] .method-close button').click()");
        };

        // And: the cleanup card reports the saved setting and offers recovery on this phone
        await openPanel("sessions");
        expect(
          await evaluate(
            owner,
            ownerPage.sessionId,
            `
          document.querySelector('#cleanup-policy').getClientRects().length > 0
          && document.querySelector('#cleanup-policy').textContent.includes('is off')
          && document.querySelector('#cleanup-policy').textContent.includes('Refresh')
          && document.querySelector('#cleanup-enable').disabled
        `,
          ),
        ).toBe(true);

        await closePanel();
        // And: the phone keeps the recovery notice visibly separate from Disconnect
        expect(
          await evaluate(
            owner,
            ownerPage.sessionId,
            `(() => {
              const notice = document.querySelector('#browser-binding').getBoundingClientRect();
              const disconnect = document.querySelector('#disconnect').getBoundingClientRect();
              return disconnect.height && Math.max(notice.top - disconnect.bottom, disconnect.top - notice.bottom);
            })()`,
          ),
        ).toBeGreaterThanOrEqual(12);

        expect((await tool("bitwarden_browser_pair", { connection: guide.connection })).state).toBe(
          "confirmation_required",
        );

        // And: fresh confirmation on the same page restores pairing without a second check-in link
        phase = "same-page-recovery";
        await evaluate(owner, ownerPage.sessionId, "document.querySelector('#disconnect').click()");
        await until(
          async () =>
            (await evaluate(
              owner!,
              ownerPage.sessionId,
              "!document.querySelector('#unlock-form').hidden && !document.querySelector('#unlock-button').disabled",
            )) || undefined,
        );
        const replacement = await unlockAndPair();
        await connectReceiver(replacement.invitation);
        expect(
          await evaluate(
            owner,
            ownerPage.sessionId,
            "document.querySelector('#receiver-approve') === null",
          ),
        ).toBe(true);
        // Given: a synthetic nonstandard field where discovery has no confident role.
        phase = "teaching-default-off";
        const point = await evaluate(
          agent,
          teachingPage.sessionId,
          `(()=>{
          const input=document.querySelector("input");
          input.removeAttribute("name"); input.removeAttribute("autocomplete");
          input.addEventListener("input",()=>document.body.dataset.changed="yes");
          const rect=input.getBoundingClientRect();
          return {x:Math.floor(rect.left+rect.width/2),y:Math.floor(rect.top+rect.height/2),role:"username"};
        })()`,
        );
        const propose = () =>
          tool("bitwarden_browser_teach", {
            connection: guide.connection,
            website: lab.origin,
            point,
          });
        expect(await propose()).toEqual({ state: "unavailable" });
        const inPopup = (script: string) => evaluate(agent!, popup.sessionId, script);
        const enabledButton = (id: string) =>
          until(
            async () =>
              (await inPopup(
                `document.getElementById("${id}")?.disabled===false && !document.getElementById("${id}").hidden`,
              )) || undefined,
          );

        // When: the owner enables teaching once and a simulated MCP client points at the field.
        phase = "teaching-enable";
        await enabledButton("teach-enable");
        phase = "teaching-waiting";
        await inPopup("document.getElementById('teach-enable').click();true");
        await until(async () => (await popupCall("teach-status")).phase === "waiting" || undefined);
        phase = "teaching-highlight";
        expect(await propose()).toEqual({ state: "highlighted" });
        expect(await propose()).toEqual({ state: "unavailable" });
        expect(
          await evaluate(
            agent,
            teachingPage.sessionId,
            "!!document.querySelector('[data-gbb-teach]')",
          ),
        ).toBe(true);
        phase = "teaching-review";
        await enabledButton("teach-save");
        expect(await inPopup("localStorage.getItem('gbb-teaching-v1') === null")).toBe(true);

        // Then: only an explicit save retains the four categories and the input remains untouched.
        phase = "teaching-save";
        await inPopup("document.getElementById('teach-save').click();true");
        await until(
          async () =>
            (await inPopup("document.querySelectorAll('#teach-examples li').length===1")) ||
            undefined,
        );
        expect(
          await inPopup(`(()=>{
          const [row]=JSON.parse(localStorage.getItem('gbb-teaching-v1'));
          return Object.keys(row).sort().join()==='autocomplete,form,kind,role' && row.role==='username' &&
            row.kind==='text' && row.form==='post' && row.autocomplete==='none';
        })()`),
        ).toBe(true);
        expect(
          await evaluate(
            agent,
            teachingPage.sessionId,
            "!document.querySelector('[data-gbb-teach]') && !document.body.dataset.changed && !document.querySelector('input').value",
          ),
        ).toBe(true);
        // And: teaching does not change discovery rules, even for this same element.
        await agent.call("Target.closeTarget", { targetId: popup.targetId });
        await agent.call("Target.activateTarget", { targetId: teachingPage.targetId });
        phase = "teaching-no-authority";
        const afterTeaching = await tool("bitwarden_browser_fields", {
          connection: guide.connection,
          website: lab.origin,
        });
        expect(afterTeaching.candidates?.[0]?.frames?.[0]?.fields?.[0]?.role_hints).toEqual([]);
        // And: the saved example survives reopening the popup and can be removed.
        popup = await openPopup();
        phase = "teaching-clear";
        await until(
          async () =>
            (await inPopup("document.querySelectorAll('#teach-examples li').length===1")) ||
            undefined,
        );
        await inPopup(
          "document.querySelector('.teaching summary').click();document.getElementById('teach-clear').click();true",
        );
        await until(
          async () =>
            (await inPopup(
              "!document.querySelector('#teach-examples li') && !localStorage.getItem('gbb-teaching-v1')",
            )) || undefined,
        );
        await agent.call("Target.closeTarget", { targetId: popup.targetId });

        const destination = await page(agent, lab.origin + "/same-frame-shadow");
        await agent.call("Target.closeTarget", { targetId: teachingPage.targetId });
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
        const fields = async (role: FieldRole, website = lab.origin) =>
          until(async () => {
            const found = await tool("bitwarden_browser_fields", {
              connection: guide.connection,
              website,
            });
            const candidates = (found.candidates ?? []) as FieldDiscovery[];
            const matches = candidates.filter((entry) =>
              entry.frames[0]!.fields.some((field) => field.role_hints.includes(role)),
            );
            if (matches.length > 1) throw new Error("AMBIGUOUS_DOCUMENT");
            return matches[0];
          });
        phase = "discover-fields";
        await fields("totp");
        // When: Grok asks for eligible accounts, it receives only temporary choices and capabilities.
        phase = "discover-accounts";
        const listAccounts = (website: string) =>
          until(async () => {
            const result = await tool("bitwarden_browser_accounts", {
              connection: guide.connection,
              website,
            });
            return result.state === "ready" ? result : undefined;
          });
        expect((await listAccounts(lab.origin)).count).toBe(1);

        // And: another client adds a login while the owner stays connected.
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
        // Then: the very next lookup sees both accounts and only the original has TOTP.
        const chooseAccount = async (website = lab.origin) => {
          const accounts = await listAccounts(website);
          expect(accounts.count).toBe(2);
          expect(accounts.accounts.every((entry: any) => /^Account [12]$/.test(entry.label))).toBe(
            true,
          );
          const matches = accounts.accounts.filter((entry: any) =>
            entry.fields_available.includes("totp"),
          );
          expect(matches.length).toBe(1);
          expect(typeof matches[0].account_handle).toBe("string");
          return matches[0].account_handle as string;
        };
        let accountHandle = await chooseAccount();

        // Then: the selected handle binds both login steps to the same item, including its authenticator.
        const request = (
          mode: "login" | FieldRole,
          key: string,
          selection?: object,
          selected: string | null = accountHandle,
          website = lab.origin,
          wait_ms?: number,
        ) =>
          tool("bitwarden_browser_fill", {
            connection: guide.connection,
            website,
            mode,
            idempotency_key: key,
            ...(wait_ms !== undefined ? { wait_ms } : {}),
            ...(selected ? { account_handle: selected } : {}),
            ...(selection ? { selection } : {}),
          });
        const selectFields = (discovery: FieldDiscovery, roles: FieldRole[]) => {
          const frame = discovery.frames[0]!;
          return {
            discovery_id: discovery.discovery_id,
            frame_handle: frame.frame_handle,
            fields: roles.map((role) => {
              const matches = frame.fields.filter((field) => field.role_hints.includes(role));
              if (matches.length !== 1) throw new Error("AMBIGUOUS_FIELD");
              return { role, field_handle: matches[0]!.field_handle };
            }),
          };
        };
        const watchForInput = async (sessionId: string) => {
          const posts = lab.counters.posts;
          await evaluate(
            agent!,
            sessionId,
            "window.__inputs=0;document.addEventListener('input',()=>window.__inputs++);true",
          );
          return async () => {
            expect(
              await evaluate(
                agent!,
                sessionId,
                "window.__inputs===0 && document.querySelector('input').value===''",
              ),
            ).toBe(true);
            expect(lab.counters.posts).toBe(posts);
          };
        };
        const siteApprovals = await review("!!document.querySelector('#site-grants')");
        if (!deployed) expect(siteApprovals).toBe(true);
        const revokeSite = async () => {
          await openPanel("settings");
          expect(await review("document.querySelectorAll('#site-grant-list button').length")).toBe(
            1,
          );
          await review("document.querySelector('#site-grant-list button').click()");
          expect(await review("document.querySelector('#site-grants').hidden")).toBe(true);
          await closePanel();
        };
        const approvalButton = `Array.from(document.querySelectorAll('#hosted-fill-list button')).find(b=>['Only this fill','Allow fill','Fill username','Fill password','Fill code'].includes(b.textContent) && !b.disabled && b.offsetWidth)`;
        const waitForApproval = () =>
          until(async () =>
            (await evaluate(owner!, ownerPage.sessionId, `!!${approvalButton}`)) ? true : undefined,
          );
        const fill = async (
          mode: "login" | FieldRole,
          automatic: boolean,
          website = lab.origin,
          remember = false,
        ) => {
          phase = (automatic ? "automatic-" : "manual-") + "approve-" + mode;
          const key = crypto.randomUUID();
          const selected = website === lab.origin ? accountHandle : await chooseAccount(website);
          const operation = (selection?: object) =>
            request(mode, key, selection, selected, website);
          // A manual fill delegates waiting to the helper immediately.
          const initial = automatic
            ? await operation()
            : await request(mode, key, undefined, selected, website, 0);
          expect(["pending", ...(automatic ? ["ready"] : [])]).toContain(initial.state);
          if (!automatic) {
            // Given: the owner sees the pending request while the helper observes just this operation
            await waitForApproval();
            const waiting = tool("bitwarden_wait_for_event", {
              connection: guide.connection,
              operation_id: key,
              timeout_seconds: 5,
            });
            // When: the owner approves on the access page
            if (remember) {
              expect(
                await review(
                  "!!document.querySelector('#hosted-fill-list .allow-site:enabled')?.offsetWidth",
                ),
              ).toBe(true);
              await review("document.querySelector('#hosted-fill-list .allow-site').click()");
            } else await review(`${approvalButton}.click();true`);
            // Then: the helper observes readiness without dispatching input
            expect(await waiting).toEqual({
              state: "ok",
              events: [{ event: "fill_ready", operation_id: key }],
            });
          }
          await until(async () => ((await operation()).state === "ready" ? true : undefined));
          if (automatic) {
            expect(
              await evaluate(
                owner!,
                ownerPage.sessionId,
                "Array.from(document.querySelectorAll('#hosted-fill-list button')).some(b=>['Only this fill','Allow until disconnect','Allow fill','Fill password','Fill username','Fill code','Deny'].includes(b.textContent))",
              ),
            ).toBe(false);
          }
          // Avoid crossing the verifier's counter boundary during the round trip.
          const remaining = 30_000 - (Date.now() % 30_000);
          if (mode === "totp" && remaining < 4_000) await Bun.sleep(remaining + 100);
          const roles: FieldRole[] = mode === "login" ? ["username", "password"] : [mode];
          const discovery = await fields(roles[0]!, website);
          const selection = selectFields(discovery, roles);
          phase = (automatic ? "automatic-" : "manual-") + "deliver-" + mode;
          const dispatched = await operation(selection);
          phase += "-" + dispatched.state;
          const receipt =
            dispatched.state === "filled"
              ? dispatched
              : await until(async () => {
                  const result = await operation();
                  if (["refused", "expired", "input_unknown", "unavailable"].includes(result.state))
                    throw new Error("HOSTED_JOURNEY_DELIVERY_" + result.state);
                  return result.state === "filled" ? result : undefined;
                });
          expect(receipt.fields_filled).toEqual(roles);
          // And: monitoring reports the confirmed receipt instead of stale readiness
          const snapshot = await tool("bitwarden_pending_events", { connection: guide.connection });
          expect(
            snapshot.events.filter((item: { operation_id: string }) => item.operation_id === key),
          ).toEqual([{ event: "fill_completed", operation_id: key }]);
          await until(async () =>
            (await evaluate(
              owner!,
              ownerPage.sessionId,
              mobileV2
                ? `Array.from(document.querySelectorAll('#recent-list li')).some(row =>
                row.querySelector('strong').textContent === ${JSON.stringify(new URL(website).host)}
                && row.querySelector('span').textContent.toLowerCase() === ${JSON.stringify(roles.map((role) => (role === "totp" ? "verification code" : role)).join(", ") + " filled")})`
                : "document.querySelector('#hosted-fill-list').textContent.includes('Requested fields filled')",
            ))
              ? true
              : undefined,
          );
          expect(await operation()).toEqual(receipt);
        };

        // Given: a live source and paired browser without a preconfigured routine
        phase = "routine-setup";
        await openPanel("more");

        const routineId = crypto.randomUUID();
        const register = () =>
          tool("bitwarden_register_webhook", {
            connection: guide.connection,
            routine_id: routineId,
          });

        // When: Grok Bot requests registration and the owner tries an unsupported test route
        expect((await register()).state).toBe("setup_required");
        await until(
          async () =>
            (await review(
              `document.querySelector('#routine-connect')?.offsetWidth > 0 && document.querySelector('#routine-id').textContent === ${JSON.stringify(routineId)}`,
            )) || undefined,
        );
        await review(`(()=>{
          document.querySelector('#routine-url').value='https://invalid.example.org/webhooks/test';
          document.querySelector('#routine-key').value='synthetic-private-sender';
          document.querySelector('#routine-connect').click();
        })()`);

        // Then: the phone and MCP agree that registration failed and both private inputs are empty
        await until(
          async () =>
            (await review(
              "document.querySelector('#routine-feedback').textContent.includes('Verification failed')",
            )) || undefined,
        );
        expect((await register()).state).toBe("verification_failed");
        expect(
          await review(
            "!document.querySelector('#routine-url').value && !document.querySelector('#routine-key').value",
          ),
        ).toBe(true);

        // And: the owner can dismiss setup and keep the original browser pairing
        await review("document.querySelector('#routine-remove').click()");
        await until(
          async () =>
            (await review("document.querySelector('#routine-panel').hidden")) || undefined,
        );

        await closePanel();
        // Given: the admitted owner explicitly accepts cleanup in this dedicated test browser.
        phase = "enable-browser-cleanup";
        await openPanel("sessions");
        await until(
          async () =>
            (await review("!!document.querySelector('#cleanup-enable:enabled')?.offsetWidth")) ||
            undefined,
        );
        expect(
          await review("document.querySelector('#cleanup-policy').textContent.includes('is off')"),
        ).toBe(true);
        await review(`(() => {
          const confirm = window.confirm;
          try {
            window.confirm = text => text.includes('24 hours') && text.includes('subdomains');
            document.querySelector('#cleanup-enable').click();
          } finally { window.confirm = confirm; }
        })()`);
        await until(
          async () =>
            (await review(
              "document.querySelector('#cleanup-policy').textContent.includes('is on') && document.querySelector('#receiver-version').textContent.includes('Connected')",
            )) || undefined,
        );
        await closePanel();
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
            await openPanel("settings");
            await evaluate(
              owner,
              ownerPage.sessionId,
              "document.querySelector('#mode-timed').click();document.querySelector('#duration-1-hour').click();true",
            );
            await until(async () =>
              (await evaluate(
                owner!,
                ownerPage.sessionId,
                "!document.querySelector('#stop-allowance').hidden && document.querySelector('#mode-timed').checked && document.querySelector('#duration-1-hour').checked && !document.querySelector('#mode-ask').checked",
              ))
                ? true
                : undefined,
            );

            await closePanel();
            // When: the agent asks for automatic login without choosing between two accounts.
            phase = "automatic-ambiguous-account";
            await fields("username");
            const ambiguousKey = crypto.randomUUID();
            const unselected = () => request("login", ambiguousKey, undefined, null);
            const ambiguous = await until(async () => {
              const result = await unselected();
              return result.state === "pending" ? undefined : result;
            });

            // Then: ambiguity ends this operation. Same-key polling cannot fill either login.
            expect(ambiguous).toMatchObject({ state: "needs_account", fields_filled: [] });
            expect(await unselected()).toEqual(ambiguous);
            expect(
              await evaluate(
                agent,
                destination.sessionId,
                "document.querySelector('iframe').contentWindow.__delegatedInputs",
              ),
            ).toBe(3);

            // And: rediscovery and a new operation are required to use the chosen account.
            accountHandle = await chooseAccount();
            expect((await request("login", ambiguousKey)).state).toBe("conflict");
          }
          // When: one site decision covers the chosen login and its separate verification code.
          const remember = siteApprovals && !automatic;
          await fill("login", automatic, lab.origin, remember);
          await fill("totp", automatic || remember);
          if (remember) await revokeSite();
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
        if (!deployed) {
          // Given: the site offers passkey autocomplete while a fill allowance is active.
          phase = "passkey-offer";
          const offer = await page(agent, lab.origin + "/passkey-offer");
          const initialPosts = lab.counters.posts;

          // When: the simulated client checks for a user-mediated sign-in option.
          const options = (await fields("username")).frames[0]!;
          expect(options.webauthn_autocomplete).toBe(true);

          // Then: it leaves the choice with the owner and makes no fill or submit request.
          expect(options.fields.map((field) => field.role_hints)).toEqual([["username"]]);
          expect(
            await evaluate(
              agent,
              offer.sessionId,
              "document.querySelector('input').value==='' && document.body.dataset.inputs==='0'",
            ),
          ).toBe(true);
          expect(lab.counters.posts).toBe(initialPosts);

          // Given: a verified login is followed by a choice of second factors.
          phase = "select-second-factor";
          const segmented = await page(agent, lab.origin + "/segmented");
          const inspect = (expression: string) => evaluate(agent!, segmented.sessionId, expression);
          const submit = () => inspect("document.querySelector('form').requestSubmit();true");
          const before = lab.counters.posts;
          const matches = lab.counters.matchingPosts;
          await fill("login", true);
          await submit();
          await until(async () =>
            (await inspect(
              "document.readyState==='complete' && location.pathname==='/segmented/challenge' && !!document.querySelector('#methods')",
            ))
              ? true
              : undefined,
          );
          expect(lab.counters.matchingPosts).toBe(matches + 1);

          // When: the site offers SMS, email and recovery codes with one-time-code autocomplete.
          // The receiver follows the Bitwarden extension: SMS and email prompts are recognized
          // code fields, and only the recovery prompt is a different secret.
          for (const method of ["sms", "email", "recovery"]) {
            phase = "reject-" + method;
            expect(
              await inspect(
                `(document.getElementById('${method}').click(),document.querySelector('input').autocomplete==='one-time-code')`,
              ),
            ).toBe(true);
            const challenge = await until(async () => {
              const result = await tool("bitwarden_browser_fields", {
                connection: guide.connection,
                website: lab.origin,
              });
              return result.state === "ready" && result.candidates.length === 1
                ? (result.candidates[0] as FieldDiscovery)
                : undefined;
            });
            // Then: the receiver saw the actual control, hinted a code only for SMS and email,
            // and entered nothing because no caller requested a fill.
            expect(challenge.frames[0]!.fields.length).toBe(1);
            expect(challenge.frames[0]!.fields[0]!.role_hints).toEqual(
              method === "recovery" ? [] : ["totp"],
            );
            expect(
              await inspect(
                "document.querySelector('input').value==='' && document.body.dataset.inputs==='0'",
              ),
            ).toBe(true);
          }

          // When: the simulated client switches to the authenticator and requests one logical fill.
          phase = "segmented-authenticator";
          await inspect("document.getElementById('authenticator').click();true");
          const code = await fields("totp");
          expect(code.frames[0]!.fields.length).toBe(1);
          expect(await inspect("document.querySelectorAll('fieldset input').length===8")).toBe(
            true,
          );
          await fill("totp", true);

          // Then: each box receives exactly one digit even with retries. Only the client submits.
          phase = "verify-segmented-authenticator";
          expect(
            await inspect(
              "Array.from(document.querySelectorAll('fieldset input')).every(box=>box.dataset.inputs==='1'&&box.value.length===1)",
            ),
          ).toBe(true);
          expect(lab.counters.posts).toBe(before + 1);
          await submit();
          await until(async () => (lab.counters.matchingTotpPosts === 2 ? true : undefined));
          expect(lab.counters.posts).toBe(before + 2);
          expect(lab.counters.crossOriginPosts).toBe(0);
        }

        // Given: consent is current and the agent has discovered an eligible username.
        phase = "replace-selected-username";
        const replaceable = await page(agent, lab.origin + "/username");
        const original = selectFields(await fields("username"), ["username"]);
        const key = crypto.randomUUID();
        const postsBeforeReplacement = lab.counters.posts;
        await until(async () =>
          (await request("username", key)).state === "ready" ? true : undefined,
        );

        // When: the website swaps in an identical-looking control before delivery.
        await evaluate(
          agent,
          replaceable.sessionId,
          `(()=>{
          const input=document.querySelector("input");
          window.__inputs=0;
          document.addEventListener("input",()=>window.__inputs++);
          input.replaceWith(input.cloneNode(true));
          return true;
        })()`,
        );
        await request("username", key, original);

        // Then: consent cannot transfer to the replacement, even on a retry.
        const terminal = await until(async () => {
          const outcome = await request("username", key);
          return ["preparing", "pending", "ready"].includes(outcome.state) ? undefined : outcome;
        });
        phase = "replacement-" + terminal.state;
        expect(terminal).toMatchObject({ state: "refused", fields_filled: [] });
        expect(await request("username", key, original)).toEqual(terminal);
        expect(
          await evaluate(
            agent,
            replaceable.sessionId,
            "window.__inputs===0 && document.querySelector('input').value===''",
          ),
        ).toBe(true);
        expect(lab.counters.posts).toBe(postsBeforeReplacement);

        if (!deployed) {
          // Given: the replacement is still empty and a fresh operation has automatic consent.
          phase = "lost-acknowledgement";
          const retryKey = crypto.randomUUID();
          const selection = selectFields(await fields("username"), ["username"]);
          const retry = (selected?: object) => request("username", retryKey, selected);
          await until(async () => ((await retry()).state === "ready" ? true : undefined));

          // When: the website receives the username but the receiver's success reply is lost.
          await evaluate(
            agent,
            workerSession.sessionId,
            `(() => {
              const send = WebSocket.prototype.send;
              globalThis.__droppedReceipt = false;
              WebSocket.prototype.send = function(data) {
                const frame = typeof data === "string" && JSON.parse(data);
                if (frame.kind === "receiver.reply" && frame.result?.state === "filled") {
                  WebSocket.prototype.send = send;
                  globalThis.__droppedReceipt = true;
                  return;
                }
                return send.call(this, data);
              };
              return true;
            })()`,
          );
          phase = "lost-acknowledgement-dispatch";
          await retry(selection);
          await until(async () =>
            (await evaluate(agent!, workerSession.sessionId, "globalThis.__droppedReceipt"))
              ? true
              : undefined,
          );
          // And: the site clears its input, so overwrite protection cannot mask duplicate input.
          expect(
            await evaluate(
              agent,
              replaceable.sessionId,
              `(() => {
                const input = document.querySelector("input");
                if (window.__inputs !== 1 || !input.value) return false;
                input.value = "";
                return true;
              })()`,
            ),
          ).toBe(true);
          // Sample the in-flight state immediately, before the five-second delivery deadline.
          phase = "lost-acknowledgement-in-flight";
          expect(
            (await request("username", retryKey, selection, accountHandle, lab.origin, 0)).state,
          ).toBe("delivering");
          const uncertain = await until(async () => {
            const result = await retry();
            return result.state === "delivering" ? undefined : result;
          }, 250);

          // Then: the agent sees uncertainty, even when it retries the exact selection.
          phase += "-" + uncertain.state;
          expect(uncertain).toMatchObject({ state: "input_unknown", fields_filled: [] });
          expect(await retry(selection)).toEqual(uncertain);
          expect(await retry()).toEqual(uncertain);

          // And: the page sees exactly one input event and no submission.
          expect(
            await evaluate(
              agent,
              replaceable.sessionId,
              "window.__inputs===1 && document.querySelector('input').value===''",
            ),
          ).toBe(true);
          expect(lab.counters.posts).toBe(postsBeforeReplacement);
        }

        if (!deployed) {
          // Given: an active owner and a ready username request under a current allowance.
          phase = "prepare-before-suspension";
          const resumePage = await page(agent, lab.origin + "/username");
          const selection = selectFields(await fields("username"), ["username"]);
          const expectNoInput = await watchForInput(resumePage.sessionId);
          phase = "confirm-active-owner";
          accountHandle = await chooseAccount();
          const suspendedKey = crypto.randomUUID();
          const status = async () =>
            (await tool("bitwarden_pairing_status", { connection: guide.connection })).state;
          expect(await status()).toBe("active");
          const current = await until(async () => {
            const result = await request("username", suspendedKey);
            phase = "prepare-before-suspension-" + result.state;
            return result.state === "pending" ? undefined : result;
          });
          expect(current.state).toBe("ready");

          // When: Chrome freezes the access page beyond its five-second source lease.
          phase = "suspended-owner";
          await owner.call("Page.setWebLifecycleState", { state: "frozen" }, ownerPage.sessionId);
          const suspended = await until(async () => {
            const state = await status();
            return state === "active" ? undefined : state;
          }, 250);
          expect(suspended).toBe("suspended");
          expect(
            await tool("bitwarden_browser_accounts", {
              connection: guide.connection,
              website: lab.origin,
            }),
          ).toEqual({ state: "unavailable" });

          // Then: the previously ready operation expires without release or input.
          phase = "refuse-suspended-delivery";
          await request("username", suspendedKey, selection);
          const refusal = await until(async () => {
            const result = await request("username", suspendedKey);
            return ["preparing", "releasing"].includes(result.state) ? undefined : result;
          }, 250);
          expect(refusal).toMatchObject({ state: "refused", fields_filled: [] });
          await expectNoInput();

          // When: the owner resumes and proves liveness, account discovery recovers.
          phase = "resume-owner";
          await owner.call("Page.setWebLifecycleState", { state: "active" }, ownerPage.sessionId);
          await until(async () => ((await status()) === "active" ? true : undefined), 250);
          phase = "resume-confirm-refusal";
          expect(await request("username", suspendedKey, selection)).toEqual(refusal);
          phase = "resume-discover-accounts";
          accountHandle = await chooseAccount();
          await expectNoInput();

          // Then: only a newly requested fill enters the username.
          await fill("username", true);
          expect(
            await evaluate(
              agent,
              resumePage.sessionId,
              "window.__inputs===1 && document.querySelector('input').value!==''",
            ),
          ).toBe(true);
        }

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
            "document.querySelector('#stop-allowance').hidden && document.querySelector('#mode-ask').checked && !document.querySelector('#approval-mode-controls input[name=approval-duration]:checked')",
          ))
            ? true
            : undefined,
        );
        // Given: a synthetic relying party redirects the browser to the provider's username step.
        phase = "synthetic-sso-redirect";
        const relyingParty = `https://other.example.test:${lab.port}`;
        const staged = await page(agent, relyingParty + "/sso/start");
        await until(async () =>
          (await evaluate(
            agent!,
            staged.sessionId,
            `document.readyState==='complete' && document.hasFocus() && location.href===${JSON.stringify(lab.origin + "/sso/username")}`,
          ))
            ? true
            : undefined,
        );
        // When: the agent asks for fields using the original website after the redirect.
        phase = "reject-relying-party-discovery";
        const wrongOrigin = await tool("bitwarden_browser_fields", {
          connection: guide.connection,
          website: relyingParty,
        });

        // Then: no provider handles are disclosed until the agent discovers the new origin.
        expect(wrongOrigin).toEqual({ state: "unavailable" });
        phase = "username-only-discovery";
        const username = await fields("username");
        expect(username.top_origin).toBe(lab.origin);
        expect(username.frames[0]!.fields.map((field) => field.role_hints)).toEqual([["username"]]);
        const beforeDenial = lab.counters.posts;
        const expectDeniedWithoutInput = await watchForInput(staged.sessionId);

        // When: the owner denies the request after ending the timed allowance.
        phase = "deny-username";
        const manualKey = crypto.randomUUID();
        expect((await request("username", manualKey)).state).toBe("pending");
        phase = "deny-username-show-approval";
        await waitForApproval();
        phase = "deny-username-click";
        await evaluate(
          owner,
          ownerPage.sessionId,
          "Array.from(document.querySelectorAll('#hosted-fill-list button')).find(b=>b.textContent==='Deny').click();true",
        );
        // Then: the denial is final even if the agent submits valid field handles afterward.
        phase = "deny-username-confirm";
        await until(async () =>
          (await request("username", manualKey)).state === "denied" ? true : undefined,
        );
        phase = "deny-username-replay";
        const denied = await request("username", manualKey, selectFields(username, ["username"]));
        expect(denied).toMatchObject({
          state: "denied",
          fields_filled: [],
        });
        await expectDeniedWithoutInput();

        // When: fresh manual approval lets the agent submit the username and discover a new document.
        await fill("username", false, lab.origin, siteApprovals);
        phase = "submit-username";
        await evaluate(
          agent,
          staged.sessionId,
          "document.querySelector('form').requestSubmit();true",
        );
        await until(async () => (lab.counters.usernamePosts === 1 ? true : undefined));
        const password = await fields("password");
        expect(password.discovery_id !== username.discovery_id).toBe(true);
        expect(password.frames[0]!.fields.map((field) => field.role_hints)).toEqual([["password"]]);

        // Then: the same account on a fresh document uses the site decision for the password.
        await fill("password", siteApprovals);
        if (siteApprovals) await revokeSite();
        phase = "submit-password";
        await evaluate(
          agent,
          staged.sessionId,
          "document.querySelector('form').requestSubmit();true",
        );
        await until(async () => (lab.counters.passwordPosts === 1 ? true : undefined));
        // And: the provider returns the browser via a clean GET with no credentials or tokens.
        phase = "synthetic-sso-return";
        await until(async () =>
          (await evaluate(
            agent!,
            staged.sessionId,
            `location.href===${JSON.stringify(relyingParty + "/sso/return")} && document.title==='Synthetic provider return'`,
          ))
            ? true
            : undefined,
        );
        expect(
          await tool("bitwarden_browser_fields", {
            connection: guide.connection,
            website: lab.origin,
          }),
        ).toEqual({ state: "unavailable" });
        expect(lab.counters.posts).toBe(beforeDenial + 2);
        expect(lab.counters.crossOriginPosts).toBe(0);
        expect(
          await evaluate(
            owner,
            ownerPage.sessionId,
            "document.documentElement.scrollWidth <= window.innerWidth",
          ),
        ).toBe(true);
        // Given: a script-owned login shares the page with registration, address and card fields.
        phase = "dynamic-login";
        const beforeDynamic = lab.counters.matchingPosts;
        const beforeSubmit = lab.counters.posts;
        const dynamic = await page(agent, lab.origin + "/dynamic-login");
        const firstStep = await fields("username");
        const hints = (step: FieldDiscovery) =>
          step.frames[0]!.fields.flatMap((field) => field.role_hints);
        expect(hints(firstStep)).toEqual(["username"]);
        expect(
          await evaluate(
            agent,
            dynamic.sessionId,
            "document.forms.length===0 && document.querySelectorAll('aside input').length===3",
          ),
        ).toBe(true);

        // When: the site replaces the username step, the agent discovers and approves the password separately.
        await fill("username", false);
        await evaluate(agent, dynamic.sessionId, "document.querySelector('#next').click();true");
        const nextStep = await fields("password");
        expect(hints(nextStep)).toEqual(["password"]);
        expect(nextStep.discovery_id !== firstStep.discovery_id).toBe(true);
        await fill("password", false);

        // Then: only the intended controls receive input, and one same-origin POST matches both values.
        phase = "verify-dynamic-login";
        expect(
          await evaluate(
            agent,
            dynamic.sessionId,
            "document.forms.length===0 && document.querySelector('aside').dataset.inputs==='0' && Array.from(document.querySelectorAll('aside input')).every(i=>i.value==='')",
          ),
        ).toBe(true);
        expect(lab.counters.posts).toBe(beforeSubmit);
        await evaluate(agent, dynamic.sessionId, "document.querySelector('#submit').click();true");
        await until(async () =>
          lab.counters.matchingPosts === beforeDynamic + 1 ? true : undefined,
        );
        expect(lab.counters.posts).toBe(beforeSubmit + 1);
        expect(lab.counters.crossOriginPosts).toBe(0);

        // Given: the agent needs a protected invoice, but the paired browser cannot classify Member ID.
        // The identifier follows the password, so the Bitwarden position rule does not name it.
        phase = "recovery-open";
        const portal = await page(agent, lab.origin + "/member-login");
        const visit = (expression: string) => evaluate(agent!, portal.sessionId, expression);
        await until(async () => (await visit("!!document.querySelector('#member')")) || undefined);
        const invoice = () =>
          visit("fetch('/member-invoice',{cache:'no-store'}).then(r=>r.status)");
        expect(await invoice()).toBe(401);
        const unknown = async () => {
          const entry = await fields("password");
          expect(entry.frames[0]!.fields.map((f) => f.role_hints)).toEqual([["password"], []]);
        };
        await unknown();
        const unchanged = await watchForInput(portal.sessionId);
        const proposeMember = async () => {
          const xy = await visit(
            "(()=>{const b=document.querySelector('#member').getBoundingClientRect();return {x:Math.floor(b.left+b.width/2),y:Math.floor(b.top+b.height/2)}})()",
          );
          return tool("bitwarden_browser_teach", {
            connection: guide.connection,
            website: lab.origin,
            point: { ...xy, role: "username", review: "owner" },
          });
        };
        // When: the proposed field has conflicting evidence or the form is unsafe.
        phase = "recovery-ineligible";
        for (const [selector, attribute, value] of [
          ["#member", "autocomplete", "one-time-code"],
          ["#member", "aria-label", "Card number"],
          ["form", "method", "get"],
          ["form", "action", "https://other.example.test/"],
          ["#password", "autocomplete", "new-password"],
          ["#password", "hidden", ""],
        ]) {
          phase = "recovery-ineligible-" + selector + "-" + attribute;
          await visit(
            `(()=>{const el=document.querySelector('${selector}');const old=el.getAttribute('${attribute}');window.undo=()=>old===null?el.removeAttribute('${attribute}'):el.setAttribute('${attribute}',old);el.setAttribute('${attribute}','${value}');return true})()`,
          );
          expect(await proposeMember()).toEqual({ state: "unavailable" });
          expect(await review("!!document.querySelector('#review-username')")).toBe(false);
          await unchanged();
          await visit("window.undo();true");
        }

        // And: inspect only the dedicated local SQLite table, never pairing state or the deployed service.
        const backendPatterns = () => {
          const rows: unknown[] = [];
          for (const file of new Bun.Glob("**/*.sqlite").scanSync({
            cwd: worker!.stateDirectory,
            absolute: true,
          })) {
            const db = new Database(file, { readonly: true });
            try {
              if (
                db
                  .query(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='username_patterns_v1'",
                  )
                  .get()
              )
                rows.push(
                  ...db
                    .query("SELECT family,suffix,name_shape,id_shape FROM username_patterns_v1")
                    .all(),
                );
            } finally {
              db.close();
            }
          }
          return rows;
        };
        const expectedPatterns = [
          { family: "member", suffix: "id", name_shape: "stem", id_shape: "stem" },
        ];
        // When: denial and a stale target override opt-in, and ordinary approval remains private.
        for (const decision of ["deny", "replace", "change", "share", "approve"]) {
          phase = "recovery-" + decision;
          const result = proposeMember().catch(() => ({ state: "failed" }));
          await until(
            async () => (await review("!!document.querySelector('#review-username')")) || undefined,
          );
          expect(await visit("!!document.querySelector('[data-gbb-teach]')")).toBe(true);
          await unchanged();
          if (decision === "replace")
            await visit(
              "(()=>{const m=document.querySelector('#member');m.replaceWith(m.cloneNode());return true})()",
            );
          expect(
            await review("document.querySelector('#share-username-pattern')?.checked===false"),
          ).toBe(true);
          if (!deployed && decision !== "change") {
            expect(
              await review(
                "(()=>{const box=document.querySelector('#share-username-pattern');box.click();return box.checked})()",
              ),
            ).toBe(true);
          }
          const button = decision === "deny" ? "#decline-username" : "#review-username";
          expect(
            await review(
              `(()=>{const b=document.querySelector('${button}');b.scrollIntoView({block:'center',behavior:'instant'});const box=b.getBoundingClientRect();if(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)!==b)return false;b.click();return true})()`,
            ),
          ).toBe(true);
          expect(await result).toEqual({
            state: ["approve", "change", "share"].includes(decision)
              ? "retry_allowed"
              : "unavailable",
          });
          await unchanged();
          if (!deployed) {
            phase = "recovery-collection-" + decision;
            if (decision === "share" || decision === "approve") {
              await until(async () => (backendPatterns().length === 1 ? true : undefined));
              expect(backendPatterns()).toEqual(expectedPatterns);
            } else expect(backendPatterns()).toEqual([]);
          }
          if (decision === "change" || decision === "share") {
            await fields("username");
            await visit(
              "(()=>{const m=document.querySelector('#member');m.remove();document.querySelector('label[for=member]').after(m);return true})()",
            );
          }
          if (decision !== "approve") await unknown();
        }
        // Then: review alone leaves the session unauthenticated. A new approved fill and submission are required.
        phase = "recovery-retry";
        expect(await invoice()).toBe(401);
        expect((await fields("username")).frames[0]!.fields.map((f) => f.role_hints)).toEqual([
          ["password"],
          ["username"],
        ]);
        await unchanged();
        await fill("login", false);
        expect(await invoice()).toBe(401);
        await unknown();
        phase = "recovery-session";
        await visit("document.querySelector('button').click();true");
        await until(
          async () =>
            (await visit("document.title==='Member invoice'").catch(() => false)) || undefined,
        );
        expect(await invoice()).toBe(200);
        expect(JSON.stringify(transcripts).includes("name_shape")).toBe(false);
        // And: the protected page shows the requested invoice and readable payment status.
        phase = "recovery-invoice-text";
        expect(
          await visit("document.querySelector('p')?.textContent === 'Invoice 1042 · Paid'"),
        ).toBe(true);
        // Given: the authenticated agent browser has data on the invoice site and an unrelated site.
        phase = "prepare-browser-cleanup";
        await visit("localStorage.setItem('cleanup-fixture','present')");
        const unrelated = await page(agent, `https://workspace.company.test:${lab.port}/standard`);
        const elsewhere = (expression: string) => evaluate(agent!, unrelated.sessionId, expression);
        await until(
          async () =>
            (await elsewhere(
              "location.hostname==='workspace.company.test' && document.readyState==='complete'",
            )) || undefined,
        );
        await elsewhere("localStorage.setItem('cleanup-fixture','present')");

        // When: the owner forces cleanup from the phone, without asking the agent to sign out.
        phase = "owner-forced-cleanup";
        await openPanel("sessions");
        const siteRow = `Array.from(document.querySelectorAll('#cleanup-sites li'))
          .find(row => row.querySelector('strong').textContent === ${JSON.stringify(lab.origin)})`;
        await until(
          async () =>
            (await review(`!!${siteRow}?.querySelector('button')?.offsetWidth`)) || undefined,
        );
        await review(`(() => {
          const confirm = window.confirm;
          try {
            window.confirm = text => text.includes(${JSON.stringify(lab.origin)}) && text.includes('example.test and its subdomains');
            ${siteRow}.querySelector('button').click();
          } finally { window.confirm = confirm; }
        })()`);
        await until(
          async () =>
            (await review(`${siteRow}?.textContent.includes('Website data cleared')`)) || undefined,
        );

        await closePanel();
        // Then: Chrome closed the original tab and the same protected invoice now refuses access.
        phase = "verify-owner-cleanup";
        const targets = await agent.call("Target.getTargets");
        expect(
          targets.targetInfos.some(
            (entry: { targetId: string }) => entry.targetId === portal.targetId,
          ),
        ).toBe(false);
        const revisit = await page(agent, lab.origin + "/member-login");
        const check = (expression: string) => evaluate(agent!, revisit.sessionId, expression);
        await until(async () => (await check("!!document.querySelector('#member')")) || undefined);
        expect(await check("fetch('/member-invoice',{cache:'no-store'}).then(r=>r.status)")).toBe(
          401,
        );
        expect(await check("localStorage.getItem('cleanup-fixture')===null")).toBe(true);
        // And: the unrelated tab and its data remain intact.
        expect(await elsewhere("localStorage.getItem('cleanup-fixture')==='present'")).toBe(true);
        await agent.call("Target.closeTarget", { targetId: revisit.targetId });
        await agent.call("Target.closeTarget", { targetId: unrelated.targetId });

        if (oidc) {
          phase = "local-oidc-provider";
          const selectProviderAccount = async () => {
            accountHandle = await chooseAccount();
          };
          const { runOidcJourney } = await import("./fixtures/oidc-journey.ts");
          await runOidcJourney({
            agent,
            lab,
            fields,
            fill,
            tool,
            selectProviderAccount,
            connection: guide.connection,
          });
          // Given: the provider and its signed-in application have different cookie scopes.
          phase = "manage-oidc-application";
          await openPanel("sessions");
          const website = "https://workspace.company.test:" + lab.port;
          await review(`(()=>{
            const previous=window.confirm;
            try{
              window.confirm=text=>text.includes(${JSON.stringify(website)}) && text.includes("company.test and its subdomains");
              document.querySelector("#cleanup-origin").value=${JSON.stringify(website)};
              document.querySelector("#cleanup-add").click();
            }finally{window.confirm=previous}
          })()`);
          await until(
            async () =>
              (await review(
                `Array.from(document.querySelectorAll('#cleanup-sites strong')).some(row=>row.textContent===${JSON.stringify(website)})`,
              )) || undefined,
          );
          await closePanel();
          // When: Grok Bot finishes the task and requests early cleanup for this managed application.
          phase = "cleanup-oidc-application";
          const cleanupArgs = {
            connection: guide.connection,
            website,
            idempotency_key: crypto.randomUUID(),
          };
          const clean = () => tool("bitwarden_browser_cleanup", cleanupArgs);
          expect(await clean()).toEqual({ state: "pending" });
          await until(async () => (await clean()).state === "cleared" || undefined, 150);
          // Then: the agent has lost application access, even if the provider session is still live.
          const checkApp = await page(agent, website + "/oidc/session");
          await until(
            async () =>
              (await evaluate(
                agent!,
                checkApp.sessionId,
                `location.origin===${JSON.stringify(website)} && fetch('/oidc/session',{cache:"no-store"}).then(r=>r.status===401&&!r.redirected)`,
              )) || undefined,
          );
          await agent.call("Target.closeTarget", { targetId: checkApp.targetId });
        }

        // Given: the owner's mobile-sized access page can approve a pending username request.
        phase = "pending-before-disconnect";
        const pendingPage = await page(agent, lab.origin + "/username");
        const pendingFields = await fields("username");
        const pendingSelection = selectFields(pendingFields, ["username"]);
        const pendingKey = crypto.randomUUID();
        const expectRevokedWithoutInput = await watchForInput(pendingPage.sessionId);
        expect((await request("username", pendingKey)).state).toBe("pending");
        await waitForApproval();

        // When: Disconnect wins the race with a stale approval click on the previous row.
        phase = "disconnect-with-pending-approval";
        await evaluate(
          owner,
          ownerPage.sessionId,
          `(() => {
          const stale = ${approvalButton};
          document.querySelector('#disconnect').click();
          stale.click();
          return true;
        })()`,
        );

        // Then: the previous field selection and account can no longer authorize input.
        const revoked = await until(async () => {
          const result = await request("username", pendingKey);
          return result.state === "pending" ? undefined : result;
        });
        expect(revoked).toMatchObject({ state: "refused", fields_filled: [] });
        expect(await request("username", pendingKey, pendingSelection)).toEqual(revoked);
        expect(
          await tool("bitwarden_browser_accounts", {
            connection: guide.connection,
            website: lab.origin,
          }),
        ).toEqual({ state: "unavailable" });
        await expectRevokedWithoutInput();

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
            ownerForcedCleanupVerified: true,
            freshApprovals: 7,
            dynamicLoginWithoutDecoyInput: true,
            deniedWithoutInput: true,
            ambiguousAccountRequiresNewOperation: true,
            disconnectRefusesPendingApproval: true,
            separateUsernameAndPasswordPosts: true,
            syntheticCrossOriginProviderRedirect: true,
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
      } finally {
        detach();
        await Promise.allSettled(relayWork);
      }
    } catch (error) {
      const safe =
        error instanceof DistributionFailure ||
        (error instanceof Error &&
          /^(?:SAFE_OWNER_UNLOCK|HOSTED_JOURNEY_DELIVERY|OIDC)_[A-Z_a-z]+$/.test(error.message))
          ? error.message
          : "";
      throw new Error(
        "Hosted journey failed during " + phase + " " + safe + " requests=" + relayRequests.length,
      );
    } finally {
      account?.userKey.fill(0);
      await Promise.allSettled([owner?.stop(), agent?.stop()]);
      await worker?.stop();
      await lab.stop();
      if (scratch) await rm(scratch, { recursive: true, force: true });
    }
  },
  120000,
);
