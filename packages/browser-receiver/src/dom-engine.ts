/// <reference lib="dom" />
import {
  type FillBinding,
  fillIntentDigest,
  type FillReceiptBody,
  type PreparedFillBody,
  SecretBytes,
} from "@salir/gbb-common/browser";

import { formControls } from "./dom-controls.ts";

type Fields = 0 | 1 | 2 | 3;
interface RecordState {
  binding: FillBinding;
  form: HTMLFormElement;
  action: string;
  username?: HTMLInputElement | undefined;
  password?: HTMLInputElement | undefined;
  owned: HTMLInputElement[];
  started: boolean;
  aborted: boolean;
}
type FormCandidate = Pick<RecordState, "form" | "action" | "username" | "password">;
function fail(code: string): never {
  throw new Error(code);
}
function deepHit(root: Document | ShadowRoot, x: number, y: number): Element | null {
  let hit = root.elementFromPoint(x, y);
  for (let depth = 0; hit?.shadowRoot; depth++) {
    if (depth >= 32) fail("UNSUPPORTED_PAGE");
    const next = hit.shadowRoot.elementFromPoint(x, y);
    if (!next || next === hit) break;
    hit = next;
  }
  return hit;
}
function deepActive(root: Document | ShadowRoot): Element | null {
  let active = root.activeElement;
  for (let depth = 0; active?.shadowRoot?.activeElement; depth++) {
    if (depth >= 32) fail("UNSUPPORTED_PAGE");
    active = active.shadowRoot.activeElement;
  }
  return active;
}
function composedParent(element: Element): Element | null {
  return (
    element.assignedSlot ??
    element.parentElement ??
    (element.getRootNode() as ShadowRoot).host ??
    null
  );
}

