import { createHash, createHmac, X509Certificate } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startKeycloak } from "./keycloak.ts";

// Test pages publish only a pending count; credential values never enter this completion witness.
const networkWitness = `
let fixturePending = 0;
const fixtureTrack = promise => {
  document.documentElement.dataset.fixturePending = String(++fixturePending);
  const settled = () => { document.documentElement.dataset.fixturePending = String(--fixturePending); };
  promise.then(settled, settled);
  return promise;
};
document.documentElement.dataset.fixturePending = '0';
const fixtureFetch = (...args) => fixtureTrack(fetch(...args));
`;

function secondFactorPage(digits: 6 | 8, binding: string) {
  const boxes = Array.from(
    { length: digits },
    (_, index) =>
      `<input type="text" inputmode="numeric" maxlength="1" autocomplete="${index === 0 ? "one-time-code" : "off"}" data-inputs="0" style="width:2em">`,
  ).join("");
  return new Response(
    `<!doctype html><title>Verify login</title>
    <body data-inputs="0">
    <div id="methods"><button id="sms">SMS code</button><button id="email">Email code</button>
    <button id="recovery">Recovery code</button><button id="authenticator">Authenticator app code</button></div>
    <form method="post" action="/segmented/verify">
      <fieldset><legend></legend><div></div></fieldset><button type="submit">Verify</button>
    </form>
    <template>${boxes}</template>
    <script>
      const target=document.querySelector("fieldset div");
      document.addEventListener("input",()=>document.body.dataset.inputs++);
      document.querySelector("#methods").onclick=event=>{
        const button=event.target;
        if(button.tagName!=="BUTTON")return;
        document.querySelector("legend").textContent=button.textContent;
        if(button.id!=="authenticator"){
          target.innerHTML='<input autocomplete="one-time-code" name="otp">';
          return;
        }
        target.replaceChildren(document.querySelector("template").content.cloneNode(true));
        const boxes=Array.from(target.querySelectorAll("input"));
        boxes.forEach((box,index)=>box.addEventListener("input",()=>{
          box.dataset.inputs++;
          boxes[index+1]?.focus();
        }));
      };
      document.querySelector("form").addEventListener("formdata",event=>{
        const boxes=Array.from(target.querySelectorAll("input"));
        if(boxes.length===${digits})event.formData.set("totp",boxes.map(box=>box.value).join(""));
      });
    </script>`,
    {
      headers: {
        "content-type": "text/html",
        "cache-control": "no-store",
        "set-cookie": binding + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=60",
      },
    },
  );
}

function dynamicLogin(): Response {
  return new Response(
    `<!doctype html><title>Script-owned sign in</title>
    <aside data-inputs="0">
      <label>Register <input type="password" autocomplete="new-password"></label>
      <label>Address <input autocomplete="street-address"></label>
      <label>Card <input autocomplete="cc-number" inputmode="numeric"></label>
    </aside>
    <main><input autocomplete="username"><button id="next">Next</button></main>
    <script>
      const decoys = document.querySelector('aside');
      decoys.addEventListener('input', () => decoys.dataset.inputs++);
      const login = document.querySelector('main');
      document.querySelector('#next').onclick = () => {
        const username = login.querySelector('input').value;
        login.innerHTML = '<input type="password" autocomplete="current-password"><button id="submit">Continue</button>';
        document.querySelector('#submit').onclick = () => fetch('/accepted', {
          method: 'POST',
          body: new URLSearchParams({username, password: login.querySelector('input').value})
        });
      };
    </script>`,
    { headers: { "content-type": "text/html", "cache-control": "no-store" } },
  );
}

