/// <reference lib="dom" />
import {
  APPLE_ACCOUNT,
  isCanonicalUuid,
  normalizeHttpsOrigin,
  type SecretBytes,
} from "@salir/gbb-common/browser";
import type {
  DiscoveredField,
  DiscoveredFrame,
  FieldDiscovery,
  FieldKind,
  FieldRole,
  FieldSelection,
} from "@salir/gbb-common/browser";

import { accountPrompt, appleChild } from "./apple-account.ts";
import { clickUpLogin } from "./clickup-login.ts";
import {
  composedParent as parent,
  deepActive as walkDeepActive,
  deepHit as walkDeepHit,
  formControls,
  hasDisallowedTransform,
} from "./dom-controls.ts";
import { guardedLogin } from "./guarded-login.ts";
import { humanCheck } from "./human-check.ts";
import {
  advertisesPasskey,
  authenticatorSegments,
  blockedFormRole,
  emailPasswordPartner,
  labelledLogin,
  linkedEmailLogin,
  loginRole,
  namedLogin,
  reviewPasswordPartner,
  type ScriptLogin,
} from "./login-role.ts";
import { reviewedGetLogin } from "./owner-get.ts";
import {
  guardRecovery,
  type RecoveryBinding,
  recoveryLogin,
  sameRecovery,
} from "./recovery-login.ts";
import { scriptedLogin } from "./scripted-login.ts";
export type {
  FieldRole,
  FieldKind,
  DiscoveredField,
  DiscoveredFrame,
  FieldDiscovery,
  FieldSelection,
} from "@salir/gbb-common/browser";
export interface ApprovedFramePolicy {
  readonly top_origin: string;
  readonly origin_chain: readonly string[];
}
export interface PreparedFieldSelection extends FieldSelection {
  readonly operation_id: string;
  readonly expires_at_ms: number;
}

interface Context {
  apple?: boolean;
  origin: string;
  documents: Document[];
  frames: Element[];
  urls: string[];
}
interface Field {
  prompt?: Element;
  input: HTMLInputElement;
  emailPartner?: HTMLInputElement;
  members: HTMLInputElement[];
  form: HTMLFormElement | null;
  root: Document | ShadowRoot;
  action: string | null | (ScriptLogin & { recovery?: RecoveryBinding });
  kind: string;
  invalid: boolean;
}
interface Operation {
  prepared: PreparedFieldSelection;
  fields: Array<{ field: Field; role: FieldRole }>;
}
const ROLES = ["username", "password", "totp"] as const;
// Component libraries give each small control its own root. Reddit's sign-in has 65 of them.
// The second limit bounds the total work, however a page divides its elements between roots.
export const MAX_ROOTS = 256;
const MAX_ELEMENTS = 131_072;
const UNAVAILABLE = Symbol("unavailable form destination");

// Only discovery may distinguish an in-viewport control behind an overlay.
// Every operation still treats the failed hit test as a hard refusal.
class ObstructedInput extends Error {
  constructor(readonly reason: "covered" | "inaccessible") {
    super("FIELD_REQUEST_REFUSED");
  }
}

export interface FieldPreview {
  members: HTMLInputElement[];
  role: FieldRole;
  state:
    | "selectable"
    | "owner_get"
    | "owner_clickup"
    | "non_post"
    | "explicit_get"
    | "named_control"
    | "destination"
    | "override"
    | "covered"
    | "inaccessible";
}

function overridesSubmission(control: Element) {
  return control.matches("[formaction],[formmethod],[formtarget],[formenctype]");
}

// Retain the original method for revalidation. A pre-existing dialog method
// still needs the form-data listener and an independently qualified layout.
const guardedForms = new WeakMap<HTMLFormElement, "dialog" | "absent">();

const guardedInputs = new WeakSet<Element>();

