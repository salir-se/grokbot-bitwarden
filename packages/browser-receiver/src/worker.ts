import { Receiver, type ReceiverOptions } from "./receiver.ts";

declare const GBB_LOCAL_CONFIG: ReceiverOptions | undefined;
const receiver = new Receiver(
  undefined,
  undefined,
  typeof GBB_LOCAL_CONFIG === "undefined" ? {} : GBB_LOCAL_CONFIG,
);
// Only the trusted host's private DevTools session can reach this worker facade; no message listener exists.
Object.defineProperty(globalThis, "__gbbReceiverProof", {
  value: Object.freeze({ dispatch: (command: unknown) => receiver.dispatch(command) }),
});
