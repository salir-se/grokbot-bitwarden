import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

/** A standalone host binary embeds immutable SQL; no repository files or system Bun are needed at run time. */
export async function buildController(outfile = resolve(import.meta.dir, "dist/gbb-controller")) {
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
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "src/cli.ts")],
    target: "bun",
    compile: { outfile },
    define: { GBB_EMBEDDED_MIGRATIONS: JSON.stringify(embedded) },
  });
  if (!result.success) throw new Error("CONTROLLER_BUILD_FAILED");
  return outfile;
}
if (import.meta.main) await buildController(process.argv[2]);