// Chrome dispatches formdata before constructing a native GET URL. If the
// site resets the method, moves a filled control or adds an override, discard
// the fallback entries. Never read or retain values. Trusted JavaScript can
// still read the intact form with new FormData(form).
function protectFormData(event: FormDataEvent) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const controls = formControls(form);
  if (!guardedForms.has(form) && !controls.some((c) => guardedInputs.has(c))) return;
  if (
    guardedForms.has(form) &&
    Element.prototype.getAttribute.call(form, "method") === "dialog" &&
    !controls.some(overridesSubmission) &&
    !Array.from(
      document.querySelectorAll<HTMLInputElement>('input[type="image" i][formmethod]'),
    ).some((image) => image.form === form)
  )
    return;
  for (const key of new Set(event.formData.keys())) event.formData.delete(key);
}

function inspectNonPost(
  form: HTMLFormElement,
  hosted = false,
): FieldPreview["state"] | ScriptLogin {
  const method = form.getAttribute("method");
  const get = method?.toLowerCase() === "get";
  if (get && !hosted) return "explicit_get";
  const controls = formControls(form);
  if (controls.some(overridesSubmission)) return "override";
  if (
    (!get && method !== null && method !== "dialog") ||
    (guardedForms.has(form) && method !== "dialog")
  )
    return "non_post";
  const dialog = method === "dialog" && guardedForms.get(form) !== "absent";
  const doc = form.ownerDocument;
  if (form.matches("[target],[enctype]") || doc.querySelector("base[target]")) return "destination";
  if (
    !form.isConnected ||
    form.getRootNode() !== doc ||
    doc.defaultView !== doc.defaultView?.top ||
    controls.length > 16 ||
    controls.some((control) => control.hasAttribute("dirname"))
  )
    return "non_post";
  // Image submitters are absent from HTMLFormElement.elements and can be external.
  for (const image of doc.querySelectorAll<HTMLInputElement>('input[type="image" i]'))
    if (image.form === form) return "non_post";
  const base = doc.querySelector("base[href]");
  if (get) return (!base && reviewedGetLogin(form, controls)) || "explicit_get";
  if (hosted && base && !dialog) {
    const clickUp = clickUpLogin(form, controls, base);
    if (clickUp) return clickUp;
  }
  const reviewed = guardedLogin(form, controls, dialog, base);
  if (reviewed) return reviewed;
  if (dialog) return "non_post";
  if (base) return "destination";
  // An explicit fragment still defaults to GET. Only the two strictly
  // identified fragment layouts qualify for the native navigation guard.
  if (form.hasAttribute("action"))
    return form.getAttribute("action") === "#"
      ? (namedLogin(form, controls) ?? "destination")
      : "destination";
  if (controls.some((control) => control.hasAttribute("name")))
    // Reviewed layouts keep their exact bindings. Any other ordinary sign-in
    // without method or action qualifies for the same guard by structure alone.
    return (
      linkedEmailLogin(form, controls) ??
      namedLogin(form, controls) ??
      scriptedLogin(form, controls) ??
      "named_control"
    );
  if (controls.some((control) => control.hasAttribute("form") || !form.contains(control)))
    return "non_post";
  return labelledLogin(controls) ?? "non_post";
}

function blockedFormState(form: HTMLFormElement): FieldPreview["state"] {
  if (form.getAttribute("method")?.toLowerCase() === "post") return "override";
  const result = inspectNonPost(form);
  return typeof result === "string" ? result : "non_post";
}

function refuse(): never {
  throw new Error("FIELD_REQUEST_REFUSED");
}
function contains(ancestor: Node, element: Element): boolean {
  for (let current: Element | null = element, depth = 0; current; current = parent(current)) {
    if (++depth > 4096) refuse();
    if (current === ancestor) return true;
  }
  return false;
}
const hit = (root: Document | ShadowRoot, x: number, y: number): Element | null =>
  walkDeepHit(root, x, y, refuse);
const active = (root: Document | ShadowRoot): Element | null => walkDeepActive(root, refuse);

/** CSS may center a login panel by translation. Keep rotations, scaling and 3D out of input. */
function staticTranslation(element: Element, style: CSSStyleDeclaration): boolean {
  if (
    style.perspective !== "none" ||
    !["none", "0deg"].includes(style.rotate) ||
    !["none", "1"].includes(style.scale) ||
    element.getAnimations().some((animation) => animation.playState !== "finished")
  )
    return false;
  if (style.translate !== "none") {
    const offsets = style.translate.split(/\s+/);
    if (offsets.length > 2 || offsets.some((value) => !/^-?\d+(?:\.\d+)?(?:px|%)$/.test(value)))
      return false;
  }
  if (style.transform === "none") return true;
  const matrix = new DOMMatrixReadOnly(style.transform);
  return matrix.is2D && matrix.a === 1 && matrix.b === 0 && matrix.c === 0 && matrix.d === 1;
}

