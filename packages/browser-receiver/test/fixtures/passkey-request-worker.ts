export {};
declare const chrome: any;

const proxy = chrome.webAuthenticationProxy;
let owned = false;
let requests = 0;
let completionFailed = false;

// Keep Chrome's opaque request ID inside this disposable worker. Never inspect the challenge.
proxy.onGetRequest.addListener(({ requestId }: { requestId: number }) => {
  if (!owned) return;
  requests++;
  void proxy
    .completeGetRequest({
      requestId,
      error: { name: "NotAllowedError", message: "Local test declined the request" },
    })
    .catch(() => {
      completionFailed = true;
    });
});

Object.defineProperty(globalThis, "__gbbReceiverProof", {
  value: {
    async dispatch(command: string) {
      if (command === "attach" && !owned) {
        owned = (await proxy.attach()) === undefined;
        return owned;
      }
      if (command === "count") return completionFailed ? null : requests;
      if (command === "detach" && owned) {
        owned = false;
        return (await proxy.detach()) === undefined;
      }
      return false;
    },
  },
});
