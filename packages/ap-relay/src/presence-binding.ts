import type { DurableObjectState } from "@cloudflare/workers-types";

import {
  internalRequest,
  parseGuardCommand,
  peerStub,
  type PresenceCommand,
} from "./core/presence-control.ts";
import {
  buildGuardErrorEnvelope,
  evaluateGuardCheck,
  getGuardDiagnostics,
  recordGuardOutcome,
  updateGuardPolicy,
} from "./core/request-guard.ts";
import type { RelayEnv } from "./durable-objects.ts";

interface Binding {
  command: PresenceCommand;
  revoked: boolean;
}
/** One connection's durable authority; generation/revocation and guard evidence are never expired with a lease. */
export class PresenceBindingDurableObject {
  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: RelayEnv,
    private readonly now = Date.now,
  ) {}

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (request.method !== "POST") return new Response(null, { status: 404 });

    if (path.startsWith("/guard/")) {
      return await this.handleGuard(path, request);
    }

    const value = (await request.json()) as PresenceCommand & {
      fingerprint?: string;
      relaySession?: string;
      epoch?: string;
      receiver?: string;
    };
    if (path === "/control") {
      if (value.action === "register") {
        const proof = await peerStub(this.env, value.receiver).fetch(
          internalRequest("/has-session", value),
        );
        if (proof.status !== 204)
          return new Response(null, { status: proof.status === 503 ? 503 : 403 });
      }
      const accepted = await this.ctx.blockConcurrencyWhile(async () => {
        const stored = await this.ctx.storage.get<Binding>("binding");
        const c = stored?.command;
        if (
          c &&
          (c.controller_id !== value.controller_id ||
            c.user_id !== value.user_id ||
            value.issued_at < c.issued_at ||
            value.generation < c.generation ||
            (value.generation === c.generation &&
              (stored!.revoked ||
                c.epoch !== value.epoch ||
                c.receiver !== value.receiver ||
                c.relay_session !== value.relay_session ||
                c.peer !== value.peer)))
        )
          return false;
        if (
          c &&
          value.action === "register" &&
          value.generation > c.generation &&
          (value.epoch === c.epoch || value.relay_session === c.relay_session)
        )
          return false;
        if (
          c &&
          value.action === "revoke" &&
          (value.epoch !== c.epoch ||
            value.receiver !== c.receiver ||
            value.relay_session !== c.relay_session ||
            value.peer !== c.peer)
        )
          return false;
        const nonces = (
          (await this.ctx.storage.get<Array<{ nonce: string; at: number }>>("nonces")) ?? []
        ).filter((n) => n.at >= this.now() - 60_000);
        if (
          nonces.some((n) => n.nonce === value.nonce) ||
          (value.action === "register" && nonces.length >= 60) ||
          value.expires_at <= this.now()
        )
          return false;
        // Revocation cannot be blocked by registration pressure. Its permanent generation fence
        // also rejects older terminal commands after the bounded nonce window is compacted.
        await this.ctx.storage.put(
          "nonces",
          [...nonces, { nonce: value.nonce, at: this.now() }].slice(-60),
        );
        await this.ctx.storage.put("binding", {
          command: value,
          revoked: value.action === "revoke",
        } satisfies Binding);
        return true;
      });
      if (!accepted) return new Response(null, { status: 403 });
      if (value.action === "register") {
        const index = await peerStub(this.env, value.receiver).fetch(
          internalRequest("/presence-bind", value),
        );
        if (!index.ok) return new Response(null, { status: 409 });
      }
      return new Response(null, { status: 204 });
    }
    if (path === "/query") {
      const stored = await this.ctx.storage.get<Binding>("binding");
      const c = stored?.command;
      if (
        !c ||
        stored!.revoked ||
        c.expires_at <= this.now() ||
        c.receiver !== value.receiver ||
        c.relay_session !== value.relaySession ||
        c.epoch !== value.epoch ||
        c.peer !== value.fingerprint
      )
        return new Response(null, { status: 403 });
      const response = await peerStub(this.env, c.peer).fetch(internalRequest("/presence", {}));
      const current = await this.ctx.storage.get<Binding>("binding");
      if (
        !current ||
        current.revoked ||
        current.command.generation !== c.generation ||
        current.command.expires_at <= this.now()
      )
        return new Response(null, { status: 403 });
      return response;
    }
    return new Response(null, { status: 404 });
  }

  private async handleGuard(path: string, request: Request): Promise<Response> {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return Response.json(
        {
          ok: false,
          ...buildGuardErrorEnvelope({
            code: "INVALID_ARGUMENT",
            message: "Guard request body must be valid JSON",
          }),
        },
        { status: 400 },
      );
    }

    if (!["/guard/check", "/guard/outcome", "/guard/policy", "/guard/diagnostics"].includes(path)) {
      return new Response(null, { status: 404 });
    }
    const command = parseGuardCommand(raw, this.now());
    if (!command || path !== `/guard/${command.action.slice("guard_".length)}`) {
      return Response.json(
        {
          ok: false,
          allowed: false,
          ...buildGuardErrorEnvelope({
            code: "INVALID_ARGUMENT",
            message: "Invalid guard command",
          }),
        },
        { status: 400 },
      );
    }
    return this.ctx.blockConcurrencyWhile(() =>
      this.ctx.storage.transaction(async (storage) => {
        const stored = await storage.get<Binding>("binding");
        const owner = stored?.command;
        const now = this.now();
        const deny = () =>
          Response.json(
            {
              ok: false,
              allowed: false,
              ...buildGuardErrorEnvelope({
                code: "FORBIDDEN",
                message: "Guard command is not authorized",
              }),
            },
            { status: 403 },
          );
        if (
          !owner ||
          owner.controller_id !== command.controller_id ||
          owner.user_id !== command.user_id ||
          owner.connection_id !== command.connection_id ||
          owner.audience !== command.audience ||
          Math.abs(command.issued_at - now) > 30_000
        )
          return deny();

        const nonces = (
          (await storage.get<Array<{ nonce: string; expires_at: number }>>("guardNonces")) ?? []
        ).filter((entry) => entry.expires_at >= now);
        // Only a stop can fill the reserved slot; clearing it always requires ordinary capacity.
        const capacity =
          command.action === "guard_policy" && command.killSwitch?.active ? 129 : 128;
        if (nonces.some((entry) => entry.nonce === command.nonce) || nonces.length >= capacity)
          return deny();
        // A future-issued command stays replayable for up to sixty seconds after receipt.
        await storage.put("guardNonces", [
          ...nonces,
          {
            nonce: command.nonce,
            expires_at: command.issued_at + 30_000,
          },
        ]);

        switch (command.action) {
          case "guard_check":
            if (stored!.revoked) return deny();
            return Response.json(await evaluateGuardCheck(storage, command, now));
          case "guard_outcome":
            return Response.json(await recordGuardOutcome(storage, command, now));
          case "guard_policy":
            return Response.json(await updateGuardPolicy(storage, command, now));
          case "guard_diagnostics":
            return Response.json(await getGuardDiagnostics(storage, now));
        }
      }),
    );
  }
}
