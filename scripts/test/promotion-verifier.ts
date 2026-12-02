import { readFile } from "node:fs/promises";

/** Tests run the workflow-owned verifier, never a second implementation of its rules. */
export async function promotionVerifier() {
  const workflow = await readFile(
    new URL("../../.github/workflows/deploy.yml", import.meta.url),
    "utf8",
  );
  const code = workflow.match(
    /          # BEGIN_PROMOTION_VERIFIER\n([\s\S]*?)          # END_PROMOTION_VERIFIER/,
  );
  if (!code) throw new Error("Actual workflow verifier is missing");
  return code[1]!
    .split("\n")
    .map((line) => line.replace(/^ {10}/, ""))
    .join("\n");
}