/** Isolated-world DOM ownership only. No selectors or values are returned to the host. */
export class ReceiverDomEngine {
  #records = new Map<string, RecordState>();
  #view: Window & typeof globalThis;
  #setValue: (this: HTMLInputElement, value: string) => void;
  constructor(private readonly page: Document = document) {
    this.#view = page.defaultView! as Window & typeof globalThis;
    this.#setValue = Object.getOwnPropertyDescriptor(
      this.#view.HTMLInputElement.prototype,
      "value",
    )!.set!;
  }
  #active(binding: FillBinding) {
    if (Date.now() >= binding.expires_at_ms) fail("GRANT_EXPIRED");
    this.#pageActive(binding.target.origin, true);
  }
  #pageActive(origin: string, requireFocus: boolean) {
    if (this.page.location.protocol !== "https:") fail("INSECURE_ORIGIN");
    if (this.page.location.origin !== origin) fail("HOST_MISMATCH");
    try {
      let current: Window = this.#view;
      for (let depth = 0; current !== current.top; depth++) {
        if (depth >= 32 || current.parent.location.origin !== origin || !current.frameElement)
          fail("HOST_MISMATCH");
        if (requireFocus && deepActive(current.parent.document) !== current.frameElement)
          fail("PAGE_NOT_ACTIVE");
        current = current.parent;
      }
    } catch (error) {
      if (error instanceof Error && ["PAGE_NOT_ACTIVE", "HOST_MISMATCH"].includes(error.message))
        throw error;
      fail("HOST_MISMATCH");
    }
    if ((requireFocus && !this.page.hasFocus()) || this.page.visibilityState !== "visible")
      fail("PAGE_NOT_ACTIVE");
  }
  #ancestors(x: number, y: number, origin: string, requireFocus: boolean) {
    let current: Window = this.#view;
    try {
      for (let depth = 0; current !== current.top; depth++) {
        if (depth >= 32 || current.parent.location.origin !== origin) fail("HOST_MISMATCH");
        const frame = current.frameElement as HTMLElement | null;
        if (!frame || !["IFRAME", "FRAME"].includes(frame.tagName)) fail("UNSUPPORTED_PAGE");
        const parent = current.parent;
        const rect = frame.getBoundingClientRect();
        for (let element: Element | null = frame, depth = 0; element; depth++) {
          if (depth >= 4096) fail("UNSUPPORTED_PAGE");
          const style = this.#view.getComputedStyle(element);
          if (
            element.hasAttribute("inert") ||
            element.hasAttribute("hidden") ||
            style.transform !== "none" ||
            style.perspective !== "none" ||
            style.rotate !== "none" ||
            style.scale !== "none" ||
            style.translate !== "none"
          )
            fail("UNSUPPORTED_PAGE");
          element = composedParent(element);
        }
        if (
          !frame.isConnected ||
          !frame.checkVisibility({
            checkOpacity: true,
            checkVisibilityCSS: true,
          }) ||
          frame.closest("[inert],[hidden]") ||
          rect.width < 2 ||
          rect.height < 2 ||
          rect.left < 0 ||
          rect.top < 0 ||
          rect.right > parent.innerWidth ||
          rect.bottom > parent.innerHeight ||
          Math.abs(rect.width - frame.offsetWidth) > 1 ||
          Math.abs(rect.height - frame.offsetHeight) > 1 ||
          current.innerWidth !== frame.clientWidth ||
          current.innerHeight !== frame.clientHeight
        )
          fail("UNSUPPORTED_PAGE");
        x += rect.left + frame.clientLeft;
        y += rect.top + frame.clientTop;
        if (deepHit(parent.document, x, y) !== frame) fail("UNSUPPORTED_PAGE");
        if (requireFocus && deepActive(parent.document) !== frame) fail("PAGE_NOT_ACTIVE");
        current = parent;
      }
    } catch (error) {
      if (
        error instanceof Error &&
        ["UNSUPPORTED_PAGE", "PAGE_NOT_ACTIVE", "HOST_MISMATCH"].includes(error.message)
      )
        throw error;
      fail("HOST_MISMATCH");
    }
  }
  #field(input: HTMLInputElement, origin: string, requireFocus: boolean) {
    for (
      let element: Element | null = input, depth = 0;
      element;
      element = composedParent(element), depth++
    )
      if (depth >= 4096 || element.hasAttribute("inert") || element.hasAttribute("hidden"))
        fail("UNSUPPORTED_PAGE");
    const style = this.#view.getComputedStyle(input);
    const rect = input.getBoundingClientRect();
    if (
      !input.isConnected ||
      input.ownerDocument !== this.page ||
      input.matches(":disabled") ||
      input.readOnly ||
      input.closest("[inert],[hidden]") ||
      !input.checkVisibility({
        checkOpacity: true,
        checkVisibilityCSS: true,
      }) ||
      style.display === "none" ||
      style.visibility !== "visible" ||
      Number(style.opacity) === 0 ||
      rect.width < 2 ||
      rect.height < 2 ||
      rect.left < 0 ||
      rect.top < 0 ||
      rect.right > this.#view.innerWidth ||
      rect.bottom > this.#view.innerHeight ||
      deepHit(this.page, rect.left + rect.width / 2, rect.top + rect.height / 2) !== input
    )
      fail("UNSUPPORTED_PAGE");
    this.#ancestors(rect.left + rect.width / 2, rect.top + rect.height / 2, origin, requireFocus);
  }
  #safe(record: RecordState) {
    this.#active(record.binding);
    if (record.aborted) fail("CONNECTION_REVOKED");
    this.#checkForm(record, record.binding.target.origin, true);
  }
  #checkForm(
    record: FormCandidate,
    origin: string,
    requireFocus: boolean,
    totp?: HTMLInputElement,
  ) {
    const form = record.form;
    const active = deepActive(this.page);
    if (
      requireFocus &&
      active &&
      active !== this.page.body &&
      (!form.contains(active) || ["IFRAME", "FRAME"].includes(active.tagName))
    )
      fail("PAGE_NOT_ACTIVE");
    const action = new URL(form.action, this.page.location.href);
    if (
      !form.isConnected ||
      form.ownerDocument !== this.page ||
      form.method.toLowerCase() !== "post" ||
      action.origin !== origin ||
      action.username ||
      action.password ||
      action.href !== record.action ||
      (form.target && form.target !== "_self") ||
      form.enctype !== "application/x-www-form-urlencoded" ||
      formControls(form).some((element) =>
        ["formaction", "formmethod", "formtarget", "formenctype"].some((name) =>
          element.hasAttribute(name),
        ),
      )
    )
      fail("UNSUPPORTED_PAGE");
    for (const [field, type] of [
      [record.username, "username"],
      [record.password, "password"],
      [totp, "totp"],
    ] as const) {
      if (!field) continue;
      if (
        field.form !== form ||
        (type === "password"
          ? field.type !== "password"
          : type === "totp"
            ? !["text", "tel"].includes(field.type) || field.autocomplete !== "one-time-code"
            : !["text", "email"].includes(field.type))
      )
        fail("UNSUPPORTED_PAGE");
      this.#field(field, origin, requireFocus);
    }
    const credentials = formControls(form).filter(
      (element): element is HTMLInputElement =>
        element instanceof this.#view.HTMLInputElement &&
        !["hidden", "submit", "button", "checkbox", "radio"].includes(element.type),
    );
    if (
      credentials.length !==
        Number(!!record.username) + Number(!!record.password) + Number(!!totp) ||
      credentials.some(
        (field) => field !== record.username && field !== record.password && field !== totp,
      )
    )
      fail("UNSUPPORTED_PAGE");
  }

  /** Private receiver input only; a trusted broker must exclude observations before calling. */
  fillSelectedFields(
    origin: string,
    item: SecretBytes,
    authorize: () => boolean,
  ): Array<"username" | "password" | "totp"> {
    this.#pageActive(origin, true);
    if (!authorize()) fail("CONNECTION_REVOKED");
    if (!item.byteLength || item.byteLength > 8_192) fail("UNSUPPORTED_PAGE");
    let raw: unknown;
    try {
      raw = item.expose((bytes) =>
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
      );
    } catch {
      fail("UNSUPPORTED_PAGE");
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("UNSUPPORTED_PAGE");
    const values = raw as Record<string, unknown>;
    const roles = ["username", "password", "totp"] as const;
    const requested = roles.filter((role) => Object.hasOwn(values, role));
    if (
      !requested.length ||
      Object.keys(values).length !== requested.length ||
      requested.some(
        (role) =>
          typeof values[role] !== "string" ||
          !(values[role] as string).length ||
          (values[role] as string).length > 4096,
      ) ||
      (values.totp !== undefined && !/^(?:[0-9]{6}|[0-9]{8})$/.test(String(values.totp)))
    )
      fail("UNSUPPORTED_PAGE");
    const forms = this.#forms();
    if (forms.length !== 1) fail("UNSUPPORTED_PAGE");
    const form = forms[0]!;
    const inputs = formControls(form).filter(
      (element): element is HTMLInputElement => element instanceof this.#view.HTMLInputElement,
    );
    const candidates = {
      username: inputs.filter(
        (input) =>
          input.autocomplete === "username" ||
          (["text", "email"].includes(input.type) && /^(username|email)$/i.test(input.name)),
      ),
      password: inputs.filter(
        (input) =>
          input.type === "password" || /password/i.test(input.name + " " + input.autocomplete),
      ),
      totp: inputs.filter((input) => input.autocomplete === "one-time-code"),
    };
    if (
      roles.some((role) => candidates[role].length > 1) ||
      requested.some((role) => candidates[role].length !== 1 || candidates[role][0]!.value !== "")
    )
      fail("UNSUPPORTED_PAGE");
    const record: FormCandidate = {
      form,
      action: form.action,
      username: candidates.username[0],
      password: candidates.password[0],
    };
    const check = () => {
      if (!authorize()) fail("CONNECTION_REVOKED");
      this.#pageActive(origin, true);
      this.#checkForm(record, origin, true, candidates.totp[0]);
    };
    check();
    const entered: HTMLInputElement[] = [];
    try {
      for (const role of requested) {
        check();
        const field = candidates[role][0]!;
        // A previous input handler may have changed another selected field.
        if (field.value !== "") fail("UNSUPPORTED_PAGE");
        this.#setValue.call(field, values[role] as string);
        entered.push(field);
        field.dispatchEvent(new this.#view.Event("input", { bubbles: true }));
        check();
        field.dispatchEvent(new this.#view.Event("change", { bubbles: true }));
        check();
      }
      return [...requested];
    } catch (error) {
      for (const field of entered) this.#setValue.call(field, "");
      if (entered.length) fail("FILL_INPUT_UNKNOWN");
      throw error;
    }
  }
  async prepare(binding: FillBinding): Promise<Pick<PreparedFillBody, "stage" | "fields">> {
    const deadline = Math.min(binding.expires_at_ms, Date.now() + 1000);
    for (;;) {
      try {
        return this.#inspect(binding);
      } catch (error) {
        if (
          !(error instanceof Error) ||
          error.message !== "NO_LOGIN_FORM" ||
          Date.now() >= deadline
        )
          throw error;
      }
      await new Promise<void>((resolve) => {
        const observer = new this.#view.MutationObserver(() => done());
        const timer = setTimeout(() => done(), Math.max(0, deadline - Date.now()));
        const done = () => {
          observer.disconnect();
          clearTimeout(timer);
          resolve();
        };
        observer.observe(this.page, { childList: true, subtree: true });
      });
    }
  }
  #inspect(binding: FillBinding): Pick<PreparedFillBody, "stage" | "fields"> {
    this.#active(binding);
    if (this.#records.has(binding.operation_id) || this.#records.size >= 128) fail("FILL_FAILED");
    const candidate = this.#candidate(binding.target.origin, true);
    const record: RecordState = {
      binding: structuredClone(binding),
      ...candidate,
      owned: [],
      started: false,
      aborted: false,
    };
    this.#records.set(binding.operation_id, record);
    return record.username
      ? record.password
        ? { stage: "login", fields: 3 }
        : { stage: "username", fields: 1 }
      : { stage: "password", fields: 2 };
  }
  #candidate(origin: string, requireFocus: boolean): FormCandidate {
    this.#pageActive(origin, requireFocus);
    const candidates = this.#forms().filter((form) =>
      formControls(form).some(
        (element) =>
          element instanceof this.#view.HTMLInputElement &&
          (element.type === "password" || element.autocomplete === "username"),
      ),
    );
    if (!candidates.length) fail("NO_LOGIN_FORM");
    if (candidates.length !== 1) fail("UNSUPPORTED_PAGE");
    const form = candidates[0]!;
    const inputs = formControls(form).filter(
      (element): element is HTMLInputElement => element instanceof this.#view.HTMLInputElement,
    );
    const usernames = inputs.filter(
      (input) =>
        input.autocomplete === "username" ||
        (["text", "email"].includes(input.type) && /^(username|email)$/i.test(input.name)),
    );
    const passwords = inputs.filter((input) => input.type === "password");
    if (
      usernames.length > 1 ||
      passwords.length > 1 ||
      (!passwords.length &&
        inputs.some((input) => /password/i.test(input.name + " " + input.autocomplete)))
    )
      fail("UNSUPPORTED_PAGE");
    const record: FormCandidate = {
      form,
      action: form.action,
      username: usernames[0],
      password: passwords[0],
    };
    if (!record.username && !record.password) fail("NO_LOGIN_FORM");
    this.#checkForm(record, origin, requireFocus);
    return record;
  }
  #forms(): HTMLFormElement[] {
    const roots: Array<Document | ShadowRoot> = [this.page];
    const forms: HTMLFormElement[] = [];
    let visited = 0;
    for (let index = 0; index < roots.length; index++) {
      const walker = this.page.createTreeWalker(roots[index]!, this.#view.NodeFilter.SHOW_ELEMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (++visited > 4096) fail("UNSUPPORTED_PAGE");
        const element = node as Element;
        if (element instanceof this.#view.HTMLFormElement) {
          if (forms.length >= 32) fail("UNSUPPORTED_PAGE");
          forms.push(element);
        }
        if (element.shadowRoot) {
          if (roots.length >= 32) fail("UNSUPPORTED_PAGE");
          roots.push(element.shadowRoot);
        }
      }
    }
    return forms;
  }
  classify(origin: string): "candidate" | "none" | "unsafe" {
    try {
      this.#candidate(origin, false);
      return "candidate";
    } catch (error) {
      return error instanceof Error && error.message === "NO_LOGIN_FORM" ? "none" : "unsafe";
    }
  }
  async focusCandidate(origin: string) {
    const candidate = this.#candidate(origin, false);
    this.#view.focus();
    (candidate.username ?? candidate.password)!.focus({ preventScroll: true });
    const deadline = Date.now() + 250;
    for (;;) {
      try {
        this.#pageActive(origin, true);
        this.#checkForm(candidate, origin, true);
        return;
      } catch (error) {
        if (
          !(error instanceof Error) ||
          error.message !== "PAGE_NOT_ACTIVE" ||
          Date.now() >= deadline
        )
          throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  abort(operationId: string) {
    const record = this.#records.get(operationId);
    if (record) {
      record.aborted = true;
      this.cleanup(operationId);
    }
  }
  cleanup(operationId: string): FillReceiptBody["cleanup"] {
    const record = this.#records.get(operationId);
    if (!record) return "unconfirmed";
    record.aborted = true;
    if (!record.owned.length) return "not_required";
    try {
      for (const field of record.owned) {
        this.#setValue.call(field, "");
        field.defaultValue = "";
        field.removeAttribute("value");
      }
      return record.owned.every(
        (field) => field.value === "" && field.defaultValue === "" && !field.hasAttribute("value"),
      )
        ? "cleared"
        : "unconfirmed";
    } catch {
      return "unconfirmed";
    }
  }
  destination(operationId: string): string {
    const record = this.#records.get(operationId);
    if (!record) fail("FILL_FAILED");
    return record.action;
  }
  async execute(
    prepared: PreparedFillBody,
    bytes: Uint8Array,
    authorize: (effect: number) => Promise<boolean>,
    observeSubmission: () => Promise<boolean>,
  ): Promise<FillReceiptBody> {
    const record = this.#records.get(prepared.operation_id);
    if (!record || record.started) fail("FILL_FAILED");
    const expected = {
      ...record.binding,
      stage: record.username ? (record.password ? "login" : "username") : "password",
      fields: record.username ? (record.password ? 3 : 1) : 2,
    };
    if (fillIntentDigest(expected) !== fillIntentDigest(prepared)) fail("FILL_FAILED");
    record.started = true;
    let fields: Fields = 0;
    let submission: FillReceiptBody["submission"] = "not_attempted";
    let error: FillReceiptBody["error_code"] = null;
    let effect = 0;
    let credential: { username?: unknown; password?: unknown } | undefined;
    const gate = async () => {
      this.#safe(record);
      if (!(await authorize(++effect))) fail("CONNECTION_REVOKED");
      this.#safe(record);
    };
    try {
      if (bytes.length > 65536) fail("FILL_FAILED");
      credential = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      if (
        !credential ||
        Object.keys(credential).some((key) => !["username", "password"].includes(key)) ||
        (record.username &&
          (typeof credential.username !== "string" || !credential.username.length)) ||
        (record.password &&
          (typeof credential.password !== "string" || !credential.password.length))
      )
        fail("FILL_FAILED");
      for (const [field, value, mask] of [
        [record.username, credential.username, 1],
        [record.password, credential.password, 2],
      ] as const) {
        if (!field) continue;
        await gate();
        record.owned.push(field);
        fields = (fields | mask) as Fields;
        this.#setValue.call(field, value as string);
        field.dispatchEvent(new this.#view.Event("input", { bubbles: true, composed: true }));
        // A page input handler can replace the field or alter the destination synchronously.
        this.#safe(record);
      }
      if (prepared.submit) {
        await gate();
        submission = "unknown";
        this.#view.HTMLFormElement.prototype.requestSubmit.call(record.form);
        if (await observeSubmission()) submission = "acknowledged";
        if (submission === "unknown") error = "SUBMISSION_UNKNOWN";
      }
    } catch (caught) {
      if (submission === "unknown") error = "SUBMISSION_UNKNOWN";
      else {
        const code = caught instanceof Error ? caught.message : "";
        error = (
          [
            "CONNECTION_REVOKED",
            "GRANT_EXPIRED",
            "PAGE_NOT_ACTIVE",
            "HOST_MISMATCH",
            "UNSUPPORTED_PAGE",
            "INSECURE_ORIGIN",
          ].includes(code)
            ? code
            : "FILL_FAILED"
        ) as FillReceiptBody["error_code"];
      }
    } finally {
      bytes.fill(0);
      if (credential) {
        credential.username = undefined;
        credential.password = undefined;
      }
    }
    const cleanup = this.cleanup(prepared.operation_id);
    if (cleanup === "unconfirmed" && !error) error = "FILL_FAILED";
    return {
      version: 1,
      purpose: "fill_receipt",
      operation_id: prepared.operation_id,
      intent_sha256: fillIntentDigest(prepared),
      effect: fields ? "input" : "none",
      fields,
      submission,
      cleanup,
      continuation:
        prepared.stage === "username" &&
        submission === "acknowledged" &&
        cleanup === "cleared" &&
        !error
          ? "password"
          : "none",
      error_code: error,
    };
  }
}
