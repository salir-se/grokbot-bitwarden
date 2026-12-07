import { fileURLToPath } from "node:url";

/** The reviewed verifier file the deploy workflow runs; tests never keep a second copy of its rules. */
export const promotionVerifierPath = fileURLToPath(
  new URL("../ci/promotion-verifier.ts", import.meta.url),
);

/** The same Bun flags the dry-run and promote jobs use: no package auto-install and no `.env` file. */
export const promotionVerifierCommand = [
  process.execPath,
  "--no-install",
  "--no-env-file",
  promotionVerifierPath,
];
