import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { buildHostedReceiver } from "../build-hosted.ts";
import { launchChromium } from "./chromium.ts";

async function until<T>(check: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value !== undefined) return value;
    await Bun.sleep(40);
  }
  throw Error("Organization sign-in step did not appear");
}

for (const [portal, domain] of [
  ["login.okta.test", "okta.test"],
  ["app.onelogin.test", "onelogin.test"],
] as const) {
  test(
    "opening an organization from " +
      portal +
      " leaves the company box untouched and exposes login roles only on the new page",
    async () => {
      // Given: disposable local HTTPS pages for a company prompt and the organization's sign-in form.
      const dir = await mkdtemp(join(tmpdir(), "gbb-org-"));
      const host = "my-team." + domain;
      let opened = 0,
        unexpected = 0;
      const lab = await startHttpsLoginLab({
        providerPage(request) {
          const url = new URL(request.url);
          if (request.method !== "GET" || url.search || ![portal, host].includes(url.hostname))
            unexpected++;
          if (url.hostname === host) opened++;
          const prompt =
            domain === "okta.test" ? "Organization URL" : "Enter your company’s OneLogin Domain";
          const page =
            url.hostname === portal
              ? '<form method="post"><label>' +
                prompt +
                '<input autocomplete="off" type="text" name="company"></label><button>Continue</button></form>'
              : '<form method="post"><label>Email<input type="email" autocomplete="username"></label><label>Password<input type="password" autocomplete="current-password"></label><button>Sign in</button></form>';
          return new Response(
            '<!doctype html><link rel="icon" href="data:,">' +
              page +
              '<script>window.effects=0;for(const e of ["input","change","submit"])document.addEventListener(e,()=>window.effects++);</script>',
            { headers: { "Content-Type": "text/html" } },
          );
        },
      });
      let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
      try {
        const extension = await buildHostedReceiver(join(dir, "extension"), {
          sourceSha: "a".repeat(40),
        });
        const port = new URL(lab.origin).port;
        // Only the disposable build uses .test DNS and the lab port. The production destination
        // must already have the exact expected hostname and path before the port is added.
        const path = join(extension, "popup.js");
        const script = (await readFile(path, "utf8"))
          .replaceAll(
            "https://" + portal.replace(".test", ".com"),
            "https://" + portal + ":" + port,
          )
          .replaceAll(domain.replace(".test", ".com"), domain);
        await writeFile(
          path,
          `const openLocal=chrome.tabs.create.bind(chrome.tabs);
 chrome.tabs.create=options=>{
 if(options.url!=="https://${host}/login") throw Error("LOCAL_ONLY");
 return openLocal({...options,url:"https://${host}:${port}/login"});
 };\n` + script,
        );
        const chrome = (browser = await launchChromium(extension, join(dir, "profile"), undefined, {
          hosts: [portal, host],
          spki: lab.spki,
        }));
        const attach = async (targetId: string) =>
          (await chrome.call("Target.attachToTarget", { targetId, flatten: true })).sessionId;
        const evaluate = async (session: string, expression: string) => {
          const r = await chrome.call(
            "Runtime.evaluate",
            { expression, awaitPromise: true, returnByValue: true },
            session,
          );
          if (r.exceptionDetails) throw Error("Organization browser action failed");
          return r.result.value;
        };
        const targets = async () =>
          (await chrome.call("Target.getTargets")).targetInfos as {
            targetId: string;
            url: string;
            type: string;
          }[];
        const { targetId } = await chrome.call("Target.createTarget", {
          url: "https://" + portal + ":" + port + "/login",
        });
        await chrome.call("Target.activateTarget", { targetId });
        const tab = await attach(targetId);
        await until(
          async () =>
            (await evaluate(
              tab,
              "document.readyState==='complete'&&!!document.querySelector('input')",
            )) || undefined,
        );
        const worker = await until(async () => {
          for (const t of await targets()) {
            if (t.type !== "service_worker" || !t.url.endsWith("/background.js")) continue;
            const session = await attach(t.targetId);
            if (
              (await evaluate(session, "globalThis.chrome?.runtime?.getManifest?.()?.name")) ===
              "Grok Bot Bitwarden Receiver"
            )
              return { session, url: t.url };
          }
        });
        const service = worker.session;
        const roles = () =>
          until(
            async () =>
              await evaluate(
                service,
                `(async()=>{
 const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
 const result=await chrome.tabs.sendMessage(tab.id,{channel:"gbb-trusted-fields-v1",kind:"discover"},{frameId:0}).catch(()=>null);
 return result?.ok?result.discovery.frames[0].fields.flatMap(f=>f.role_hints):undefined;
 })()`,
              ),
          );
        expect(await roles()).toEqual([]);
        const openPopup = async () => {
          await evaluate(service, "chrome.action.openPopup().then(()=>true)");
          const popup = await attach(
            (
              await until(async () =>
                (await targets()).find((t) => t.url === new URL("popup.html", worker.url).href),
              )
            ).targetId,
          );
          await until(
            async () =>
              (await evaluate(
                popup,
                "!!document.getElementById('installed-build')?.textContent",
              )) || undefined,
          );
          return popup;
        };
        const popup = await openPopup();
        await until(
          async () =>
            (await evaluate(popup, "!!document.querySelector('#organization:not([hidden])')")) ||
            undefined,
        );
        const click = async (popupSession = popup, button = "organization-open") => {
          const point = await evaluate(
            popupSession,
            `(()=>{const b=document.getElementById("${button}");b.scrollIntoView({block:"center"});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
          );
          for (const type of ["mousePressed", "mouseReleased"])
            await chrome.call(
              "Input.dispatchMouseEvent",
              { type, ...point, button: "left", clickCount: 1 },
              popupSession,
            );
        };
        const set = (url: string) =>
          evaluate(
            popup,
            `(()=>{
 const entry=document.getElementById("organization-url");
 entry.value=${JSON.stringify(url)};
 entry.dispatchEvent(new Event("input"));
 })()`,
          );
        // When: a synthetic click or a lookalike URL tries to open a new tab.
        await set(host + "/login");
        await evaluate(popup, "document.getElementById('organization-open').click()");
        await set(host + ".invalid");
        await click();

        // Then: the popup rejects it without navigating or sending input.
        await until(
          async () =>
            (await evaluate(
              popup,
              "!!document.getElementById('organization-status').textContent",
            )) || undefined,
        );
        expect(opened).toBe(0);
        // And: a real gesture opens the intended login where fresh discovery sees both roles.
        await set("https://" + host + "/login");
        await click();
        const login = await until(async () =>
          (await targets()).find((t) => t.url === "https://" + host + ":" + port + "/login"),
        );
        expect(await roles()).toEqual(["username", "password"]);
        expect(
          await evaluate(tab, "window.effects===0 && document.querySelector('input').value===''"),
        ).toBe(true);
        // And: the owner checks the new page before filling. Clearing the preview on the
        // first input must not invalidate the second field or conceal genuine page changes.
        const organization = await attach(login.targetId);
        const preview = await openPopup();
        await click(preview, "preview-fields");
        const highlighted = "!!document.querySelector('[data-gbb-field-preview]')";
        await until(async () => (await evaluate(organization, highlighted)) || undefined);
        await evaluate(preview, "window.close()").catch(() => {});
        await until(async () => (await evaluate(organization, "document.hasFocus()")) || undefined);
        // And: the real content script can prepare and enter two local markers without submission.
        const filled = await evaluate(
          service,
          `(async()=>{
 const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
 if(tab.url!=="https://${host}:${port}/login")return false;
 const send=message=>chrome.tabs.sendMessage(tab.id,{channel:"gbb-trusted-fields-v1",...message},{frameId:0});
 const {discovery}=await send({kind:"discover"});
 const frame=discovery.frames[0];
 const operation={operation_id:crypto.randomUUID(),expires_at_ms:Date.now()+5000};
 const selection={discovery_id:discovery.discovery_id,frame_handle:frame.frame_handle,fields:frame.fields.map(f=>({field_handle:f.field_handle,role:f.role_hints[0]}))};
 if(!(await send({kind:"prepare",...operation,selection})).ok)return false;
 const values=Array.from(new TextEncoder().encode(JSON.stringify({username:crypto.randomUUID()+"@example.test", password:crypto.randomUUID()})));
 const receipt=await send({kind:"fill",...operation,values});
 return receipt.ok&&receipt.fields_filled.join()==="username,password";
 })()`,
        );
        expect(filled).toBe(true);
        expect(await evaluate(organization, highlighted)).toBe(false);
        expect(opened).toBe(1);
        expect(unexpected).toBe(0);
      } finally {
        await browser?.stop();
        await lab.stop();
        await rm(dir, { recursive: true, force: true });
      }
    },
    25000,
  );
}
