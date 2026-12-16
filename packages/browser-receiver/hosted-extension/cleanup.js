const panel = document.getElementById("website-sessions");
const send = (request) => chrome.runtime.sendMessage({ channel: "gbb-cleanup-v1", ...request });
function append(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  panel.appendChild(element);
  return element;
}
async function render(message = "") {
  panel.replaceChildren();
  append("h2", "Website sessions");
  if (message) append("p", message).setAttribute("role", "status");
  const rows = await send({ kind: "list" }).catch(() => null);
  if (!Array.isArray(rows)) {
    append("p", "Website cleanup status is unavailable.");
  } else if (!rows.length) {
    append("p", "No managed websites in this browser.");
  } else
    for (const { website, domain, expiresAt, state } of rows) {
      const name = append("p", website);
      name.style.overflowWrap = "anywhere";
      const cleared = state === "cleared";
      append(
        "p",
        cleared
          ? "Browser data cleared. Confirmation pending."
          : state === "pending" || expiresAt <= Date.now()
            ? "Cleanup pending. Retrying automatically."
            : "Scheduled for " + new Date(expiresAt).toLocaleString(),
      );
      if (cleared) continue;
      const button = append("button", "Clean up now");
      button.addEventListener("click", async () => {
        if (
          !confirm(
            "Close tabs and remove site data for " +
              website +
              "? Cookies for " +
              domain +
              " and all its subdomains will be removed. This can sign out other accounts.",
          )
        )
          return;
        button.disabled = true;
        const result = await send({
          kind: "request",
          website,
          expiresAt,
        }).catch(() => null);
        await render(
          result?.ok ? "Cleanup requested." : "Could not confirm cleanup. Check website sessions.",
        );
      });
    }
  panel.hidden = false;
}
if (panel) void render();