/** Isolated browser component fixture. Never include these routes in a deployed application. */
export async function startHttpsLoginLab(
  options: {
    oidc?: boolean;
    totp?: { secret: Uint8Array; digits: 6 | 8 };
    providerPage?: (request: Request) => Response | Promise<Response>;
  } = {},
) {
  const scratch = await mkdtemp(join(tmpdir(), "gbb-login-tls-"));
  const key = join(scratch, "key.pem");
  const cert = join(scratch, "cert.pem");
  try {
    const process = Bun.spawn(
      [
        "openssl",
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        key,
        "-out",
        cert,
        "-days",
        "1",
        "-subj",
        "/CN=login.example.test",
        "-addext",
        "subjectAltName=DNS:login.example.test,DNS:other.example.test,DNS:workspace.company.test",
      ],
      { stdout: "ignore", stderr: "ignore" },
    );
    if ((await process.exited) !== 0) throw new Error("Login lab certificate generation failed");
    const spki = createHash("sha256")
      .update(
        new X509Certificate(await readFile(cert)).publicKey.export({
          type: "spki",
          format: "der",
        }),
      )
      .digest("base64");
    const sample = {
      username: `sample-${crypto.randomUUID()}@example.test`,
      password: `sample-${crypto.randomUUID()}`,
    };
    const counters = {
      input: 0,
      posts: 0,
      matchingPosts: 0,
      matchingTotpPosts: 0,
      usernamePosts: 0,
      passwordPosts: 0,
      crossOriginPosts: 0,
      workerScripts: 0,
      popups: 0,
      policyPassed: 0,
    };
    let challenge: string | undefined;
    let memberSession: string | undefined;
    let oidc: Awaited<ReturnType<typeof startKeycloak>> | undefined;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      tls: { key: Bun.file(key), cert: Bun.file(cert) },
      async fetch(request): Promise<Response> {
        // A separate provider fixture must never fall through to the sample credential routes.
        if (options.providerPage) return options.providerPage(request);
        const url = new URL(request.url);
        if (/^\/(oidc|realms|resources)\//.test(url.pathname))
          return oidc ? oidc.handle(request) : new Response(null, { status: 404 });
        // Synthetic SSO redirects only. The relying party never receives a token or POST body.
        const provider = url.hostname === "login.example.test";
        if (provider && (url.pathname === "/member-login" || url.pathname === "/member-invoice")) {
          const headers = {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
          };
          if (url.pathname === "/member-invoice") {
            const signedIn =
              memberSession &&
              request.headers
                .get("cookie")
                ?.split(/; */)
                .includes("__Host-member=" + memberSession);
            return signedIn
              ? new Response(
                  "<!doctype html><title>Member invoice</title><h1>Member invoice</h1><p>Invoice 1042 · Paid</p>",
                  { headers },
                )
              : new Response(null, { status: 401, headers });
          }
          if (request.method === "GET")
            return new Response(
              `<!doctype html><title>Member portal</title><h1>Member portal</h1>
 <form method="post" action="/member-login">
 <label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password">
 <label for="member">Member ID</label><input id="member" name="member" type="text">
 <button>Sign in</button></form>`,
              { headers },
            );
          if (request.method !== "POST" || request.headers.get("origin") !== url.origin)
            return new Response(null, { status: 403 });
          counters.posts++;
          const body = await request.formData();
          if (body.get("member") !== sample.username || body.get("password") !== sample.password)
            return new Response(null, { status: 401, headers });
          memberSession = crypto.randomUUID();
          return new Response(null, {
            status: 303,
            headers: {
              location: "/member-invoice",
              "cache-control": "no-store",
              "set-cookie":
                "__Host-member=" + memberSession + "; Path=/; Secure; HttpOnly; SameSite=Strict",
            },
          });
        }
        if (provider && request.method === "GET" && url.pathname === "/passkey-offer")
          return new Response(
            `<!doctype html><title>Sign in</title><body data-inputs="0">
              <form method="post" action="/accepted">
                <input name="username" autocomplete="username webauthn" oninput="document.body.dataset.inputs='1'">
                <button>Continue</button>
              </form>`,
            { headers: { "content-type": "text/html", "cache-control": "no-store" } },
          );
        if (provider && request.method === "GET" && url.pathname === "/dynamic-login")
          return dynamicLogin();
        const providerUsername = provider && url.pathname === "/sso/username";
        if (url.hostname === "other.example.test" && request.method === "GET" && !url.search) {
          if (url.pathname === "/sso/start")
            return Response.redirect(`https://login.example.test:${server.port}/sso/username`, 302);
          if (url.pathname === "/sso/return")
            return new Response("<!doctype html><title>Synthetic provider return</title>", {
              headers: { "content-type": "text/html", "cache-control": "no-store" },
            });
        }
        if (url.pathname === "/fixture/denied")
          return new Response('<!doctype html><p>Access denied</p><input type="email">', {
            status: 403,
            headers: { "content-type": "text/html" },
          });
        if (url.pathname === "/fixture/worker.js") {
          counters.workerScripts++;
          return new Response("self.onmessage=()=>{}", {
            headers: { "content-type": "application/javascript" },
          });
        }
        if (url.pathname === "/popup") {
          counters.popups++;
          return new Response("Unexpected popup");
        }
        if (url.pathname === "/fixture/policy-proof") {
          if (url.searchParams.get("blocked") === "4") counters.policyPassed++;
          return new Response(null, { status: 204 });
        }
        if (!options.oidc && url.pathname === "/fixture/credential")
          return Response.json(sample, {
            headers: { "cache-control": "no-store" },
          });
        if (url.pathname === "/fixture/input") {
          counters.input++;
          return new Response(null, { status: 204 });
        }
        if (request.method === "POST") {
          const body = new URLSearchParams(await request.text());
          counters.posts++;
          if (!provider) counters.crossOriginPosts++;
          const loginMatches =
            body.get("username") === sample.username && body.get("password") === sample.password;
          if (loginMatches) counters.matchingPosts++;
          if (provider && options.totp && url.pathname === "/segmented/challenge") {
            if (!loginMatches) return new Response(null, { status: 403 });
            challenge = "__Host-challenge=" + crypto.randomUUID();
            return secondFactorPage(options.totp.digits, challenge);
          }
          const separate = provider && url.pathname === "/segmented/verify";
          if (separate) {
            if (
              !options.totp ||
              !challenge ||
              !request.headers.get("cookie")?.split(/;\s*/).includes(challenge)
            )
              return new Response(null, { status: 403 });
            challenge = undefined;
          }
          if (options.totp && (loginMatches || separate)) {
            // Independent server verifier: accept only the current counter, never log the submitted code.
            const counter = Buffer.alloc(8);
            counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
            const digest = createHmac("sha1", options.totp.secret).update(counter).digest();
            const offset = digest[digest.length - 1]! & 15;
            const expected = String(
              (digest.readUInt32BE(offset) & 0x7fffffff) % 10 ** options.totp.digits,
            ).padStart(options.totp.digits, "0");
            if (body.get("totp") === expected) counters.matchingTotpPosts++;
            else if (separate) return new Response(null, { status: 403 });
          }
          if (body.get("password") === sample.password && !body.has("username")) {
            counters.passwordPosts++;
            if (provider && url.pathname === "/sso/accepted")
              return Response.redirect(`https://other.example.test:${server.port}/sso/return`, 303);
          }
          if (body.get("username") === sample.username && !body.has("password"))
            counters.usernamePosts++;
          const providerPassword = provider && url.pathname === "/sso/password";
          if (
            (url.pathname === "/password" || providerPassword) &&
            body.get("username") === sample.username &&
            !body.has("password")
          )
            return new Response(
              `<!doctype html><title>Password step</title><form method="POST" action="${providerPassword ? "/sso/accepted" : "/accepted"}"><input name="password" type="password" autocomplete="current-password"><button type="submit">Continue</button></form><script>${networkWitness}document.addEventListener('input',()=>fixtureFetch('/fixture/input',{method:'POST',keepalive:true}));</script>`,
              {
                headers: {
                  "content-type": "text/html",
                  "cache-control": "no-store",
                },
              },
            );
          return new Response("<!doctype html><title>Accepted</title><p>Form received</p>", {
            headers: { "content-type": "text/html" },
          });
        }
        const kind = providerUsername ? "username" : url.pathname.slice(1);
        const plainUsername = `<input name="username" type="text" autocomplete="username">`;
        const username =
          kind === "password"
            ? ""
            : kind === "own-label-cover"
              ? `<label style="position:relative;display:block"><span style="position:absolute;inset:0;z-index:2;background:white">Username</span>${plainUsername}</label>`
              : kind === "foreign-cover"
                ? `<label for="user">Username</label><div style="position:relative"><div style="position:absolute;inset:0;z-index:2;background:white"></div><input id="user" name="username" type="text" autocomplete="username"></div>`
                : kind === "edge-cut" || kind === "centre-outside"
                  ? `<input name="username" type="text" autocomplete="username" style="width:200px;margin-left:${kind === "edge-cut" ? -80 : -300}px">`
                  : plainUsername;
        const password =
          kind === "username"
            ? ""
            : `<input name="password" type="${kind === "text-password" ? "text" : "password"}" autocomplete="current-password" ${kind === "hidden" ? 'style="display:none"' : ""} ${kind === "readonly" ? "readonly" : ""}>`;
        const passwordMarkup =
          kind === "opacity" ? `<div style="opacity:0">${password}</div>` : password;
        const action =
          kind === "segmented"
            ? "/segmented/challenge"
            : providerUsername
              ? "/sso/password"
              : kind === "username"
                ? "/password"
                : kind === "cross-action"
                  ? `https://other.example.test:${server.port}/accepted`
                  : "/accepted";
        const extra = kind === "override" ? 'formaction="https://other.example.test/steal"' : "";
        const handler =
          kind === "serialize-only"
            ? `onsubmit="event.preventDefault();new FormData(this)"`
            : kind === "ajax"
              ? `onsubmit="event.preventDefault();fixtureFetch(this.action,{method:'POST',body:new URLSearchParams(new FormData(this))}).then(()=>document.body.dataset.ajax='complete')"`
              : kind === "submit-mutate"
                ? `onsubmit="this.action='https://other.example.test:${server.port}/accepted'"`
                : kind === "formdata-mutate"
                  ? `onformdata="this.action='https://other.example.test:${server.port}/accepted'"`
                  : kind === "prevent"
                    ? 'onsubmit="event.preventDefault()"'
                    : "";
        const authenticator =
          options.totp && kind !== "segmented" && kind !== "username" && kind !== "password"
            ? '<input name="totp" type="text" autocomplete="one-time-code" inputmode="numeric">'
            : "";
        const formBody =
          kind === "cross-frame"
            ? `<iframe src="https://other.example.test:${server.port}/standard"></iframe>`
            : `<form method="${kind === "get" ? "GET" : "POST"}" action="${action}" ${handler}>${username}${passwordMarkup}${authenticator}<button type="submit" ${extra}>Continue</button></form>`;
        const frameMarkup = `<iframe title="Same-origin sign-in" src="${kind === "same-frame-focus" ? "/frame-focus-child" : kind === "same-frame-shadow" ? "/open-shadow" : kind === "same-frame-listener-delay" ? "/frame-listener-delay" : "/standard"}" style="width:${kind === "same-frame-ambiguous" ? 320 : 600}px;height:350px;border:0;${kind === "same-frame-hidden" ? "display:none" : kind === "same-frame-offscreen" ? "position:absolute;left:-900px" : kind === "same-frame-transform" ? "transform:rotate(180deg)" : ""}"></iframe>`;
        const body =
          kind.startsWith("open-shadow") || kind === "closed-shadow"
            ? `<div id="shadow-host" ${kind === "open-shadow-hidden" ? 'style="opacity:0"' : ""}></div>${kind === "open-shadow-covered" ? '<div style="position:fixed;inset:0;z-index:9999;background:white"></div>' : ""}`
            : kind.startsWith("same-frame")
              ? `${frameMarkup}${kind === "same-frame-ambiguous" ? frameMarkup : ""}${kind === "same-frame-focus" ? '<button id="focus-trap">Focus trap</button>' : ""}${kind === "same-frame-covered" ? '<div style="position:fixed;inset:0;z-index:9999;background:white"></div>' : kind === "same-frame-cross-overlay" ? '<iframe sandbox srcdoc="<p>Untrusted opaque-origin overlay</p>" style="position:fixed;inset:0;z-index:9999;width:100vw;height:100vh;border:0"></iframe>' : ""}`
              : formBody;
        return new Response(
          `<!doctype html><title>Local form fixture</title>${kind === "spa" ? '<div id="app"></div>' : body}<script>
          ${networkWitness}
          ${kind === "spa" ? `setTimeout(()=>{document.querySelector('#app').innerHTML=${JSON.stringify(body)}},150);` : ""}
          ${kind.startsWith("open-shadow") || kind === "closed-shadow" ? `let root=document.querySelector('#shadow-host').attachShadow({mode:'${kind === "closed-shadow" ? "closed" : "open"}'});${kind === "open-shadow-nested" ? "const nested=document.createElement('section');root.append(nested);root=nested.attachShadow({mode:'open'});" : ""}root.innerHTML=${JSON.stringify(kind === "open-shadow-frame" ? frameMarkup : formBody)};root.addEventListener('input',event=>{if(event.target.tagName==='INPUT')event.target.setAttribute('value',event.target.value)});${kind === "open-shadow-wide" ? "for(let i=0;i<33;i++){const extra=document.createElement('section');document.body.append(extra);extra.attachShadow({mode:'open'})}" : ""}` : ""}
          ${kind === "frame-focus-child" ? `document.addEventListener('focusin',()=>parent.document.querySelector('#focus-trap').focus());` : ""}
          ${kind === "workers" ? `const denied=(create)=>new Promise(resolve=>{try{const worker=create();worker.onerror=event=>{event.preventDefault();resolve(true)};setTimeout(()=>resolve(false),200)}catch{resolve(true)}});fixtureTrack(Promise.all([denied(()=>new Worker('/fixture/worker.js')),denied(()=>new SharedWorker('/fixture/worker.js')),navigator.serviceWorker.register('/fixture/worker.js').then(()=>false,()=>true),Promise.resolve(window.open('https://other.example.test:${server.port}/popup')===null)]).then(results=>fixtureFetch('/fixture/policy-proof?blocked='+results.filter(Boolean).length)));` : ""}
          document.addEventListener('input', () => { fixtureFetch('/fixture/input', {method:'POST',keepalive:true}); ${kind === "mutate" ? "document.querySelector('form').method='GET';" : ""} ${kind === "attribute" ? "for(const input of document.querySelectorAll('input'))input.setAttribute('value',input.value);" : ""} });
        </script>`,
          {
            headers: {
              "content-type": "text/html; charset=utf-8",
              "cache-control": "no-store",
            },
          },
        );
      },
    });
    if (options.oidc) {
      try {
        if (!options.totp) throw new Error("OIDC_AUTHENTICATOR_REQUIRED");
        oidc = await startKeycloak(server.port!, sample, options.totp);
      } catch (error) {
        await server.stop(true);
        throw error;
      }
    }
    return {
      origin: `https://login.example.test:${server.port}`,
      port: server.port!,
      spki,
      counters,
      sample: () => ({ ...sample }),
      async stop() {
        await server.stop(true);
        await rm(scratch, { recursive: true, force: true });
        await oidc?.stop();
      },
    };
  } catch (error) {
    await rm(scratch, { recursive: true, force: true });
    throw error;
  }
}
