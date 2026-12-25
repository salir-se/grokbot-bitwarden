import { TrustedFields } from "../../src/trusted-fields.ts";

declare const chrome: any;

/** Pair the production scan with a person's labels. Labels leave the page before detection runs. */
chrome.runtime.onMessage.addListener(
  (message: unknown, _sender: unknown, reply: (v: any) => void) => {
    if (message !== "score") return;
    const roots: (Document | ShadowRoot)[] = [document];
    const labels = new Map<HTMLInputElement, { expect: string | null; state: string | null }>();
    for (const root of roots)
      for (const element of root.querySelectorAll("*")) {
        if (element.shadowRoot) roots.push(element.shadowRoot);
        if (!(element instanceof HTMLInputElement)) continue;
        if (!["text", "email", "password", "tel", "search"].includes(element.type)) continue;
        labels.set(element, {
          expect: element.getAttribute("data-expect"),
          state: element.getAttribute("data-state"),
        });
        element.removeAttribute("data-expect");
        element.removeAttribute("data-state");
      }

    let found: ReturnType<typeof TrustedFields.preview>;
    try {
      found = TrustedFields.preview(document, true);
    } catch {
      return reply({ refused: true, fields: [] });
    }
    reply({
      refused: false,
      fields: [...labels].map(([input, label]) => {
        const match = found.find(({ members }) => members.includes(input));
        return {
          input: input.name || input.id || input.type,
          ...label,
          role: match?.role ?? "none",
          found: match?.state ?? null,
        };
      }),
    });
  },
);
