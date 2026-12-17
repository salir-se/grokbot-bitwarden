// The owner decides before field selection. Treat every username-only request
// at these exact origins as potentially URL-visible, irrespective of page hints.
export function ownerGetAction(origin: string): string | null {
  if (origin === "https://app.terraform.io") return "/session/tf_standalone_check";
  if (origin === "https://login.newrelic.com") return "/login";
  return null;
}

export function needsGetConsent(origin: string, fields: number): boolean {
  return fields === 1 && ownerGetAction(origin) !== null;
}
