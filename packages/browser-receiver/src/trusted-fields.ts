/// <reference lib="dom" />
import { isCanonicalUuid, normalizeHttpsOrigin, type SecretBytes } from "@salir/gbb-common/browser";

import { formControls } from "./dom-controls.ts";

export type FieldRole = "username" | "password" | "totp";
export type FieldKind = "text" | "email" | "password" | "tel" | "number";
export interface DiscoveredField {
  readonly field_handle: string;
  readonly form_handle: string | null;
  readonly ordinal: number;
  readonly kind: FieldKind;
  readonly role_hints: readonly FieldRole[];
}
export interface DiscoveredFrame {
  readonly frame_handle: string;
  readonly origin_chain: readonly string[];
  readonly fields: readonly DiscoveredField[];
}
export interface FieldDiscovery {
  readonly discovery_id: string;
  readonly top_origin: string;
  readonly expires_at_ms: number;
  readonly frames: readonly DiscoveredFrame[];
}
export interface FieldSelection {
  readonly discovery_id: string;
  readonly frame_handle: string;
  readonly fields: readonly { readonly field_handle: string; readonly role: FieldRole }[];
}
export interface ApprovedFramePolicy {
  readonly top_origin: string;
  readonly origin_chain: readonly string[];
}
export interface PreparedFieldSelection extends FieldSelection {
  readonly operation_id: string;
  readonly expires_at_ms: number;
}

interface Context {
  origin: string;
  documents: Document[];
  frames: Element[];
  urls: string[];
}
interface Field {
  input: HTMLInputElement;
  form: HTMLFormElement;
  action: string;
  kind: string;
  invalid: boolean;
}
interface Operation {
  prepared: PreparedFieldSelection;
  fields: Array<{ field: Field; role: FieldRole }>;
}
const ROLES = ["username", "password", "totp"] as const;
function refuse(): never {
  throw new Error("FIELD_REQUEST_REFUSED");
}
function parent(element: Element): Element | null {
  return (
    element.assignedSlot ??
    element.parentElement ??
    (element.getRootNode() as ShadowRoot).host ??
    null
  );
}
function contains(ancestor: Node, element: Element): boolean {
  for (let current: Element | null = element, depth = 0; current; current = parent(current)) {
    if (++depth > 4096) refuse();
    if (current === ancestor) return true;
  }
  return false;
}
function hit(root: Document | ShadowRoot, x: number, y: number): Element | null {
  let element = root.elementFromPoint(x, y);
  for (let depth = 0; element?.shadowRoot; depth++) {
    if (depth >= 32) refuse();
    const next = element.shadowRoot.elementFromPoint(x, y);
    if (!next || next === element) break;
    element = next;
  }
  return element;
}
function active(root: Document | ShadowRoot): Element | null {
  let element = root.activeElement;
  for (let depth = 0; element?.shadowRoot?.activeElement; depth++) {
    if (depth >= 32) refuse();
    element = element.shadowRoot.activeElement;
  }
  return element;
}
function visible(element: HTMLElement): DOMRect {
  const view = element.ownerDocument.defaultView;
  if (
    !view ||
    !element.isConnected ||
    !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  )
    refuse();
  for (let current: Element | null = element, depth = 0; current; current = parent(current)) {
    if (++depth > 4096 || current.hasAttribute("inert") || current.hasAttribute("hidden")) refuse();
    const style = view.getComputedStyle(current);
    if (
      style.transform !== "none" ||
      style.perspective !== "none" ||
      style.rotate !== "none" ||
      style.scale !== "none" ||
      style.translate !== "none"
    )
      refuse();
  }
  const rect = element.getBoundingClientRect();
  if (
    rect.width < 2 ||
    rect.height < 2 ||
    rect.left < 0 ||
    rect.top < 0 ||
    rect.right > view.innerWidth ||
    rect.bottom > view.innerHeight
  )
    refuse();
  return rect;
}

/** Ordinary trusted-browser input, without any promise of hiding the DOM from its executor. */
export class TrustedFields {
  #discovery: FieldDiscovery | null = null;
  #context: Context | null = null;
  #fields = new Map<string, Field>();
  #operations = new Map<string, Operation>();
  #consumed = new Set<string>();
  #observer: MutationObserver | undefined;