/** True when the hit element is one of the input's own labels or sits inside one. */
export function ownLabel(input: HTMLInputElement, target: Element): boolean {
  return Array.from(input.labels ?? []).some((label) => label.contains(target));
}

export function visible(
  element: HTMLElement,
  bounds?: WeakMap<HTMLElement, DOMRect | null>,
): DOMRect {
  const view = element.ownerDocument.defaultView;
  if (
    !view ||
    !element.isConnected ||
    !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  )
    refuse();
  let translated = false;
  let inaccessible = false;
  for (let current: Element | null = element, depth = 0; current; current = parent(current)) {
    if (++depth > 4096 || current.hasAttribute("inert") || current.hasAttribute("hidden")) refuse();
    if (current.getAttribute("aria-hidden")?.trim().toLowerCase() === "true") {
      if (current === element || !bounds) refuse();
      inaccessible = true;
    }
    const style = view.getComputedStyle(current);
    // Default borders and padding can leave a zero-size helper with a clickable rectangle.
    if (
      current === element &&
      (element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) < 2 ||
        element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) < 2)
    )
      refuse();
    if (hasDisallowedTransform(style)) {
      if (!bounds || !staticTranslation(current, style)) refuse();
      translated = true;
    }
  }
  const rect = element.getBoundingClientRect();
  if (
    rect.width < 2 ||
    rect.height < 2 ||
    rect.left + rect.width / 2 < 0 ||
    rect.top + rect.height / 2 < 0 ||
    rect.left + rect.width / 2 > view.innerWidth ||
    rect.top + rect.height / 2 > view.innerHeight
  )
    refuse();
  // Bind translated geometry to discovery. Movement during focus or input requires fresh discovery.
  if (bounds) {
    const prior = bounds.get(element);
    if (
      translated &&
      (Math.abs(rect.width - element.offsetWidth) > 1 ||
        Math.abs(rect.height - element.offsetHeight) > 1)
    )
      refuse();
    if (prior === undefined) bounds.set(element, translated ? rect : null);
    else if (
      translated !== !!prior ||
      (prior &&
        (prior.left !== rect.left ||
          prior.top !== rect.top ||
          prior.width !== rect.width ||
          prior.height !== rect.height))
    )
      refuse();
  }
  // Dialogs can mark the background inaccessible without changing its layout.
  // Report only aggregate hints after validating the entire rendered control.
  if (inaccessible) throw new ObstructedInput("inaccessible");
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
  #inputBounds = new WeakMap<HTMLElement, DOMRect | null>();

  constructor(
    private readonly page: Document = document,
    private readonly now = Date.now,
    private readonly hosted = false,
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
      if (this.hosted && appleChild(this.page)) {
        return {
          apple: true,
          origin: origin.origin,
          documents: [this.page],
          frames: [],
          urls: [this.page.location.href],
        };
      }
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
      current.apple !== prior.apple ||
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

  #action(form: HTMLFormElement | null, origin: string): Field["action"] | typeof UNAVAILABLE {
    // Script-owned login inputs have no native submission destination.
    if (!form) return null;
    try {
      if (guardedForms.has(form) || form.getAttribute("method")?.toLowerCase() !== "post") {
        const login = inspectNonPost(form, this.hosted);
        return typeof login === "string" ? UNAVAILABLE : login;
      }
      const target = (
        form.getAttribute("target") ||
        this.page.querySelector("base[target]")?.getAttribute("target") ||
        ""
      ).toLowerCase();
      const topLevel = this.page.defaultView === this.page.defaultView?.top;
      const action = new URL(
        form.getAttribute("action") ?? this.page.location.href,
        this.page.baseURI,
      );
      if (
        !form.isConnected ||
        form.ownerDocument !== this.page ||
        action.origin !== origin ||
        action.username ||
        action.password ||
        (target !== "" &&
          target !== "_self" &&
          !(topLevel && (target === "_top" || target === "_parent"))) ||
        ![null, "application/x-www-form-urlencoded"].includes(form.getAttribute("enctype"))
      )
        refuse();
      if (formControls(form).some(overridesSubmission)) return recoveryLogin(form) ?? UNAVAILABLE;
      return action.href;
    } catch {
      return refuse();
    }
  }

  #checkField(field: Field, context: Context): void {
    if (field.invalid) refuse();
    if (field.prompt) {
      const match = accountPrompt(this.page);
      if (!match || match.input !== field.input || match.label !== field.prompt || field.form)
        refuse();
    }
    if (field.members.length > 1) {
      const live = authenticatorSegments(field.input);
      if (
        !live ||
        live.length !== field.members.length ||
        live.some((entry, index) => entry !== field.members[index])
      )
        refuse();
    }
    for (const input of field.members) {
      if (
        input.ownerDocument !== this.page ||
        input.form !== field.form ||
        input.getRootNode() !== field.root ||
        (!field.form && input.hasAttribute("form")) ||
        input.type !== field.kind ||
        input.matches(":disabled") ||
        input.readOnly
      )
        refuse();
      this.#checkVisibility(input, context);
    }
    const action = this.#action(field.form, context.origin);
    const bound = field.action;
    if (bound && typeof bound === "object") {
      if (
        !action ||
        typeof action !== "object" ||
        !sameRecovery(action.recovery, bound.recovery) ||
        action.ownerScope !== bound.ownerScope ||
        action.account !== bound.account ||
        action.password !== bound.password ||
        action.nextButton !== bound.nextButton ||
        action.submit !== bound.submit ||
        action.base !== bound.base ||
        action.baseURI !== bound.baseURI ||
        action.deferredPassword !== bound.deferredPassword ||
        action.pairedLabel !== bound.pairedLabel ||
        action.guardedControls?.length !== bound.guardedControls?.length ||
        bound.guardedControls?.some(
          ({ element, name }, index) =>
            element !== action.guardedControls?.[index]?.element ||
            name !== element.getAttribute("name"),
        ) ||
        action.emailStep?.submit !== bound.emailStep?.submit ||
        action.emailStep?.formId !== bound.emailStep?.formId ||
        bound.emailStep?.areas.some(
          ({ element, name }, index) =>
            element !== action.emailStep?.areas[index]?.element || name !== element.name,
        ) ||
        (field.input !== bound.account && field.input !== bound.password)
      )
        refuse();
      // Weak identifiers need both labels and the rendered pair throughout input.
      if (
        bound.recovery ||
        bound.pairedLabel ||
        (bound.guardedControls && bound.password) ||
        field.input === bound.password
      ) {
        this.#checkVisibility(bound.account, context);
        this.#checkVisibility(bound.password!, context);
      }
    } else if (action !== bound) refuse();
  }

  #checkVisibility(input: HTMLInputElement, context: Context): void {
    const rect = visible(input, context.frames.length ? undefined : this.#inputBounds);
    let x = rect.left + rect.width / 2,
      y = rect.top + rect.height / 2;
    const target = hit(this.page, x, y);
    if (target !== input) {
      // Like Bitwarden, a field's own label may sit over its centre (floating labels).
      if (target && ownLabel(input, target)) {
        // Fall through to the frame checks below.
      } else if (target && !context.frames.length) throw new ObstructedInput("covered");
      else refuse();
    }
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
            field.prompt &&
            (field.prompt.contains(record.target) ||
              Array.from(record.removedNodes).some((node) => contains(node, field.prompt!)) ||
              (record.target === field.input &&
                ["aria-labelledby", "required"].includes(record.attributeName ?? "")))
          )
            return true;
          // A hidden area may become visible and be restored in the same focus handler.
          const deferred =
            field.action && typeof field.action === "object" && field.action.deferredPassword;
          if (
            deferred &&
            record.type === "attributes" &&
            ["hidden", "aria-hidden", "style", "class", "tabindex"].includes(
              record.attributeName ?? "",
            ) &&
            contains(record.target, deferred)
          )
            return true;
          if (field.action && typeof field.action === "object") {
            if (
              field.action.ownerScope === "owner_get" &&
              field.form &&
              (contains(field.form, record.target as Element) ||
                Array.from(record.removedNodes).some((node) => contains(node, field.form!)))
            )
              return true;
            if (field.action.base && record.target === field.action.base) return true;
            // A disabled login button can become available as the user types.
            // Every check still revalidates the same button and all overrides.
            if (
              record.attributeName === "disabled" &&
              field.action.submit === record.target &&
              !field.action.submit.disabled
            )
              return false;
          }
          const recovery =
            field.action && typeof field.action === "object" && field.action.recovery;
          if (
            recovery &&
            recovery.controls.some(
              (element) =>
                element === record.target ||
                Array.from(record.removedNodes).some((node) => contains(node, element)),
            )
          )
            return true;
          const linked = field.action && typeof field.action === "object" && field.action.emailStep;
          if (
            linked &&
            (record.target === linked.submit ||
              linked.areas.some((area) => area.element === record.target))
          )
            return true;
          if (
            record.type === "attributes" &&
            ![
              "type",
              "form",
              "name",
              "id",
              "autocomplete",
              "inputmode",
              "maxlength",
              "disabled",
              "readonly",
              "hidden",
              "aria-hidden",
              "action",
              "method",
              "target",
              "enctype",
              "formaction",
              "formmethod",
              "formtarget",
              "formenctype",
              "sandbox",
              "dirname",
              "multiple",
            ].includes(record.attributeName ?? "")
          )
            return false;
          return (
            record.target === field.form ||
            (field.action &&
              typeof field.action === "object" &&
              field.action.guardedControls?.some(
                ({ element }) =>
                  element === record.target ||
                  Array.from(record.removedNodes).some((node) => contains(node, element)),
              )) ||
            (field.emailPartner ? [field.input, field.emailPartner] : field.members).some(
              (input) =>
                contains(record.target, input) ||
                Array.from(record.removedNodes).some(
                  (node) => contains(node, input) || node === field.form,
                ),
            )
          );
        })
      )
        field.invalid = true;
  }
  #flush(): void {
    if (this.#observer) this.#mutations(this.#observer.takeRecords());
  }

  #retry:
    | undefined
    | {
        id: string;
        input: HTMLInputElement;
        valid: () => boolean;
        clear: () => void;
        approve: () => void;
        approved: boolean;
        operation?: string;
      };

  reviewUsername(id: string, input: HTMLInputElement) {
    this.#retry?.clear();
    const context = this.#currentContext(),
      form = input.form,
      url = this.page.location.href;
    const action = this.#action(form, context.origin);
    const password = reviewPasswordPartner(input);
    if (
      !isCanonicalUuid(id) ||
      context.apple ||
      context.frames.length ||
      !form ||
      typeof action !== "string" ||
      input.getRootNode() !== this.page ||
      input.value !== "" ||
      !password ||
      password.value !== ""
    )
      refuse();
    this.#checkField(
      { input, form, action, root: this.page, kind: "text", members: [input], invalid: false },
      context,
    );
    this.#checkField(
      {
        input: password,
        form,
        action,
        root: this.page,
        kind: "password",
        members: [password],
        invalid: false,
      },
      context,
    );
    const view = this.page.defaultView!;
    const lifetime = new AbortController();
    const clear = () => {
      observer.disconnect();
      lifetime.abort();
      view.clearTimeout(timer);
      if (this.#retry?.id === id) this.#retry = undefined;
    };
    const observer = new MutationObserver(clear);
    observer.observe(form, {
      attributes: true,
      childList: true,
      subtree: true,
      characterData: true,
    });
    let deadline = this.now() + 30_000;
    let timer = view.setTimeout(clear, 30_000);
    const approve = () => {
      view.clearTimeout(timer);
      deadline = this.now() + 30_000;
      timer = view.setTimeout(clear, 30_000);
    };
    const options = { signal: lifetime.signal };
    this.page.addEventListener("visibilitychange", clear, options);
    view.addEventListener("pagehide", clear, options);
    view.navigation?.addEventListener("currententrychange", clear, options);
    const valid = () => {
      const now = this.now();
      if (
        !Number.isSafeInteger(now) ||
        now >= deadline ||
        deadline - now > 30_000 ||
        observer.takeRecords().length ||
        this.page.location.href !== url ||
        input.form !== form ||
        !input.isConnected ||
        reviewPasswordPartner(input) !== password ||
        this.#action(form, context.origin) !== action
      ) {
        clear();
        return false;
      }
      return true;
    };
    this.#retry = { id, input, valid, clear, approve, approved: false };
  }

  approveRetry(id: string, input: HTMLInputElement) {
    const retry = this.#retry;
    if (
      !retry ||
      retry.approved ||
      id !== retry.id ||
      input !== retry.input ||
      input.value !== "" ||
      !retry.valid()
    )
      refuse();
    retry.approve();
    retry.approved = true;
  }

  #liveRole(field: Field, context: Context): FieldRole | null {
    if (field.action && typeof field.action === "object") {
      if (field.input === field.action.account) return "username";
      return field.input === field.action.password ? "password" : null;
    }
    if (field.prompt) return "username";
    if (!field.emailPartner) return loginRole(field.input);
    if (emailPasswordPartner(field.input) !== field.emailPartner) return null;
    try {
      this.#checkVisibility(field.emailPartner, context);
      return "username";
    } catch {
      return null;
    }
  }

  #retryRole(input: HTMLInputElement, id?: string, operation?: string): "username" | null {
    const retry = this.#retry;
    return retry?.approved &&
      retry.input === input &&
      (operation ? retry.operation === operation : retry.id === id && !retry.operation) &&
      retry.valid()
      ? "username"
      : null;
  }

  // Use a separate scan so a local preview cannot replace the agent's discovery
  // or inherit a one-use teaching decision. Never return handles to the popup.
  static preview(page: Document, hosted = false): FieldPreview[] {
    const scan = new TrustedFields(page, Date.now, hosted);
    const fields: FieldPreview[] = [];
    try {
      scan.#discover(undefined, fields);
      return fields;
    } finally {
      scan.#observer?.disconnect();
    }
  }

  discover(reviewId?: string): FieldDiscovery {
    return this.#discover(reviewId);
  }

  #discover(reviewId?: string, preview?: FieldPreview[]): FieldDiscovery {
    const context = this.#currentContext();
    this.#observer?.disconnect();
    this.#context = context;
    this.#inputBounds = new WeakMap();
    this.#fields.clear();
    const view = this.page.defaultView! as Window & typeof globalThis;
    this.#observer = new view.MutationObserver((records) => this.#mutations(records));
    const roots: Array<Document | ShadowRoot> = [this.page];
    const prompt =
      context.apple || (this.hosted && context.origin === APPLE_ACCOUNT && !context.frames.length)
        ? accountPrompt(this.page)
        : null;
    const fields: DiscoveredField[] = [];
    const unavailable = new Set<FieldRole>();
    const grouped = new Set<HTMLInputElement>();
    let webauthn = false;
    const forms = new Map<HTMLFormElement | Document | ShadowRoot, string>();
    let scanned = 0;
    for (let index = 0; index < roots.length; index++) {
      if (roots.length > MAX_ROOTS) refuse();
      const root = roots[index]!;
      const elements = root.querySelectorAll("*");
      scanned += elements.length;
      if (elements.length > 4096 || scanned > MAX_ELEMENTS) refuse();
      this.#observer.observe(root, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: !!prompt,
      });
      for (const element of elements) {
        if (element.shadowRoot) roots.push(element.shadowRoot);
        if (
          !(element instanceof view.HTMLInputElement) ||
          (context.apple && element !== prompt?.input) ||
          grouped.has(element) ||
          !["text", "email", "password", "tel"].includes(element.type)
        )
          continue;
        const field: Field = {
          input: element,
          ...(element === prompt?.input ? { prompt: prompt.label } : {}),
          members: [element],
          form: element.form,
          root,
          action: null,
          kind: element.type,
          invalid: false,
        };
        const conditional = advertisesPasskey(element);
        let blockedRole: FieldRole | null = null;
        try {
          // Recognition does not grant input. Refused forms never receive a handle.
          const action = this.#action(field.form, context.origin);
          if (action === UNAVAILABLE) {
            blockedRole = blockedFormRole(element, (partner) =>
              visible(partner, context.frames.length ? undefined : this.#inputBounds),
            );
            if (
              (blockedRole || conditional) &&
              !element.matches(":disabled") &&
              !element.readOnly
            ) {
              this.#checkVisibility(element, context);
              if (blockedRole) {
                unavailable.add(blockedRole);
                preview?.push({
                  members: field.members,
                  role: blockedRole,
                  state: blockedFormState(field.form!),
                });
              }
              webauthn ||= conditional;
            }
            continue;
          }
          field.action = action;
          const segments = authenticatorSegments(element);
          if (segments) {
            if (segments.some((box) => box.value !== "")) continue;
            field.members = segments;
          }
          this.#checkField(field, context);
          const partner = emailPasswordPartner(element);
          if (partner) field.emailPartner = partner;
          if (segments) for (const box of segments) grouped.add(box);
          webauthn ||= conditional;
        } catch (error) {
          if (error instanceof ObstructedInput && field.members.length === 1) {
            // A covered pair can have roles only in the context of its form.
            // Preserve those hints for the owner without issuing handles.
            const role = blockedRole ?? this.#liveRole(field, context);
            if (role) {
              unavailable.add(role);
              preview?.push({ members: field.members, role, state: error.reason });
            }
            webauthn ||= conditional;
          }
          continue;
        }
        if (fields.length >= 64) refuse();
        const fieldHandle = crypto.randomUUID();
        const group = field.form ?? root;
        const formHandle = forms.get(group) ?? crypto.randomUUID();
        forms.set(group, formHandle);
        const role =
          field.members.length > 1
            ? "totp"
            : (this.#liveRole(field, context) ?? this.#retryRole(element, reviewId));
        if (role)
          preview?.push({
            members: field.members,
            role,
            state:
              field.action && typeof field.action === "object"
                ? (field.action.ownerScope ?? "selectable")
                : "selectable",
          });
        fields.push(
          Object.freeze({
            field_handle: fieldHandle,
            form_handle: context.apple ? null : formHandle,
            ordinal: fields.length + 1,
            kind: element.type as FieldKind,
            role_hints: Object.freeze(role ? [role] : []),
          }),
        );
        this.#fields.set(fieldHandle, field);
      }
    }
    const now = this.now();
    if (!Number.isSafeInteger(now) || now < 0) refuse();
    // A check can bring its own text box. Never offer that box as a credential field.
    const checking =
      this.hosted &&
      !context.apple &&
      !context.frames.length &&
      !webauthn &&
      !unavailable.size &&
      fields.every((field) => !field.role_hints.length) &&
      humanCheck(this.page);
    if (checking) {
      fields.length = 0;
      this.#fields.clear();
    }
    this.#discovery = Object.freeze({
      discovery_id: crypto.randomUUID(),
      top_origin: context.apple ? APPLE_ACCOUNT : context.origin,
      expires_at_ms: now + 30_000,
      frames: Object.freeze([
        Object.freeze({
          frame_handle: crypto.randomUUID(),
          origin_chain: Object.freeze(
            context.apple
              ? [APPLE_ACCOUNT, context.origin]
              : context.documents.map(() => context.origin),
          ),
          fields: Object.freeze(fields),
          ...(webauthn ? { webauthn_autocomplete: true as const } : {}),
          ...(unavailable.size ? { unavailable_roles: Object.freeze([...unavailable]) } : {}),
          ...(checking ? { human_check: true as const } : {}),
        }),
      ]),
    });
    return this.#discovery;
  }

  prepare(
    selection: FieldSelection,
    operationId: string,
    expiresAt: number,
    reviewId?: string,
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
        !discovery.frames[0]!.fields.some(
          (candidate) =>
            candidate.field_handle === selected.field_handle &&
            candidate.role_hints.includes(selected.role),
        ) ||
        (field.members.length > 1
          ? "totp"
          : (this.#liveRole(field, context) ?? this.#retryRole(field.input, reviewId))) !==
          selected.role ||
        field.members.some((input) => input.value !== "")
      )
        refuse();
      this.#checkField(field, context);
      roles.add(selected.role);
      handles.add(selected.field_handle);
      return { field, role: selected.role };
    });
    const group = fields[0]!.field.form ?? fields[0]!.field.root;
    if (fields.some(({ field }) => (field.form ?? field.root) !== group)) refuse();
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
    if (fields.some(({ field }) => field.input === this.#retry?.input && !loginRole(field.input))) {
      if (!roles.has("password") || roles.size !== 2) refuse();
      this.#retry!.operation = operationId;
    }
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
    let installed: HTMLFormElement | undefined;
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
      const entered = new Map<HTMLInputElement, string>();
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
        if (!context.apple && !context.documents.at(-1)!.hasFocus()) refuse();
        if (focused && (!this.page.hasFocus() || active(this.page) !== focused)) refuse();
        for (const { field, role } of operation.fields) {
          this.#checkField(field, context);
          const length = (supplied[role] as string).length;
          if (field.members.length > 1) {
            if (role !== "totp" || length !== field.members.length) refuse();
          } else if (
            (this.#liveRole(field, context) ??
              this.#retryRole(field.input, undefined, operationId)) !== role ||
            (field.input.maxLength >= 0 && length > field.input.maxLength)
          )
            refuse();
          for (const input of field.members)
            if (input.value !== (entered.get(input) ?? "")) refuse();
        }
      };
      const view = this.page.defaultView! as Window & typeof globalThis;
      const setter = Object.getOwnPropertyDescriptor(
        view.HTMLInputElement.prototype,
        "value",
      )!.set!;
      check();
      for (const { field, role } of operation.fields) {
        const value = supplied[role] as string;
        for (const [index, input] of field.members.entries()) {
          const part = field.members.length === 1 ? value : value[index]!;
          check();
          input.focus({ preventScroll: true });
          focused = input;
          check();
          if (
            field.form &&
            field.action &&
            typeof field.action === "object" &&
            field.action.guardedControls &&
            !guardedForms.has(field.form)
          ) {
            const form = field.form;
            view.addEventListener("formdata", protectFormData, true);
            form.addEventListener("formdata", protectFormData, true);
            const existing = form.getAttribute("method") === "dialog";
            if (!existing) form.setAttribute("method", "dialog");
            installed = form;
            guardedForms.set(form, existing ? "dialog" : "absent");
            // The preflight check just flushed the observer. Only the single
            // receiver-authored change may be consumed here.
            const records = this.#observer!.takeRecords();
            if (
              (existing
                ? records.length !== 0
                : records.length !== 1 ||
                  records[0]!.target !== form ||
                  records[0]!.attributeName !== "method") ||
              form.method !== "dialog"
            )
              refuse();
            check();
          }
          if (
            field.form &&
            field.action &&
            typeof field.action === "object" &&
            field.action.recovery
          )
            guardRecovery(field.form, field.action.recovery);
          if (field.form && guardedForms.has(field.form)) guardedInputs.add(input);
          possibleInput = true;
          setter.call(input, part);
          entered.set(input, part);
          check();
          // Controlled text fields may ignore generic Events. Keep the approved
          // value solely in the control, never in the notification payload.
          input.dispatchEvent(new view.InputEvent("input", { bubbles: true, composed: true }));
          // Some segmented widgets advance focus. Only the next bound sibling is eligible.
          const next = field.members[index + 1];
          if (next && active(this.page) === next) focused = next;
          check();
          input.dispatchEvent(new view.Event("change", { bubbles: true }));
          check();
        }
      }
      return operation.fields.map(({ role }) => role);
    } catch {
      throw new Error(possibleInput ? "FIELD_INPUT_UNKNOWN" : "FIELD_REQUEST_REFUSED");
    } finally {
      values.zeroize();
      // A CSS or approval change at the last preflight must not leave the
      // website modified when no credential could have reached the controls.
      if (installed && !possibleInput) {
        const original = guardedForms.get(installed);
        guardedForms.delete(installed);
        installed.removeEventListener("formdata", protectFormData, true);
        if (original === "absent" && installed.getAttribute("method") === "dialog")
          installed.removeAttribute("method");
      }
    }
  }
}
