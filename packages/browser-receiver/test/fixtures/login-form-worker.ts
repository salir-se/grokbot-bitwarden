export {};
declare const chrome: any;

Object.defineProperty(globalThis, "__gbbReceiverProof", {
  value: {
    async dispatch(url: string) {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.url !== url || tab.status !== "complete") return null;
      return chrome.tabs.sendMessage(tab.id, "score", { frameId: 0 }).catch(() => null);
    },
  },
});
