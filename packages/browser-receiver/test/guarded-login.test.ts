import { expect, test } from "bun:test";

import { clickUpLogin } from "../src/clickup-login.ts";
import { guardedLogin } from "../src/guarded-login.ts";

// Public metadata only. Chrome tests exercise the real DOM, visibility, focus and navigation.
// These tests also fail on any access to a value, including an auxiliary or hidden one.
class Control {
  id = "";
  name = "";
  type = "text";
  autocomplete = "";
  placeholder = "";
  required = false;
  innerText = "";
  labels: { textContent: string }[] = [];
  getRootNode() {
    return {};
  }
  get value(): never {
    throw Error("UNEXPECTED_VALUE_READ");
  }
  getAttribute(key: string) {
    if (key === "name") return this.name || null;
    if (key === "type") return this.type;
    if (key === "autocomplete") return this.autocomplete || null;
    return null;
  }
  hasAttribute(key: string) {
    return this.getAttribute(key) !== null;
  }
  matches() {
    return false;
  }
}
class Input extends Control {
  constructor(type: string, name: string, label: string, hint: string, placeholder = "") {
    super();
    this.type = type;
    this.name = name;
    this.labels = label ? [{ textContent: label }] : [];
    this.autocomplete = hint;
    this.placeholder = placeholder;
  }
}
class Button extends Control {
  constructor(label: string, type = "submit") {
    super();
    this.type = type;
    this.innerText = label;
  }
  getClientRects() {
    return [];
  }
}
class Group extends Control {
  contains(c: Control) {
    return c instanceof Input;
  }
  querySelector() {
    return null;
  }
}
class Form extends Control {
  constructor(
    readonly base: string,
    readonly action: string | null,
  ) {
    super();
  }
  closest() {
    return null;
  }
  contains() {
    return true;
  }
  get ownerDocument() {
    const origin = "https://login.example.test";
    return {
      location: { origin },
      baseURI: new URL(this.base, origin).href,
      querySelectorAll: () => [this.base],
    };
  }
  override getAttribute(key: string) {
    return key === "action" ? this.action : super.getAttribute(key);
  }
}

function withControls<T>(identify: () => T) {
  // Bun has no browser constructors. Install the synchronous checks only for this call.
  const constructors = {
    HTMLInputElement: Input,
    HTMLButtonElement: Button,
    HTMLFieldSetElement: Group,
    HTMLFormElement: Form,
    getComputedStyle: () => ({ visibility: "visible" }),
  };
  const globals = globalThis as Record<string, unknown>;
  const prior = Object.getOwnPropertyDescriptors(globalThis);
  try {
    Object.assign(globals, constructors);
    return identify();
  } finally {
    for (const key of Object.keys(constructors)) {
      if (prior[key]) Object.defineProperty(globals, key, prior[key]);
      else delete globals[key];
    }
  }
}

function identify(controls: Control[], base = "", action: string | null = null, dialog = false) {
  return withControls(() =>
    guardedLogin(
      new Form(base, action) as unknown as HTMLFormElement,
      controls as unknown as Element[],
      dialog,
      base ? ({ getAttribute: () => base } as unknown as Element) : null,
    ),
  );
}

test("only the account control is identified when the page mixes it with other fields", () => {
  // Given: account steps carry a hidden parameter, a checkbox or another non-login control.
  const prompt = "name@example.test";
  const layouts: [Input, Control[], boolean?][] = [];
  const railway = new Input("email", "email", "Email", "", prompt);
  const hidden = new Input("hidden", "context", "", "");
  const aiven = new Input("email", "email", "Email", "on", prompt);
  const remember = new Input("checkbox", "", "Remember me", "");
  const linear = new Input("email", "", "", "off", "Enter your email address…");
  const grouped = new Input("text", "email", "", "username");
  const dialog = new Input("email", "", "Email", "email", "Enter your email");
  dialog.required = true;
  const single = new Input("email", "email", "Email", "email", "Email");
  single.required = true;
  const login = new Input("text", "login", "Email or username", "", "Email or username");
  const recovery = new Input("text", "email", "Email Forgot password?", "username", prompt);
  layouts.push(
    [railway, [hidden, railway, new Button("Continue")]],
    [aiven, [aiven, remember, new Button("Log in")]],
    [linear, [linear, hidden, new Button("Continue with email")]],
    [grouped, [new Group(), grouped, new Button("Sign In")]],
    [dialog, [dialog, new Button("Continue with email"), new Button("Other", "button")], true],
    [single, [single, new Button("Continue with email")]],
    [login, [login, new Button("Sign in")]],
    [recovery, [recovery, new Button("")]],
  );

  for (const [account, controls, dialog] of layouts) {
    // When: the receiver reviews a matching step without access to values.
    const match = identify(controls, "", dialog ? "" : null, dialog);

    // Then: it binds the original controls in order and selects only the account.
    expect(match?.account).toBe(account as unknown as HTMLInputElement);
    expect(match?.password).toBeUndefined();
    expect(match?.guardedControls?.map((c) => c.element)).toEqual(controls as unknown as Element[]);

    // And: a competing purpose, even on an otherwise unchanged step, invalidates the match.
    account.id = "recovery_code";
    expect(identify(controls, "", dialog ? "" : null, dialog)).toBeNull();
  }
});

