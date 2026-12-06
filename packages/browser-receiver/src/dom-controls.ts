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
