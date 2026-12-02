import { Receiver } from "./receiver.ts";

const receiver = new Receiver();
// Only the trusted host's private DevTools session can reach this worker facade; no message listener exists.
Object.defineProperty(globalThis, "__gbbReceiverProof", {
  value: Object.freeze({ dispatch: (command: unknown) => receiver.dispatch(command) }),
});
