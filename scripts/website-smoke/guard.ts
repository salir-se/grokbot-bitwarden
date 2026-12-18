export type SurveyMode = "default" | "headed";

/**
 * Network guard for the survey. Plain HTTP is always blocked. The default survey also blocks
 * every method except GET and HEAD. The opt-in headed survey allows HTTPS requests of any
 * method so a passive browser check can finish; the tool still never types or submits anything.
 */
export function guardRules(mode: SurveyMode, resourceTypes: string[]) {
  const plainHttp = {
    id: 2,
    action: { type: "block" },
    condition: { resourceTypes, urlFilter: "|http://" },
  };
  if (mode === "headed") return [plainHttp];
  return [
    {
      id: 1,
      action: { type: "block" },
      condition: { resourceTypes, excludedRequestMethods: ["get", "head"] },
    },
    plainHttp,
  ];
}
