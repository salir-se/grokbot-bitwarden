import { APPLE_ACCOUNT, APPLE_SIGN_IN } from "@salir/gbb-common/browser";

import { accountPrompt, appleChild } from "./apple-account.ts";
import type { TrustedFieldRuntime } from "./trusted-field-content.ts";
import { visible } from "./trusted-fields.ts";

export function installPanelChecks(
  runtime: TrustedFieldRuntime,
  page: Document,
  worker = "background.js",
) {
  if (page.location.origin !== APPLE_ACCOUNT && page.location.origin !== APPLE_SIGN_IN) return;
  runtime.onMessage.addListener((message, sender, reply) => {
    if (
      sender.id !== runtime.id ||
      sender.tab !== undefined ||
      (sender.url !== runtime.getURL(worker) && sender.url !== runtime.getURL("popup.html"))
    )
      return;
    try {
      if (message === "gbb-panel-point" && appleChild(page)) {
        const match = accountPrompt(page);
        if (!match) return void reply(null);
        const rect = visible(match.input);
        const x = rect.x + rect.width / 2,
          y = rect.y + rect.height / 2;
        if (page.elementFromPoint(x, y) !== match.input) return void reply(null);
        reply([page.defaultView!.innerWidth, page.defaultView!.innerHeight, x, y]);
      } else if (
        message &&
        typeof message === "object" &&
        "panelPoint" in message &&
        page.defaultView === page.defaultView?.top &&
        page.location.origin === APPLE_ACCOUNT
      ) {
        const point = message.panelPoint;
        if (!Array.isArray(point) || point.length !== 4 || !point.every(Number.isFinite))
          return void reply(null);
        const [width, height, x, y] = point;
        const frames = Array.from(page.querySelectorAll("iframe")).filter(
          (f) => f.src && new URL(f.src).origin === APPLE_SIGN_IN,
        );
        const frame = frames[0];
        if (
          frames.length !== 1 ||
          !frame ||
          frame.hasAttribute("sandbox") ||
          frame.hasAttribute("srcdoc") ||
          frame.clientWidth !== width ||
          frame.clientHeight !== height ||
          x <= 0 ||
          y <= 0 ||
          x >= width ||
          y >= height
        )
          return void reply(null);
        if (sender.url === runtime.getURL(worker) && !page.hasFocus()) return void reply(null);
        // Allow static 2D translation. HostedBrowser pins the resulting viewport geometry.
        const rect = visible(frame, new WeakMap());
        const left = rect.x + frame.clientLeft,
          top = rect.y + frame.clientTop;
        if (
          Math.abs(rect.width - frame.offsetWidth) > 1 ||
          Math.abs(rect.height - frame.offsetHeight) > 1 ||
          page.elementFromPoint(left + x, top + y) !== frame
        )
          return void reply(null);
        reply([left, top]);
      }
    } catch {
      reply(null);
    }
  });
}
