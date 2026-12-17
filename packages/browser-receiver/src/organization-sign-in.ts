import { organizationProvider } from "@salir/gbb-common/browser";

export function organizationPortal(origin: string) {
  if (origin === "https://developer.okta.com" || origin === "https://login.okta.com") return "Okta";
  if (origin === "https://app.onelogin.com") return "OneLogin";
  return null;
}

// Parse only an owner-entered provider hostname or its sign-in URL. Never follow
// arbitrary paths, links from the page, redirect parameters or a vault URI.
export function organizationSignIn(portal: string, entry: string): string | null {
  const provider = organizationPortal(portal);
  if (!provider) return null;
  const parsed =
    /^(?:https:\/\/)?([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.([a-z-]+\.[a-z]+)(?::443)?(\/login\/?|\/)?$/i.exec(
      entry.trim(),
    );
  if (!parsed) return null;
  const label = parsed[1]!.toLowerCase();
  const domain = parsed[2]!.toLowerCase();
  if (
    organizationProvider(domain) !== provider ||
    label.startsWith("xn--") ||
    ["app", "login", "developer", "www", "admin", "support", "help"].includes(label)
  )
    return null;
  return "https://" + label + "." + domain + (parsed[3] ?? "/");
}