  constructor(
    private readonly page: Document = document,
    private readonly now = Date.now,
  ) {}

  #currentContext(): Context {
    try {
      const view = this.page.defaultView;
      const origin = normalizeHttpsOrigin(this.page.location.origin);
      if (
        !view ||
        view.document !== this.page ||
        !origin.ok ||
        this.page.visibilityState !== "visible"
      )
        refuse();
      const context: Context = { origin: origin.origin, documents: [], frames: [], urls: [] };
      let current: Window = view;
      for (let depth = 0; ; depth++) {
        if (
          depth >= 32 ||
          current.location.origin !== context.origin ||
          current.location.protocol !== "https:" ||
          current.document.visibilityState !== "visible"
        )
          refuse();
        context.documents.push(current.document);
        context.urls.push(current.location.href);
        if (current === current.top) break;
        const frame = current.frameElement as HTMLIFrameElement | null;
        if (!frame || !["IFRAME", "FRAME"].includes(frame.tagName) || frame.hasAttribute("sandbox"))
          refuse();
        const rect = visible(frame);
        if (
          Math.abs(rect.width - frame.offsetWidth) > 1 ||
          Math.abs(rect.height - frame.offsetHeight) > 1 ||
          current.innerWidth !== frame.clientWidth ||
          current.innerHeight !== frame.clientHeight ||
          hit(current.parent.document, rect.left + rect.width / 2, rect.top + rect.height / 2) !==
            frame
        )
          refuse();
        context.frames.push(frame);
        current = current.parent;
      }
      return context;
    } catch {
      return refuse();
    }
  }

  #checkContext(): Context {
    const current = this.#currentContext();
    const prior = this.#context;
    if (
      !prior ||
      current.documents.length !== prior.documents.length ||
      current.documents.some(
        (entry, index) =>
          entry !== prior.documents[index] || current.urls[index] !== prior.urls[index],
      ) ||
      current.frames.some((entry, index) => entry !== prior.frames[index])
    )
      refuse();
    return current;
  }

  #action(form: HTMLFormElement, origin: string): string {
    try {
      const action = new URL(
        form.getAttribute("action") ?? this.page.location.href,
        this.page.baseURI,
      );
      if (
        !form.isConnected ||
        form.ownerDocument !== this.page ||
        (form.getAttribute("method") ?? "get").toLowerCase() !== "post" ||
        action.origin !== origin ||
        action.username ||
        action.password ||
        ![null, "", "_self"].includes(form.getAttribute("target")) ||
        ![null, "application/x-www-form-urlencoded"].includes(form.getAttribute("enctype")) ||
        formControls(form).some((entry) =>
          ["formaction", "formmethod", "formtarget", "formenctype"].some((name) =>
            entry.hasAttribute(name),
          ),
        )
      )
        refuse();
      return action.href;
    } catch {
      return refuse();
    }
  }

  #checkField(field: Field, context: Context): void {
    const input = field.input;
    if (
      field.invalid ||
      input.ownerDocument !== this.page ||
      input.form !== field.form ||
      input.type !== field.kind ||
      input.matches(":disabled") ||
      input.readOnly ||
      this.#action(field.form, context.origin) !== field.action
    )
      refuse();
    const rect = visible(input);
    let x = rect.left + rect.width / 2,
      y = rect.top + rect.height / 2;
    if (hit(this.page, x, y) !== input) refuse();
    for (let index = 0; index < context.frames.length; index++) {
      const frame = context.frames[index] as HTMLElement;
      const bounds = visible(frame);
      x += bounds.left + frame.clientLeft;
      y += bounds.top + frame.clientTop;
      if (hit(context.documents[index + 1]!, x, y) !== frame) refuse();
    }
  }

  #mutations(records: MutationRecord[]): void {
    for (const field of this.#fields.values())
      if (
        records.some((record) => {
          if (
            record.type === "attributes" &&
            ![
              "type",
              "form",
              "name",
              "id",
              "autocomplete",
              "inputmode",
              "disabled",
              "readonly",
              "hidden",
              "style",
              "class",
              "action",
              "method",
              "target",
              "enctype",
              "formaction",
              "formmethod",
              "formtarget",
              "formenctype",
              "sandbox",
            ].includes(record.attributeName ?? "")
          )
            return false;
          return (
            record.target === field.form ||
            contains(record.target, field.input) ||
            Array.from(record.removedNodes).some(
              (node) => contains(node, field.input) || node === field.form,
            )
          );
        })
      )
        field.invalid = true;
  }
  #flush(): void {
    if (this.#observer) this.#mutations(this.#observer.takeRecords());
  }

  discover(): FieldDiscovery {
    const context = this.#currentContext();
    this.#observer?.disconnect();
    this.#context = context;
    this.#fields.clear();
    const view = this.page.defaultView! as Window & typeof globalThis;
    this.#observer = new view.MutationObserver((records) => this.#mutations(records));
    const roots: Array<Document | ShadowRoot> = [this.page];
    const fields: DiscoveredField[] = [];
    const forms = new Map<HTMLFormElement, string>();
    for (let index = 0; index < roots.length; index++) {
      if (roots.length > 32) refuse();
      const root = roots[index]!;
      const elements = root.querySelectorAll("*");
      if (elements.length > 4096) refuse();
      this.#observer.observe(root, { subtree: true, childList: true, attributes: true });
      for (const element of elements) {
        if (element.shadowRoot) roots.push(element.shadowRoot);
        if (
          !(element instanceof view.HTMLInputElement) ||
          !["text", "email", "password", "tel"].includes(element.type) ||
          !element.form
        )
          continue;
        const field: Field = {
          input: element,
          form: element.form,
          action: "",
          kind: element.type,
          invalid: false,
        };
        try {
          field.action = this.#action(field.form, context.origin);
          this.#checkField(field, context);
        } catch {
          continue;
        }
        if (fields.length >= 64) refuse();
        const fieldHandle = crypto.randomUUID();
        const formHandle = forms.get(field.form) ?? crypto.randomUUID();
        forms.set(field.form, formHandle);
        const hints: FieldRole[] =
          element.type === "password"
            ? ["password"]
            : element.autocomplete === "one-time-code" || element.inputMode === "numeric"
              ? ["totp"]
              : element.autocomplete === "username" ||
                  element.type === "email" ||
                  /^(username|email)$/i.test(element.name)
                ? ["username"]
                : [];
        fields.push(
          Object.freeze({
            field_handle: fieldHandle,
            form_handle: formHandle,
            ordinal: fields.length + 1,
            kind: element.type as FieldKind,
            role_hints: Object.freeze(hints),
          }),
        );
        this.#fields.set(fieldHandle, field);
      }
    }
    const now = this.now();
    if (!Number.isSafeInteger(now) || now < 0) refuse();
    this.#discovery = Object.freeze({
      discovery_id: crypto.randomUUID(),
      top_origin: context.origin,
      expires_at_ms: now + 30_000,
      frames: Object.freeze([
        Object.freeze({
          frame_handle: crypto.randomUUID(),
          origin_chain: Object.freeze(context.documents.map(() => context.origin)),
          fields: Object.freeze(fields),
        }),
      ]),
    });
    return this.#discovery;
  }

  prepare(
    selection: FieldSelection,
    operationId: string,
    expiresAt: number,
  ): PreparedFieldSelection {
    this.#flush();
    const discovery = this.#discovery;
    const now = this.now();
    for (const [id, operation] of this.#operations)
      if (now >= operation.prepared.expires_at_ms) this.cancel(id);
    if (
      !discovery ||
      !selection ||
      !isCanonicalUuid(operationId) ||
      this.#consumed.has(operationId) ||
      this.#operations.has(operationId) ||
      this.#operations.size >= 32 ||
      this.#consumed.size >= 512 ||
      !Number.isSafeInteger(now) ||
      now >= discovery.expires_at_ms ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt <= now ||
      expiresAt > discovery.expires_at_ms ||
      selection.discovery_id !== discovery.discovery_id ||
      selection.frame_handle !== discovery.frames[0]!.frame_handle ||
      !Array.isArray(selection.fields) ||
      selection.fields.length < 1 ||
      selection.fields.length > 3
    )
      refuse();
    const context = this.#checkContext();
    const roles = new Set<FieldRole>();
    const handles = new Set<string>();
    const fields = selection.fields.map((selected) => {
      const field = this.#fields.get(selected?.field_handle);
      if (
        !field ||
        !ROLES.includes(selected.role) ||
        roles.has(selected.role) ||
        handles.has(selected.field_handle) ||
        (selected.role === "password"
          ? field.kind !== "password"
          : selected.role === "username"
            ? !["text", "email"].includes(field.kind)
            : !["text", "tel"].includes(field.kind)) ||
        field.input.value !== ""
      )
        refuse();
      this.#checkField(field, context);
      roles.add(selected.role);
      handles.add(selected.field_handle);
      return { field, role: selected.role };
    });
    if (fields.some((entry) => entry.field.form !== fields[0]!.field.form)) refuse();
    const prepared = Object.freeze({
      operation_id: operationId,
      discovery_id: selection.discovery_id,
      frame_handle: selection.frame_handle,
      expires_at_ms: expiresAt,
      fields: Object.freeze(
        selection.fields.map((entry) =>
          Object.freeze({ field_handle: entry.field_handle, role: entry.role }),
        ),
      ),
    });
    this.#operations.set(operationId, { prepared, fields });
    return prepared;
  }

  cancel(operationId: string): void {
    this.#operations.delete(operationId);
    if (isCanonicalUuid(operationId) && this.#consumed.size < 512) this.#consumed.add(operationId);
  }

  fill(
    operationId: string,
    values: SecretBytes,
    authorize: () => boolean,
    expiresAt?: number,
  ): FieldRole[] {
    const operation = this.#operations.get(operationId);
    this.cancel(operationId);
    let possibleInput = false;
    try {
      if (
        !operation ||
        !values.byteLength ||
        values.byteLength > 8192 ||
        (expiresAt !== undefined && !Number.isSafeInteger(expiresAt))
      )
        refuse();
      const deadline = Math.min(operation.prepared.expires_at_ms, expiresAt ?? Infinity);
      const raw: unknown = values.expose((bytes) =>
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
      );
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) refuse();
      const supplied = raw as Record<string, unknown>;
      if (
        Object.keys(supplied).length !== operation.fields.length ||
        operation.fields.some(
          ({ role }) =>
            !Object.hasOwn(supplied, role) ||
            typeof supplied[role] !== "string" ||
            !(supplied[role] as string).length ||
            (supplied[role] as string).length > 4096 ||
            (role === "totp" && !/^(?:[0-9]{6}|[0-9]{8})$/.test(supplied[role] as string)),
        )
      )
        refuse();
      const entered = new Map<Field, string>();
      let focused: HTMLInputElement | undefined;
      const check = () => {
        this.#flush();
        const now = this.now();
        if (
          !authorize() ||
          !Number.isSafeInteger(now) ||
          now >= deadline ||
          this.#discovery?.discovery_id !== operation.prepared.discovery_id
        )
          refuse();
        const context = this.#checkContext();
        if (!context.documents.at(-1)!.hasFocus()) refuse();
        if (focused && (!this.page.hasFocus() || active(this.page) !== focused)) refuse();
        for (const { field } of operation.fields) {
          this.#checkField(field, context);
          if (field.input.value !== (entered.get(field) ?? "")) refuse();
        }
      };
      const view = this.page.defaultView! as Window & typeof globalThis;
      const setter = Object.getOwnPropertyDescriptor(
        view.HTMLInputElement.prototype,
        "value",
      )!.set!;
      check();
      for (const { field, role } of operation.fields) {
        check();
        field.input.focus({ preventScroll: true });
        focused = field.input;
        check();
        possibleInput = true;
        setter.call(field.input, supplied[role] as string);
        entered.set(field, supplied[role] as string);
        check();
        field.input.dispatchEvent(new view.Event("input", { bubbles: true }));
        check();
        field.input.dispatchEvent(new view.Event("change", { bubbles: true }));
        check();
      }
      return operation.fields.map(({ role }) => role);
    } catch {
      throw new Error(possibleInput ? "FIELD_INPUT_UNKNOWN" : "FIELD_REQUEST_REFUSED");
    } finally {
      values.zeroize();
    }
  }
}