test("a same-origin base is bound only on a matching identifier or password layout", () => {
  // Given: a conditional passkey identifier and two paired login steps use relative base URLs.
  const account = new Input(
    "text",
    "emailOrUsername",
    "Email or username",
    "username webauthn",
    "Email or username",
  );
  const email = new Input("email", "email", "Email", "email");
  const secret = new Input("password", "password", "Password", "");
  const button = new Button("Login");
  const redis = [email, secret, button];
  secret.getAttribute = (key) =>
    key === "autocomplete" ? "password" : Control.prototype.getAttribute.call(secret, key);
  const elastic = [
    new Input("text", "email", "Email", "", "Email"),
    new Input("password", "password", "Password", "", "Password"),
    new Button("Show", "button"),
    button,
    ...Array.from({ length: 3 }, () => new Button("Provider", "button")),
  ];

  // When: the declared path resolves on the sign-in origin.
  const solo = identify([account], "/");
  const pair = identify(redis, "./", "#");
  const providers = identify(elastic, "/");

  // Then: each handle stays bound to its original target, including the resolved base.
  expect(solo?.baseURI).toBe("https://login.example.test/");
  expect(solo?.password).toBeUndefined();
  expect(pair?.submit).toBe(button as unknown as HTMLButtonElement);
  expect(pair?.password).toBe(secret as unknown as HTMLInputElement);
  expect(providers?.password).toBe(elastic[1] as unknown as HTMLInputElement);

  // And: other bases, actions or a second submitter cannot inherit the match.
  for (const base of ["https://other.example.test/", "/elsewhere", "/?other", "/#other"])
    expect(identify([account], base)).toBeNull();
  expect(identify(redis, "./", "/elsewhere")).toBeNull();
  expect(identify([...elastic, new Button("Continue")], "/")).toBeNull();
});

test("a sign-in pair cannot be reused for a password reset", () => {
  // Given: a required pair and a pre-existing dialog each have an explicit sign-in button.
  const email = new Input("email", "email", "Email", "email", "Email");
  const secret = new Input("password", "password", "Password", "current-password", "Password");
  email.required = secret.required = true;
  const pair = [email, secret, new Button("Log in")];

  // When: the page changes the purpose of the password.
  const original = identify(pair);
  secret.autocomplete = "new-password";

  // Then: only the existing-account pair qualifies.
  expect(original?.password).toBe(secret as unknown as HTMLInputElement);
  expect(identify(pair)).toBeNull();

  // And: the preset dialog layout still needs a matching account label and button.
  email.placeholder = "demo@example.test";
  secret.placeholder = "";
  secret.autocomplete = "current-password";
  pair.splice(2, 0, new Button("Show", "button"));
  expect(identify(pair, "", null, true)?.password).toBe(secret as unknown as HTMLInputElement);
  email.labels.push({ textContent: "Billing" });
  expect(identify(pair, "", null, true)).toBeNull();
});

test("the ClickUp asset base never becomes the destination and discovery never reads either value", () => {
  // Given: the canonical document, a single CDN base and the four reviewed controls.
  const href = "https://app.clickup.com/login";
  const base = "https://app-cdn.clickup.com/";
  const doc = { location: { href }, baseURI: base, querySelectorAll: () => [{}] };
  const form = {
    ownerDocument: doc,
    action: href,
    matches: () => false,
    closest: () => null,
    contains: () => true,
  };
  const email = Object.assign(new Input("email", "", "", "", "Work email"), {
    id: "login-email-input",
    required: true,
  });
  const password = Object.assign(new Input("password", "", "", "", "Password"), {
    id: "password-input",
    required: true,
  });
  const toggle = Object.assign(new Button("", "button"), {
    getClientRects: () => [{}],
    getAttribute: (key: string) => (key === "aria-label" ? "Reveal" : null),
  });
  const submit = Object.assign(new Button("Log In"), { getClientRects: () => [{}] });
  const controls = [email, password, toggle, submit];
  const check = () =>
    withControls(() =>
      clickUpLogin(
        form as unknown as HTMLFormElement,
        controls as unknown as Element[],
        { getAttribute: () => base } as unknown as Element,
      ),
    );

  // When: the form resolves to the current document without any page data reads.
  const result = check();

  // Then: the identity of every control and the asset base are pinned to this one manual decision.
  expect(result?.ownerScope).toBe("owner_clickup");
  expect(result?.baseURI).toBe(base);
  expect(result?.guardedControls?.map((c) => c.element)).toEqual(controls as unknown as Element[]);
  form.action = base;
  expect(check()).toBeNull();
  form.action = href;
  doc.baseURI = href;
  expect(check()).toBeNull();
  doc.baseURI = base;
  password.required = false;
  expect(check()).toBeNull();
});
