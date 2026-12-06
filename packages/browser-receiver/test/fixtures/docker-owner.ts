import {
  normalizeHttpsOrigin,
  parseExtensionFillBinding,
  parseExtensionReceiverOffer,
} from "@salir/gbb-common/browser";

import { OwnerDeliverySession } from "../../../mcp-plugin/pairing-app/delivery.ts";
import { createUnlockController } from "../../../mcp-plugin/pairing-app/unlock/controller.ts";
import { deriveMasterKeyWithHashWasm } from "../../../mcp-plugin/pairing-app/unlock/kdf-worker.ts";

// Privileged local test driver in a separate owner Chrome, never the hosted page or agent browser.
const controller = createUnlockController({
  relayFetch: (input, init) => fetch(input, init),
  deriveMasterKey: deriveMasterKeyWithHashWasm,
});
let owner: OwnerDeliverySession | null = null;
let generation = 0;
const refused = Object.freeze({ error: "OWNER_PROOF_REFUSED" });

function shape(value: unknown, fields: string[]): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field))
  );
}

async function dispatch(command: unknown): Promise<unknown> {
  try {
    if (shape(command, ["type", "email", "password"]) && command.type === "unlock") {
      if (typeof command.email !== "string" || typeof command.password !== "string") return refused;
      const attempt = ++generation;
      owner?.revoke();
      owner = null;
      controller.lock();
      const status = await controller.start({
        region: "us",
        email: command.email,
        password: command.password,
      });
      return attempt === generation ? { phase: status.phase } : refused;
    }
    if (shape(command, ["type"]) && command.type === "lock") {
      generation++;
      owner?.revoke();
      owner = null;
      return { phase: controller.lock().phase };
    }
    if (
      shape(command, ["type", "connection", "offer", "fingerprint"]) &&
      command.type === "enroll"
    ) {
      if (
        owner !== null ||
        controller.status.phase !== "unlocked" ||
        typeof command.connection !== "string" ||
        typeof command.fingerprint !== "string"
      )
        return refused;
      const source = new OwnerDeliverySession(command.connection, controller);
      try {
        source.enroll(parseExtensionReceiverOffer(command.offer), command.fingerprint);
        owner = source;
        return {
          source_generation: source.generation,
          source_signing_key: source.publicSigningKey,
        };
      } catch {
        source.revoke();
        return refused;
      }
    }
    const source = owner;
    if (source === null) return refused;
    if (shape(command, ["type", "request", "website", "fields"]) && command.type === "approve") {
      if (
        typeof command.request !== "string" ||
        typeof command.website !== "string" ||
        typeof command.fields !== "number"
      )
        return refused;
      const { request, website, fields } = command;
      const origin = normalizeHttpsOrigin(website);
      if (!origin.ok || origin.origin !== website) return refused;
      const matches = await controller.findLogins(website);
      if (owner !== source || matches.length !== 1) return refused;
      source.approve(request, {
        website,
        itemId: matches[0]!.id,
        fields,
        expiresAt: Date.now() + 180_000,
      });
      return { approved: true };
    }
    if (shape(command, ["type", "binding"]) && command.type === "release")
      return await source.release(parseExtensionFillBinding(command.binding));
    return refused;
  } catch {
    return refused;
  }
}

Object.defineProperty(globalThis, "__gbbReceiverProof", { value: { dispatch } });
