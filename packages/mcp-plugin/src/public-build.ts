import manifest from "../../../package.json";

/** Replaced with the reviewed source revision by the artifact builders. */
declare const GBB_BUILD_SHA: string;

export function buildLabel(
  sourceSha = typeof GBB_BUILD_SHA === "string" ? GBB_BUILD_SHA : "",
): string {
  const revision = /^[0-9a-f]{40}$/.test(sourceSha) ? sourceSha.slice(0, 8) : "development";
  return `v${manifest.version} · ${revision}`;
}

export const BUILD_LABEL = buildLabel();
