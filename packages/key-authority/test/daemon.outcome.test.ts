import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Readable, Writable } from "node:stream";

import {
  createConnectionId,
  createRecipientKey,
  type SignedBootstrapCapsule,
  type SignedLiveLease,
} from "@salir/gbb-common/browser";

for (const compiled of [false, true])
  test(`actual ${compiled ? "compiled" : "source"} daemon separates management pipes from its bounded controller socket`, async () => {
    // Given: a disposable authority has inherited management-only pipes and no cloud identity
    const root = await mkdtemp(join(tmpdir(), "gbb-authority-daemon-"));
    let cleanup: () => Promise<void> = () => rm(root, { recursive: true, force: true });
    try {
      const socket = join(root, "controller.sock"),
        directory = join(root, "state");
      const env = {
        ...process.env,
        APP_ENV: "local",
        CONFIG_PROFILE: "local",
        GROKBOT_ENV: "development",
      };
      let executable = process.execPath;
      let entry: string[] = [resolve(import.meta.dir, "../src/cli.ts")];
      if (compiled) {
        const source = join(root, "source"),
          output = join(root, "authority");
        await mkdir(join(source, "src"), { recursive: true });
        await mkdir(join(source, "migrations"));
        for (const file of [
          "src/authority.ts",
          "src/cli.ts",
          "src/assets.d.ts",
          "migrations/0001-independent-ledger.sql",
          "migrations/0002-fill-witness.sql",
          "migrations/0003-discovery-policy-and-quota.sql",
        ])
          await copyFile(resolve(import.meta.dir, "..", file), join(source, file));
        await symlink(resolve(import.meta.dir, "../node_modules"), join(source, "node_modules"));
        const build = Bun.spawn(
          [process.execPath, "build", "--compile", join(source, "src/cli.ts"), "--outfile", output],
          { cwd: root, stdout: "pipe", stderr: "pipe" },
        );
        const [, , exit] = await Promise.all([
          new Response(build.stdout).text(),
          new Response(build.stderr).text(),
          build.exited,
        ]);
        expect(exit).toBe(0);
        await rm(source, { recursive: true, force: true });
        executable = output;
        entry = [];
      }
      const child = spawn(
        executable,
        [...entry, "--local", "--state-dir", directory, "--socket", socket],
        { cwd: root, env, stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"] },
      );
      cleanup = async () => {
        child.kill("SIGKILL");
        await rm(root, { recursive: true, force: true });
      };
      let stdout = "",
        stderr = "",
        management = "";
      const waiting: Array<(value: any) => void> = [];
      const ready = new Promise<any>((resolve, reject) => {
        child.once("exit", () => reject(new Error("Authority did not become ready")));
        child.once("error", () => reject(new Error("Authority did not become ready")));
        child.stdout!.on("data", (value) => {
          stdout += value;
          if (stdout.includes("\n")) resolve(JSON.parse(stdout.split("\n")[0]!));
        });
      });
      child.stderr!.on("data", (value) => {
        stderr += value;
      });
      (child.stdio[4] as Readable).on("data", (value) => {
        management += value;
        while (management.includes("\n")) {
          const end = management.indexOf("\n"),
            line = management.slice(0, end);
          management = management.slice(end + 1);
          waiting.shift()?.(JSON.parse(line));
        }
      });
      const command = (operation: string, value: object = {}) =>
        new Promise<any>((resolve) => {
          waiting.push(resolve);
          (child.stdio[3] as Writable).write(
            JSON.stringify({ id: crypto.randomUUID(), operation, ...value }) + "\n",
          );
        });
      const post = (route: string, value: unknown) =>
        fetch("http://authority" + route, {
          unix: socket,
          method: "POST",
          body: JSON.stringify(value),
        });
      const configuration = (await ready).configuration;
      expect(typeof configuration.signing_public_key).toBe("string");
      expect((await stat(socket)).mode & 0o777).toBe(0o600);
      const connection_id = createConnectionId(Date.now()),
        user_id = "owner-a";

      // When: the trusted management port provisions and independently enrolls a recipient
      expect((await post("/provision", {})).status).toBe(404);
      expect((await post("/enroll", {})).status).toBe(404);
      const provision = await command("provision", {
        user_id,
        connection_id,
        relay_url: "ws://127.0.0.1:12345/ws",
        peer_fingerprint: "a".repeat(64),
      });
      expect(provision.ok).toBe(true);
      expect(Buffer.from(provision.psk, "base64").length).toBe(32);
      const recipient = await createRecipientKey();
      const offer = {
        version: 1,
        profile: "local-sealed-v1",
        user_id,
        connection_id,
        receiver_epoch: crypto.randomUUID(),
        recipient_public_key: recipient.publicKey,
        recipient_key_hash: new Bun.CryptoHasher("sha256")
          .update(Buffer.from(recipient.publicKey, "base64"))
          .digest("hex"),
        nonce: crypto.randomUUID(),
        build_id: "receiver-local-1",
      };
      const enrolled = await command("enroll", {
        pairing_ref: provision.pairing_ref,
        offer,
        artifact_sha256: "b".repeat(64),
        controller_id: "controller-a",
      });
      expect(enrolled.ok).toBe(true);
      const capsule = (await (
        await post("/capsule", { enrollment_ref: enrolled.enrollment_ref })
      ).json()) as SignedBootstrapCapsule;
      const lease = (await (
        await post("/lease", { enrollment_ref: enrolled.enrollment_ref })
      ).json()) as SignedLiveLease;

      // Then: the controller receives only sealed/signed objects, never plaintext management key material
      expect(capsule.body.receiver_epoch).toBe(offer.receiver_epoch);
      expect(lease.body.expires_at - lease.body.issued_at).toBeLessThanOrEqual(5000);
      expect(JSON.stringify(capsule).includes(provision.psk)).toBe(false);
      expect((stdout + stderr).includes(provision.psk)).toBe(false);
      expect((await post("/capsule", { enrollment_ref: [enrolled.enrollment_ref] })).status).toBe(
        400,
      );
      expect((await post("/checkpoint", { malformed: true })).status).toBe(403);
      const oversized = await post("/capsule", { enrollment_ref: "x".repeat(17000) });
      expect([403, 413].includes(oversized.status)).toBe(true);
      expect((await command("unsupported", { candidate: provision.psk })).ok).toBe(false);
      const revoked = await command("revoke", {
        enrollment_ref: enrolled.enrollment_ref,
        expected_generation: enrolled.generation,
      });
      expect(revoked.ok).toBe(true);
      expect((await post("/lease", { enrollment_ref: enrolled.enrollment_ref })).status).toBe(403);
      expect((stdout + stderr).includes(provision.psk)).toBe(false);
      expect((await command("shutdown")).ok).toBe(true);
      await new Promise<void>((resolve) => child.once("exit", () => resolve()));
      expect(child.exitCode).toBe(0);
    } finally {
      await cleanup();
    }
  }, 15000);

test("CLI refuses missing management pipes, remote profiles and unsupported arguments privately", async () => {
  // Given: a caller has no management pipes or tries to enable a production environment
  const root = await mkdtemp(join(tmpdir(), "gbb-authority-cli-denied-"));
  try {
    for (const [args, mode] of [
      [
        ["--local", "--state-dir", join(root, "state"), "--socket", join(root, "socket")],
        "production",
      ],
      [["--local", "--state-dir", join(root, "state"), "--socket", join(root, "socket")], "local"],
      [["--remote", "untrusted-private-argument"], "local"],
    ] as const) {
      // When: the actual CLI entrypoint rejects this unsupported authority arrangement
      const child = Bun.spawn(
        [process.execPath, resolve(import.meta.dir, "../src/cli.ts"), ...args],
        { env: { ...process.env, APP_ENV: mode }, stdout: "pipe", stderr: "pipe" },
      );
      const [out, err, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);

      // Then: no key store or raw caller input is exposed by the fixed failure response
      expect(code).toBe(1);
      expect(out).toBe("");
      expect(err).toBe("key-authority: ERROR\n");
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
