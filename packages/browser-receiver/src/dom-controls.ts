/// <reference lib="dom" />

/** Named form controls can shadow built-ins, including `elements`; use native getters. */
export function formControls(form: HTMLFormElement): Element[] {
  const owner = Object.getOwnPropertyDescriptor(Node.prototype, "ownerDocument")!.get!.call(
    form,
  ) as Document;
  const view = owner.defaultView as (Window & typeof globalThis) | null;
  const getter =
    view && Object.getOwnPropertyDescriptor(view.HTMLFormElement.prototype, "elements")?.get;
  if (!getter) throw new Error("UNSUPPORTED_PAGE");
  return Array.from(getter.call(form) as HTMLFormControlsCollection);
}

export function composedParent(element: Element): Element | null {
  return (
    element.assignedSlot ??
    element.parentElement ??
    (element.getRootNode() as ShadowRoot).host ??
    null
  );
}

export function deepHit(
  root: Document | ShadowRoot,
  x: number,
  y: number,
  onLimit: () => never,
): Element | null {
  let element = root.elementFromPoint(x, y);
  for (let depth = 0; element?.shadowRoot; depth++) {
    if (depth >= 32) onLimit();
    const next = element.shadowRoot.elementFromPoint(x, y);
    if (!next || next === element) break;
    element = next;
  }
  return element;
}

export function deepActive(root: Document | ShadowRoot, onLimit: () => never): Element | null {
  let element = root.activeElement;
  for (let depth = 0; element?.shadowRoot?.activeElement; depth++) {
    if (depth >= 32) onLimit();
    element = element.shadowRoot.activeElement;
  }
  return element;
}

export function hasDisallowedTransform(style: CSSStyleDeclaration): boolean {
  return (
    style.transform !== "none" ||
    style.perspective !== "none" ||
    style.rotate !== "none" ||
    style.scale !== "none" ||
    style.translate !== "none"
  );
}
