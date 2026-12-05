const fingerprint = document.getElementById("fingerprint");
const offer = document.getElementById("enrollment-offer");
const feedback = document.getElementById("status");
const reset = document.getElementById("reset");

async function load(kind) {
  reset.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ channel: "gbb-hosted-receiver-v1", kind });
    if (!result?.ok || !/^[a-f0-9]{64}$/.test(result.fingerprint)) throw new Error("unavailable");
    fingerprint.textContent = result.fingerprint.match(/.{1,4}/g).join(" ");
    offer.value = JSON.stringify(result.offer, null, 2);
    feedback.textContent = "Public identity ready. Protected fill remains unavailable.";
  } catch {
    fingerprint.textContent = "Receiver identity unavailable";
    offer.value = "";
    feedback.textContent = "The receiver could not be reached. Close this panel and try again.";
  } finally {
    reset.disabled = false;
  }
}

reset.addEventListener("click", () => {
  void load("reset");
});
void load("offer");
