import { APPLE_ACCOUNT } from "@salir/gbb-common/browser";

import { inspectApplePanel } from "../src/apple-panel.ts";
import { organizationPortal, organizationSignIn } from "../src/organization-sign-in.ts";
import "./cleanup.js";
import { readExamples, withExample } from "../src/teaching-example.ts";

const installedManifest = chrome.runtime.getManifest();
document.getElementById("installed-build").textContent =
  installedManifest.version_name ?? installedManifest.version;
const fingerprint = document.getElementById("fingerprint");
const offer = document.getElementById("enrollment-offer");
const feedback = document.getElementById("status");
const title = document.getElementById("status-title");
const description = document.getElementById("status-description");
const reset = document.getElementById("reset");
const connect = document.getElementById("connect");
const invitation = document.getElementById("invitation");
let busy = false;
let current = null;

const teachingExamplesStore = "gbb-teaching-v1";
const enable = document.getElementById("teach-enable");
const save = document.getElementById("teach-save");
const discard = document.getElementById("teach-discard");
const notice = document.getElementById("teach-notice");
const teachingStatus = document.getElementById("teach-status");
let revision = 0;
let posting = false;
let review = null;
const ownPopup = await chrome.tabs.getCurrent().then(
  (tab) => !tab,
  () => false,
);

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    !ownPopup ||
    message !== "gbb-teaching-focused-window" ||
    sender.id !== chrome.runtime.id ||
    sender.tab !== undefined ||
    sender.url !== chrome.runtime.getURL("background.js")
  )
    return;
  chrome.windows.getCurrent().then(
    (owner) =>
      reply(document.hasFocus() && document.visibilityState === "visible" ? owner.id : null),
    () => reply(null),
  );
  return true;
});

function describe(example) {
  const form = { post: "POST form", non_post: "Non-POST form", none: "No form" };
  return [
    example.role,
    example.kind + " input",
    form[example.form],
    "Autocomplete " + example.autocomplete,
  ].join(" · ");
}

function examples() {
  try {
    const records = readExamples(localStorage.getItem(teachingExamplesStore));
    document.getElementById("teach-count").textContent = String(records.length);
    document.getElementById("teach-examples").replaceChildren(
      ...records.map((record) => {
        const item = document.createElement("li");
        item.textContent = describe(record);
        return item;
      }),
    );
  } catch {
    notice.textContent = "Local storage is unavailable.";
  }
}

function display(state) {
  review = state?.id ? state : null;
  const ready = current?.state === "ready";
  enable.hidden = !!review;
  enable.disabled = !ready;
  save.hidden = review?.phase !== "review";
  discard.hidden = !review;
  if (!review)
    teachingStatus.textContent = ready
      ? "Teaching is off."
      : "Connect and unlock Bitwarden to start.";
  else {
    const remaining = Math.max(0, Math.ceil((review.expiresAt - Date.now()) / 1000));
    const message = review.example ? describe(review.example) : "Waiting for a suggestion";
    teachingStatus.textContent = review.origin + " · " + remaining + " s · " + message;
  }
}

async function teach(kind, extra = {}) {
  if (posting) return;
  const change = kind !== "teach-status";
  const request = ++revision;
  if (change) {
    posting = true;
    notice.textContent = "";
  }
  try {
    const result = await chrome.runtime.sendMessage({
      channel: "gbb-hosted-receiver-v1",
      kind,
      ...extra,
    });
    if (request !== revision) return;
    if (!result?.ok) throw new Error("unavailable");
    if (kind === "teach-save") {
      const records = withExample(localStorage.getItem(teachingExamplesStore), result.example);
      localStorage.setItem(teachingExamplesStore, JSON.stringify(records));
      examples();
      notice.textContent = "Example saved in this browser.";
    }
    display(result);
  } catch {
    if (request !== revision) return;
    display(null);
    notice.textContent = "Example unavailable. Check the active page and try again.";
  } finally {
    if (request === revision) posting = false;
  }
}

