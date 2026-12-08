import { spawnSync } from "node:child_process";

import { transcribeRun } from "./transcribe.mjs";
await transcribeRun();
const child = spawnSync("python3", ["align-plan.py"], {
  cwd: process.env.GBB_TUTORIAL_RUN_DIR,
  env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  stdio: "inherit",
});
if (child.status !== 0) throw new Error("VIDEO_ALIGNMENT_FAILED");
