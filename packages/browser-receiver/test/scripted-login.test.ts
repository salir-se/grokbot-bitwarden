import { expect, test } from "bun:test";

import { scriptedLogin } from "../src/scripted-login.ts";

// Public metadata only. Chrome tests exercise the real DOM, the guard and native submission.
// Every control throws on a value read, including hidden and auxiliary ones.
class Control {
  id = "";
  type = "text";
  disabled = false;
  textContent = "";
  maxLength = -1;
  placeholder = "";
  title = "";
  rendered = true;
  inside = true;
  labels: { textContent: string }[] = [];
  attributes = new Map<string, string>();
  constructor(attributes: Record<string, string> = {}) {
    for (const [key, value] of Object.entries(attributes)) this.attributes.set(key, value);
    if (attributes.type) this.type = attributes.type;
  }
  get name() {
    return this.attributes.get("name") ?? "";
  }
  get autocomplete() {
    return this.attributes.get("autocomplete") ?? "";
  }
  get value(): never {
    throw Error("UNEXPECTED_VALUE_READ");
  }
  getRootNode() {
    return {};
  }
  getAttribute(key: string) {
    return this.attributes.get(key) ?? null;
  }
  hasAttribute(key: string) {
    return this.attributes.has(key);
  }
  matches(selectors: string) {
    return selectors
      .split(",")
      .some((selector) =>
        selector === ":disabled" ? this.disabled : this.attributes.has(selector.slice(1, -1)),
      );
  }
  checkVisibility() {
    return this.rendered;
  }
  closest(): object | null {
    return null;
  }
}
class Input extends Control {}
class Button extends Control {
  constructor(text: string, attributes: Record<string, string> = { type: "submit" }) {
    super(attributes);
    this.textContent = text;
  }
}
class Group extends Control {}
class Other extends Control {}
class Form extends Control {
  dialog = false;
  get action() {
    return "";
  }
  get method() {
    return "";
  }
  submit() {}
  override closest() {
    return this.dialog ? {} : null;
  }
  contains(control: Control) {
    return control.inside;
  }
}

function identify(controls: Control[], form = new Form()) {
  // Bun has no browser constructors. Install them only for this synchronous check.
  const constructors = {
    HTMLInputElement: Input,
    HTMLButtonElement: Button,
    HTMLFieldSetElement: Group,
    HTMLFormElement: Form,
  };
  const globals = globalThis as Record<string, unknown>;
  const prior = Object.getOwnPropertyDescriptors(globalThis);
  try {
    Object.assign(globals, constructors);
    return scriptedLogin(form as unknown as HTMLFormElement, controls as unknown as Element[]);
  } finally {
    for (const key of Object.keys(constructors)) {
      if (prior[key]) Object.defineProperty(globals, key, prior[key]);
      else delete globals[key];
    }
  }
}

function signIn() {
  const account = new Input({ type: "text", name: "username", autocomplete: "off" });
  account.id = "username";
  account.labels = [{ textContent: "Email or username" }];
  const password = new Input({ type: "password", name: "password" });
  password.labels = [{ textContent: "Password" }];
  const state = new Input({ type: "hidden", name: "state" });
  const remember = new Input({ type: "checkbox", name: "remember" });
  const reveal = new Button("", { type: "button", "aria-label": "Show password" });
  const submit = new Button("");
  return {
    account,
    password,
    submit,
    controls: [account, password, state, remember, reveal, submit],
  };
}

test("an ordinary sign-in binds every control for the guard but selects only its account and password", () => {
  // Given: a script-driven form with a hidden parameter, a named checkbox and a textless submit button.
  const { account, password, submit, controls } = signIn();

  // When: the receiver inspects it without reading any value.
  const login = identify(controls);

  // Then: the account and password are the only roles, and every control is bound with its name.
  expect(login?.account).toBe(account as unknown as HTMLInputElement);
  expect(login?.password).toBe(password as unknown as HTMLInputElement);
  expect(login?.submit).toBe(submit as unknown as HTMLButtonElement);
  expect(login?.guardedControls).toEqual(
    controls.map((element) => ({ element, name: element.getAttribute("name") })) as never,
  );

  // And: a password kept unrendered for the next step stays guarded but is never selected.
  password.rendered = false;
  const step = identify(controls);
  expect(step?.account).toBe(account as unknown as HTMLInputElement);
  expect(step?.password).toBeUndefined();
  expect(step?.guardedControls).toHaveLength(controls.length);
});

