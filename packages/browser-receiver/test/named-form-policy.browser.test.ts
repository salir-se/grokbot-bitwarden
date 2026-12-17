import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildProbe } from "../../../scripts/website-smoke.ts";
import type { ChromiumTransport } from "../../fill-executor/src/chromium-pipe.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { launchChromium } from "./chromium.ts";
import {
  developerLogins,
  fragmentLogins,
  nextButton,
  reviewedLogins,
  scriptedLogins,
} from "./fixtures/reviewed-logins.ts";

// Only input types and counts from the reviewed public checks. No site code,
// real control names, account data or provider endpoints enter the lab.
const examples = [
  ["Adobe", ["email"], 1],
  ["Asana", ["email"], 0],
  ["Atlassian", ["email"], 2],
  ["AWS", ["text", "text", "password"], 0],
  ["Box", ["text"], 0],
  ["Discord", ["text", "password"], 0],
  ["Figma", ["email", "password"], 0],
  ["Kakao", ["text", "password"], 1],
  ["Red Hat", ["text"], 0],
  ["Slack", ["email"], 0],
  ["Stripe", ["email", "password"], 0],
  ["Zoom", ["text"], 1],
] as const;

const developerTypes = {
  Vercel: ["email"],
  Netlify: ["email", "password"],
  Render: ["email", "password"],
  Sentry: ["email", "password"],
  Anaconda: ["text"],
  Grafana: ["text"],
  Anthropic: ["email"],
  Railway: ["email"],
  Aiven: ["email"],
  Mistral: ["text"],
  Linear: ["email"],
  Pulumi: ["text"],
  Redis: ["email", "password"],
  Elastic: ["text", "password"],
} as const satisfies Record<keyof typeof developerLogins, readonly string[]>;

// Ordinary script-driven sign-ins that qualify by structure, not by an exact layout.
const scriptedTypes = {
  Postman: ["text", "password"],
  X: ["text"],
  Vultr: ["email", "password"],
  "Mistral AI": ["text"],
} as const satisfies Record<keyof typeof scriptedLogins, readonly string[]>;
const replicas: Record<string, string> = { ...developerLogins, ...scriptedLogins };

const layouts = [
  ...examples,
  ["JetBrains", ["text"], 0],
  ["DigitalOcean", ["email", "password"], 0],
  ...Object.entries(developerTypes).map(([name, types]) => [name, types, 0] as const),
  ...Object.entries(scriptedTypes).map(([name, types]) => [name, types, 0] as const),
] as const;

// Observed variations on the reviewed steps. The original
// twelve controls above stay unchanged for the security comparison.
const variants = {
  ...reviewedLogins,
  Asana: '<label>Email<input type="email" name="user" autocomplete="username"></label>',
  Box: '<label>Email address<input name="user" autocomplete="username"></label><button>Next</button>',
  Slack:
    '<label>Enter your email address<input name="email" type="email" autocomplete="on"></label><button>Sign in with email</button>',
  Discord:
    '<label>Email or phone number *<input aria-label="Email or phone number" required name="user" autocomplete="username webauthn"></label><label>Password *<input aria-label="Password" required name="pass" type="password" autocomplete="current-password"></label><button type="button">Help</button><button>Log in</button><button type="button">Other</button>',
  Figma:
    '<button type="button">Other</button><label>Email<input type="email" name="user" autocomplete="username"></label><label>Password<input type="password" name="pass" autocomplete="current-password"></label><button>Log in</button>',
};
function fixture(index: number) {
  const [, types, extra] = layouts[index]!;
  const fields = types.map((type, i) => {
    const role =
      type === "password" ? "current-password" : types[i + 1] === "text" ? "off" : "username";
    return `<label>${role}<input type="${type}" name="field${i}" autocomplete="${role}"></label>`;
  });
  const auxiliary = Array.from(
    { length: extra },
    (_, i) => `<input type="checkbox" name="extra${i}">`,
  );
  return `<!doctype html><link rel="icon" href="data:,"><form>${fields.join("")}${auxiliary.join("")}<button>Continue</button></form>
  <script>
    window.blocked=0;
    window.submits=0;
    window.serialized=0;
    document.addEventListener("formdata",()=>{window.serialized++});
    document.addEventListener("submit",()=>{window.submits++});
    document.addEventListener("securitypolicyviolation",e=>{
      if(e.effectiveDirective==="form-action"&&e.disposition==="enforce"){
        window.blocked++;
        window.exposed = window.markers.map(value => e.blockedURI.includes(value));
      }
    });
  </script>`;
}

