import type { ChromiumTransport } from "../../packages/fill-executor/src/chromium-pipe.ts";
import { hetznerEntry } from "./verification.ts";

const terraform = "https://app.terraform.io/login";
const handoff = "/users/auth/hcp?silent_auth=true";
export function preparationFor(entry: string) {
  if (entry === terraform) return "terraform";
  if (entry === hetznerEntry) return "verification";
  throw Error("UNREVIEWED_ENTRY");
}

interface PausedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  postData?: string | undefined;
}

// Never log the body or return form data. Only the two hidden inputs of the
// signed-out session check are eligible. A different target or added key fails closed.
export function permitsHandoff(origin: string, request: PausedRequest) {
  const headers = new Headers(request.headers);
  return (
    request.method === "POST" &&
    request.url === origin + handoff &&
    headers.get("origin") === origin &&
    headers.get("content-type") === "application/x-www-form-urlencoded" &&
    !!request.postData &&
    request.postData.length <= 1024 &&
    /^_method=post&authenticity_token=(?:[a-zA-Z0-9_~-]|%2[Bb]|%2[Ff]|%3[Dd])+$/.test(
      request.postData,
    )
  );
}

export async function prepareNavigation(
  browser: ChromiumTransport,
  worker: string,
  page: string,
  entry: string,
  mode: ReturnType<typeof preparationFor>,
) {
  const state = { allowed: false };
  if (mode === "verification") return state;
  if (entry !== terraform && !/^https:\/\/login\.example\.test:\d+\/login$/.test(entry))
    throw Error("UNREVIEWED_ENTRY");
  const { origin, hostname } = new URL(entry);
  const target = origin + handoff;
  const blank = (await browser.call("Page.getFrameTree", {}, page)).frameTree.frame;
  if (blank.url !== "about:blank" || !browser.onEvent) throw Error("PREPARATION_UNAVAILABLE");

  // Pause the one possible document request *before* adding an exception to
  // the disposable tab's two existing rules. No other tab or resource qualifies.
  let attempted = false,
    onEntry = false;
  await browser.call("Page.enable", {}, page);
  browser.onEvent(({ method, sessionId, params }) => {
    if (sessionId !== page || !params) return;
    // Calling into a navigating renderer while Fetch is paused can deadlock.
    // Bind the previous committed document before deciding on a request.
    if (method === "Page.frameNavigated" && !params.frame.parentId)
      onEntry =
        params.frame.id === blank.id && params.frame.url === entry && !params.frame.unreachableUrl;
    if (
      method === "Page.navigatedWithinDocument" &&
      params.frameId === blank.id &&
      params.url !== entry
    )
      onEntry = false;
    if (method !== "Fetch.requestPaused") return;
    const { request, requestId, frameId, resourceType } = params;
    const continueRequest = () => browser.call("Fetch.continueRequest", { requestId }, page);
    const deny = () =>
      browser.call("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, page);
    async function decide() {
      if (request.method === "GET" || request.method === "HEAD") return continueRequest();
      if (attempted) return deny();
      attempted = true;
      try {
        if (
          !onEntry ||
          frameId !== blank.id ||
          resourceType !== "Document" ||
          !permitsHandoff(origin, request)
        )
          return await deny();
        await continueRequest();
        state.allowed = true;
      } finally {
        // Fetch keeps denying repeats while Chrome removes the tab exception.
        await browser.call(
          "Runtime.evaluate",
          {
            expression: "chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:[3]})",
            awaitPromise: true,
          },
          worker,
        );
      }
    }
    void decide().catch(() => deny().catch(() => {}));
  });
  await browser.call(
    "Fetch.enable",
    {
      patterns: [
        {
          urlPattern: origin + "/users/auth/hcp*",
          resourceType: "Document",
          requestStage: "Request",
        },
      ],
    },
    page,
  );
  const condition = {
    resourceTypes: ["main_frame"],
    requestMethods: ["post"],
    urlFilter: "|" + target + "|",
    isUrlFilterCaseSensitive: true,
    initiatorDomains: [hostname],
  };
  const installed = await browser.call(
    "Runtime.evaluate",
    {
      expression: `(async()=>{
      const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
      const api=chrome.declarativeNetRequest;
      if(tab.url!=="about:blank"||(await api.getSessionRules()).length!==2)return false;
      await api.updateSessionRules({addRules:[{id:3,priority:2,action:{type:"allow"},condition:{...${JSON.stringify(condition)},tabIds:[tab.id]}}]});
      return true;
    })()`,
      awaitPromise: true,
      returnByValue: true,
    },
    worker,
  );
  if (installed.result?.value !== true) throw Error("PREPARATION_UNAVAILABLE");
  return state;
}
