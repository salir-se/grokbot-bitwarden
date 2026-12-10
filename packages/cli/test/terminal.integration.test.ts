import { expect, test } from "bun:test";
import { resolve } from "node:path";

import { ownerProcess } from "./pty.ts";

test.each(["submit", "interrupt"])(
  "owner input is hidden and terminal settings recover after %s",
  async (action) => {
    // Given: the real terminal adapter owns a private controlling PTY with interactive input and output.
    const module = resolve(import.meta.dir, "../src/terminal.ts");
    const child = ownerProcess([
      "--eval",
      `const {openOwnerTerminal}=await import(${JSON.stringify(module)});const tty=openOwnerTerminal();try{await tty.read("Private input:");console.log("accepted")}catch{console.log("cancelled")}finally{tty.close()}`,
    ]);
    const canary = crypto.randomUUID();
    try {
      await child.until(() => child.logs.tty.includes("Private input:"));
      // When: the owner submits a secret or interrupts while the prompt is active.
      if (action === "submit") child.input(canary);
      else child.signal();
      const outcome = await child.outcome();
      // Then: no stream echoes the input and canonical/echo mode is restored before exit.
      expect(outcome).toEqual({ exit: 0, restored: true });
      expect(Object.values(child.logs).every((text) => !text.includes(canary))).toBe(true);
      expect(child.logs.tty.includes(action === "submit" ? "accepted" : "cancelled")).toBe(true);
    } finally {
      await child.stop();
    }
  },
);

test("waiting for private owner input keeps heartbeat timers running", async () => {
  // Given: the real private terminal remains at an unanswered owner prompt.
  const module = resolve(import.meta.dir, "../src/terminal.ts");
  const child = ownerProcess([
    "--eval",
    `const {openOwnerTerminal}=await import(${JSON.stringify(module)});const tty=openOwnerTerminal();const timer=setInterval(()=>tty.say("heartbeat"),25);try{await tty.read("Owner decision:")}finally{clearInterval(timer);tty.close()}`,
  ]);
  try {
    await child.until(() => child.logs.tty.includes("Owner decision:"));
    // When: the owner has not typed anything for several heartbeat ticks.
    await child.until(() => child.logs.tty.includes("heartbeat"), 1000);
    child.input("done");
    // Then: the process stays live and restores the terminal when input ends.
    expect((await child.outcome()).restored).toBe(true);
  } finally {
    await child.stop();
  }
}, 4000);
