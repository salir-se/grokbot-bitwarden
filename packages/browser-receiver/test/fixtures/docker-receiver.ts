/** Private Docker test driver. This facade is never included in the installable artifact. */
import {
  createRecipientKey,
  type ExtensionFillBinding,
  extensionReceiverFingerprint,
  type FillTarget,
  metadataBytes,
} from "@salir/gbb-common/browser";

import { TrustedExtensionFillReceiver } from "../../src/trusted-extension-fill.ts";

declare const chrome: any;
const channel = "gbb-trusted-fields-v1";
async function install() {
  const recipient = await createRecipientKey();
  const offer = {
    version: 1 as const,
    receiver_epoch: crypto.randomUUID(),
    recipient_public_key: recipient.publicKey,
  };
  let receiver: TrustedExtensionFillReceiver | undefined;
  const operations = new Map<string, ExtensionFillBinding>();

  const identical = (a: unknown, b: unknown) =>
    new TextDecoder().decode(metadataBytes(a)) === new TextDecoder().decode(metadataBytes(b));
  async function targetCurrent(target: FillTarget) {
    const tab = await chrome.tabs.get(target.tab_id);
    const window = await chrome.windows.get(tab.windowId);
    const frames = await chrome.webNavigation.getAllFrames({ tabId: target.tab_id });
    const frame = frames?.find((value: any) => value.frameId === target.frame_id);
    if (!tab.active || !window.focused || !frame || frame.documentId !== target.document_id)
      return false;
    const visited = new Set<number>();
    for (
      let current = frame;
      current;
      current = frames.find((value: any) => value.frameId === current.parentFrameId)
    ) {
      if (
        visited.has(current.frameId) ||
        visited.size >= 32 ||
        new URL(current.url).origin !== target.origin
      )
        return false;
      visited.add(current.frameId);
      if (current.frameId === 0) return current.parentFrameId === -1;
    }
    return false;
  }
  const message = (target: FillTarget, data: object) =>
    chrome.tabs.sendMessage(
      target.tab_id,
      { channel, ...data },
      {
        frameId: target.frame_id,
        documentId: target.document_id,
      },
    );

  Object.defineProperty(globalThis, "__gbbReceiverProof", {
    value: {
      dispatch: async (command: any) => {
        try {
          switch (command.type) {
            case "offer":
              return { offer, fingerprint: extensionReceiverFingerprint(offer) };
            case "enroll": {
              if (receiver) throw new Error("REFUSED");
              receiver = new TrustedExtensionFillReceiver(
                recipient,
                command.source_signing_key,
                {
                  connection: command.connection,
                  source_generation: command.source_generation,
                  receiver_epoch: offer.receiver_epoch,
                },
                {
                  async current(binding) {
                    return (
                      identical(operations.get(binding.operation_id), binding) &&
                      (await targetCurrent(binding.target))
                    );
                  },
                  async fill(binding, values, authorize, expiresAt) {
                    if (!authorize() || !(await targetCurrent(binding.target)) || !authorize())
                      throw new Error("REFUSED");
                    const bytes = values.expose((raw) => Array.from(raw));
                    try {
                      const result = await message(binding.target, {
                        kind: "fill",
                        expires_at_ms: expiresAt,
                        operation_id: binding.operation_id,
                        values: bytes,
                      });
                      if (!result?.ok || !Array.isArray(result.fields_filled))
                        throw new Error("REFUSED");
                      return result.fields_filled;
                    } finally {
                      bytes.fill(0);
                    }
                  },
                },
              );
              return { enrolled: true };
            }
            case "discover": {
              const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
              const tab = tabs.find((entry: any) => new URL(entry.url).origin === command.website);
              if (!tab) throw new Error("REFUSED");
              const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
              const discovered = [];
              for (const frame of frames ?? []) {
                const target = {
                  tab_id: tab.id,
                  frame_id: frame.frameId,
                  document_id: frame.documentId,
                  origin: command.website,
                };
                if (!(await targetCurrent(target))) continue;
                try {
                  const response = await message(target, { kind: "discover" });
                  if (response?.ok && (await targetCurrent(target)))
                    discovered.push({ discovery: response.discovery, target });
                } catch {
                  /* A frame without an eligible form contributes no candidate. */
                }
              }
              return { frames: discovered };
            }
            case "prepare": {
              const binding: ExtensionFillBinding = command.binding;
              const selectedRoles = command.selection?.fields?.map((field: any) => field.role);
              const expectedRoles = ["username", "password", "totp"].filter(
                (_, index) => (binding.fields & (1 << index)) !== 0,
              );
              if (
                !Array.isArray(selectedRoles) ||
                selectedRoles.length !== expectedRoles.length ||
                [...selectedRoles].sort().join() !== [...expectedRoles].sort().join()
              )
                throw new Error("REFUSED");
              if (
                operations.has(binding.operation_id) ||
                operations.size >= 128 ||
                !(await targetCurrent(binding.target))
              )
                throw new Error("REFUSED");
              operations.set(binding.operation_id, structuredClone(binding));
              const response = await message(binding.target, {
                kind: "prepare",
                selection: command.selection,
                operation_id: binding.operation_id,
                expires_at_ms: binding.expires_at_ms,
              });
              if (!response?.ok || !(await targetCurrent(binding.target)))
                throw new Error("REFUSED");
              return { prepared: true };
            }
            case "deliver":
              return receiver
                ? receiver.fill(command.delivery, command.binding)
                : { state: "unavailable", fields_filled: [] };
            case "revoke":
              receiver?.revoke();
              return { revoked: true };
            default:
              throw new Error("REFUSED");
          }
        } catch {
          return { error: "RECEIVER_PROOF_REFUSED" };
        }
      },
    },
  });
}
void install();
