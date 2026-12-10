import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { assemblePublicPackages } from "../../../scripts/public-packages.ts";
import { startLocalWrangler } from "../../../scripts/test/wrangler-harness.ts";
import { launchChromium } from "../../browser-receiver/test/chromium.ts";
import {
  bearerFor,
  createLoginItem,
  profileId,
  registerAccount,
} from "../../mcp-plugin/test/fixtures/vault-account.ts";
import { ownerProcess } from "./pty.ts";

const enabled = process.env.GBB_DOCKER_VAULT_JOURNEY === "1" && !!process.env.E2E_VAULTWARDEN_URL;
type Browser = Awaited<ReturnType<typeof launchChromium>>;
async function until<T>(read: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result !== undefined) return result;
    await Bun.sleep(25);
  }
  throw new Error("CLI_JOURNEY_DEADLINE");
}
async function evaluate(browser: Browser, sessionId: string, expression: string) {
  const result = await browser.call(
    "Runtime.evaluate",
    { expression, awaitPromise: true, returnByValue: true },
    sessionId,
  );
  if (result.exceptionDetails) throw new Error("CLI_JOURNEY_BROWSER_REFUSED");
  return result.result.value;
}

test.skipIf(!enabled)(
  "packed decision-only CLI hands off from the real page, resumes and yields authority safely",
  async () => {
    // Given: the actual packed executable, owner page, PTY, Worker/DO and disposable real vault.
    const scratch = await mkdtemp(join(tmpdir(), "gbb-cli-journey-"));
    const evidence = resolve(".output/cli-journey");
    let phase = "setup",
      browser: Browser | undefined;
    let worker: Awaited<ReturnType<typeof startLocalWrangler>> | undefined;
    let account: Awaited<ReturnType<typeof registerAccount>> | undefined;
    let detach: (() => void) | undefined;
    let cli: ReturnType<typeof ownerProcess> | undefined;
    const processes: ReturnType<typeof ownerProcess>[] = [],
      transcripts: unknown[] = [],
      canaries: string[] = [];
    const relayWork = new Set<Promise<void>>();
    let relayFailed = false;
    try {
      const config = join(scratch, "wrangler.toml");
      await writeFile(
        config,
        `name = "gbb-cli-test"\nmain = ${JSON.stringify(resolve("packages/mcp-plugin/src/worker.ts"))}\ncompatibility_date = "2026-12-01"\ncompatibility_flags = ["nodejs_compat"]\n[vars]\nAPP_ENV = "ci"\nLOCAL_CLI_SOURCE_ENABLED = "true"\n[[durable_objects.bindings]]\nname = "PAIRING_SESSIONS"\nclass_name = "PairingSessionDurableObject"\n[[migrations]]\ntag = "v1"\nnew_sqlite_classes = ["PairingSessionDurableObject"]\n`,
      );
      worker = await startLocalWrangler(config);
      const base = process.env.E2E_VAULTWARDEN_URL!;
      account = await registerAccount(base + "/identity", {
        kdf: 0,
        iterations: 600000,
        memoryMiB: null,
        parallelism: null,
      });
      const bearer = await bearerFor(base, account);
      const sample = { username: crypto.randomUUID(), password: crypto.randomUUID() };
      await createLoginItem(
        base + "/api",
        bearer,
        account.userKey,
        await profileId(base + "/api", bearer),
        { name: "Private CLI vault item", ...sample, uri: "https://example.com", totp: "" },
      );
      const synced = (await (
        await fetch(base + "/api/sync", { headers: { authorization: "Bearer " + bearer } })
      ).json()) as any;
      canaries.push(
        account.password,
        bearer,
        sample.username,
        sample.password,
        ...(synced.ciphers ?? synced.Ciphers ?? []).map((item: any) => item.id ?? item.Id),
      );
      const packageVersion = (await Bun.file(resolve("package.json")).json()).version as string;
      const packed = await assemblePublicPackages({
        version: packageVersion,
        stageRoot: join(scratch, "packed"),
      });
      const artifact = packed.find((entry) => entry.kind === "cli")!;
      const consumer = join(scratch, "consumer");
      await mkdir(consumer);
      const extracted = Bun.spawn(["tar", "-xzf", artifact.tarball, "-C", consumer], {
        stdout: "ignore",
        stderr: "ignore",
      });
      if (await extracted.exited) throw new Error("CLI_PACKAGE_REFUSED");
      const binary = join(consumer, "package/bin/grokbot-bitwarden.js");
      const preload = join(scratch, "network.ts"),
        offline = join(scratch, "offline");
      // Only fixed network destinations are adapted. No production test flag, unlock bypass or synthetic authority exists.
      await writeFile(
        preload,
        `
import {existsSync,writeFileSync} from "node:fs";
const tracePath=${JSON.stringify(join(scratch, "transport.json"))};
const trace=[];const record=(entry)=>{trace.push(entry);writeFileSync(tracePath,JSON.stringify(trace.slice(-40)))};
const upstream=globalThis.fetch, Socket=globalThis.WebSocket;
const worker=${JSON.stringify(worker.url)}, vault=${JSON.stringify(base)}, offline=${JSON.stringify(offline)};
globalThis.fetch=(input,init)=>{
 const url=new URL(String(input));
 if(url.origin==='https://gbb.salir.one')return upstream(worker+url.pathname+url.search,init);
 if(['https://identity.bitwarden.com','https://identity.bitwarden.eu','https://api.bitwarden.com','https://api.bitwarden.eu'].includes(url.origin))return upstream(vault+(url.hostname.startsWith('identity.')?'/identity':'/api')+url.pathname,init);
 throw new Error('CLI_FIXTURE_NETWORK_REFUSED');
};
globalThis.WebSocket=class extends Socket {
 constructor(input,options){
  const url=new URL(String(input));if(url.origin!=='wss://gbb.salir.one')throw new Error('CLI_FIXTURE_SOCKET_REFUSED');
  const headers=new Headers(options.headers);headers.set('origin',worker);
  record({event:'open-attempt',offline:existsSync(offline),unlocked:headers.get('x-cli-unlocked')==='true'});
  super(worker.replace('http:','ws:')+(existsSync(offline)?'/unavailable':url.pathname),{headers});
  this.addEventListener('open',()=>record({event:'open'}));this.addEventListener('error',()=>record({event:'error'}));this.addEventListener('close',()=>record({event:'close'}));this.addEventListener('message',e=>{try{const m=JSON.parse(e.data);if(m.type==='state')record({event:'state',state:m.state,generation:m.sourceGeneration,needs_unlock:m.cliUnlockRequired})}catch{}});
  const timer=setInterval(()=>{if(existsSync(offline))this.close()},20);timer.unref();this.addEventListener('close',()=>clearInterval(timer),{once:true});
 }
};
`,
      );
      let rpc = 0;
      const tool = async (name: string, args: object, allowError = false) => {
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
        if (body.error || (!allowError && body.result?.isError))
          throw new Error("CLI_TOOL_REFUSED");
        return body.result.structuredContent;
      };
      const guide = await tool("bitwarden_pairing_guide", {});
      const extension = join(scratch, "owner-extension");
      await mkdir(extension);
      await writeFile(
        join(extension, "manifest.json"),
        JSON.stringify({ manifest_version: 3, name: "Owner test browser", version: "0.1.0" }),
      );
      browser = await launchChromium(extension, join(scratch, "owner-profile"));
      await browser.call("Browser.getVersion", {}, undefined, 15000);
      const claimed = await fetch(guide.pageUrl, { redirect: "manual" });
      const cookie = claimed.headers.get("set-cookie")!.split(";")[0]!,
        split = cookie.indexOf("=");
      await browser.call("Storage.setCookies", {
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
      const pageUrl = claimed.headers.get("location")!;
      const openOwner = async () => {
        const { targetId } = await browser!.call("Target.createTarget", { url: pageUrl });
        const { sessionId } = await browser!.call("Target.attachToTarget", {
          targetId,
          flatten: true,
        });
        await browser!.call("Fetch.enable", { patterns: [{ urlPattern: "*/vault/*" }] }, sessionId);
        detach?.();
        detach = browser!.onEvent!((event) => {
          if (event.method !== "Fetch.requestPaused" || event.sessionId !== sessionId) return;
          const job = (async () => {
            const params = event.params!,
              url = new URL(params.request.url);
            if (!/^\/vault\/(identity|api)\//.test(url.pathname))
              throw new Error("CLI_OWNER_RELAY_REFUSED");
            const headers = new Headers(params.request.headers);
            for (const key of ["host", "origin", "x-vault-region", "content-length"])
              headers.delete(key);
            const response = await fetch(base + url.pathname.slice("/vault".length) + url.search, {
              method: params.request.method,
              headers,
              body: ["GET", "HEAD"].includes(params.request.method)
                ? null
                : params.request.postData,
            });
            await browser!.call(
              "Fetch.fulfillRequest",
              {
                requestId: params.requestId,
                responseCode: response.status,
                responseHeaders: [{ name: "content-type", value: "application/json" }],
                body: Buffer.from(await response.arrayBuffer()).toString("base64"),
              },
              sessionId,
            );
          })().catch(() => {
            relayFailed = true;
          });
          relayWork.add(job);
          void job.finally(() => relayWork.delete(job));
        });
        await until(async () =>
          (await evaluate(browser!, sessionId, "globalThis.__gbbPairingPage?.canConnect()"))
            ? true
            : undefined,
        );
        return { targetId, sessionId };
      };
      const unlockOwner = async (sessionId: string) => {
        await evaluate(
          browser!,
          sessionId,
          `document.querySelector('#unlock-email').value=${JSON.stringify(account!.email)};document.querySelector('#unlock-password').value=${JSON.stringify(account!.password)};document.querySelector('#unlock-form').requestSubmit();true`,
        );
        await until(async () =>
          (await evaluate(browser!, sessionId, "!document.querySelector('#disconnect').hidden"))
            ? true
            : undefined,
        );
      };
      phase = "owner-unlock";
      let owner = await openOwner();
      await unlockOwner(owner.sessionId);
      const code = await until(async () => {
        const value = String(
          await evaluate(
            browser!,
            owner.sessionId,
            "document.querySelector('#challenge-code').textContent",
          ),
        ).replace(/\D/g, "");
        return /^\d{6}$/.test(value) ? value : undefined;
      });
      expect(
        (await tool("bitwarden_pairing_confirm", { connection: guide.connection, code })).status,
      ).toBe("bound");
      const status = () => tool("bitwarden_pairing_status", { connection: guide.connection });
      const request = () =>
        tool(
          "bitwarden_request_login",
          {
            connection: guide.connection,
            website: "https://example.com",
            reason: "Local decision journey",
          },
          true,
        );
      const result = (id: string) =>
        tool("bitwarden_request_result", { connection: guide.connection, request: id });
      const startCli = async () => {
        await until(async () =>
          (await evaluate(
            browser!,
            owner.sessionId,
            "!document.querySelector('#use-local-cli').hidden && !document.querySelector('#use-local-cli').disabled",
          ))
            ? true
            : undefined,
        );
        await evaluate(
          browser!,
          owner.sessionId,
          "document.querySelector('#use-local-cli').click();true",
        );
        const handoff = await until(async () => {
          const value = await evaluate(
            browser!,
            owner.sessionId,
            "document.querySelector('#cli-handoff-code').textContent",
          );
          return /^h\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/.test(value)
            ? (value as string)
            : undefined;
        });
        canaries.push(handoff);
        cli = ownerProcess(["--preload", preload, binary, "connect"]);
        processes.push(cli);
        for (const [prompt, input] of [
          ["CLI handoff code", handoff],
          ["Region (us/eu)", "us"],
          ["Bitwarden account email", account!.email],
          ["Master password", account!.password],
        ]) {
          await cli.until(() => cli!.logs.tty.includes(prompt!));
          cli.input(input!);
        }
        await cli.until(() => cli!.logs.tty.includes("gbb>"));
        await until(async () => ((await status()).state === "active" ? true : undefined));
      };
      const command = async (text: string) => {
        const at = cli!.logs.tty.length;
        cli!.input(text);
        await cli!.until(() => cli!.logs.tty.slice(at).includes("gbb>"));
        return cli!.logs.tty.slice(at);
      };
      const consent = async (text: string, answer: string) => {
        const at = cli!.logs.tty.length;
        cli!.input(text);
        await cli!.until(() => cli!.logs.tty.slice(at).includes("Type " + answer));
        cli!.input(answer);
        await cli!.until(() => cli!.logs.tty.slice(at).includes("gbb>"));
      };
      phase = "page-handoff";
      await startCli();
      expect(
        await evaluate(
          browser,
          owner.sessionId,
          "document.querySelector('#approval-mode-controls').disabled",
        ),
      ).toBe(true);
      await browser.call("Target.closeTarget", { targetId: owner.targetId });
      phase = "approve-deny";
      const first = (await request()).request;
      expect(first.state).toBe("pending");
      expect((await command("requests")).includes("https://example.com")).toBe(true);
      await consent("approve 1", "approve");
      await until(async () =>
        (await result(first.id)).request.state === "approved" ? true : undefined,
      );
      const denied = (await request()).request;
      await command("requests");
      await consent("deny 1", "deny");
      expect((await result(denied.id)).request.state).toBe("denied");
      // When: the owner permits a bounded allowance, closes the page and briefly loses the CLI network.
      const stale = (await request()).request;
      await consent("mode 10_minutes", "allow");
      expect((await request()).request.state).toBe("auto_approved");
      phase = "network-loss";
      await writeFile(offline, "offline");
      await until(async () => ((await status()).state === "suspended" ? true : undefined));
      expect((await request()).error.code).toBe("SESSION_NOT_ACTIVE");
      await Bun.sleep(6100);
      await rm(offline);
      phase = "resume";
      await until(async () => ((await status()).state === "active" ? true : undefined));
      expect((await result(stale.id)).request.state).toBe("expired");
      expect((await command("status")).includes("vault unlocked")).toBe(true);
      expect((await request()).request.state).toBe("auto_approved");
      phase = "lock";
      await command("lock");
      expect((await command("status")).includes("vault locked")).toBe(true);
      expect((await request()).error.code).toBe("SESSION_NOT_ACTIVE");
      phase = "return-to-page";
      owner = await openOwner();
      await unlockOwner(owner.sessionId);
      await until(async () =>
        (await evaluate(
          browser!,
          owner.sessionId,
          "!document.querySelector('#use-this-page').disabled",
        ))
          ? true
          : undefined,
      );
      await evaluate(
        browser,
        owner.sessionId,
        "document.querySelector('#use-this-page').click();true",
      );
      // Then: page authority explicitly replaces the CLI without rebinding or carrying its allowance.
      expect(await cli!.outcome()).toEqual({ exit: 0, restored: true });
      await until(async () => ((await status()).state === "active" ? true : undefined));
      expect((await request()).request.state).toBe("pending");
      phase = "disconnect";
      await startCli();
      cli!.input("disconnect");
      expect(await cli!.outcome()).toEqual({ exit: 0, restored: true });
      await until(async () => ((await status()).state === "revoked" ? true : undefined));
      phase = "canaries";
      expect(relayFailed).toBe(false);
      const ordinary =
        JSON.stringify(transcripts) +
        processes.map((process) => JSON.stringify(process.logs)).join("");
      expect(canaries.filter(Boolean).every((value) => !ordinary.includes(value))).toBe(true);
      expect(processes.every((process) => process.logs.stdout.length === 0)).toBe(true);
      await mkdir(evidence, { recursive: true });
      await writeFile(
        join(evidence, "composed-result.json"),
        JSON.stringify(
          {
            ok: true,
            source: "packed-decision-only-cli",
            owner: "actual-page-and-private-pty",
            network: "fixed local fixture routing",
            page_handoff: true,
            manual_approve_and_deny: true,
            bounded_allowance: true,
            short_reconnect: true,
            old_requests_withdrawn: true,
            lock_fenced: true,
            explicit_page_return: true,
            disconnect: true,
            credential_canaries_absent: true,
            terminal_restored: true,
          },
          null,
          2,
        ) + "\n",
      );
    } catch {
      await mkdir(evidence, { recursive: true });
      await writeFile(
        join(evidence, `decision-failure-${Date.now()}.json`),
        JSON.stringify({
          ok: false,
          phase,
          relay_failed: relayFailed,
          private_diagnostics_retained: false,
          transport: await Bun.file(join(scratch, "transport.json"))
            .json()
            .catch(() => []),
          cli_outcome: cli?.status() ?? null,
          cli_replaced: cli?.logs.tty.includes("replaced") ?? false,
          cli_lease_ended: cli?.logs.tty.includes("Source lease ended") ?? false,
          cli_generic_error: cli?.logs.stderr.includes("unable to continue") ?? false,
        }) + "\n",
      );
      throw new Error("CLI_DECISION_JOURNEY_FAILED_" + phase);
    } finally {
      detach?.();
      await Promise.allSettled([
        ...processes.map((process) => process.stop()),
        browser?.stop(),
        worker?.stop(),
        ...relayWork,
      ]);
      account?.userKey.fill(0);
      await rm(scratch, { recursive: true, force: true });
    }
  },
  150000,
);
