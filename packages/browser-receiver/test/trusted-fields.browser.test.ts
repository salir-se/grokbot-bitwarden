import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { launchChromium } from "./chromium.ts";

test("trusted Chrome field handles bind actual fields and refuse stale or unsafe selections", async () => {
  // Given: actual HTTPS documents and an MV3 extension with normal browser security.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-trusted-fields-"));
  const lab = await startHttpsLoginLab();
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = join(scratch, "extension");
    await mkdir(extension);
    for (const [file, name] of [
      ["trusted-fields-worker.ts", "worker.js"],
      ["trusted-fields-content.ts", "content.js"],
    ] as const) {
      const built = await Bun.build({
        entrypoints: [join(import.meta.dir, "fixtures", file)],
        outdir: extension,
        naming: name,
        target: "browser",
        format: "iife",
      });
      expect(built.success).toBe(true);
    }
    await writeFile(
      join(extension, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "Trusted field handles proof",
        version: "0.1.0",
        permissions: ["tabs", "webNavigation"],
        host_permissions: ["https://login.example.test/*", "https://other.example.test/*"],
        background: { service_worker: "worker.js" },
        content_scripts: [
          {
            matches: ["https://login.example.test/*", "https://other.example.test/*"],
            js: ["content.js"],
            all_frames: true,
          },
        ],
      }),
    );
    browser = await launchChromium(extension, join(scratch, "profile"), undefined, {
      hosts: ["login.example.test", "other.example.test"],
      spki: lab.spki,
    });
    const worker = await browser.worker();
    const run = async (scenario: string, path = "/standard") => {
      const url = lab.origin + path + "?case=" + crypto.randomUUID();
      const { targetId } = await browser!.call("Target.createTarget", { url });
      try {
        await browser!.call("Target.activateTarget", { targetId });
        return await browser!.dispatch(worker.sessionId, { url, scenario });
      } finally {
        await browser!.call("Target.closeTarget", { targetId });
      }
    };

    // When: Grok selects discovered role handles in ordinary, open-shadow and nested same-origin documents.
    for (const [scenario, path, depth] of [
      ["normal", "/standard", 1],
      ["cosmetic-focus", "/standard", 1],
      ["cosmetic-input", "/standard", 1],
      ["normal", "/open-shadow-nested", 1],
      ["clobbered-elements", "/standard", 1],
      ["nested", "/standard", 3],
    ] as const) {
      const result = await run(scenario, path);
      // Then: leading-zero TOTP survives, immutable snapshots expose safe metadata and input is one-shot.
      expect(result).toEqual({
        ok: true,
        fields: ["username", "password", "totp"],
        safe_metadata: true,
        frozen: true,
        matched: true,
        replay_refused: true,
        chain_depth: depth,
      });
    }

    // When: the own background worker routes discover, prepare and private input to an actual Chrome document.
    const bridged = await run("bridge");
    // Then: the content bridge returns only role/status metadata while the selected fields receive input.
    expect(bridged).toEqual({
      ok: true,
      fields_filled: ["username", "password"],
      matched: true,
      actual_document: true,
    });
    // And: a code whose counter deadline passed in transit cannot reach a DOM setter.
    expect(await run("bridge-expired")).toEqual({
      ok: false,
      error: "FIELD_REQUEST_REFUSED",
      matched: false,
      actual_document: true,
    });

    // And: actual navigation destroys old document routing and the replacement cannot reuse its operation.
    expect(await run("bridge-navigation")).toEqual({
      old_document_refused: true,
      new_document_refused: true,
      input_count: 0,
    });

    // Given: Google-style script-owned inputs with a hidden, form-less password step.
    // When: the username is filled and the visible password step is discovered afresh.
    const google = await run("formless-google-steps");
    // Then: each step receives only its selected role, without exposing credential values.
    expect(google).toEqual({
      ok: true,
      fields_filled: ["password"],
      hidden_password_excluded: true,
      new_discovery: true,
      matched: true,
      safe_metadata: true,
    });

    // When: form-less fields share a document or an open shadow root.
    for (const scenario of ["formless-same-root", "formless-shadow"]) {
      // Then: one selection can fill both roles within that root.
      expect(await run(scenario)).toEqual({
        ok: true,
        fields_filled: ["username", "password"],
        matched: true,
      });
    }
    // And: different roots cannot share a selection or an unresolved form association gain eligibility.
    expect(await run("formless-mixed-roots")).toEqual({
      ok: false,
      code: "FIELD_REQUEST_REFUSED",
      input_count: 0,
    });
    expect(await run("formless-orphan")).toEqual({ fields: 0 });

    // When: a prepared form-less input acquires a native form owner before input.
    for (const scenario of [
      "formless-move-get",
      "formless-associate-get",
      "formless-associate-post",
    ]) {
      // Then: both GET and POST ownership changes refuse before password input.
      expect(await run(scenario)).toEqual({
        ok: false,
        code: "FIELD_REQUEST_REFUSED",
        password_input: false,
      });
    }
    // And: ownership changes caused by an input listener report uncertainty without replay.
    expect(await run("formless-on-input")).toEqual({
      ok: false,
      code: "FIELD_INPUT_UNKNOWN",
      password_input: true,
    });

    // When: the selection changes, expires, loses approval, or targets unsupported/ambiguous inputs.
    for (const scenario of [
      "hide-style-focus",
      "replace",
      "mutate-type",
      "cross-action",
      "hidden",
      "covered",
      "expired",
      "input-expired",
      "discovery-expired",
      "foreign-handle",
      "navigation",
      "revoked",
      "ambiguous",
      "number-totp",
      "clobbered-elements-override",
    ]) {
      const result = await run(scenario);
      // Then: refusal happens before any credential input.
      expect(result.ok).toBe(false);
      expect(result.code).toBe("FIELD_REQUEST_REFUSED");
      expect(result.input_count).toBe(0);
    }
    // And: hiding the selected form during input stops further effects and reports uncertainty.
    expect(await run("hide-style-input")).toMatchObject({ ok: false, code: "FIELD_INPUT_UNKNOWN" });

    // And: synchronous page mutation after the first input stops further effects and reports uncertainty.
    expect(await run("mutate-on-input")).toMatchObject({ ok: false, code: "FIELD_INPUT_UNKNOWN" });
    expect(await run("hide-parent", "/same-frame-shadow")).toMatchObject({
      ok: false,
      code: "FIELD_REQUEST_REFUSED",
      input_count: 0,
    });

    // When: the target has an unsafe ancestor, crosses an origin boundary or uses a GET form.
    for (const path of ["/same-frame-hidden", "/same-frame-covered", "/cross-frame", "/get"]) {
      const result = await run("normal", path);
      // Then: an admitted content script cannot inherit authority through that unsafe parent.
      expect(result.ok).toBe(false);
      expect(result.input_count).toBe(0);
    }
  } finally {
    await browser?.stop();
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 60_000);
