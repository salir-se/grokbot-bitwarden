import { readFile } from "node:fs/promises";

/** Tests run the reviewed verifier file the deploy workflow runs, never a second copy of its rules. */
export async function promotionVerifier() {
  return readFile(new URL("../ci/promotion-verifier.py", import.meta.url), "utf8");
}
