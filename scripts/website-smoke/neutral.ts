/** Long digit or hexadecimal runs are per-visit identifiers, not evidence. */
export function neutral(text: string): string {
  return text
    .replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, "0")
    .replace(/[0-9a-f]{8,}/gi, (run) => (/\d/.test(run) ? "0" : run))
    .slice(0, 120);
}

/** Keep where a form posts without its query. An empty or fragment action stays meaningful. */
export function neutralAddress(raw: string, page: string): string {
  if (raw === "" || raw === "#" || !URL.canParse(raw, page)) return raw === "" ? "" : "#";
  const url = new URL(raw, page);
  return url.origin === new URL(page).origin
    ? neutral(url.pathname)
    : url.origin + neutral(url.pathname);
}
