import { fstatSync } from "node:fs";
import { chmod, lstat, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { LocalKeyAuthority } from "./authority.ts";

const MAX_BYTES = 16384;
const error = (status = 403) =>
  Response.json({ ok: false, error: { code: "AUTHORITY_DENIED" } }, { status });
function exact(value: unknown, fields: string[]): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== fields.length ||
    fields.some((key) => !Object.hasOwn(value, key))
  )
    throw new Error("INVALID");
}
function localEnvironment() {
  for (const key of ["APP_ENV", "GROKBOT_ENV", "CONFIG_PROFILE"]) {
    const value = process.env[key];
    if (value && !["local", "development", "test", "ci"].includes(value))
      throw new Error("LOCAL_ONLY");
  }
}
async function body(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("INVALID");
  const chunks: Uint8Array[] = [];
  let length = 0,
    timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reading = (async () => {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > MAX_BYTES) throw new Error("OVERSIZE");
        chunks.push(value);
      }
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    })();
    return await Promise.race([
      reading,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("INVALID")), 2000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Local socket permissions are the controller boundary; management is never exposed over HTTP. */
export async function serveAuthority(authority: LocalKeyAuthority, socket: string) {
  const path = resolve(socket);
  if (await lstat(path).catch(() => null)) throw new Error("SOCKET_EXISTS");
  const parent = await lstat(dirname(path));
  if (!parent.isDirectory() || parent.isSymbolicLink() || parent.mode & 0o077)
    throw new Error("PRIVATE_PARENT_REQUIRED");
  let pending = 0;
  const server = Bun.serve({
    unix: path,
    maxRequestBodySize: MAX_BYTES,
    error() {
      return error(500);
    },
    async fetch(request) {
      const route = new URL(request.url).pathname;
      if (
        request.method !== "POST" ||
        ![
          "/capsule",
          "/lease",
          "/checkpoint",
          "/status",
          "/revoke",
          "/fill/reserve",
          "/fill/finish",
          "/fill/status",
          "/discovery/revision",
          "/discovery/authorize",
        ].includes(route)
      )
        return error(404);
      if (pending >= 16) return error(429);
      pending++;
      try {
        const value = await body(request);
        if (route === "/discovery/revision") {
          exact(value, ["user_id", "connection_id"]);
          if (typeof value.user_id !== "string" || typeof value.connection_id !== "string")
            return error(400);
          return Response.json(
            await authority.discoveryRevision(value.user_id, value.connection_id),
          );
        }
        if (route === "/discovery/authorize") {
          exact(value, ["enrollment_ref", "request"]);
          if (typeof value.enrollment_ref !== "string") return error(400);
          return Response.json(
            await authority.authorizeDiscovery(value.enrollment_ref, value.request as never),
          );
        }
        if (route === "/fill/reserve" || route === "/fill/finish") {
          exact(value, ["enrollment_ref", route === "/fill/reserve" ? "prepared" : "receipt"]);
          if (typeof value.enrollment_ref !== "string") return error(400);
          return Response.json(
            route === "/fill/reserve"
              ? await authority.reserveFill(value.enrollment_ref, value.prepared as never)
              : await authority.finishFill(value.enrollment_ref, value.receipt as never),
          );
        }
        if (route === "/fill/status") {
          exact(value, ["user_id", "connection_id", "entry_id"]);
          if (
            ![value.user_id, value.connection_id, value.entry_id].every(
              (v) => typeof v === "string",
            )
          )
            return error(400);
          return Response.json(
            await authority.fillWitness(
              value.user_id as string,
              value.connection_id as string,
              value.entry_id as string,
            ),
          );
        }
        if (route === "/checkpoint") return Response.json(await authority.checkpoint(value));
        if (route === "/status") {
          exact(value, ["user_id", "connection_id"]);
          if (typeof value.user_id !== "string" || typeof value.connection_id !== "string")
            return error(400);
          return Response.json({
            status: await authority.status(value.user_id, value.connection_id),
          });
        }
        if (route === "/revoke") {
          exact(value, ["enrollment_ref", "expected_generation"]);
          if (
            typeof value.enrollment_ref !== "string" ||
            !Number.isSafeInteger(value.expected_generation)
          )
            return error(400);
          return Response.json(
            await authority.revoke(value.enrollment_ref, value.expected_generation as number),
          );
        }
        exact(value, ["enrollment_ref"]);
        if (typeof value.enrollment_ref !== "string") return error(400);
        return Response.json(
          await (route === "/capsule"
            ? authority.issueCapsule(value.enrollment_ref)
            : authority.issueLease(value.enrollment_ref)),
        );
      } catch (failure) {
        return error(failure instanceof Error && failure.message === "OVERSIZE" ? 413 : 403);
      } finally {
        pending--;
      }
    },
  });
  await chmod(path, 0o600);
  return {
    stop: async () => {
      await server.stop(true);
      await rm(path, { force: true });
    },
  };
}

export async function runAuthorityCli(args: string[]) {
  localEnvironment();
  if (
    args.length !== 5 ||
    args[0] !== "--local" ||
    args[1] !== "--state-dir" ||
    args[3] !== "--socket" ||
    !args[2] ||
    !args[4]
  )
    throw new Error("LOCAL_ONLY");
  for (const fd of [3, 4]) {
    const stat = fstatSync(fd);
    if (!stat.isFIFO() && !stat.isSocket()) throw new Error("MANAGEMENT_PIPE_REQUIRED");
  }
  process.umask(0o077);
  const authority = await LocalKeyAuthority.open({ directory: args[2] });
  let server: Awaited<ReturnType<typeof serveAuthority>> | undefined;
  const output = Bun.file(4).writer();
  try {
    server = await serveAuthority(authority, args[4]);
    console.log(
      JSON.stringify({
        ok: true,
        socket: resolve(args[4]),
        configuration: authority.configuration,
      }),
    );
    const reader = Bun.file(3).stream().getReader();
    let line: number[] = [],
      shutdown = false;
    try {
      while (!shutdown) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const byte of value) {
          if (byte !== 10) {
            if (line.length >= MAX_BYTES) throw new Error("MANAGEMENT_LIMIT");
            line.push(byte);
            continue;
          }
          let validId: string | undefined;
          let reply: Record<string, unknown> = { ok: false, error: { code: "AUTHORITY_DENIED" } };
          try {
            const command = JSON.parse(
              new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(line)),
            );
            if (
              typeof command?.id !== "string" ||
              !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
                command.id,
              )
            )
              throw new Error("INVALID");
            const { id, operation, ...value } = command;
            validId = id;
            if (operation === "provision") {
              const provision = await authority.provision(value);
              try {
                reply = {
                  id,
                  ok: true,
                  pairing_ref: provision.pairing_ref,
                  psk: provision.psk.expose((bytes) => Buffer.from(bytes).toString("base64")),
                };
              } finally {
                provision.psk.zeroize();
              }
            } else if (operation === "enroll")
              reply = { id, ok: true, ...(await authority.enroll(value)) };
            else if (operation === "setDiscoveryPolicy")
              reply = { id, ok: true, ...(await authority.setDiscoveryPolicy(value as never)) };
            else if (operation === "revoke") {
              exact(value, ["enrollment_ref", "expected_generation"]);
              if (
                typeof value.enrollment_ref !== "string" ||
                !Number.isSafeInteger(value.expected_generation)
              )
                throw new Error("INVALID");
              reply = {
                id,
                ok: true,
                ...(await authority.revoke(
                  value.enrollment_ref,
                  value.expected_generation as number,
                )),
              };
            } else if (operation === "shutdown") {
              exact(value, []);
              shutdown = true;
              reply = { id, ok: true };
            }
          } catch {
            /* Invalid commands return fixed metadata, never input or key material. */
          }
          if (!reply.ok && validId) reply.id = validId;
          line = [];
          output.write(JSON.stringify(reply) + "\n");
          await output.flush();
          if (shutdown) break;
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  } finally {
    authority.close();
    await server?.stop();
    await output.end();
  }
}

if (import.meta.main) {
  try {
    await runAuthorityCli(process.argv.slice(2));
    process.exit(0);
  } catch {
    console.error("key-authority: ERROR");
    process.exit(1);
  }
}
