const checks = {
  "fmt-check": [process.execPath, "run", "format:check"],
  typecheck: [process.execPath, "run", "typecheck"],
  quick: [process.execPath, "run", "test:quick"],
  "docs-links": [process.execPath, "run", "check:docs"],
  licenses: [process.execPath, "run", "check:licenses"],
  "sops-guard": [process.execPath, "run", "check:secrets"],
  actionlint: ["actionlint"],
} as const;

/** Drain without retaining potentially unbounded, credential-bearing application diagnostics. */
async function discard(stream: ReadableStream<Uint8Array>) {
  for await (const _chunk of stream) {
    /* Deliberately never inspect, store or print output. */
  }
}

export async function runPrivateHookCheck(check: keyof typeof checks): Promise<boolean> {
  try {
    const child = Bun.spawn([...checks[check]], {
      stdout: "pipe",
      stderr: "pipe",
      timeout: 600_000,
    });
    try {
      const [, , code] = await Promise.all([
        discard(child.stdout),
        discard(child.stderr),
        child.exited,
      ]);
      return code === 0 && !child.signalCode;
    } catch {
      child.kill();
      await child.exited;
      return false;
    }
  } catch {
    return false;
  }
}

if (import.meta.main) {
  const check = process.argv[2];
  if (process.argv.length !== 3 || !check || !Object.hasOwn(checks, check)) {
    console.log("hook-check: ERROR");
    process.exitCode = 1;
  } else {
    const ok = await runPrivateHookCheck(check as keyof typeof checks);
    console.log(`hook-check: ${check} ${ok ? "CLEAN" : "ERROR"}`);
    if (!ok) process.exitCode = 1;
  }
}
