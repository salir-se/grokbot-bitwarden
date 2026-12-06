import data from "../assets/fonts/fonts.json";

/** Pinned public font bytes; no runtime download or installed-font dependency. */
export const PAGE_FONTS = data.fonts.map(({ data: encoded, ...font }) => ({
  ...font,
  bytes: Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0)),
}));

export const PAGE_FONT_NOTICE = [
  "Roboto Slab / Roboto Condensed — Apache-2.0. Latin WOFF2 subsets; source font names and license metadata retained.",
  ...data.fonts.map(
    (font) =>
      `${font.family}: ${font.source}\nSource SHA-256: ${font.source_sha256}\nSubset SHA-256: ${font.sha256}`,
  ),
  ...data.licenses.map((license) => `${license.source}\n${license.text}`),
].join("\n\n");

export function pageFontCss(
  prefix: string,
  fonts: readonly { file: string; family: string; weight: string }[] = PAGE_FONTS,
): string {
  return fonts
    .map(
      (font) =>
        `@font-face { font-family: "${font.family}"; src: url("${prefix}/${font.file}") format("woff2"); font-weight: ${font.weight}; font-style: normal; font-display: swap; }`,
    )
    .join("\n");
}
