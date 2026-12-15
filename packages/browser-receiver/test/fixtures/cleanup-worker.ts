import { installHostedCleanup } from "../../src/hosted-cleanup.ts";
declare const chrome: Parameters<typeof installHostedCleanup>[0];
declare const FIXTURE_ORIGIN: string;
const cleanup = installHostedCleanup(chrome, FIXTURE_ORIGIN);
Object.defineProperty(globalThis, "__gbbReceiverProof", {
  value: {
    dispatch: async (command: { website?: string }) => {
      if (command.website) {
        return cleanup.guard(
          {
            website: command.website,
            token: crypto.randomUUID(),
            expiresAt: Date.now() + 86_400_000,
          },
          async () => true,
        );
      }
      cleanup.wake();
      return true;
    },
  },
});