test("registration, password changes and structures the guard cannot pin stay withheld", () => {
  // Given: the same sign-in changed in one way at a time.
  const changes: [string, (login: ReturnType<typeof signIn>) => Control[] | Form][] = [
    ["second password", (l) => [...l.controls, new Input({ type: "password", name: "confirm" })]],
    [
      "new password",
      (l) => {
        l.password.attributes.set("autocomplete", "new-password");
        return l.controls;
      },
    ],
    ["second account", (l) => [...l.controls, new Input({ type: "tel", name: "phone" })]],
    ["no account", (l) => l.controls.slice(1)],
    [
      "external control",
      (l) => {
        l.controls[2]!.inside = false;
        return l.controls;
      },
    ],
    [
      "associated control",
      (l) => {
        l.controls[2]!.attributes.set("form", "sign-in-form");
        return l.controls;
      },
    ],
    [
      "shadowing name",
      (l) => {
        l.controls[2]!.attributes.set("name", "action");
        return l.controls;
      },
    ],
    [
      "shadowing ID",
      (l) => {
        l.submit.id = "submit";
        return l.controls;
      },
    ],
    [
      "duplicate name",
      (l) => {
        l.controls[3]!.attributes.set("name", "state");
        return l.controls;
      },
    ],
    [
      "blank name",
      (l) => {
        l.controls[3]!.attributes.set("name", " ");
        return l.controls;
      },
    ],
    [
      "named button",
      (l) => {
        l.submit.attributes.set("name", "go");
        return l.controls;
      },
    ],
    ["reset button", (l) => [...l.controls, new Button("Clear", { type: "reset" })]],
    ["second submitter", (l) => [...l.controls, new Input({ type: "submit" })]],
    [
      "named input submitter",
      (l) => [...l.controls.slice(0, -1), new Input({ type: "submit", name: "go" })],
    ],
    ["unsupported control", (l) => [...l.controls, new Other({ name: "note" })]],
    [
      "readonly account",
      (l) => {
        l.account.attributes.set("readonly", "");
        return l.controls;
      },
    ],
    [
      "disabled account",
      (l) => {
        l.account.disabled = true;
        return l.controls;
      },
    ],
    [
      "sign-up button",
      (l) => {
        l.submit.textContent = "Sign up";
        return l.controls;
      },
    ],
    [
      "registration label",
      (l) => {
        l.account.labels = [{ textContent: "Register with your email" }];
        return l.controls;
      },
    ],
    [
      "competing account purpose",
      (l) => {
        l.account.id = "otp";
        return l.controls;
      },
    ],
  ];
  for (const [change, apply] of changes) {
    // When: the receiver inspects the changed form.
    const controls = apply(signIn());

    // Then: it never names a role.
    expect(identify(controls as Control[]), change).toBeNull();
  }

  // And: form-level destinations, dialogs and registration wording also withhold it.
  const forms: [string, (form: Form) => void][] = [
    ["action", (form) => form.attributes.set("action", "#")],
    ["dialog", (form) => (form.dialog = true)],
    ["sign-up form", (form) => form.attributes.set("id", "signup-form")],
  ];
  for (const [change, apply] of forms) {
    const form = new Form();
    apply(form);
    expect(identify(signIn().controls, form), change).toBeNull();
  }

  // And: an unnamed input submitter and a fieldset are covered like any other control.
  const { controls } = signIn();
  const allowed = [new Group(), ...controls.slice(0, -1), new Input({ type: "submit" })];
  const login = identify(allowed);
  expect(login?.submit).toBeUndefined();
  expect(login?.guardedControls).toHaveLength(allowed.length);
});
