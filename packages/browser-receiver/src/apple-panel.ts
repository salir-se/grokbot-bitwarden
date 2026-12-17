import { APPLE_ACCOUNT, APPLE_SIGN_IN } from "@salir/gbb-common/browser";

import type { HostedChromeApi, HostedChromeFrame } from "./hosted-browser.ts";

export interface ApplePanel {
  frameId: number;
  documentId: string;
  parentDocumentId: string;
  geometry: number[];
}

// Both the extension and the signed-out probe use the browser's frame tree.
// Only trusted extension contexts exchange geometry. It never leaves Chrome.
export async function inspectApplePanel(
  api: HostedChromeApi,
  tabId: number,
  frames: readonly HostedChromeFrame[],
): Promise<ApplePanel | null> {
  const top = frames.find((f) => f.frameId === 0);
  if (!top?.documentId || top.parentFrameId !== -1 || new URL(top.url).origin !== APPLE_ACCOUNT)
    return null;
  const matches = frames.filter((f) => new URL(f.url).origin === APPLE_SIGN_IN);
  const child = matches[0];
  if (
    matches.length !== 1 ||
    !child?.documentId ||
    child.parentFrameId !== 0 ||
    child.parentDocumentId !== top.documentId
  )
    return null;
  const { frameId, documentId } = child;
  const point = await api.tabs.sendMessage(tabId, "gbb-panel-point", { frameId, documentId });
  if (!Array.isArray(point) || point.length !== 4 || !point.every(Number.isFinite)) return null;
  const rect = await api.tabs.sendMessage(
    tabId,
    { panelPoint: point },
    { frameId: 0, documentId: top.documentId },
  );
  if (!Array.isArray(rect) || rect.length !== 2 || !rect.every(Number.isFinite)) return null;
  return { frameId, documentId, parentDocumentId: top.documentId, geometry: [...point, ...rect] };
}
