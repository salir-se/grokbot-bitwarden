export interface ScannedField {
  readonly input: string;
  /** The label a person gave this input, or null when it was forgotten. */
  readonly expect: string | null;
  readonly state: string | null;
  readonly role: string;
  readonly found: string | null;
}
export interface FormScan {
  readonly refused: boolean;
  readonly fields: readonly ScannedField[];
}
export interface FormEntry {
  readonly file: string;
  readonly site: string;
  readonly url: string;
  /** The day the live page was read. */
  readonly observed: string;
  readonly note?: string;
  /** Exact current mistakes. Fixing one must also remove it here. */
  readonly known?: readonly string[];
}

/** Every difference between the scan and the labels, in words. An empty list is a perfect form. */
export function mistakes({ refused, fields }: FormScan): string[] {
  if (refused) return ["the whole page was refused"];
  if (!fields.length) return ["no text input was found"];
  return fields.flatMap(({ input, expect, state, role, found }) => {
    if (!expect || !["username", "password", "totp", "none"].includes(expect))
      return [`${input}: has no reviewed label`];
    if (role !== expect) return [`${input}: expected ${expect}, found ${role}`];
    if (expect === "none") return [];
    const wanted = state ?? "selectable";
    return found === wanted ? [] : [`${input}: expected ${wanted}, found ${found}`];
  });
}

/** A form that exists but never runs, or runs twice, gives false confidence. */
export function indexProblems(entries: readonly FormEntry[], files: readonly string[]): string[] {
  const listed = entries.map(({ file }) => file);
  return [
    ...files.filter((file) => !listed.includes(file)).map((file) => `${file}: not listed`),
    ...listed.filter((file) => !files.includes(file)).map((file) => `${file}: missing`),
    ...listed
      .filter((file, at) => listed.indexOf(file) !== at)
      .map((file) => `${file}: listed twice`),
    ...entries
      .filter(
        ({ url, observed }) =>
          !URL.canParse(url) ||
          new URL(url).protocol !== "https:" ||
          !!new URL(url).search ||
          !/^\d{4}-\d{2}-\d{2}$/.test(observed),
      )
      .map(({ file }) => `${file}: needs a plain HTTPS address and a date`),
  ];
}
