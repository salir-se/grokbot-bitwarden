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

function formlessScenario(scenario: string) {
  // Google desktop preloads a hidden password step without native form owners.
  document.body.innerHTML = `<main><section id="identifier-step"><input name="identifier" autocomplete="username webauthn"></section><section id="password-step" hidden><input name="Passwd" type="password" autocomplete="current-password"></section><button type="button">Next</button></main>`;
  const username = document.querySelector<HTMLInputElement>("input")!;
  const password = document.querySelector<HTMLInputElement>('input[type="password"]')!;
  const fields = new TrustedFields(document);
  const select = (...roles: Array<"username" | "password">) => {
    const discovery = fields.discover();
    const frame = discovery.frames[0]!;
    const selected = roles.map((role) => {
      const field = frame.fields.find((entry) => entry.role_hints.includes(role));
      if (!field) throw new Error("FIELD_MISSING");
      return { field_handle: field.field_handle, role };
    });
    const operation = crypto.randomUUID();
    fields.prepare(
      {
        discovery_id: discovery.discovery_id,
        frame_handle: frame.frame_handle,
        fields: selected,
      },
      operation,
      Date.now() + 5_000,
    );
    return { operation, discovery };
  };
  if (scenario === "formless-orphan") {
    username.setAttribute("form", "missing-form");
    return { fields: fields.discover().frames[0]!.fields.length };
  }
  if (["formless-same-root", "formless-shadow", "formless-mixed-roots"].includes(scenario)) {
    password.parentElement!.hidden = false;
    if (scenario !== "formless-same-root") {
      const host = document.createElement("div");
      document.body.append(host);
      const root = host.attachShadow({ mode: "open" });
      root.append(password);
      if (scenario === "formless-shadow") root.prepend(username);
    }
    try {
      const selected = select("username", "password");
      const filled = fields.fill(
        selected.operation,
        SecretBytes.fromUtf8('{"username":"synthetic-user","password":"synthetic-password"}'),
        () => true,
      );
      return { ok: true, fields_filled: filled, matched: password.value === "synthetic-password" };
    } catch (error) {
      return {
        ok: false,
        code: error instanceof Error ? error.message : "FIELD_REQUEST_REFUSED",
        input_count: Number(username.value !== "") + Number(password.value !== ""),
      };
    }
  }
  const first = select("username");
  const hiddenPasswordExcluded = first.discovery.frames[0]!.fields.length === 1;
  fields.fill(first.operation, SecretBytes.fromUtf8('{"username":"synthetic-user"}'), () => true);

  document.querySelector<HTMLElement>("#identifier-step")!.hidden = true;
  document.querySelector<HTMLElement>("#password-step")!.hidden = false;
  history.pushState({}, "", "/google-password-step");
  let form: HTMLFormElement | undefined;
  if (scenario !== "formless-google-steps") {
    form = document.createElement("form");
    form.method = scenario === "formless-associate-post" ? "post" : "get";
    form.id = "new-form";
    document.body.append(form);
  }
  const selected = select("password");
  const safeMetadata = !JSON.stringify(selected.discovery).includes("synthetic-user");
  if (form) {
    const owner = form;
    if (scenario === "formless-associate-get") password.setAttribute("form", form.id);
    else if (scenario === "formless-on-input")
      password.addEventListener("input", () => owner.append(password), { once: true });
    else form.append(password);
  }
  try {
    const filled = fields.fill(
      selected.operation,
      SecretBytes.fromUtf8('{"password":"synthetic-password"}'),
      () => true,
    );
    return {
      ok: true,
      fields_filled: filled,
      hidden_password_excluded: hiddenPasswordExcluded,
      new_discovery: selected.discovery.discovery_id !== first.discovery.discovery_id,
      matched: username.value === "synthetic-user" && password.value === "synthetic-password",
      safe_metadata: safeMetadata,
    };
  } catch (error) {
    return {
      ok: false,
      code: error instanceof Error ? error.message : "FIELD_REQUEST_REFUSED",
      password_input: password.value !== "",
    };
  }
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
    if (message.scenario?.startsWith("formless-")) {
      try {
        reply(formlessScenario(message.scenario));
      } catch {
        reply({ ok: false, code: "FIELD_MISSING" });
      }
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
      if (message.scenario === "cosmetic-focus" || message.scenario === "cosmetic-input")
        form.addEventListener(
          message.scenario === "cosmetic-focus" ? "focus" : "input",
          () => {
            form.classList.toggle("active");
            form.style.backgroundColor = "white";
          },
          true,
        );
      if (message.scenario === "hide-style-focus" || message.scenario === "hide-style-input")
        form.addEventListener(
          message.scenario === "hide-style-focus" ? "focus" : "input",
          () => {
            form.style.display = "none";
          },
          { once: true, capture: true },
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
