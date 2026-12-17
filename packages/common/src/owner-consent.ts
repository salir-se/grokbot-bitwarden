// The owner decides before field selection. Treat every username-only request
// at these exact origins as potentially URL-visible, irrespective of page hints.
export function ownerGetAction(origin: string): string | null {
  if (origin === "https://app.terraform.io") return "/session/tf_standalone_check";
  if (origin === "https://login.newrelic.com") return "/login";
  return null;
}

export const CLICKUP_ORIGIN = "https://app.clickup.com";

// These names are also the signed binding keys. Keep the existing GET wire
// format so older receivers reject only the new ClickUp scope.
export function manualFillScope(
  origin: string,
  fields: number,
): "owner_get" | "owner_clickup" | undefined {
  if (fields === 1 && ownerGetAction(origin)) return "owner_get";
  if (origin === CLICKUP_ORIGIN && [1, 2, 3].includes(fields)) return "owner_clickup";
  return undefined;
}
