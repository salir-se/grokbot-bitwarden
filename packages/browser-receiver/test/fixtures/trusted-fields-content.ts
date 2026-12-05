import { SecretBytes } from "@salir/gbb-common/browser";

import { installTrustedFieldContent } from "../../src/trusted-field-content.ts";
import { TrustedFields } from "../../src/trusted-fields.ts";

declare const chrome: any;
installTrustedFieldContent(chrome.runtime, document, "worker.js");

function inputs(): HTMLInputElement[] {
  const found: HTMLInputElement[] = [];
  const walk = (root: Document | ShadowRoot) => {
    found.push(...root.querySelectorAll<HTMLInputElement>("input"));
    for (const element of root.querySelectorAll("*"))
      if (element.shadowRoot) walk(element.shadowRoot);
  };
  walk(document);
  return found;
}

chrome.runtime.onMessage.addListener(
  (message: any, sender: any, reply: (value: unknown) => void) => {
    if (
      sender.id !== chrome.runtime.id ||
      sender.tab ||
      message?.channel !== "fixture-trusted-fields"
    )
      return;
    if (message.kind === "nested") {
      document.body.innerHTML =
        '<iframe src="/same-frame-shadow" style="width:700px;height:400px;border:0"></iframe>';
      reply({ ok: true });
      return;
    }
    if (message.kind === "ready") {
      reply({ ready: true });
      return;
    }
    const existing = inputs();
    const form = existing.find((field) => field.type === "password")?.form;
    if (!form) {
      reply({ ok: false });
      return;
    }
    if (message.kind === "verify") {
      reply({
        matched: inputs().some(
          (field) => field.type === "password" && field.value === "synthetic-password",
        ),
        input_count: inputs().filter((field) => field.value !== "").length,
      });
      return;
    }
    const otp = document.createElement("input");
    otp.type = message.scenario === "number-totp" ? "number" : "text";
    otp.autocomplete = "one-time-code";
    form.append(otp);
    if (message.kind === "setup") {
      reply({ ok: true });
      return;
    }
    let now = Date.now();
    const fields = new TrustedFields(document, () => now);
    const item = SecretBytes.fromUtf8(
      '{"username":"synthetic-user","password":"synthetic-password","totp":"001234"}',
    );
    let phase = "discover";
    try {
      if (message.scenario.startsWith("clobbered-elements")) {
        const clobber = document.createElement("input");
        clobber.type = "hidden";
        clobber.name = "elements";
        form.append(clobber);
        if (message.scenario === "clobbered-elements-override")
          form
            .querySelector("button")!
            .setAttribute("formaction", "https://other.example.test/receive");
      }
      if (message.scenario === "ambiguous") {
        const second = existing
          .find((field) => field.type === "password")!
          .cloneNode() as HTMLInputElement;
        second.name = "another-password";
        form.append(second);
      }
      // Poison arbitrary page attributes; safe discovery must never copy them.
      for (const field of inputs()) field.setAttribute("aria-label", "secret-attribute-canary");
      const discovery = fields.discover();
      const frame = discovery.frames[0]!;
      const selected = ["username", "password", "totp"].map((role) => ({
        role: role as "username" | "password" | "totp",
        field_handle:
          frame.fields.find((field) => field.role_hints.includes(role as any))?.field_handle ??
          crypto.randomUUID(),
      }));
      if (message.scenario === "ambiguous") {
        const passwords = frame.fields.filter((field) => field.kind === "password");
        selected.push({ role: "password", field_handle: passwords[1]!.field_handle });
      }
      const selection = {
        discovery_id: discovery.discovery_id,
        frame_handle: frame.frame_handle,
        fields: selected,
      };
      const operation = crypto.randomUUID();
      if (message.scenario === "discovery-expired") now += 30_001;
      if (message.scenario === "foreign-handle") selected[0]!.field_handle = crypto.randomUUID();
      phase = "prepare";
      const prepared = fields.prepare(selection, operation, now + 5_000);
      if (message.scenario === "replace") {
        const password = inputs().find((field) => field.type === "password")!;
        password.replaceWith(password.cloneNode());
      }
      if (message.scenario === "mutate-type")
        inputs().find((field) => field.type === "password")!.type = "text";
      if (message.scenario === "cross-action") form.action = "https://other.example.test/receive";
      if (message.scenario === "hidden") form.hidden = true;
      if (message.scenario === "hide-parent") (window.frameElement as HTMLElement).hidden = true;
      if (message.scenario === "covered") {
        const cover = document.createElement("div");
        cover.style.cssText = "position:fixed;inset:0;z-index:9999;background:white";
        document.body.append(cover);
      }
      if (message.scenario === "expired") now += 30_001;
      if (message.scenario === "navigation") history.pushState({}, "", "/different-page");
      if (message.scenario === "mutate-on-input")
        form.addEventListener(
          "input",
          () => {
            form.action = "https://other.example.test/receive";
          },
          { once: true },
        );
      phase = "fill";
      const filled = fields.fill(
        operation,
        item,
        () => message.scenario !== "revoked",
        message.scenario === "input-expired" ? now - 1 : undefined,
      );
      let replay = false;
      try {
        fields.fill(operation, item, () => true);
      } catch {
        replay = true;
      }
      reply({
        ok: true,
        fields: filled,
        safe_metadata: !JSON.stringify(discovery).includes("secret-attribute-canary"),
        frozen: Object.isFrozen(prepared) && Object.isFrozen(prepared.fields),
        matched:
          inputs().some(
            (field) => field.type === "password" && field.value === "synthetic-password",
          ) && otp.value === "001234",
        replay_refused: replay,
        chain_depth: frame.origin_chain.length,
      });
    } catch (error) {
      reply({
        ok: false,
        phase,
        code: error instanceof Error ? error.message : "FIELD_REQUEST_REFUSED",
        input_count: inputs().filter((field) => field.value !== "").length,
      });
    } finally {
      item.zeroize();
    }
  },
);
