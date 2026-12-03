import { type PreparedFillBody, SecretBytes } from "@salir/gbb-common/browser";

import { ChromeReceiverDomAdapter } from "../../src/dom-adapter.ts";
declare const chrome: any;
const adapter = new ChromeReceiverDomAdapter();
let allowedOrigin = "";
chrome.runtime.onMessage.addListener(
  (message: any, sender: any, reply: (value: unknown) => void) => {
    if (
      message?.channel !== "gbb-dom-identity-v1" ||
      sender.id !== chrome.runtime.id ||
      sender.origin !== allowedOrigin
    )
      return;
    reply({
      ok: true,
      target: {
        tab_id: sender.tab.id,
        frame_id: sender.frameId,
        document_id: sender.documentId,
        origin: sender.origin,
      },
    });
  },
);
let ready = false;
let resume: (() => void) | undefined;
let selectedTarget: unknown = null;
Object.defineProperty(globalThis, "__gbbReceiverProof", {
  value: {
    dispatch: async (command: {
      origin: string;
      path: string;
      submit?: boolean;
      scenario?: string;
      operation?: string;
    }) => {
      if (command.operation === "ready") return { ready, target: selectedTarget };
      if (command.operation === "continue") {
        resume?.();
        return { ok: true };
      }
      allowedOrigin = command.origin;
      const tab = await chrome.tabs.create({
        url: "about:blank",
        active: false,
      });
      try {
        await adapter.fence(tab.id, command.origin);
        await chrome.tabs.update(tab.id, {
          url: command.origin + command.path,
          active: true,
        });
        const deadline = Date.now() + 3000;
        let frame: any;
        while (Date.now() < deadline) {
          frame = await chrome.webNavigation.getFrame({
            tabId: tab.id,
            frameId: 0,
          });
          const current = await chrome.tabs.get(tab.id);
          if (frame?.url === command.origin + command.path && current.status === "complete") break;
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        ready = true;
        await new Promise<void>((resolve) => {
          resume = resolve;
        });
        ready = false;
        const binding: PreparedFillBody = {
          version: 1,
          purpose: "fill_intent",
          operation_id: crypto.randomUUID(),
          previous_operation_id: null,
          context: {
            user_id: "owner",
            connection_id: "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAV",
            conversation_id: "chat",
            agent_id: "agent",
            browser_id: "browser",
            receiver_epoch: crypto.randomUUID(),
          },
          entry_id: "bwg_01ARZ3NDEKTSV4RRFFQ69G5FAV",
          protocol_request_id: crypto.randomUUID(),
          expires_at_ms: Date.now() + 2500,
          target: {
            tab_id: tab.id,
            frame_id: 0,
            document_id: frame.documentId,
            origin: command.origin,
          },
          submit: command.submit ?? false,
          stage: "login",
          fields: 3,
        };
        let checks = 0;
        let phase = "select";
        const abort = new AbortController();
        try {
          binding.target = await adapter.selectTarget(tab.id, command.origin);
          selectedTarget = binding.target;
          ready = true;
          await new Promise<void>((resolve) => {
            resume = resolve;
          });
          ready = false;
          phase = "prepare";
          if (command.scenario === "deadline") binding.expires_at_ms = Date.now() + 80;
          const prepared = {
            ...binding,
            ...(await adapter.prepare(binding, abort.signal)),
          };
          if (command.scenario === "deadline")
            await new Promise((resolve) => setTimeout(resolve, 100));
          if (command.scenario === "navigate") {
            await new Promise<void>((resolve, reject) => {
              const finish = (error?: Error) => {
                clearTimeout(timer);
                chrome.webNavigation.onCompleted.removeListener(navigated);
                if (error) reject(error);
                else resolve();
              };
              const navigated = (event: any) => {
                if (
                  event.tabId === tab.id &&
                  event.frameId === 0 &&
                  event.url === command.origin + "/password"
                )
                  finish();
              };
              const timer = setTimeout(() => finish(new Error("FIXTURE_NAVIGATION_PENDING")), 3000);
              chrome.webNavigation.onCompleted.addListener(navigated);
              void chrome.tabs
                .update(tab.id, { url: command.origin + "/password" })
                .catch(() => finish(new Error("FIXTURE_NAVIGATION_FAILED")));
            });
          }
          const credential = SecretBytes.fromUtf8(
            JSON.stringify(await (await fetch(command.origin + "/fixture/credential")).json()),
          );
          try {
            phase = "execute";
            const receipt = await adapter.execute(
              prepared,
              credential,
              () => {
                checks++;
                if (command.scenario === "abort" && checks === 3) abort.abort();
                if (command.scenario === "cleanup-race" && checks === 3)
                  setTimeout(() => {
                    void adapter.cleanup(binding.operation_id);
                  }, 10);
                return command.scenario !== "revoke" || checks < 3;
              },
              abort.signal,
            );
            const cleanup = await adapter.cleanup(binding.operation_id);
            let replayBlocked = false;
            try {
              await adapter.execute(prepared, credential, () => true, abort.signal);
            } catch {
              replayBlocked = true;
            }
            let clean: boolean | undefined;
            try {
              clean = (
                await chrome.tabs.sendMessage(tab.id, "component-dom-witness", {
                  documentId: binding.target.document_id,
                })
              ).clean;
            } catch {
              /* Navigation destroys the old document. */
            }
            return {
              receipt,
              cleanup,
              checks,
              replayBlocked,
              clean,
              frame_id: binding.target.frame_id,
              document_differs_from_top: binding.target.document_id !== frame.documentId,
            };
          } finally {
            credential.zeroize();
          }
        } catch (error) {
          return {
            error: error instanceof Error ? error.message : "FILL_FAILED",
            checks,
            phase,
            focus: await Promise.all(
              (await chrome.webNavigation.getAllFrames({ tabId: tab.id })).map(
                async (item: any) => ({
                  frame: item.frameId,
                  probe: await chrome.tabs
                    .sendMessage(tab.id, "component-dom-witness", {
                      frameId: item.frameId,
                      documentId: item.documentId,
                    })
                    .catch(() => null),
                }),
              ),
            ),
          };
        }
      } finally {
        selectedTarget = null;
        ready = false;
        try {
          // Keepalive input requests must finish while their document still exists.
          const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
          for (const frame of frames) {
            if (new URL(frame.url).origin !== command.origin) continue;
            const deadline = Date.now() + 3000;
            let witness: any;
            do {
              witness = await chrome.tabs
                .sendMessage(tab.id, "component-requests-settled", {
                  frameId: frame.frameId,
                  documentId: frame.documentId,
                })
                .catch(() => null);
              if (witness) break;
              await new Promise((resolve) => setTimeout(resolve, 10));
            } while (Date.now() < deadline);
            if (witness?.settled !== true) throw new Error("FIXTURE_REQUESTS_PENDING");
          }
        } finally {
          await chrome.tabs.remove(tab.id);
        }
      }
    },
  },
});
