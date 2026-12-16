import survey from "../compatibility.json";

// Only add after a maintainer checks the signed-in application state on the
// public site. Never populate this from the discovery probe or issue forms.
interface SessionEvidence {
  host: string;
  checked: string;
  client: string;
  issue: number;
  sessionConfirmed: boolean;
  noSiteSetup: boolean;
}
const reviewedSessions: SessionEvidence[] = [];

// Two fresh discovery runs after a reviewed navigation step. Neither the
// first-screen importer nor a user report can promote an entry into this list.
const reviewedSteps = [
  {
    site: "Facebook",
    url: "https://www.facebook.com/login/",
    checked: "2026-12-16",
    initial: "blocked",
    action: "Decline optional cookies",
    roles: ["username", "password"],
  },
  {
    site: "LINE",
    url: "https://store.line.me/",
    checked: "2026-12-16",
    initial: "missing",
    action: "Log in",
    roles: ["username", "password"],
  },
] as const;

export const results = {
  verified: "Verified sign-in",
  selectable: "Fields selectable",
  blocked: "Fields blocked",
  missing: "No fields found",
  failed: "Check failed",
};
export const states = Object.keys(results) as (keyof typeof results)[];
export const checked = survey.checked;
export const checkDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
}).format(new Date(checked));

interface CheckedPage {
  site: string;
  host: string;
  url: string;
  status: string;
  code?: number;
  conditions?: string[];
  hints?: string[];
  unavailable?: string[];
}

export function directoryRows(
  proofs = reviewedSessions,
  pages: CheckedPage[] = survey.pages,
  surveyDate = checked,
) {
  return pages
    .map((page) => {
      const observed = page.status === "observed";
      const hints = page.hints ?? [];
      const unavailable = page.unavailable ?? [];
      const firstRoles = hints.filter((role) => role !== "webauthn");
      const step =
        observed && !firstRoles.length
          ? reviewedSteps.find(
              (record) =>
                record.site === page.site &&
                record.url === page.url &&
                new URL(record.url).hostname === page.host &&
                record.checked === surveyDate &&
                record.initial === (unavailable.length ? "blocked" : "missing"),
            )
          : undefined;
      const selectable = step ? [...step.roles] : firstRoles;
      const verified = proofs.filter(
        (record) =>
          observed &&
          firstRoles.length > 0 &&
          record.host === page.host &&
          record.checked === surveyDate &&
          record.client.trim() &&
          record.sessionConfirmed === true &&
          record.noSiteSetup === true &&
          Number.isSafeInteger(record.issue) &&
          record.issue > 0,
      );
      const state: keyof typeof results = !observed
        ? "failed"
        : verified.length
          ? "verified"
          : selectable.length
            ? "selectable"
            : unavailable.length
              ? "blocked"
              : "missing";
      return {
        ...page,
        state,
        step,
        verified,
        selectable,
        unavailable,
        passkey: hints.includes("webauthn"),
      };
    })
    .sort(
      (a, b) =>
        states.indexOf(a.state) - states.indexOf(b.state) ||
        b.selectable.length - a.selectable.length ||
        a.site.localeCompare(b.site, "en"),
    );
}

export type DirectoryRow = ReturnType<typeof directoryRows>[number];
