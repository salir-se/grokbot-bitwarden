import { timingSafeEqual } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { AuthorityPublicConfiguration, FillContext } from "@salir/gbb-common";
import { openSqliteRepository } from "@salir/gbb-common/repository/sqlite";

import { type BrowserHostOptions, startBrowserHost } from "./browser-host.ts";
import { authorityClient, controllerCommand, receiverBridgeClient } from "./clients.ts";
import { OpaqueController } from "./controller.ts";
import {
  exact,
  localOnly,
  managementFrames,
  privateDirectory,
  readJsonBody,
  singlePrivateFrame,
  socketServer,
} from "./private-ipc.ts";

declare const GBB_EMBEDDED_MIGRATIONS: Array<{ name: string; content: string }> | undefined;
async function migrations() {
  if (typeof GBB_EMBEDDED_MIGRATIONS === "undefined") throw new Error("BUILD_REQUIRED");
  const directory = await mkdtemp(join(tmpdir(), "gbb-controller-migrations-"));
  try {
    await privateDirectory(join(directory, "meta"));
    for (const entry of GBB_EMBEDDED_MIGRATIONS) {
      if (!/^(?:\d{4}_[a-z0-9_]+\.sql|meta\/_journal\.json)$/.test(entry.name))
        throw new Error("BUILD_REQUIRED");
      await writeFile(join(directory, entry.name), entry.content, { mode: 0o600 });
    }
    return directory;
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
function identifier(frame: Record<string, unknown>): number {
  if (!Number.isSafeInteger(frame.id) || Number(frame.id) < 1 || Number(frame.id) > 1000000000)
    throw new Error("IPC_INVALID");
  return Number(frame.id);
}
function string(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 4096 || value.includes("\0"))
    throw new Error("IPC_INVALID");
  return value;
}
const rejected = (status = 400) =>
  Response.json({ ok: false, error: { code: "INVALID_ARGUMENT" } }, { status });

export async function runControllerCli(args: string[]) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(
      "gbb-controller: local-sealed-v1 start | browser-host | status | shutdown; private management pipes required",
    );
    return;
  }
  localOnly();
  const role = args[0];
  if (role === "status" || role === "shutdown") {
    if (args.length !== 4 || args[1] !== "--local" || args[2] !== "--socket")
      throw new Error("LOCAL_ONLY");
    const access = await singlePrivateFrame();
    exact(access, ["token", "controller_instance_id"]);
    const reply = await controllerCommand(
      {
        socket: string(args[3]),
        token: string(access.token),
        controller_instance_id: string(access.controller_instance_id),
      },
      { operation: role === "status" ? "health" : "shutdown" },
    );
    console.log(JSON.stringify(reply));
    return;
  }
  if (
    !["start", "browser-host"].includes(String(role)) ||
    args.length !== 6 ||
    args[1] !== "--local" ||
    args[2] !== "--state-dir" ||
    args[4] !== "--socket"
  )
    throw new Error("LOCAL_ONLY");
  const state = resolve(string(args[3])),
    socket = resolve(string(args[5]));
  await privateDirectory(state);
  let controller: OpaqueController | undefined;
  let host: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
  let server: Awaited<ReturnType<typeof socketServer>> | undefined;
  let migrationDirectory: string | undefined;
  let configured = false,
    stopping = false;
  const abort = new AbortController();
  const signal = () => abort.abort();
  process.on("SIGTERM", signal);
  process.on("SIGINT", signal);
  try {
    await managementFrames(async (raw) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("IPC_INVALID");
      const frame = raw as Record<string, unknown>;
      const id = identifier(frame);
      if (!configured) {
        exact(frame, ["id", "operation", "configuration"]);
        if (frame.operation !== "configure") throw new Error("IPC_INVALID");
        const value = frame.configuration;
        if (role === "browser-host") {
          exact(value, [
            "extension",
            "profileDirectory",
            "expectedArtifactSha256",
            "authorityId",
            "user_id",
            "connection_id",
            "chromiumBin",
          ]);
          const options = { ...value, socket } as unknown as BrowserHostOptions;
          host = await startBrowserHost(options);
          configured = true;
          console.log(
            JSON.stringify({ ok: true, role: "browser-host", peer_credentials_verified: false }),
          );
          return { reply: { id, ok: true, connection: host.connection } };
        }
        exact(value, [
          "profile",
          "user_id",
          "connection_id",
          "enrollment_ref",
          "artifact_sha256",
          "authority",
          "broker",
        ]);
        const auth = value.authority;
        exact(auth, ["socket", "configuration"]);
        const broker = value.broker;
        exact(broker, ["socket", "token", "host_instance_id"]);
        const roots = auth.configuration;
        exact(roots, ["authority_id", "signing_public_key", "sealing_public_key"]);
        migrationDirectory = await migrations();
        controller = new OpaqueController({
          profile: value.profile as "local-sealed-v1",
          user_id: string(value.user_id),
          connection_id: string(value.connection_id),
          enrollment_ref: string(value.enrollment_ref),
          artifact_sha256: string(value.artifact_sha256),
          authority: authorityClient(
            string(auth.socket),
            roots as unknown as AuthorityPublicConfiguration,
          ),
          bridge: receiverBridgeClient({
            socket: string(broker.socket),
            token: string(broker.token),
            host_instance_id: string(broker.host_instance_id),
          }),
          journal: (options) =>
            openSqliteRepository(join(state, "metadata.sqlite"), migrationDirectory!, options),
        });
        const instance = crypto.randomUUID(),
          token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
        let pending = 0;
        server = await socketServer(socket, async (request) => {
          const received = request.headers.get("authorization") ?? "";
          const expected = `Bearer ${token}`;
          if (
            received.length !== expected.length ||
            !timingSafeEqual(Buffer.from(received), Buffer.from(expected))
          )
            return rejected(401);
          if (stopping || new URL(request.url).pathname !== "/command" || request.method !== "POST")
            return rejected(404);
          if (pending >= 16) return rejected(429);
          pending++;
          try {
            const envelope = await readJsonBody(request);
            exact(envelope, ["controller_instance_id", "command"]);
            if (envelope.controller_instance_id !== instance) return rejected(403);
            if (JSON.stringify(envelope.command) === '{"operation":"shutdown"}') {
              stopping = true;
              void controller!.close();
              setTimeout(() => abort.abort(), 25);
              return Response.json({ ok: true, stopping: true });
            }
            return Response.json(await controller!.dispatch(envelope.command));
          } catch {
            return rejected();
          } finally {
            pending--;
          }
        });
        configured = true;
        console.log(
          JSON.stringify({ ok: true, role: "controller", peer_credentials_verified: false }),
        );
        return {
          reply: { id, ok: true, connection: { socket, token, controller_instance_id: instance } },
        };
      }
      if (frame.operation === "shutdown") {
        exact(frame, ["id", "operation"]);
        stopping = true;
        return { reply: { id, ok: true }, stop: true };
      }
      if (role === "browser-host" && frame.operation === "prepareEnrollment") {
        exact(frame, ["id", "operation"]);
        return { reply: { id, ok: true, offer: await host!.management.prepareEnrollment() } };
      }
      if (role === "browser-host" && frame.operation === "createFillTarget") {
        exact(frame, ["id", "operation", "context", "url"]);
        return {
          reply: {
            id,
            ok: true,
            target: await host!.management.createFillTarget({
              context: frame.context as FillContext,
              url: string(frame.url),
            }),
          },
        };
      }
      if (role === "start" && frame.operation === "openContext") {
        exact(frame, ["id", "operation", "context"]);
        return {
          reply: { id, ok: true, context_ref: controller!.management.openContext(frame.context) },
        };
      }
      if (role === "start" && frame.operation === "authorizeRetry") {
        exact(frame, ["id", "operation", "authorization"]);
        return {
          reply: { id, ok: true, ...controller!.management.authorizeRetry(frame.authorization) },
        };
      }
      if (role === "start" && frame.operation === "resumeRequests") {
        exact(frame, ["id", "operation"]);
        return { reply: { id, ok: true, ...(await controller!.management.resumeRequests()) } };
      }
      return { reply: { id, ok: false, error: { code: "INVALID_ARGUMENT" } } };
    }, abort.signal);
  } finally {
    process.off("SIGTERM", signal);
    process.off("SIGINT", signal);
    await server?.stop();
    await controller?.close();
    await host?.management.stop();
    if (migrationDirectory) await rm(migrationDirectory, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  try {
    await runControllerCli(process.argv.slice(2));
    process.exit(0);
  } catch {
    console.error("gbb-controller: ERROR");
    process.exit(1);
  }
}
