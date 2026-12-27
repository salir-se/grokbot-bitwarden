/** Move the original controls before wiring them. All versions share the same session and handlers. */
export function mountMobileWorkspace() {
  const template = document.getElementById("mobile-workspace") as HTMLTemplateElement | null;
  if (!template || !window.matchMedia("(max-width: 640px)").matches) return;

  const byId = (id: string) => document.getElementById(id)!;
  const stack = document.querySelector(".control-stack")!;
  template.replaceWith(template.content);
  document.body.classList.add("mobile-v2");

  function sheet(id: string, ...triggers: string[]) {
    const panel = byId(id) as HTMLDialogElement;
    const header = document.createElement("form");
    header.method = "dialog";
    header.className = "method-close";
    const title = document.createElement("strong");
    title.textContent = panel.getAttribute("aria-label");
    const close = document.createElement("button");
    close.textContent = "Done";
    header.append(title, close);
    panel.prepend(header);
    for (const trigger of triggers)
      byId(trigger).addEventListener("click", () => panel.showModal());
    return panel;
  }

  const permissions = sheet("permissions-panel", "open-settings", "change-mode");
  const history = sheet("history-panel", "view-history");
  sheet("sessions-panel", "open-sessions").append(byId("browser-sessions"));
  const more = sheet("more-panel", "open-more");
  const handoff = byId("handoff-heading");
  handoff.textContent = "Invite another device";
  const approvals = byId("approvals");
  const sites = document.getElementById("site-grants");
  if (sites) permissions.append(sites);
  permissions.append(byId("access-settings"), byId("hosted-fill-consent"));
  history.append(
    approvals.querySelector(".activity-details")!,
    approvals.querySelector(".unavailable")!,
  );
  byId("open-invite").addEventListener("click", () => {
    (byId("handoff-panel") as HTMLDetailsElement).open = true;
    more.showModal();
  });
  more.append(
    document.querySelector(".support-stack")!,
    byId("cli-source"),
    byId("hosted-account-labels"),
    byId("receiver-pairing"),
    byId("routine-panel"),
    document.querySelector(".vault-details")!,
    byId("access-log"),
    document.querySelector(".access-trust")!,
    document.querySelector("footer")!,
  );
  byId("access-settings").querySelector("p")!.textContent =
    "Automatic fills can use matching logins while the vault is unlocked. Some requests still need your approval. Stop allowing ends automatic access. Filling does not submit a form or confirm sign-in.";
  approvals.prepend(byId("mobile-mode"), byId("change-mode"));
  approvals.append(permissions);
  stack.prepend(approvals);
  byId("mobile-actions").append(byId("disconnect"));
  stack.append(byId("recent"), byId("mobile-actions"));
}
