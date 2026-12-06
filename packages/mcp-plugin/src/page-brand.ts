import data from "../assets/brand/grok-bot.json";

/** Preserve the owner's square app artwork and full original PNG viewport. */
export const PAGE_BRAND = {
  width: data.width,
  height: data.height,
  viewBox: data.view_box,
  sourceSha256: data.source_sha256,
};

export { default as PAGE_BRAND_PNG } from "../assets/brand/grok-bot.base64.json";

export function pageBrandMark(src: "/pair/brand.png" | "/brand.png"): string {
  return `<svg aria-hidden="true" focusable="false" viewBox="${PAGE_BRAND.viewBox}"><image href="${src}" width="${PAGE_BRAND.width}" height="${PAGE_BRAND.height}" /></svg>`;
}
