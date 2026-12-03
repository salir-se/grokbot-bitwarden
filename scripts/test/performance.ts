/** Fixed test-fixture timings only; never attach owner IDs, page contents or credentials. */
export function recordTestPhase(phase: string, ms: number) {
  if (process.env.GBB_TEST_REPORT_PHASES === "1")
    console.log("GBB_TEST_PHASE " + JSON.stringify({ phase, ms }));
}
