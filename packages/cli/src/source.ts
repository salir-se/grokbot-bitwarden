import {
  approvalsView,
  createOwnerSource,
  createUnlockController,
  type FetchLike,
  type OwnerSourceSession,
  type OwnerSourceSocket,
  type UnlockController,
} from "@salir/gbb-common/owner-source";

import { createCliDeriver } from "./derive.ts";
import { claimHandoff, type CliAdmission, openCliSocket } from "./session.ts";
import type { OwnerTerminal } from "./terminal.ts";
import { createVaultFetch } from "./vault.ts";

export interface SourceAdapters {
  readonly terminal: OwnerTerminal;
  readonly fetch?: FetchLike;
  readonly vaultFetch?: FetchLike;
  readonly socket?: (admission: CliAdmission, unlocked: boolean) => OwnerSourceSocket;
}
const COMMANDS =
  "Commands: status, requests, approve <request>, deny <request>, mode ask|10_minutes|1_hour|1_day|until_disconnect, lock, unlock, disconnect, quit";

/** Decisions and policy share the page's session; credentials never leave the local vault client. */
export async function runSource(adapters: SourceAdapters): Promise<void> {
  const tty = adapters.terminal,
    abort = new AbortController();
  let deriver: ReturnType<typeof createCliDeriver> | undefined;
  let session: OwnerSourceSession | undefined, vault: UnlockController | undefined;
  let leaseTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let endedByServer = false;
  const lock = () => {
    vault?.lock();
    deriver?.close();
    deriver = undefined;
    session?.lock();
  };
  const finish = () => {
    if (stopped) return;
    stopped = true;
    abort.abort();
    clearTimeout(leaseTimer);
    lock();
    session?.stop();
    tty.close();
  };
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.once(signal, finish);
  try {
    tty.say(
      "Preview decision-only CLI. First choose Use local CLI on your unlocked, connected access page. Input is hidden, including commands.",
    );
    let code = await tty.read("CLI handoff code (hidden):");
    let admission: CliAdmission;
    try {
      admission = await claimHandoff(code.trim(), adapters.fetch, abort.signal);
    } finally {
      code = "";
    }
    vault = createUnlockController({
      relayFetch: adapters.vaultFetch ?? createVaultFetch(adapters.fetch, abort.signal),
      deriveMasterKey: (...args) => {
        deriver ??= createCliDeriver();
        return deriver.derive(...args);
      },
    });
    session = createOwnerSource(
      {
        sourceKind: "cli",
        openSocket: () =>
          (adapters.socket ?? openCliSocket)(admission, vault?.status.phase === "unlocked"),
        now: Date.now,
        setTimeout: (callback, ms) => setTimeout(callback, ms) as unknown as number,
        clearTimeout: (handle) => clearTimeout(handle),
        loadPolicy: async () => null,
        storePolicy() {},
      },
      {
        sourceReset() {
          vault?.lock();
          deriver?.close();
          deriver = undefined;
        },
        accountReset() {
          vault?.lock();
        },
        render(snapshot) {
          if (snapshot.state === "revoked" || snapshot.sourceMode !== "cli") {
            endedByServer = true;
            tty.say(
              snapshot.state === "revoked"
                ? "Connection disconnected."
                : "This CLI was replaced by the owner page.",
            );
            finish();
            return;
          }
          clearTimeout(leaseTimer);
          if (vault?.status.phase === "unlocked") {
            leaseTimer = setTimeout(
              () => {
                lock();
                tty.say("Source lease ended. Unlock again to continue.");
              },
              Math.min(60000, Math.max(0, snapshot.cliResumeInMs ?? 0)),
            );
            leaseTimer.unref();
          }
        },
      },
    );
    session.onAccountReset(() => vault?.lock());
    session.connect();
    const deadline = Date.now() + 15000;
    while (!session.snapshot() && Date.now() < deadline) {
      abort.signal.throwIfAborted();
      await Bun.sleep(20);
    }
    if (!session.snapshot() || stopped) throw new Error("CLI_CONNECTION_UNAVAILABLE");
    const unlock = async () => {
      if (!session!.isOpen()) {
        tty.say("Source suspended. Wait for reconnection before unlocking.");
        return;
      }
      const region = await tty.read("Region (us/eu):");
      if (region !== "us" && region !== "eu") {
        tty.say("Choose us or eu.");
        return;
      }
      const email = await tty.read("Bitwarden account email (hidden):");
      let password = await tty.read("Master password (hidden):");
      let status;
      try {
        status = await vault!.start({ region, email, password });
      } finally {
        password = "";
      }
      while (status.phase === "second_factor" || status.phase === "new_device") {
        let challenge = await tty.read(
          status.phase === "new_device"
            ? "New-device email code (hidden):"
            : "Second-factor code (hidden):",
        );
        try {
          status =
            status.phase === "new_device"
              ? await vault!.submitNewDeviceCode(challenge)
              : await vault!.submitSecondFactor(challenge);
        } finally {
          challenge = "";
        }
        if (status.errorCode) break;
      }
      if (
        status.phase === "unlocked" &&
        session!.markUnlocked(status.account ?? "Bitwarden account")
      )
        tty.say(
          "Bitwarden unlocked locally. This CLI records decisions only; it does not fill or return credentials.",
        );
      else tty.say(status.message ?? "Unlock refused.");
    };
    await unlock();
    abort.signal.throwIfAborted();
    tty.say(COMMANDS);
    const waiting = () => {
      const snapshot = session!.snapshot();
      return snapshot ? approvalsView(snapshot.policy, snapshot.requests, Date.now()).pending : [];
    };
    while (!stopped) {
      const line = (await tty.read("gbb>")).trim();
      const [command, argument, ...extra] = line.split(/\s+/);
      if ((command === "quit" || command === "disconnect") && !argument) {
        if (command === "disconnect") session.send({ type: "disconnect" });
        break;
      }
      if (command === "lock" && !argument) {
        lock();
        tty.say("Locked. Source authority and allowances withdrawn.");
        continue;
      }
      if (command === "unlock" && !argument) {
        await unlock();
        continue;
      }
      const snapshot = session.snapshot();
      if (command === "status" && !argument) {
        tty.say(
          `Source ${session.isOpen() ? snapshot?.state : "suspended"}; vault ${vault.status.phase}; mode ${snapshot?.mode ?? "ask_every_time"}; decisions only.`,
        );
        continue;
      }
      if (command === "requests" && !argument) {
        for (const [index, request] of waiting().entries())
          tty.say(`${index + 1}. ${request.website}: ${request.reason}`);
        tty.say(
          "Use approve <request number> or deny <request number>. A decision does not fill credentials or establish sign-in.",
        );
        continue;
      }
      if (!session.isOpen() || vault.status.phase !== "unlocked" || snapshot?.state !== "active") {
        tty.say("Source suspended or locked. No decision or allowance was sent.");
        continue;
      }
      const generation = snapshot.sourceGeneration;
      if (
        (command === "approve" || command === "deny") &&
        /^\d+$/.test(argument ?? "") &&
        !extra.length
      ) {
        const request = waiting()[Number(argument) - 1];
        if (!request) {
          tty.say("Request unavailable. Refresh requests.");
          continue;
        }
        const answer = await tty.read(
          `${command === "approve" ? "Approve" : "Deny"} the login request for ${request.website}? Type ${command}:`,
        );
        if (
          answer === command &&
          vault.status.phase === "unlocked" &&
          session.snapshot()?.sourceGeneration === generation &&
          waiting().some(
            (current) =>
              current.id === request.id &&
              current.website === request.website &&
              current.reason === request.reason,
          ) &&
          session.decide(request.id, command === "approve" ? "approve" : "denied")
        )
          tty.say("Decision sent. No credentials were delivered.");
        else tty.say("No decision sent. Refresh requests.");
        continue;
      }
      if (command === "mode" && !extra.length) {
        if (argument === "ask") {
          session.stopPolicy();
          continue;
        }
        if (["10_minutes", "1_hour", "1_day", "until_disconnect"].includes(argument ?? "")) {
          const answer = await tty.read(
            `Allow every decision-only login request for ${argument}? Type allow:`,
          );
          if (
            answer === "allow" &&
            vault.status.phase === "unlocked" &&
            session.snapshot()?.sourceGeneration === generation
          )
            session.setPolicy(
              argument === "until_disconnect"
                ? { mode: "allow_all_until_disconnect" }
                : {
                    mode: "allow_all_timed",
                    duration: argument as "10_minutes" | "1_hour" | "1_day",
                  },
            );
          continue;
        }
      }
      tty.say(COMMANDS);
    }
  } catch (error) {
    if (!endedByServer) throw error;
  } finally {
    finish();
    for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.off(signal, finish);
  }
}
