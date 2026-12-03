import { afterAll } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { Session } from "node:inspector";
import { isAbsolute, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

type FunctionRange = { startOffset: number; endOffset: number; count: number };
type Snapshot = { result: Array<{ url: string; functions: Array<{ ranges: FunctionRange[] }> }> };

const output = process.env.GBB_TEST_FUNCTION_REPORT;
if (output) {
  const root = realpathSync(process.cwd());
  const session = new Session();
  session.connect();
  session.post("Profiler.enable");
  session.post("Profiler.startPreciseCoverage", { detailed: false, callCount: false });

  afterAll(() => {
    try {
      // Pinned Bun returns inspector protocol replies synchronously, unlike Node's callback-only API.
      const snapshot = session.post("Profiler.takePreciseCoverage") as unknown as Snapshot;
      const files = new Map<
        string,
        {
          file: string;
          sha256: string;
          functions: Map<string, { start: number; end: number; hit: boolean }>;
        }
      >();
      for (const script of snapshot.result) {
        const path = script.url.startsWith("file:") ? fileURLToPath(script.url) : script.url;
        if (!isAbsolute(path)) continue;
        const file = relative(root, path).split(sep).join("/");
        if (
          !/^(packages|scripts)\/.+\.ts$/.test(file) ||
          file.endsWith(".test.ts") ||
          /(?:^|\/)(?:node_modules|\.output)\//.test(file)
        )
          continue;
        let entry = files.get(file);
        if (!entry) {
          entry = {
            file,
            sha256: createHash("sha256").update(readFileSync(path)).digest("hex"),
            functions: new Map(),
          };
          files.set(file, entry);
        }
        // Bun's first entry covers the whole module and is not a function in native LCOV.
        for (const fn of script.functions.slice(1)) {
          const range = fn.ranges[0];
          if (
            !range ||
            !Number.isInteger(range.startOffset) ||
            !Number.isInteger(range.endOffset) ||
            range.startOffset < 0 ||
            range.endOffset <= range.startOffset ||
            !Number.isInteger(range.count) ||
            range.count < 0
          )
            throw new Error("INVALID_FUNCTION_RANGE");
          const key = `${range.startOffset}:${range.endOffset}`;
          entry.functions.set(key, {
            start: range.startOffset,
            end: range.endOffset,
            hit: entry.functions.get(key)?.hit === true || range.count > 0,
          });
        }
      }
      const report: {
        files: Array<{
          file: string;
          sha256: string;
          functions: Array<{ start: number; end: number; hit: boolean }>;
        }>;
      } = { files: [] };
      // Do not create serializer callbacks after capture: the collector must cover its own function inventory too.
      for (const file of files.values())
        report.files.push({
          file: file.file,
          sha256: file.sha256,
          functions: [...file.functions.values()],
        });
      writeFileSync(output, JSON.stringify(report) + "\n", { mode: 0o600 });
    } catch {
      throw new Error("FUNCTION_COVERAGE_COLLECTION_FAILED");
    } finally {
      session.post("Profiler.stopPreciseCoverage");
      session.disconnect();
    }
  });
}