async function evaluate(browser: ChromiumTransport, session: string, expression: string) {
  const reply = await browser.call(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    session,
  );
  if (reply.exceptionDetails) throw Error("LAB_SCRIPT_FAILED");
  return reply.result.value;
}

async function until(read: () => Promise<boolean>) {
  const deadline = Date.now() + 3000;
  do {
    if (await read()) return;
    await Bun.sleep(20);
  } while (Date.now() < deadline);
  throw Error("LAB_CONDITION_MISSING");
}

const policies = {
  action: "form-action 'none'",
  sandbox: "sandbox allow-scripts allow-same-origin",
};
type Mode = "reset" | "override" | "protected" | "baseline" | keyof typeof policies;
type Trigger = "requestSubmit" | "submit" | "enter";
async function install(
  browser: ChromiumTransport,
  worker: string,
  origin: string,
  mode: keyof typeof policies,
) {
  // Apply only in the active disposable lab tab and only on new responses.
  const scope = JSON.stringify("|" + origin + "/");
  const ready = await evaluate(
    browser,
    worker,
    `(async()=>{
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    const policy=${JSON.stringify(policies[mode])};
    const api=chrome.declarativeNetRequest;
    await api.updateSessionRules({removeRuleIds:[31],addRules:[{
      id:31,priority:3,condition:{tabIds:[tab.id],urlFilter:${scope},resourceTypes:["main_frame","sub_frame"]},
      action:{type:"modifyHeaders",responseHeaders:[{header:"content-security-policy",operation:"append",value:policy}]}
    }]});
    const rule=(await api.getSessionRules()).find(r=>r.id===31);
    return rule?.condition.tabIds[0]===tab.id&&rule.condition.urlFilter===${scope}&&rule.action.responseHeaders[0].value===policy;
  })()`,
  );
  expect(ready).toBe(true);
}

async function buildLocalProbe(extension: string) {
  await buildProbe(extension);
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "fixtures/named-form-content.ts")],
    outdir: extension,
    naming: "content.js",
    target: "browser",
    format: "iife",
  });
  expect(built.success).toBe(true);
}

