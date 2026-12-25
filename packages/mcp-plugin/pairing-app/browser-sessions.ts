import {
  compareReceiverVersions,
  isCanonicalUuid,
  MIN_HOSTED_RECEIVER_VERSION,
  normalizeHttpsOrigin,
  requireExactFields,
} from "@salir/gbb-common/browser";

import type { OwnerSourceSession } from "./owner-source.ts";
import type { PairingPageHost } from "./socket.ts";

function invalid(): never {
  throw new Error("INVALID_SESSION_STATUS");
}

/** Treat an unknown outcome as unconfirmed. Never display arbitrary status text or URLs. */
const routineMessages = {
  setup_required: "Waiting for your verification.",
  verifying: "Verifying the routine…",
  verification_failed:
    "Verification failed. Keep the page unlocked, check the webhook URL and sender key, and retry after three seconds.",
  registered: "Routine connected for this live session.",
};

function parseStatus(raw: unknown) {
  let routine: { id: string; state: keyof typeof routineMessages } | undefined;
  if (raw && typeof raw === "object" && "routine" in raw) {
    const { routine: status, ...rest } = raw;
    const { id, state } = requireExactFields(status, ["id", "state"], invalid);
    if (!isCanonicalUuid(id) || typeof state !== "string" || !Object.hasOwn(routineMessages, state))
      invalid();
    routine = { id, state: state as keyof typeof routineMessages };
    raw = rest;
  }
  const view = requireExactFields(
    raw,
    ["type", "accountRevision", "sourceGeneration", "online", "version", "enabled", "sites"],
    invalid,
  );
  if (
    typeof view.online !== "boolean" ||
    typeof view.enabled !== "boolean" ||
    (view.version !== null && typeof view.version !== "string") ||
    !Array.isArray(view.sites) ||
    view.sites.length > 20
  )
    invalid();

  const ids = new Set<string>();
  const sites = view.sites.map((value: unknown) => {
    const { id, website, state, expiresAt } = requireExactFields(
      value,
      ["id", "website", "state", "expiresAt"],
      invalid,
    );
    if (
      !isCanonicalUuid(id) ||
      ids.has(id) ||
      typeof website !== "string" ||
      typeof expiresAt !== "number" ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt <= 0 ||
      expiresAt > 8_640_000_000_000_000 ||
      (state !== "scheduled" && state !== "pending" && state !== "failed" && state !== "cleared")
    )
      invalid();
    const scope = normalizeHttpsOrigin(website);
    if (!scope.ok || scope.origin !== website) invalid();
    ids.add(id);
    return { id, website, state, expiresAt, domain: scope.registrableDomain };
  });
  const compatible =
    view.version !== null &&
    compareReceiverVersions(view.version, MIN_HOSTED_RECEIVER_VERSION) >= 0;
  return {
    routine,
    online: view.online,
    version: view.version,
    enabled: view.enabled,
    compatible,
    sites,
  };
}

type View = ReturnType<typeof parseStatus>;
type Site = View["sites"][number];

function siteStatus(site: Site) {
  if (site.state === "cleared") return "Website data cleared in the agent browser.";
  if (site.state === "pending") return "New fills blocked. Cleanup pending in the browser.";
  if (site.state === "failed") return "Cleanup failed. The browser will retry.";
  if (site.expiresAt <= Date.now()) return "Cleanup overdue. Waiting for the browser.";
  return "Cleanup scheduled for " + new Date(site.expiresAt).toLocaleString();
}

