/** Host controller orchestration and opaque metadata ports; credentials and live keys belong to the receiver. */
export { OpaqueController } from "./controller.ts";
export type { ControllerOptions, KeyAuthorityPort, ReceiverBridgePort } from "./controller.ts";
export { authorityClient, controllerCommand, receiverBridgeClient } from "./clients.ts";
