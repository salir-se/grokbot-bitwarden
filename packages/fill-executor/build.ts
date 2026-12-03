import { mkdir, readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

export type ControllerCompileTarget = "bun-linux-x64" | "bun-linux-arm64";

export interface BuildControllerOptions {
  readonly target?: ControllerCompileTarget;
  readonly compileExecutablePath?: string;
  readonly execArgv?: readonly string[];
}

/** A standalone host binary embeds immutable SQL; no repository files or system Bun are needed at run time. */
export async function buildController(
  outfile = resolve(import.meta.dir, "dist/gbb-controller"),
  options: BuildControllerOptions = {},
) {
  const folder = resolve(import.meta.dir, "../../migrations");
  const names = (await readdir(folder))
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
    .sort();
  const embedded = await Promise.all(
    [...names, "meta/_journal.json"].map(async (name) => ({
      name,
      content: await readFile(join(folder, name), "utf8"),
    })),
  );
  await mkdir(dirname(resolve(outfile)), { recursive: true });
  const compile: Bun.CompileBuildOptions = {
    outfile,
    ...(options.target ? { target: options.target } : {}),
    ...(options.compileExecutablePath ? { executablePath: options.compileExecutablePath } : {}),
    ...(options.execArgv ? { execArgv: [...options.execArgv] } : {}),
  };
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "src/cli.ts")],
    target: "bun",
    compile,
    define: { GBB_EMBEDDED_MIGRATIONS: JSON.stringify(embedded) },
  });
  if (!result.success) throw new Error("CONTROLLER_BUILD_FAILED");
  return outfile;
}
if (import.meta.main) {
  let outfile: string | undefined;
  let target: ControllerCompileTarget | undefined;
  let compileExecutablePath: string | undefined;

  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith("--target=")) {
      const value = arg.slice("--target=".length);
      if (value !== "bun-linux-x64" && value !== "bun-linux-arm64") {
        throw new Error(`Unsupported target: ${value}`);
      }
      target = value;
    } else if (arg.startsWith("--compile-executable-path=")) {
      compileExecutablePath = arg.slice("--compile-executable-path=".length);
    } else if (!outfile && !arg.startsWith("--")) {
      outfile = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  await buildController(outfile, {
    ...(target ? { target } : {}),
    ...(compileExecutablePath ? { compileExecutablePath } : {}),
  });
}
