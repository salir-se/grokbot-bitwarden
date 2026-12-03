declare const chrome: any;
Object.defineProperty(globalThis, "__gbbStealFixtureFocus", {
  value: () => {
    document.querySelector<HTMLElement>("#focus-trap")?.focus();
    return { ok: true };
  },
});
function requestsSettled(): Promise<void> {
  return new Promise((resolve, reject) => {
    const observer = new MutationObserver(check);
    const timer = setTimeout(() => {
      observer.disconnect();
      reject(new Error("FIXTURE_REQUESTS_PENDING"));
    }, 3000);
    function check() {
      if (Number(document.documentElement.dataset.fixturePending ?? 0) !== 0) return;
      clearTimeout(timer);
      observer.disconnect();
      resolve();
    }
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-fixture-pending"],
    });
    check();
  });
}
const send = chrome.runtime.sendMessage.bind(chrome.runtime);
chrome.runtime.sendMessage = async (message: any) => {
  // Finish prior input requests before a later effect can navigate away from this document.
  if (message?.channel === "gbb-dom-authorize-v1") await requestsSettled();
  const response = await send(message);
  if (
    location.pathname === "/cleanup-race" &&
    message?.channel === "gbb-dom-authorize-v1" &&
    message.effect === 2 &&
    response?.allowed
  )
    await new Promise((resolve) => setTimeout(resolve, 100));
  return response;
};
// Test-only independent boolean witness; never bundled with the receiver artifact.
function allInputs(root: Document | ShadowRoot): HTMLInputElement[] {
  const inputs = Array.from(root.querySelectorAll("input"));
  for (const host of root.querySelectorAll("*"))
    if (host.shadowRoot) inputs.push(...allInputs(host.shadowRoot));
  return inputs;
}
chrome.runtime.onMessage.addListener(
  (message: unknown, sender: any, reply: (value: unknown) => void) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message === "component-requests-settled") {
      void requestsSettled().then(
        () => reply({ settled: true }),
        () => reply({ settled: false }),
      );
      return true;
    }
    if (message !== "component-dom-witness") return;
    reply({
      focused: document.hasFocus(),
      ownInput: document.activeElement?.tagName === "INPUT",
      parentFrame:
        window === window.top ||
        parent.document.activeElement?.isSameNode(window.frameElement) === true,
      parentReference:
        window === window.top || parent.document.activeElement === window.frameElement,
      visible: document.visibilityState === "visible",
      clean: allInputs(document).every(
        (input) => input.value === "" && input.defaultValue === "" && !input.hasAttribute("value"),
      ),
    });
  },
);