enable.addEventListener("click", () => {
  if (current?.state === "ready") void teach("teach-enable", { fingerprint: current.fingerprint });
});
save.addEventListener("click", () => {
  if (review?.phase === "review") void teach("teach-save", { id: review.id });
});
discard.addEventListener("click", () => {
  if (review) void teach("teach-discard", { id: review.id });
});
document.getElementById("teach-clear").addEventListener("click", () => {
  if (!ownPopup) return;
  try {
    localStorage.removeItem(teachingExamplesStore);
    examples();
    notice.textContent = "Local examples cleared.";
  } catch {
    notice.textContent = "Unable to clear local examples.";
  }
});
if (ownPopup) examples();
else document.querySelector(".teaching").remove();

function stopReview() {
  revision++;
  posting = false;
  current = null;
  display(null);
}

async function load(kind, extra = {}) {
  if (busy) return;
  busy = true;
  if (kind !== "offer") stopReview();
  reset.disabled = connect.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({
      channel: "gbb-hosted-receiver-v1",
      kind,
      ...extra,
    });
    if (!result?.ok || !/^[a-f0-9]{64}$/.test(result.fingerprint)) throw new Error("unavailable");
    invitation.disabled = reset.disabled = connect.disabled = false;
    current = result;
    fingerprint.textContent = result.fingerprint.match(/.{1,4}/g).join(" ");
    offer.value = JSON.stringify(result.offer, null, 2);
    const states = {
      disconnected: [
        "Pair this browser",
        "Ask Grok Bot for a fresh browser invitation and paste it here.",
      ],
      connecting: ["Connecting…", "Waiting for your access page to recognize this browser."],
      waiting_confirmation: [
        "Finishing browser binding…",
        "Your six-digit confirmation authorized this connection. The browser acknowledgment is automatic.",
      ],
      confirmation_required: [
        "A fresh code is needed",
        "Disconnect and reconnect Bitwarden on your access page, then give Grok Bot the new six-digit code.",
      ],
      source_locked: [
        "Browser paired",
        "Open your access page and unlock Bitwarden to approve a fill.",
      ],
      ready: [
        "Ready for approved fills",
        "Grok Bot can request login, password or TOTP fields. Your access page controls each release.",
      ],
    };
    const copy = states[result.state] ?? states.disconnected;
    title.textContent = copy[0];
    description.textContent = copy[1];
    feedback.textContent = result.state === "ready" ? "Connected to your access page." : copy[1];
    if (result.state === "ready") void teach("teach-status");
    else stopReview();
  } catch {
    stopReview();
    invitation.disabled = true;
    title.textContent = "Receiver unavailable";
    description.textContent = feedback.textContent =
      "The receiver could not be reached. Close this panel and try again.";
  } finally {
    busy = false;
  }
}

if (ownPopup) {
  document.getElementById("connect-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const value = invitation.value.trim();
    invitation.value = "";
    void load("connect", { invitation: value });
  });
  reset.addEventListener("click", () => {
    void load("reset");
  });
  void load("offer");
  setInterval(() => {
    void load("offer");
  }, 1000);
} else {
  title.textContent = "Open the receiver from Chrome";
  description.textContent =
    "Close this tab. On the Chrome toolbar, select Extensions, then Grok Bot Bitwarden Receiver. Enter the invitation only in that popup.";
  document
    .querySelectorAll("main > :not(header, .status), #check-updates, #update-status")
    .forEach((element) => element.remove());
}

const updateStatus = document.getElementById("update-status");
const checkUpdates = document.getElementById("check-updates");
async function showUpdate(manual) {
  checkUpdates.disabled = true;
  updateStatus.textContent = "Checking for updates…";
  const result = await chrome.runtime
    .sendMessage(manual ? "gbb-update-check" : "gbb-update-status")
    .catch(() => null);
  const messages = {
    automatic: "Chrome manages automatic updates.",
    current: "Up to date.",
    manual: `Version ${result?.version} available. Verify the setup page ZIP, replace the unpacked folder, reload and pair again.`,
    different:
      "The staging build differs. Verify the release on the setup page before replacing this unpacked build.",
    required: `Update required. Install the verified ${result?.version} ZIP from the setup page, reload and pair again.`,
    available: `Version ${result?.version} available. Chrome will install it automatically.`,
    updating: `Chrome will apply ${result?.version} after current operations finish. Pair again after the update.`,
    throttled: "Chrome limited update checks. Try again later.",
  };
  updateStatus.textContent =
    messages[result?.state] ?? "Update check unavailable. Try again later.";
  checkUpdates.disabled = result?.state === "updating";
}
if (ownPopup) {
  checkUpdates.addEventListener("click", () => void showUpdate(true));
  void showUpdate(false);
}

