import { expect, test } from "bun:test";

import { claimHandoff, SERVICE_ORIGIN } from "../src/session.ts";

const code = "h." + "a".repeat(22) + "." + "b".repeat(22);
const admission = {
  path: "/pair/cli/s." + "c".repeat(22) + "/ws",
  token: "d".repeat(22),
  resume: "e".repeat(22),
};

test("CLI handoff uses a fixed POST destination and retains admission only in memory", async () => {
  // Given: a private one-time handoff and a valid server admission.
  let called = false;
  // When: the local source exchanges its code outside arguments, cookies and logs.
  const result = await claimHandoff(code, async (input, init) => {
    called =
      input === SERVICE_ORIGIN + "/pair/cli/claim" &&
      init?.method === "POST" &&
      init.redirect === "error" &&
      JSON.parse(String(init.body)).code === code;
    return Response.json(admission);
  });
  // Then: only the fixed service receives it and the exact admission is returned to the local process.
  expect(called).toBe(true);
  expect(JSON.stringify(result) === JSON.stringify(admission)).toBe(true);
});

test.each(["invalid-code", "redirect", "wrong-path", "oversized", "extra-field", "upstream-error"])(
  "handoff refuses %s with fixed diagnostics",
  async (scenario) => {
    // Given: an invalid code or response at the private admission boundary.
    const fetcher = async () => {
      if (scenario === "upstream-error") throw new Error("private upstream diagnostics");
      if (scenario === "redirect") return new Response(null, { status: 302 });
      if (scenario === "oversized") return new Response("x".repeat(1025));
      return Response.json({
        ...admission,
        ...(scenario === "wrong-path" ? { path: "https://elsewhere.test/" } : {}),
        ...(scenario === "extra-field" ? { extra: true } : {}),
      });
    };
    // When: the CLI attempts admission.
    // Then: no malformed response or upstream text can become local authority or diagnostics.
    await expect(
      claimHandoff(scenario === "invalid-code" ? "private-code" : code, fetcher),
    ).rejects.toThrow("CLI_ADMISSION_REFUSED");
  },
);