test("approved input on named login layouts prevents native navigation before URL construction", async () => {
  // Given: a local TLS server, disposable profile and discovery-only receiver.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-named-form-"));
  let markers: string[] = [];
  let received: boolean[] = [];
  const lab = await startHttpsLoginLab({
    providerPage(request) {
      const url = new URL(request.url);
      const match = /^\/case-(\d+)$/.exec(url.pathname === "/" ? "/case-0" : url.pathname);
      if (!match || !layouts[Number(match[1])]) return new Response(null, { status: 404 });
      if (url.search) received = markers.map((value) => url.search.includes(value));
      return new Response(fixture(Number(match[1])), {
        headers: {
          "Content-Type": "text/html",
          "Cache-Control": "no-store",
          "Content-Security-Policy": "form-action 'self'",
        },
      });
    },
  });
  let chrome: ChromiumTransport | undefined;
  try {
    const extension = join(scratch, "extension");
    await buildLocalProbe(extension);
    const browser = (chrome = await launchChromium(extension, join(scratch, "profile"), undefined, {
      hosts: ["login.example.test"],
      spki: lab.spki,
    }));
    const { sessionId: worker } = await browser.worker();
    const { targetId } = await browser.call("Target.createTarget", { url: "about:blank" });
    await browser.call("Target.activateTarget", { targetId });
    const { sessionId: page } = await browser.call("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    expect(await browser.dispatch(worker, "guard")).toBe(true);
    await browser.call("Log.enable", {}, page);
    await browser.call("Network.enable", {}, page);
    const read = (expression: string) => evaluate(browser, page, expression);

    async function check(index: number, mode: Mode, trigger: Trigger, variant?: string) {
      const guarded = mode !== "baseline";
      const changed = mode === "reset" || mode === "override";
      const approved = mode === "protected" || changed;
      const [site, types] = layouts[index]!;
      const developer = Object.hasOwn(replicas, site) ? site : undefined;
      const path = "/case-" + index;
      const entry = lab.origin + path;
      markers = types.map(() => crypto.randomUUID());
      received = markers.map(() => false);
      await browser.call("Page.navigate", { url: entry }, page);
      await until(() =>
        read(
          `location.href===${JSON.stringify(entry)}&&document.readyState==="complete"&&!!document.forms.length`,
        ).catch(() => false),
      );
      if (site === "JetBrains" || site === "DigitalOcean") {
        await read(
          `document.forms[0].setAttribute("action","#");document.forms[0].innerHTML=${JSON.stringify(fragmentLogins[site])};true`,
        );
      }
      if (developer)
        await read(`document.forms[0].outerHTML=${JSON.stringify(replicas[developer])};true`);
      if (variant) await read(`document.forms[0].innerHTML=${JSON.stringify(variant)};true`);
      if (variant && site === "Zoom")
        await read(`document.body.insertAdjacentHTML("beforeend",${JSON.stringify(nextButton)})`);
      // Given: the normal probe must recognize exactly the login roles and leave the DOM alone.
      const discovery = await browser.dispatch(worker, {});
      const hints = types.some((t) => t === "password") ? ["username", "password"] : ["username"];
      if (variant && ["Discord", "Adobe", "Kakao"].includes(site)) hints.unshift("webauthn");
      if (developer === "Pulumi" || developer === "X") hints.unshift("webauthn");
      expect(discovery, site).toMatchObject({ status: "observed", hints, unavailable: [] });
      const seen = {
        network: markers.map(() => false),
        diagnostic: markers.map(() => false),
        sandbox: false,
      };
      function checkText(values: boolean[], text: string) {
        for (const [i, marker] of markers.entries()) if (text.includes(marker)) values[i] = true;
      }
      const unsubscribe = browser.onEvent!(({ method, sessionId, params }) => {
        if (sessionId !== page) return;
        if (method === "Network.requestWillBeSent") checkText(seen.network, params?.request.url);
        if (method === "Log.entryAdded") {
          checkText(seen.diagnostic, params?.entry.text);
          if (params?.entry.text.includes("allow-forms")) seen.sandbox = true;
        }
      });
      try {
        if (approved) {
          const user = types.length === 3 ? 1 : 0;
          const sample = {
            username: markers[user] + (types[user] === "email" ? "@example.test" : ""),
            ...(types.some((t) => t === "password") ? { password: markers.at(-1) } : {}),
          };
          const result = await evaluate(
            browser,
            worker,
            `(async()=>{
            const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
            return chrome.tabs.sendMessage(tab.id,{kind:"local-lab",approved:true,sample:${JSON.stringify(sample)}},{frameId:0});
          })()`,
          );
          expect(result, site).toBe("filled");
        }
        expect(
          await read(`(()=>{
          window.markers=${JSON.stringify(markers)};
          const form=document.forms[0];
          const all=[...form.querySelectorAll("input:not([type=checkbox],[type=hidden])")];
          const inputs=all.slice(0,${types.length});
          if(all.slice(inputs.length).some(input=>input.value || input.type!=="password"))return false;
          for(const [i,input] of inputs.entries()){
            const value=markers[i]+(input.type==="email"?"@example.test":"");
            if(${approved}){
              if(input.value!==(inputs.length===3&&i===0?"":value))return false;
            }else input.value=value;
          }
          if(window.submits||window.serialized||[...form.querySelectorAll("input[type=checkbox]")].some(c=>c.checked!==c.defaultChecked))return false;
          const data=new FormData(form);
          window.serialized=0;
          inputs[0].focus();
          return form.checkValidity() && inputs.length===${types.length} && inputs.every(input=>input.name?data.get(input.name)===input.value:!Array.from(data.values()).includes(input.value));
        })()`),
          site,
        ).toBe(true);
        // When: the page attempts to submit a valid synthetic identifier.
        if (mode === "reset") await read('document.forms[0].removeAttribute("method")');
        if (mode === "override") await read('document.querySelector("button").formMethod="get"');
        if (trigger === "enter") {
          const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
          await browser.call(
            "Input.dispatchKeyEvent",
            { ...key, type: "keyDown", text: "\r" },
            page,
          );
          await browser.call("Input.dispatchKeyEvent", { ...key, type: "keyUp" }, page);
        } else if (mode === "override")
          await read('document.forms[0].requestSubmit(document.querySelector("button"))');
        else await read("HTMLFormElement.prototype." + trigger + ".call(document.forms[0])");
        if (mode === "protected") {
          // Then: JavaScript still receives Enter and requestSubmit. Even direct
          // native submission must stop before Chrome constructs a URL.
          await read(
            "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))",
          );
          expect(await read("window.serialized")).toBe(0);
          expect(await read("window.submits")).toBe(
            trigger === "submit" ||
              (developer &&
                trigger === "enter" &&
                ["Railway", "Aiven", "Redis", "Elastic", "X"].includes(developer)) ||
              (variant && trigger === "enter" && ["Stripe", "Zoom"].includes(site))
              ? 0
              : 1,
          );
          expect(await read(`location.href===${JSON.stringify(entry)}`)).toBe(true);
        } else if (changed) {
          // A late reset or submitter override can navigate, but the native entry list must be empty.
          await until(() => read("!window.markers && !!document.forms.length").catch(() => false));
        } else
          await until(
            async () =>
              seen.sandbox ||
              (await read("window.blocked>0||!!location.search").catch(() => false)),
          );
        await until(() => read("document.readyState==='complete'").catch(() => false));
        const current = await read(
          `${JSON.stringify(markers)}.map(value=>location.href.includes(value))`,
        );
        const history = await browser.call("Page.getNavigationHistory", {}, page);
        const inHistory = markers.map((marker) =>
          history.entries.some((e: { url: string }) => e.url.includes(marker)),
        );
        const event = (await read("window.exposed")) ?? markers.map(() => false);
        const evidence = {
          current,
          history: inHistory,
          server: received,
          ...seen,
          violation: await read("window.blocked>0"),
          event,
        };
        // Then: the unprotected control proves the witnesses can see every field.
        // And: characterize Chrome's disclosure even on a blocked attempt. If the
        // engine changes, requalify instead of treating a missing request as safe.
        const action = mode === "action";
        const context = site + " / " + mode + " / " + trigger;
        const delivered = markers.map(() => !guarded);
        const exposed = markers.map(() => action || (mode === "sandbox" && trigger === "submit"));
        if (guarded && !approved)
          expect(await read("window.submits"), context).toBe(
            action && trigger !== "submit" ? 1 : 0,
          );
        expect(evidence, context).toEqual({
          current: delivered,
          history: delivered,
          server: delivered,
          network: delivered,
          diagnostic: exposed,
          event: markers.map(() => action),
          violation: action,
          sandbox: mode === "sandbox",
        });
      } finally {
        unsubscribe();
      }
    }
    // Given: reviewed developer layouts have one account step or a complete login pair.
    // When: Chrome receives approved synthetic input and the site attempts native submission.
    // Then: no marker may reach the URL, history, diagnostics or the server, even after a method change.
    const firstScripted = layouts.length - Object.keys(scriptedTypes).length;
    const firstDeveloper = firstScripted - Object.keys(developerTypes).length;
    // Given: ordinary script-driven sign-ins qualify by structure alone, including a
    // dialog-like container, a pending password, hidden parameters and a textless button.
    // When: approved input lands and the page submits natively or resets the method first.
    // Then: no marker reaches the URL, history, diagnostics or the server.
    for (let index = firstScripted; index < layouts.length; index++) {
      for (const trigger of ["requestSubmit", "submit", "enter"] as const)
        await check(index, "protected", trigger);
      await check(index, "reset", "submit");
      // And: the unguarded control proves the same shape would otherwise put every marker in the URL.
      await check(index, "baseline", "submit");
    }
    for (let index = firstDeveloper; index < firstScripted; index++) {
      for (const trigger of ["requestSubmit", "submit", "enter"] as const)
        await check(index, "protected", trigger);
      await check(index, "reset", "submit");
    }
    // Given: hash-only destinations still serialize named fields without the guard.
    // When: Chrome submits each layout normally or after a late change.
    // Then: only the unprotected controls expose markers to the local witnesses.
    for (let index = examples.length; index < firstDeveloper; index++) {
      for (const trigger of ["requestSubmit", "submit", "enter"] as const) {
        await check(index, "protected", trigger);
        await check(index, "baseline", trigger);
      }
      await check(index, "reset", "submit");
      await check(index, "override", "requestSubmit");
    }
    for (const [site, html] of Object.entries(variants)) {
      const index = examples.findIndex(([name]) => name === site);
      for (const trigger of ["requestSubmit", "submit", "enter"] as const)
        await check(index, "protected", trigger, html);
    }
    for (const index of examples.keys()) {
      await check(index, "reset", "submit");
      await check(index, "override", "requestSubmit");
    }
    for (const mode of ["protected", "baseline", "action", "sandbox"] as const) {
      if (mode !== "baseline" && mode !== "protected")
        await install(browser, worker, lab.origin, mode);
      for (const trigger of ["requestSubmit", "submit", "enter"] as const)
        for (const index of examples.keys()) await check(index, mode, trigger);
    }
  } finally {
    await chrome?.stop();
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 60000);

test("the hosted receiver fills an existing login but permits only its login POST, never recovery", async () => {
  // Given: an existing-account login and a recovery submitter share a local POST form.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-recovery-"));
  const email = crypto.randomUUID() + "@example.test";
  const marker = crypto.randomUUID();
  const receipts: { route: string; email: boolean; password: boolean; query: boolean }[] = [];
  const lab = await startHttpsLoginLab({
    async providerPage(request) {
      const url = new URL(request.url);
      if (request.method === "POST") {
        const data = await request.formData();
        receipts.push({
          route:
            url.pathname === "/+login"
              ? "login"
              : url.pathname === "/+forgot_password"
                ? "recover"
                : "unexpected",
          email: data.get("email") === email,
          password: data.get("password") === marker,
          query: !!url.search,
        });
        return new Response(null, { status: 204 });
      }
      return new Response(
        `<!doctype html><link rel="icon" href="data:,">
      <form method="post" action="/+login">
        <input type="hidden" name="context">
        <label>Email<input name="email" type="email"></label>
        <label><input name="mode" type="radio">Create account</label>
        <label><input name="mode" type="radio" checked>Existing account</label>
        <label>Password<input name="password" type="password" autocomplete="off"></label>
        <button id="login" name="login">Log In</button>
        <input id="recover" name="recover" type="submit" formnovalidate formaction="/+forgot_password" value="Forgot your password?">
        <input name="additional" hidden>
      </form>`,
        {
          headers: { "Content-Type": "text/html", "Content-Security-Policy": "form-action 'self'" },
        },
      );
    },
  });
  let chrome: ChromiumTransport | undefined;
  try {
    const extension = join(scratch, "extension");
    await buildLocalProbe(extension);
    const browser = (chrome = await launchChromium(extension, join(scratch, "profile"), undefined, {
      hosts: ["login.example.test"],
      spki: lab.spki,
    }));
    const { sessionId: worker } = await browser.worker();
    const open = async (probe = false) => {
      const { targetId } = await browser.call("Target.createTarget", { url: "about:blank" });
      await browser.call("Target.activateTarget", { targetId });
      const { sessionId } = await browser.call("Target.attachToTarget", {
        targetId,
        flatten: true,
      });

      if (probe) expect(await browser.dispatch(worker, "guard")).toBe(true);
      await browser.call("Page.navigate", { url: lab.origin + "/fixture" }, sessionId);
      await until(() =>
        evaluate(
          browser,
          sessionId,
          'document.readyState==="complete" && !!document.getElementById("recover")',
        ).catch(() => false),
      );
      return sessionId;
    };
    // When: the local control page submits synthetic markers via each ordinary action.
    const control = await open();
    for (const id of ["login", "recover"]) {
      await evaluate(
        browser,
        control,
        `document.querySelector("input[type=email]").value=${JSON.stringify(email)};
        document.querySelector("input[type=password]").value=${JSON.stringify(marker)};
        document.getElementById("${id}").click();true`,
      );
      await until(async () => receipts.length === (id === "login" ? 1 : 2));
    }
    // Then: native POST includes the password at both endpoints without a guard.
    expect(receipts).toEqual([
      { route: "login", email: true, password: true, query: false },
      { route: "recover", email: true, password: true, query: false },
    ]);
    // When: a fresh page offers the same pair as the Bitwarden manual Fill control.
    const page = await open(true);
    const read = (expression: string) => evaluate(browser, page, expression);
    const fill = (approved: boolean) =>
      evaluate(
        browser,
        worker,
        `(async()=>{
      const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
      return chrome.tabs.sendMessage(tab.id,{kind:"local-lab",approved:${approved},
        sample:${JSON.stringify({ username: email, password: marker })}},{frameId:0});
    })()`,
      );
    const blank =
      'Array.from(document.querySelectorAll("input[type=email],input[type=password]")).every(input=>input.value==="")';
    await until(async () => (await browser.dispatch(worker, {})).status === "observed");
    expect(await browser.dispatch(worker, "review")).toEqual([
      { role: "username", state: "selectable" },
      { role: "password", state: "selectable" },
    ]);
    expect(await read(blank)).toBe(true);
    expect(await fill(false)).toBe("refused");
    expect(await read(blank)).toBe(true);

    // And: another destination, submitter or account mode must not inherit the exception.
    await read("window.original=document.forms[0].outerHTML;true");
    for (const mutation of [
      'recover.formAction="https://other.example.test/+forgot_password"',
      'recover.formAction="/other"',
      'recover.formMethod="get"',
      'recover.formTarget="_blank"',
      'recover.formEnctype="text/plain"',
      'login.formAction="/+forgot_password"',
      'document.forms[0].action="/other"',
      'document.forms[0].insertAdjacentHTML("beforeend","<button>Other</button>")',
      `document.forms[0].id="owner";document.body.insertAdjacentHTML("beforeend",'<input type="image" form="owner">')`,
      'document.querySelector("input[type=radio]").checked=true',
      'document.forms[0].method="get"',
      'document.forms[0].target="_blank"',
      'document.forms[0].id="owner";recover.setAttribute("form","owner")',
      'document.forms[0].insertAdjacentHTML("beforeend","<base href=/>")',
      'login.textContent="Register"',
      'document.querySelector("[name=additional]").hidden=false',
    ]) {
      await read(mutation + ";true");
      expect((await browser.dispatch(worker, {})).hints, mutation).toEqual([]);
      await read("document.body.innerHTML=window.original;true");
    }
    // And: even a temporary change during focus invalidates discovery before the first write.
    await read(
      'document.querySelector("[name=email]").onfocus=()=>{recover.formAction="/other";recover.setAttribute("formaction","/+forgot_password")};true',
    );
    expect(await fill(true)).toBe("refused");
    expect(await read(blank)).toBe(true);
    await read("document.body.innerHTML=window.original;true");

    // Remove only the local test probe's network block so the guard is tested against real loopback POSTs.
    await evaluate(
      browser,
      worker,
      "chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:[1,2]}).then(()=>true)",
    );
    // And: a destination change during email input stops the password and strips fallback data.
    await read(
      'document.querySelector("[name=email]").oninput=()=>{document.forms[0].action="/+forgot_password"};true',
    );
    expect(await fill(true)).toBe("uncertain");
    expect(
      await read(
        '!document.querySelector("[name=password]").value && !Array.from(new FormData(document.forms[0]).keys()).length',
      ),
    ).toBe(true);
    await read("document.body.innerHTML=window.original;true");

    // Then: approved fill writes both fields without submitting, even with a recovery request during input.
    await read(
      'window.submissions=0;document.addEventListener("submit",()=>window.submissions++);true',
    );
    await read(
      'document.querySelector("[name=password]").oninput=()=>document.forms[0].requestSubmit(recover);true',
    );
    expect(await fill(true)).toBe("filled");
    expect(
      await read(`document.querySelector("[name=email]").value===${JSON.stringify(email)} &&
      document.querySelector("[name=password]").value===${JSON.stringify(marker)}`),
    ).toBe(true);
    expect(receipts).toHaveLength(2);
    // And: recovery, a changed endpoint and a replacement login cannot submit the filled form.
    await read(`recover.click();document.forms[0].requestSubmit(recover);
      document.forms[0].action="/+forgot_password";login.click();
      document.forms[0].action="/+login";window.saved=login;login.replaceWith(login.cloneNode(true));
      login.click();login.replaceWith(window.saved);true`);
    expect(await read("window.submissions")).toBe(0);
    expect(receipts).toHaveLength(2);
    // And: only a separate activation of the original login sends the expected POST.
    await read("document.forms[0].requestSubmit(login);true");
    await until(async () => receipts.length >= 3);
    expect(await read("window.submissions")).toBe(1);
    expect(receipts.slice(2)).toEqual([
      { route: "login", email: true, password: true, query: false },
    ]);
  } finally {
    await chrome?.stop();
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 20000);
