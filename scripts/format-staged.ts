import { constants } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

const digest = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const config = resolve(import.meta.dir, "../.bunfig.toml");
async function discard(stream: ReadableStream<Uint8Array>) {
  for await (const _chunk of stream) {
    /* Native diagnostic bytes remain private and unretained. */
  }
}

async function git(args: string[], input: string | Uint8Array = "") {
  const child = Bun.spawn(["git", "--no-replace-objects", ...args], {
    stdin: typeof input === "string" ? new TextEncoder().encode(input) : input,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
  });
  const [out, , code] = await Promise.all([
    new Response(child.stdout).arrayBuffer(),
    new Response(child.stderr).arrayBuffer(),
    child.exited,
  ]);
  if (code !== 0 || child.signalCode) throw new Error("GIT_FAILED");
  return new Uint8Array(out);
}
const text = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

async function updateUneditedWorkingFile(
  path: string,
  originalHash: string,
  formatted: Uint8Array,
) {
  const root = process.cwd();
  let current = root;
  for (const part of path.split("/")) {
    current = join(current, part);
    const info = await lstat(current).catch(() => null);
    if (!info || info.isSymbolicLink() || (current !== join(root, path) && !info.isDirectory()))
      return;
    if (current === join(root, path) && !info.isFile()) return;
  }
  const file = await open(current, constants.O_RDWR | constants.O_NOFOLLOW).catch(() => null);
  if (!file) return; // A missing/read-only working file is an unstaged edit, not permission to replace it.
  try {
    if (!(await file.stat()).isFile()) return;
    const original = await file.readFile();
    if (digest(original) !== originalHash || original.equals(Buffer.from(formatted))) return;
    let offset = 0;
    while (offset < formatted.length) {
      const { bytesWritten } = await file.write(
        formatted,
        offset,
        formatted.length - offset,
        offset,
      );
      if (!bytesWritten) throw new Error("WORKTREE_WRITE_FAILED");
      offset += bytesWritten;
    }
    await file.truncate(formatted.length);
  } finally {
    await file.close();
  }
}

/** Native Bun formats only private copies of changed index blobs. No filenames or diagnostics escape. */
export async function formatStaged(): Promise<{ ok: boolean; files: number }> {
  const result = { ok: false, files: 0 };
  let directory: string | undefined;
  try {
    const changed = new Set(
      text(
        await git(["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMT", "--no-renames"]),
      )
        .split("\0")
        .filter(Boolean),
    );
    const entries = text(await git(["ls-files", "--stage", "-z"]))
      .split("\0")
      .filter(Boolean);
    directory = await mkdtemp(join(tmpdir(), "gbb-staged-format-"));
    await chmod(directory, 0o700);
    const files: Array<{ path: string; mode: string; originalHash: string; target: string }> = [];
    for (const entry of entries) {
      const tab = entry.indexOf("\t");
      const [mode, id, stage] = entry.slice(0, tab).split(" ");
      if (tab < 0 || stage !== "0") throw new Error("INVALID_INDEX");
      const path = entry.slice(tab + 1);
      if (
        !changed.has(path) ||
        !/\.(?:[jt]sx?|jsonc?)$/.test(path) ||
        !["100644", "100755"].includes(mode!)
      )
        continue;
      if (path.split("/").some((part) => !part || part === "." || part === ".."))
        throw new Error("UNSAFE_PATH");
      const target = resolve(directory, path);
      if (!target.startsWith(directory + sep)) throw new Error("UNSAFE_PATH");
      const bytes = await git(["cat-file", "blob", id!]);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await Bun.write(target, bytes);
      await chmod(target, 0o600);
      files.push({ path, mode: mode!, originalHash: digest(bytes), target });
    }
    result.files = files.length;
    if (files.length) {
      const formatter = Bun.spawn(
        [
          process.execPath,
          `--config=${config}`,
          "fmt",
          "--no-script",
          "--no-error-on-unmatched-pattern",
          "--",
          ...files.map((f) => f.path),
        ],
        {
          cwd: directory,
          stdout: "pipe",
          stderr: "pipe",
          timeout: 60_000,
        },
      );
      const [, , code] = await Promise.all([
        discard(formatter.stdout),
        discard(formatter.stderr),
        formatter.exited,
      ]);
      if (code !== 0 || formatter.signalCode) throw new Error("FORMAT_FAILED");
      let updates = "";
      for (const file of files) {
        const bytes = new Uint8Array(await Bun.file(file.target).arrayBuffer());
        const id = text(await git(["hash-object", "-w", "--stdin"], bytes)).trim();
        if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(id)) throw new Error("INVALID_OBJECT");
        updates += `${file.mode} ${id}\t${file.path}\0`;
      }
      await git(["update-index", "-z", "--index-info"], updates);
      for (const file of files)
        await updateUneditedWorkingFile(
          file.path,
          file.originalHash,
          new Uint8Array(await Bun.file(file.target).arrayBuffer()),
        );
    }
    result.ok = true;
  } catch {
    result.ok = false;
  } finally {
    if (directory)
      await rm(directory, { recursive: true, force: true }).catch(() => {
        result.ok = false;
      });
  }
  return result;
}

if (import.meta.main) {
  const result = await formatStaged();
  console.log(`staged-format: ${result.ok ? "CLEAN" : "ERROR"} (files=${result.files})`);
  if (!result.ok) process.exitCode = 1;
}
