import { createConnectionId, type RequestScope } from "@salir/gbb-common/browser";

import { ReceiverItemDiscovery } from "../../src/discovery.ts";

// Test-only module proof. These fixture dependencies are not production capability, quota or wire adapters.
Object.defineProperty(globalThis, "__gbbReceiverProof", {
  value: {
    dispatch: async (command: unknown) => {
      if (JSON.stringify(command) !== '{"operation":"discoveryProof"}') return { ok: false };
      const scope: RequestScope = {
        user_id: "owner",
        connection_id: createConnectionId(),
        conversation_id: "conversation",
        agent_id: "agent",
        browser_id: "browser",
        receiver_epoch: crypto.randomUUID(),
      };
      const marker = crypto.randomUUID();
      const receiver = new ReceiverItemDiscovery(scope, {
        policy: {
          inspect: async () => ({
            active: true,
            opted_in: true,
            capability: "managed-discovery-v1",
            revision: 1,
          }),
        },
        quota: { reserve: async () => "reserved" },
        provider: {
          search: async () => ({
            status: "ok",
            items: [
              {
                internalItemId: marker,
                name: "Work login",
                hosts: ["https://login.example.test/private"],
              },
            ],
            truncated: false,
          }),
        },
      });
      try {
        const result = await receiver.search(scope, { query: "work" });
        let matched = false;
        await receiver.withItemReference(
          scope,
          result.items[0]!.item_ref,
          "https://login.example.test",
          (id) => {
            matched = id.expose((raw) => new TextDecoder().decode(raw) === marker);
          },
        );
        let foreign = false;
        try {
          await receiver.withItemReference(
            { ...scope, agent_id: "other" },
            result.items[0]!.item_ref,
            "https://login.example.test",
            () => true,
          );
        } catch {
          foreign = true;
        }
        receiver.revoke();
        let revoked = false;
        try {
          await receiver.withItemReference(
            scope,
            result.items[0]!.item_ref,
            "https://login.example.test",
            () => true,
          );
        } catch {
          revoked = true;
        }
        return {
          ok: true,
          items: result.items.length,
          matched,
          foreign,
          revoked,
          privateOutput: JSON.stringify(result).includes(marker),
          node: typeof (globalThis as any).process,
          bun: typeof (globalThis as any).Bun,
        };
      } catch {
        return { ok: false };
      } finally {
        receiver.revoke();
      }
    },
  },
});
