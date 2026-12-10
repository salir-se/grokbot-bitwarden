#!/usr/bin/env bun
import { readFileSync } from "node:fs";

import { parseArguments } from "./arguments.ts";
import { runSource } from "./source.ts";
import { openOwnerTerminal } from "./terminal.ts";

export async function runCli(args: readonly string[]): Promise<number> {
  try {
    const { command } = parseArguments(args);
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    if (command === "version") console.log(`grokbot-bitwarden-cli ${manifest.version}`);
    else if (command === "help")
      console.log(
        "grokbot-bitwarden [connect | status | lock | disconnect | --help | --version]\nPreview decision-only owner source. Start with Use local CLI on your unlocked access page, then connect from your own terminal.\nIn-session: status, requests, approve <request>, deny <request>, mode ask|10_minutes|1_hour|1_day|until_disconnect, lock, unlock, disconnect, quit.\nPrivate input only; no CLI credential delivery, daemon or native protected-fill authority.",
      );
    else if (command !== "connect")
      console.log(
        "Source disconnected in this process. Use the connected terminal for source controls.",
      );
    else await runSource({ terminal: openOwnerTerminal() });
    return 0;
  } catch {
    console.error(
      "grokbot-bitwarden: unable to continue; use --help in your own terminal. No private diagnostic data was printed.",
    );
    return 1;
  }
}
if (import.meta.main) process.exitCode = await runCli(process.argv.slice(2));
