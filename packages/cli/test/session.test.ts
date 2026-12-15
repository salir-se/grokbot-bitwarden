import { expect, test } from "bun:test";

import { claimHandoff } from "../src/session.ts";

const code = "h." + "a".repeat(22) + "." + "b".repeat(22);
const admission = {
  path: "/pair/cli/s." + "c".repeat(22) + "/ws",
  token: "d".repeat(22),
  resume: "e".repeat(22),
};

test("the one-time handoff goes only to the companion claim endpoint", async () => {
  // Given: a private one-time handoff and a valid server admission.
  const calls: boolean[] = [];
  // When: the local source exchanges its code outside arguments, cookies and logs.
  const result = await claimHandoff(code, async (input, init) => {
    calls.push(
      input === "https://gbb.salir.one/pair/cli/claim" &&
        init?.method === "POST" &&
        init.redirect === "error" &&
        !new Headers(init.headers).has("cookie") &&
        JSON.parse(String(init.body)).code === code,
    );
    return Response.json(admission);
  });
  // Then: only the fixed service receives it and the exact admission is returned to the local process.
  expect(calls).toEqual([true]);
  expect(JSON.stringify(result) === JSON.stringify(admission)).toBe(true);
});

test.each(["invalid-code", "redirect", "wrong-path", "oversized", "extra-field", "upstream-error"])(
  "handoff refuses %s with fixed diagnostics",
  async (scenario) => {
    // Given: an invalid code or response at the private admission boundary.
    let sent = false;
    const fetcher = async () => {
      sent = true;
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

    // And: a malformed handoff stays on the owner's machine.
    expect(sent).toBe(scenario !== "invalid-code");
  },
);
