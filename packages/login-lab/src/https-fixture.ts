import { createHash, createHmac, X509Certificate } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

/** Isolated browser component fixture. Never include these routes in a deployed application. */
export async function startHttpsLoginLab(
  options: { totp?: { secret: Uint8Array; digits: 6 | 8 } } = {},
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
        "subjectAltName=DNS:login.example.test,DNS:other.example.test",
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
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      tls: { key: Bun.file(key), cert: Bun.file(cert) },
      async fetch(request): Promise<Response> {
        const url = new URL(request.url);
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
        if (url.pathname === "/fixture/credential")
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
          if (url.hostname !== "login.example.test") counters.crossOriginPosts++;
          if (body.get("username") === sample.username && body.get("password") === sample.password)
            counters.matchingPosts++;
          if (
            options.totp &&
            body.get("username") === sample.username &&
            body.get("password") === sample.password
          ) {
            // Independent server verifier: accept only the current counter, never log the submitted code.
            const counter = Buffer.alloc(8);
            counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
            const digest = createHmac("sha1", options.totp.secret).update(counter).digest();
            const offset = digest[digest.length - 1]! & 15;
            const expected = String(
              (digest.readUInt32BE(offset) & 0x7fffffff) % 10 ** options.totp.digits,
            ).padStart(options.totp.digits, "0");
            if (body.get("totp") === expected) counters.matchingTotpPosts++;
          }
          if (body.get("password") === sample.password && !body.has("username"))
            counters.passwordPosts++;
          if (body.get("username") === sample.username && !body.has("password"))
            counters.usernamePosts++;
          if (
            url.pathname === "/password" &&
            body.get("username") === sample.username &&
            !body.has("password")
          )
            return new Response(
              `<!doctype html><title>Password step</title><form method="POST" action="/accepted"><input name="password" type="password" autocomplete="current-password"><button type="submit">Continue</button></form><script>${networkWitness}document.addEventListener('input',()=>fixtureFetch('/fixture/input',{method:'POST',keepalive:true}));</script>`,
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
        const kind = url.pathname.slice(1);
        const username =
          kind === "password" ? "" : `<input name="username" type="text" autocomplete="username">`;
        const password =
          kind === "username"
            ? ""
            : `<input name="password" type="${kind === "text-password" ? "text" : "password"}" autocomplete="current-password" ${kind === "hidden" ? 'style="display:none"' : ""} ${kind === "readonly" ? "readonly" : ""}>`;
        const passwordMarkup =
          kind === "opacity" ? `<div style="opacity:0">${password}</div>` : password;
        const action =
          kind === "username"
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
        const formBody =
          kind === "cross-frame"
            ? `<iframe src="https://other.example.test:${server.port}/standard"></iframe>`
            : `<form method="${kind === "get" ? "GET" : "POST"}" action="${action}" ${handler}>${username}${passwordMarkup}${options.totp ? '<input name="totp" type="text" autocomplete="one-time-code" inputmode="numeric">' : ""}<button type="submit" ${extra}>Continue</button></form>`;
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
    return {
      origin: `https://login.example.test:${server.port}`,
      port: server.port!,
      spki,
      counters,
      sample: () => ({ ...sample }),
      async stop() {
        await server.stop(true);
        await rm(scratch, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await rm(scratch, { recursive: true, force: true });
    throw error;
  }
}
