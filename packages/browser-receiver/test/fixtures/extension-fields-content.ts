import { SecretBytes } from "@salir/gbb-common/browser";

import { ReceiverDomEngine } from "../../src/dom-engine.ts";

declare const chrome: any;
chrome.runtime.onMessage.addListener(
  (message: any, sender: any, reply: (value: unknown) => void) => {
    if (
      sender.id !== chrome.runtime.id ||
      sender.tab ||
      message?.channel !== "fixture-extension-fields"
    )
      return;
    if (message.kind === "ready") {
      reply({ ready: true });
      return;
    }
    const form = document.querySelector("form")!;
    const otp = document.createElement("input");
    otp.name = "otp";
    otp.autocomplete = "one-time-code";
    form.append(otp);
    const password = form.querySelector<HTMLInputElement>('[name="password"]')!;
    if (message.scenario === "text-password") password.type = "text";
    if (message.scenario === "hidden") otp.hidden = true;
    if (message.scenario === "cross-action") form.action = "https://other.example.test/receive";
    if (message.scenario === "clobbered-action") {
      form.setAttribute("action", "https://other.example.test/receive");
      const clobber = document.createElement("input");
      clobber.type = "hidden";
      clobber.name = "action";
      form.append(clobber);
    }
    if (message.scenario === "ambiguous") {
      const another = otp.cloneNode() as HTMLInputElement;
      another.name = "another-otp";
      form.append(another);
    }
    let allowed = message.scenario !== "revoked";
    let copied = false;
    // Deliberately hostile page observer: extension-world isolation cannot hide shared DOM input.
    document.addEventListener("input", (event) => {
      if (event.target === password && password.value) copied = true;
      if (message.scenario === "revoke-on-input") allowed = false;
    });
    const item = SecretBytes.fromUtf8(
      '{"username":"sample-login","password":"sample-password","totp":"123456"}',
    );
    try {
      const fields = new ReceiverDomEngine().fillSelectedFields(
        message.origin,
        item,
        () => allowed,
      );
      reply({
        ok: true,
        fields,
        matched: password.value === "sample-password" && otp.value === "123456",
        page_observer_saw_input: copied,
      });
    } catch (error) {
      reply({
        ok: false,
        code: error instanceof Error ? error.message : "FILL_REFUSED",
        input_count: Number(!!password.value) + Number(!!otp.value),
      });
    } finally {
      item.zeroize();
    }
  },
);