async function showOrganizationSignIn() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url?.startsWith("https://")) return;
  const origin = new URL(tab.url).origin;
  const provider = organizationPortal(origin);
  if (!provider) return;
  const entry = document.getElementById("organization-url");
  const status = document.getElementById("organization-status");
  const open = document.getElementById("organization-open");
  document.getElementById("organization-title").textContent = provider + " organization sign-in";
  entry.placeholder = provider === "Okta" ? "your-company.okta.com" : "your-company.onelogin.com";
  entry.addEventListener("input", () => {
    status.textContent = "";
  });
  open.addEventListener("click", async (event) => {
    if (!event.isTrusted || !document.hasFocus() || open.disabled) return;
    const url = organizationSignIn(origin, entry.value);
    if (!url) {
      status.textContent =
        "Enter your " +
        provider +
        " company host or HTTPS address ending in /login. Leave out extra paths and parameters.";
      entry.focus();
      return;
    }
    open.disabled = true;
    try {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (
        active?.id !== tab.id ||
        active.url !== tab.url ||
        active.pendingUrl ||
        !document.hasFocus()
      )
        throw Error();
      await chrome.tabs.create({ url, active: true });
    } catch {
      status.textContent =
        "Could not open sign-in. Return to the provider page and reopen the extension.";
      open.disabled = false;
    }
  });
  document.getElementById("organization").hidden = false;
}
if (ownPopup) void showOrganizationSignIn().catch(() => {});

const preview = document.getElementById("preview-fields");
const previewStatus = document.getElementById("preview-status");
if (ownPopup) {
  const hideButton = document.getElementById("preview-hide");
  function resetPreview() {
    hideButton.hidden = true;
    previewStatus.replaceChildren();
  }
  let dismiss;
  async function checkFields(event) {
    if (!event.isTrusted || !document.hasFocus()) return;
    preview.disabled = true;
    clearTimeout(dismiss);
    const hide = event.currentTarget === hideButton;
    resetPreview();
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !tab.url?.startsWith("https://")) throw Error();
      const frame = await chrome.webNavigation.getFrame({ tabId: tab.id, frameId: 0 });
      if (!frame?.documentId || frame.url !== tab.url) throw Error();
      const panel =
        new URL(tab.url).origin === APPLE_ACCOUNT
          ? await inspectApplePanel(
              chrome,
              tab.id,
              await chrome.webNavigation.getAllFrames({ tabId: tab.id }),
            )
          : null;
      const rows = await chrome.tabs.sendMessage(
        tab.id,
        hide ? "gbb-preview-hide" : "gbb-preview-show",
        {
          frameId: panel?.frameId ?? 0,
          documentId: panel?.documentId ?? frame.documentId,
        },
      );
      if (hide) return;
      if (!Array.isArray(rows)) throw Error();
      if (!rows.length) {
        previewStatus.textContent =
          "No login fields detected. Open the sign-in form and check again.";
        return;
      }
      for (const row of rows) {
        const line = document.createElement("div");
        line.textContent = row;
        previewStatus.append(line);
      }
      hideButton.hidden = false;
      dismiss = setTimeout(resetPreview, 15000);
    } catch {
      previewStatus.textContent = "Open an HTTPS sign-in page and reload it before checking.";
    } finally {
      preview.disabled = false;
    }
  }
  preview.addEventListener("click", checkFields);
  hideButton.addEventListener("click", checkFields);
}
