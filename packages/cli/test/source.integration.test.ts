import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { ownerProcess } from "./pty.ts";

test.each(["waiting-upstream", "waiting-owner", "waiting-password", "already-aborted-upstream"])(
  "source interruption fences %s and restores the real owner terminal",
  async (phase) => {
    // Given: the actual CLI and terminal with only admission/upstream network adapters replaced locally.
    const root = await mkdtemp(join(tmpdir(), "gbb-cli-cancel-"));
    const preload = join(root, "preload.ts");
    const network = join(root, "network.json");
    const ownerReady = join(root, "owner-ready");
    const invitation = "h." + "a".repeat(22) + "." + "b".repeat(22);
    await writeFile(
      preload,
      `
    import { writeFileSync, existsSync } from 'node:fs';
    globalThis.fetch=async (input,init)=>{
      if(String(input).endsWith('/pair/cli/claim')) return Response.json({path:'/pair/cli/s.'+'b'.repeat(22)+'/ws',token:'c'.repeat(22),resume:'d'.repeat(22)});
      if(['waiting-upstream','already-aborted-upstream'].includes(${JSON.stringify(phase)})) {
        if(${JSON.stringify(phase)}==='already-aborted-upstream')process.emit('SIGTERM');
        if(init.signal.aborted){writeFileSync(${JSON.stringify(network)},JSON.stringify({already_aborted:true,pending:false}));throw new Error('aborted')}
        return await new Promise((resolve,reject)=>{
          init.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});
          writeFileSync(${JSON.stringify(network)},JSON.stringify({already_aborted:false,pending:true}));
        });
      }
      return Response.json({});
    };
    globalThis.WebSocket=class extends EventTarget {
      readyState=0;
      onopen=null;onmessage=null;onclose=null;onerror=null;
      timer;
      constructor(){super();queueMicrotask(()=>{this.readyState=1;this.onopen?.();this.state()})}
      state(){this.onmessage?.({data:JSON.stringify({type:'state',state:'suspended',accountRevision:0,sourceGeneration:1,sourceMode:'cli',cliUnlockRequired:true,cliResumeInMs:0,cliEnabled:true,openPages:0,handoffSvgPath:'',handoffExpiresInMs:0,account:null,challenge:null,boundAt:new Date().toISOString(),policy:null,mode:'ask_every_time',requests:[]})})}
      send(){queueMicrotask(()=>this.state())}
      close(){clearInterval(this.timer);this.readyState=3}
    };
  `,
    );
    const child = ownerProcess([
      "--preload",
      preload,
      resolve(import.meta.dir, "../src/index.ts"),
      "connect",
    ]);
    const secret = crypto.randomUUID();
    let observed: { exit: number; restored: boolean } | undefined;
    try {
      // When: a socket disappears at the command prompt, or SIGTERM interrupts a pending upstream call.
      for (const [prompt, value] of [
        ["CLI handoff code", invitation],
        ["Region (us/eu)", "us"],
        ["Bitwarden account email", "test@example.invalid"],
        ["Master password", secret],
      ]) {
        await child.until(() => child.logs.tty.includes(prompt!));
        if (phase === "waiting-password" && prompt === "Master password") break;
        child.input(value!);
      }
      if (phase === "waiting-upstream") {
        await child.until(() => existsSync(network));
        child.signal();
      } else if (phase === "waiting-password") child.signal();
      else if (phase === "waiting-owner") {
        await child.until(() => child.logs.tty.includes("gbb>"));
        child.signal();
      }
      const outcome = (observed = await child.outcome());
      // Then: cancellation needs no extra owner keystroke, terminal modes recover, and private input never escapes.
      expect(outcome).toEqual({ exit: 1, restored: true });
      if (phase === "already-aborted-upstream")
        expect(JSON.parse(await readFile(network, "utf8"))).toEqual({
          already_aborted: true,
          pending: false,
        });
      expect(
        Object.values(child.logs).every(
          (text) => !text.includes(secret) && !text.includes(invitation),
        ),
      ).toBe(true);
    } catch (error) {
      const evidence = resolve(".output/cli-journey");
      await mkdir(evidence, { recursive: true });
      await writeFile(
        join(evidence, `cancel-failure-${Date.now()}.json`),
        JSON.stringify(
          {
            phase,
            outcome: observed ?? null,
            network: await readFile(network, "utf8")
              .then(JSON.parse)
              .catch(() => null),
            private_input_absent: Object.values(child.logs).every(
              (text) => !text.includes(secret) && !text.includes(invitation),
            ),
          },
          null,
          2,
        ) + "\n",
      );
      throw error;
    } finally {
      await child.stop();
      await rm(root, { recursive: true, force: true });
    }
  },
  10_000,
);
