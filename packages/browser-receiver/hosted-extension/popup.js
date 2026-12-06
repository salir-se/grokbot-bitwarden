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

async function load(kind, extra = {}) {
  if (busy) return;
  busy = true;
  reset.disabled = connect.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({
      channel: "gbb-hosted-receiver-v1",
      kind,
      ...extra,
    });
    if (!result?.ok || !/^[a-f0-9]{64}$/.test(result.fingerprint)) throw new Error("unavailable");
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
  } catch {
    current = null;
    feedback.textContent = "The receiver could not be reached. Close this panel and try again.";
  } finally {
    busy = false;
    reset.disabled = connect.disabled = false;
  }
}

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
