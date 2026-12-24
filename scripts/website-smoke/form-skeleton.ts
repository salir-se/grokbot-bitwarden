/// <reference lib="dom" />
import { neutral, neutralAddress } from "./neutral.ts";

/**
 * Reduce a sign-in page to the few facts field detection depends on. The result is a draft test
 * form for a person to review and label. It keeps control attributes, label text and visibility.
 * It never reads a value and drops scripts, styles, images, hosts, queries and generated ids.
 */
const TEXT = ["text", "email", "password", "tel", "search"];
const ATTRIBUTES = [
  "type",
  "id",
  "name",
  "for",
  "form",
  "autocomplete",
  "placeholder",
  "title",
  "role",
  "inputmode",
  "maxlength",
  "minlength",
  "required",
  "readonly",
  "disabled",
  "hidden",
  "inert",
  "method",
  "enctype",
  "target",
  "formmethod",
  "formtarget",
  "formenctype",
  "formnovalidate",
  "aria-label",
  "aria-labelledby",
  "aria-describedby",
  "aria-hidden",
  "aria-disabled",
];
const VOID = ["input", "base"];

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

function hiddenStyle(element: Element): string {
  if (element.closest("[hidden]")) return "";
  const shown = (options: CheckVisibilityOptions) => element.checkVisibility(options);
  if (!shown({})) return "display:none";
  if (!shown({ checkVisibilityCSS: true })) return "visibility:hidden";
  if (!shown({ checkOpacity: true })) return "opacity:0";
  const rect = element.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return "width:0;height:0;padding:0;border:0";
  if (rect.right + scrollX <= 0 || rect.bottom + scrollY <= 0)
    return "position:absolute;left:-9999px";
  return "";
}

export function formSkeleton(page: Document): string {
  const roots: (Document | ShadowRoot)[] = [page];
  const kept = new Set<Element>();
  for (const root of roots)
    for (const element of root.querySelectorAll("*")) {
      if (element.shadowRoot) roots.push(element.shadowRoot);
      if (!(element instanceof HTMLInputElement) || !TEXT.includes(element.type)) continue;
      kept.add(element);
      const form = element.form;
      if (form) {
        kept.add(form);
        for (const control of form.elements) kept.add(control);
      }
    }
  for (const element of [...kept]) {
    const root = element.getRootNode() as Document | ShadowRoot;
    if ("labels" in element && element.labels)
      for (const label of element.labels as NodeListOf<Element>) kept.add(label);
    for (const id of (element.getAttribute("aria-labelledby") ?? "").split(/\s+/)) {
      const label = id && root.getElementById(id);
      if (label) kept.add(label);
    }
  }
  const base = page.querySelector("base[href]");

  // Every ancestor that can change recognition or visibility stays as a plain container.
  const carries = new Set<Node>(kept);
  for (const element of kept)
    for (let node: Node | null = element; node; node = node.parentNode ?? (node as ShadowRoot).host)
      carries.add(node);

  const lines: string[] = [];
  const write = (node: Node, depth: number, wording: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = neutral((node.textContent ?? "").replace(/\s+/g, " ").trim());
      if (wording && text) lines.push("  ".repeat(depth) + escape(text));
      return;
    }
    if (!(node instanceof Element) || node.matches("svg,script,style,noscript,template")) return;
    const keep = kept.has(node);
    const shadow = node.shadowRoot && carries.has(node.shadowRoot) ? node.shadowRoot : null;
    const context = node.matches('dialog,[aria-hidden="true" i],[inert],[hidden]');
    if (!keep && !carries.has(node) && !wording) return;
    if (wording && !keep && !node.checkVisibility()) return;

    const text = wording || (keep && node.matches("label,button,legend,span,div,p"));
    const inner = (level: number) => {
      if (shadow) {
        lines.push("  ".repeat(level) + '<template shadowrootmode="open">');
        for (const child of shadow.childNodes) write(child, level + 1, false);
        lines.push("  ".repeat(level) + "</template>");
      }
      for (const child of node.childNodes) write(child, level, text);
    };
    if (!keep && !shadow && !context) return inner(depth);

    const tag =
      keep || node.matches("dialog") ? node.tagName.toLowerCase() : wording ? "span" : "div";
    const list = ATTRIBUTES.filter((name) => node.hasAttribute(name)).map((name) => {
      const value = node.getAttribute(name)!;
      return value === "" ? name : `${name}="${escape(neutral(value))}"`;
    });
    for (const name of ["action", "formaction"])
      if (node.hasAttribute(name))
        list.push(
          `${name}="${escape(neutralAddress(node.getAttribute(name)!, page.location.href))}"`,
        );
    if (keep && node instanceof HTMLInputElement && node.type !== "hidden") {
      const style = hiddenStyle(node);
      if (style) list.push(`style="${style}"`);
      if (TEXT.includes(node.type)) list.push('data-expect="review"');
    } else if (keep && node instanceof HTMLButtonElement && !node.checkVisibility())
      list.push('style="display:none"');
    if (node.matches("dialog[open]")) list.push("open");

    lines.push("  ".repeat(depth) + `<${[tag, ...list].join(" ")}>`);
    if (VOID.includes(tag)) return;
    inner(depth + 1);
    lines.push("  ".repeat(depth) + `</${tag}>`);
  };
  if (base) lines.push(`<base href="${escape(base.getAttribute("href")!)}">`);
  for (const child of page.body.childNodes) write(child, 0, false);
  return lines.join("\n") + "\n";
}
