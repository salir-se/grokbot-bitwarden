import type {
  AuthorityPublicConfiguration,
  CheckpointSubmission,
  SignedBootstrapCapsule,
  SignedCheckpointAck,
  SignedLiveLease,
} from "@salir/gbb-common";

import type { KeyAuthorityPort, ReceiverBridgePort } from "./controller.ts";

async function json(response: Response): Promise<Record<string, unknown>> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("PRIVATE_CHANNEL_UNAVAILABLE");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 16384) throw new Error("PRIVATE_CHANNEL_UNAVAILABLE");
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!value || typeof value !== "object" || Array.isArray(value) || !response.ok)
      throw new Error("PRIVATE_CHANNEL_UNAVAILABLE");
    return value;
  } catch {
    throw new Error("PRIVATE_CHANNEL_UNAVAILABLE");
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
async function post(
  socket: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
  deadline = 4000,
): Promise<Record<string, unknown>> {
  const encoded = JSON.stringify(body);
  if (new TextEncoder().encode(encoded).length > 16384)
    throw new Error("PRIVATE_CHANNEL_UNAVAILABLE");
  try {
    return await json(
      await fetch("http://private.local" + path, {
        unix: socket,
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: encoded,
        signal: AbortSignal.timeout(deadline),
      }),
    );
  } catch {
    throw new Error("PRIVATE_CHANNEL_UNAVAILABLE");
  }
}
export function authorityClient(
  socket: string,
  configuration: AuthorityPublicConfiguration,
): KeyAuthorityPort {
  return Object.freeze({
    configuration: Object.freeze({ ...configuration }),
    issueCapsule: async (enrollment_ref: string) =>
      (await post(socket, "/capsule", { enrollment_ref })) as unknown as SignedBootstrapCapsule,
    issueLease: async (enrollment_ref: string) =>
      (await post(socket, "/lease", { enrollment_ref })) as unknown as SignedLiveLease,
    checkpoint: async (submission: CheckpointSubmission) =>
      (await post(socket, "/checkpoint", submission)) as unknown as SignedCheckpointAck,
    status: async (user_id: string, connection_id: string) => {
      const value = await post(socket, "/status", { user_id, connection_id });
      if (!["active", "revoked", "unknown"].includes(String(value.status)))
        throw new Error("PRIVATE_CHANNEL_UNAVAILABLE");
      return value.status as "active" | "revoked" | "unknown";
    },
    revoke: async (enrollment_ref: string, expected_generation: number) =>
      (await post(socket, "/revoke", { enrollment_ref, expected_generation })) as unknown as {
        revoked: true;
        generation: number;
        cleanup_pending: boolean;
      },
  });
}
export function receiverBridgeClient(connection: {
  socket: string;
  token: string;
  host_instance_id: string;
}): ReceiverBridgePort {
  const access = { ...connection };
  return Object.freeze({
    command: (command: unknown) =>
      post(
        access.socket,
        "/command",
        { host_instance_id: access.host_instance_id, command },
        { authorization: `Bearer ${access.token}` },
        8000,
      ),
  });
}
export const controllerCommand = (
  connection: { socket: string; token: string; controller_instance_id: string },
  command: unknown,
) =>
  post(
    connection.socket,
    "/command",
    { controller_instance_id: connection.controller_instance_id, command },
    { authorization: `Bearer ${connection.token}` },
    12000,
  );