export function wireBrowserSessions(host: PairingPageHost, session: OwnerSourceSession) {
  const panel = host.element("browser-sessions");
  if (!panel) return;
  const binding = host.element("binding");
  const browserBinding = host.element("browser-binding");
  const version = host.element("receiver-version")!;
  const policy = host.element("cleanup-policy")!;
  const sites = host.element("cleanup-sites")!;
  const extra = host.element("cleanup-extra")!;
  const origin = host.element("cleanup-origin") as HTMLInputElement;
  const add = host.element("cleanup-add")!;
  const enable = host.element("cleanup-enable") as HTMLButtonElement;
  const all = host.element("cleanup-all") as HTMLButtonElement;
  const emergency = host.element("cleanup-emergency") as HTMLButtonElement;
  const refresh = host.element("cleanup-refresh")!;
  const feedback = host.element("cleanup-feedback")!;
  let view: View | null = null;
  let previousScope = "";
  let emergencyRevision: number | null = null;

  function bound() {
    const snapshot = session.snapshot();
    return (
      session.canConnect() &&
      snapshot?.boundAt != null &&
      snapshot.sourceMode !== "cli" &&
      (snapshot.state === "active" || snapshot.state === "suspended")
    );
  }

  // The page socket and vault may stay active after the receiver socket is gone.
  let pairedRevision: number | null = null;
  function showPairing() {
    const snapshot = session.snapshot();
    // Only hosted rooms include the hosted request list (even when it is empty).
    const hosted = snapshot?.hostedRequestIds !== undefined && snapshot.sourceMode !== "cli";
    const active = hosted && snapshot.state === "active";
    if (binding) binding.hidden = active && !view?.online;
    if (!browserBinding) return;
    browserBinding.hidden = !hosted || !bound();
    if (browserBinding.hidden) {
      browserBinding.textContent = "";
      return;
    }
    if (view?.online) pairedRevision = session.accountRevision();
    browserBinding.setAttribute("data-state", view?.online ? "paired" : "offline");
    browserBinding.textContent = view?.online
      ? "Grok Bot browser paired."
      : !view
        ? "Grok Bot browser pairing not confirmed."
        : pairedRevision === session.accountRevision()
          ? "Grok Bot browser disconnected. Fills are unavailable. Select Disconnect and reconnect Bitwarden on this page for a new six-digit code."
          : "Grok Bot browser not paired. Fills are unavailable. If it was paired before, select Disconnect and reconnect Bitwarden here for a new six-digit code.";
  }

  const routinePanel = host.element("routine-panel")!;
  const url = host.element("routine-url") as HTMLInputElement;
  const key = host.element("routine-key") as HTMLInputElement;
  const feedbackRoutine = host.element("routine-feedback")!;
  const connect = host.element("routine-connect") as HTMLButtonElement;
  function showRoutine() {
    const setup = view?.routine;
    const id = host.element("routine-id")!;
    if (!setup || id.textContent !== setup.id || setup.state === "registered") {
      url.value = key.value = "";
    }
    id.textContent = setup?.id ?? "";
    routinePanel.hidden = !setup;
    feedbackRoutine.textContent = setup ? routineMessages[setup.state] : "";
    host.element("routine-form")!.hidden = setup?.state === "registered";
    connect.disabled = setup?.state === "verifying";
  }
  connect.addEventListener("click", () => {
    if (!view?.routine || !bound() || connect.disabled) return;
    const sent = session.send({
      type: "browser.sessions",
      action: "routine.connect",
      id: view.routine.id,
      url: url.value.trim(),
      key: key.value.trim().replace(/^Bearer +/i, ""),
    });
    key.value = url.value = "";
    feedbackRoutine.textContent = sent
      ? "Waiting for confirmation…"
      : "Could not send. Reconnect and try again.";
  });
  host.element("routine-remove")!.addEventListener("click", () => {
    if (view?.routine && bound())
      session.send({ type: "browser.sessions", action: "routine.remove", id: view.routine.id });
  });
  function reset() {
    view = null;
    showRoutine();
    showPairing();
    previousScope = "";
    panel!.hidden = true;
    sites.replaceChildren();
    origin.value = "";
    feedback.textContent = "";
    version.textContent = "";
    policy.textContent = "";
  }

  function request(action: "enable" | "all" | "clear" | "emergency", prompt: string, site?: Site) {
    const current = view;
    if (!current || !bound() || (site && !current.sites.includes(site))) return;
    if (action === "enable" && (!session.isLocallyUnlocked() || enable.disabled || current.enabled))
      return;
    if (action === "all" && all.disabled) return;
    if (!host.confirm(prompt) || !bound() || view !== current) return;
    const sent = session.send({
      type: "browser.sessions",
      action,
      ...(site ? { id: site.id } : {}),
    });
    if (sent && action === "enable") {
      enable.disabled = true;
      feedback.textContent =
        "Waiting for cleanup confirmation. Select Refresh to check the setting.";
      return;
    }
    if (sent && action === "emergency" && current.sites.some((site) => site.state !== "cleared"))
      emergencyRevision = session.accountRevision();
    feedback.textContent = sent
      ? "Waiting for confirmation. Website data may still be present."
      : "Could not send this request. Refresh and try again.";
  }

  function row(site: Site) {
    const item = host.create("li");
    const title = host.create("strong");
    title.textContent = site.website;
    item.appendChild(title);
    const status = host.create("span");
    status.textContent = siteStatus(site);
    item.appendChild(status);
    if (site.state === "scheduled" || site.state === "failed") {
      const button = host.create("button");
      button.setAttribute("type", "button");
      const label = site.state === "failed" ? "Retry cleanup" : "Force sign out";
      button.textContent = label;
      button.setAttribute("aria-label", label + " for " + site.website);
      button.addEventListener("click", () =>
        request(
          "clear",
          `Close affected tabs and delete stored data for ${site.website}? Chrome also clears cookies for ${site.domain} and its subdomains. This may sign other accounts out.`,
          site,
        ),
      );
      item.appendChild(button);
    }
    return item;
  }

  function receive(raw: unknown) {
    if (!bound()) return;
    try {
      view = parseStatus(raw);
      showRoutine();
    } catch {
      reset();
      return;
    }
    showPairing();
    const label = view.version ? "Receiver " + view.version : "Receiver";
    version.textContent =
      label +
      " · " +
      (!view.online
        ? "Offline"
        : view.compatible
          ? "Connected"
          : "Update required to " + MIN_HOSTED_RECEIVER_VERSION + " or later");
    policy.textContent = view.enabled
      ? "Automatic cleanup is on. The first fill starts a 24-hour timer. Later fills do not extend it."
      : "Automatic cleanup is off." +
        (session.isLocallyUnlocked() ? "" : " Unlock Bitwarden here to enable it.");
    if (!view.online) {
      policy.textContent += view.enabled
        ? " Cleanup may be delayed while the receiver is offline. Open the Grok Bot browser and select Refresh here."
        : " Open the Grok Bot browser and select Refresh here. If pairing was lost, select Disconnect and reconnect Bitwarden on this page for a new six-digit code, then enable cleanup again.";
    }
    extra.hidden =
      !view.enabled ||
      !view.online ||
      !view.compatible ||
      !session.isLocallyUnlocked() ||
      !view.sites.some((site) => site.state === "scheduled");
    enable.hidden = view.enabled;
    enable.disabled = !session.isLocallyUnlocked() || !view.online || !view.compatible;
    all.disabled = !view.sites.some((site) => site.state !== "cleared");
    all.hidden = all.disabled;
    if (view.sites.length && all.disabled) emergencyRevision = null;
    sites.replaceChildren(...view.sites.map(row));
    panel!.hidden = false;
    feedback.textContent = "";
  }

  function reload() {
    if (bound()) session.send({ type: "browser.sessions", action: "refresh" });
  }
  refresh.addEventListener("click", reload);
  add.addEventListener("click", () => {
    if (!view || extra.hidden || !bound() || !session.isLocallyUnlocked()) return;
    const site = normalizeHttpsOrigin(origin.value);
    if (!site.ok || site.origin !== origin.value) {
      feedback.textContent = "Enter the HTTPS origin without a path, query or trailing slash.";
      return;
    }
    const current = view;
    if (
      !host.confirm(
        "Add " +
          site.origin +
          " for cleanup at the earliest listed deadline? This closes its tabs, clears its stored data and removes cookies for " +
          site.registrableDomain +
          " and its subdomains.",
      ) ||
      !bound() ||
      view !== current ||
      !session.isLocallyUnlocked()
    )
      return;
    session.send({ type: "browser.sessions", action: "manage", website: site.origin });
    feedback.textContent =
      "Keep that website active in Grok Bot. Cleanup is confirmed only when it appears in the list.";
  });
  enable.addEventListener("click", () =>
    request(
      "enable",
      "Enable cleanup for future fills in a dedicated Grok Bot browser? After 24 hours, or sooner on request, Chrome closes affected tabs, deletes data for each website origin and clears cookies across its domain and subdomains. This can sign out other accounts.",
    ),
  );
  all.addEventListener("click", () =>
    request(
      "all",
      "Stop automatic fill allowances and clear all managed websites? Chrome closes affected tabs and deletes site data and cookies across each domain and its subdomains.",
    ),
  );
  emergency.addEventListener("click", () =>
    request(
      "emergency",
      "Stop credential access, request cleanup of every managed website and disconnect this page? Chrome closes affected tabs and clears site data and domain cookies. Cleanup may remain pending after disconnect.",
    ),
  );
  session.onConnection(() => reset());
  session.onState(() => {
    if (!bound()) return reset();
    const scope = [
      session.accountRevision(),
      session.snapshot()?.state,
      session.snapshot()?.sourceGeneration,
      session.isLocallyUnlocked(),
    ].join("/");
    if (scope === previousScope) return;
    reset();
    previousScope = scope;
    reload();
  });
  return {
    receive,
    reset,
    emergencyUnconfirmed: () => emergencyRevision === session.accountRevision(),
  };
}
