import { mkdir, readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

export type AuthorityCompileTarget = "bun-linux-x64" | "bun-linux-arm64";

export interface BuildAuthorityOptions {
  readonly target?: AuthorityCompileTarget;
  readonly compileExecutablePath?: string;
  readonly execArgv?: readonly string[];
}

export const REQUIRED_AUTHORITY_MIGRATIONS = [
  "0001-independent-ledger.sql",
  "0002-fill-witness.sql",
  "0003-discovery-policy-and-quota.sql",
] as const;

/** A standalone key-authority binary embeds its 3 SQL migrations; no source files or system Bun are needed at run time. */
export async function buildAuthority(
  outfile = resolve(import.meta.dir, "dist/gbb-authority"),
  options: BuildAuthorityOptions = {},
): Promise<string> {
  const migrationsDir = resolve(import.meta.dir, "migrations");
  const present = (await readdir(migrationsDir)).filter((name) => name.endsWith(".sql")).sort();
  if (
    present.length !== REQUIRED_AUTHORITY_MIGRATIONS.length ||
    REQUIRED_AUTHORITY_MIGRATIONS.some((name, idx) => present[idx] !== name)
  ) {
    throw new Error("AUTHORITY_MIGRATIONS_MISSING");
  }
  for (const name of REQUIRED_AUTHORITY_MIGRATIONS) {
    const sql = await readFile(join(migrationsDir, name), "utf8");
    if (sql.trim().length === 0) {
      throw new Error(`AUTHORITY_MIGRATION_EMPTY:${name}`);
    }
  }

  const resolvedOutfile = resolve(outfile);
  await mkdir(dirname(resolvedOutfile), { recursive: true });

  const compile: Bun.CompileBuildOptions = {
    outfile: resolvedOutfile,
    ...(options.target ? { target: options.target } : {}),
    ...(options.compileExecutablePath ? { executablePath: options.compileExecutablePath } : {}),
    ...(options.execArgv ? { execArgv: [...options.execArgv] } : {}),
  };

  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "src/cli.ts")],
    target: "bun",
    compile,
  });
  if (!result.success) throw new Error("AUTHORITY_BUILD_FAILED");
  return outfile;
}

if (import.meta.main) {
  let outfile: string | undefined;
  let target: AuthorityCompileTarget | undefined;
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

  await buildAuthority(outfile, {
    ...(target ? { target } : {}),
    ...(compileExecutablePath ? { compileExecutablePath } : {}),
  });
}
