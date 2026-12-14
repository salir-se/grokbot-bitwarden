import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { assessGovernance, requiredChecks } from "../github-governance.ts";

const sha = "a".repeat(40);
const ownerFile = readFileSync(new URL("../../.github/CODEOWNERS", import.meta.url), "base64");
const review = { require_code_owner_reviews: true, required_approving_review_count: 1 };
const rule = { type: "branch_policy" };
const policy = {
  deployment_branch_policy: { custom_branch_policies: true, protected_branches: false },
};
const mainOnly = { total_count: 1, branch_policies: [{ type: "branch", name: "main" }] };
const environments = (staging: unknown[], production: unknown[]) => [
  { total_count: 2, environments: [{ name: "staging", ...policy, protection_rules: staging }] },
  {
    total_count: 2,
    environments: [{ name: "production", ...policy, protection_rules: production }],
  },
];
function settings(): Record<string, unknown> {
  return {
    "branches/main": { protected: true, commit: { sha } },
    "branches/main/protection": {
      required_pull_request_reviews: review,
      required_status_checks: { contexts: requiredChecks },
      allow_force_pushes: { enabled: false },
      allow_deletions: { enabled: false },
    },
    "rules/branches/main?per_page=100": [[]],
    [`contents/.github/CODEOWNERS?ref=${sha}`]: { encoding: "base64", content: ownerFile },
    [`codeowners/errors?ref=${sha}`]: { errors: [] },
    "teams?per_page=100": [
      ["maintainers", "platform", "security"].map((slug) => ({
        slug,
        privacy: "closed",
        permission: "push",
      })),
    ],
    "environments?per_page=100": environments([rule], [rule]),
    "environments/staging/deployment-branch-policies": mainOnly,
    "environments/production/deployment-branch-policies": mainOnly,
    "actions/permissions/workflow": {
      default_workflow_permissions: "read",
      can_approve_pull_request_reviews: false,
    },
  };
}
function inspect(data: Record<string, unknown>) {
  const calls: string[][] = [];
  const result = assessGovernance((args) => {
    calls.push([...args]);
    const key = args[5]!.replace(/^repos\/salir-se\/grokbot-bitwarden\//, "");
    const value = data[key];
    if (value === undefined) throw new Error("private-name");
    return JSON.stringify(value);
  });
  for (const args of calls) {
    expect(args.slice(0, 5)).toEqual(["api", "--hostname", "github.com", "--method", "GET"]);
    expect(args[5]).toMatch(/^repos\/salir-se\/grokbot-bitwarden\//);
    expect(args.slice(6)).toEqual(args[5]!.includes("per_page=") ? ["--paginate", "--slurp"] : []);
  }
  expect(JSON.stringify(result)).not.toContain("private-name");
  return result;
}

test("reviewed main with required checks, owners and two guarded environments is ready", () => {
  // Given: all documented controls apply to the live repository.
  const data = settings();

  // When: an operator collects evidence from read-only endpoints.
  const report = inspect(data);

  // Then: the evidence identifies the audited commit without disclosing reviewer identities.
  expect(report.status).toBe("ready");
  expect(report.sha).toBe(sha);
  expect(report.requiredChecks).toEqual(requiredChecks);
  expect(report.codeownerErrors).toBe(0);
});

test("active rules can supply protections when classic protections are absent", () => {
  // Given: effective rules for main span two API pages.
  const data = settings();
  delete data["branches/main/protection"];
  data["rules/branches/main?per_page=100"] = [
    [{ type: "pull_request", parameters: review }, { type: "non_fast_forward" }],
    [
      { type: "deletion" },
      {
        type: "required_status_checks",
        parameters: {
          required_status_checks: requiredChecks.map((context) => ({ context })),
        },
      },
    ],
  ];

  // When: the preflight combines all effective rules.
  // Then: an explicit rule can establish each required restriction.
  expect(inspect(data).status).toBe("ready");
});

test("a missing lane, invalid owners, permissive bots and unsafe deployment rules are distinct gaps", () => {
  // Given: passing CI runs alone do not ensure that merges require them.
  const data = settings();
  data["branches/main/protection"] = {
    required_pull_request_reviews: {
      require_code_owner_reviews: false,
      required_approving_review_count: 0,
    },
    required_status_checks: {
      contexts: [...requiredChecks.filter((name) => name !== "Docs"), "private-name"],
    },
    allow_force_pushes: { enabled: true },
    allow_deletions: { enabled: true },
  };
  data[`codeowners/errors?ref=${sha}`] = { errors: [{ message: "private-name" }] };
  data["teams?per_page=100"] = [
    [
      { slug: "maintainers", permission: "pull", privacy: "closed" },
      { slug: "security", permission: "push", privacy: "secret" },
    ],
  ];
  data["actions/permissions/workflow"] = {
    default_workflow_permissions: "write",
    can_approve_pull_request_reviews: true,
  };
  data["environments?per_page=100"] = environments([rule, { type: "required_reviewers" }], [rule]);
  data["environments/production/deployment-branch-policies"] = {
    total_count: 1,
    branch_policies: [{ type: "tag", name: "main" }],
  };

  // When: a maintainer checks the repository.
  const report = inspect(data);

  // Then: each independently observed gap is actionable without exposing private response fields.
  expect(report.status).toBe("gap");
  expect(report.codeownerErrors).toBe(1);
  expect(report.missingChecks).toEqual(["Docs"]);
  expect(report.checks).toMatchObject({
    reviewedPRs: "gap",
    ownerReview: "gap",
    forcePushRestricted: "gap",
    deletionRestricted: "gap",
    requiredChecks: "gap",
    codeowners: "gap",
    maintainers: "gap",
    security: "gap",
    platform: "gap",
    staging: "gap",
    production: "gap",
    readDefault: "gap",
    botApprovalDisabled: "gap",
  });
});

test("API failures and incomplete evidence never certify a release or expose diagnostics", () => {
  // Given: repository permissions or API errors can hide configuration.
  // When: no usable evidence is returned.
  const report = inspect({});

  // Then: an unreadable repository is unknown, with no fabricated missing check list.
  expect(report.status).toBe("unknown");
  expect(report.missingChecks).toBeNull();
  expect(Object.values(report.checks).every((state) => state === "unknown")).toBe(true);

  // And: a partial environment inventory cannot prove that production is missing.
  const data = settings();
  data["environments?per_page=100"] = environments([rule], [rule]).slice(0, 1);
  expect(inspect(data).checks.production).toBe("unknown");
  data["environments?per_page=100"] = [
    { total_count: 1, environments: [{ name: "staging", protection_rules: [rule] }] },
  ];
  expect(inspect(data).checks.production).toBe("gap");
});

test("malformed evidence or a different ownership file cannot pass as a reviewed configuration", () => {
  // Given: a complete-looking environment response with incomplete branch policy evidence.
  const data = settings();
  data["environments/staging/deployment-branch-policies"] = { ...mainOnly, total_count: 2 };
  data[`contents/.github/CODEOWNERS?ref=${sha}`] = { encoding: "base64", content: "YWJj" };

  // When: the API returns unexpected values for the permissions and review record.
  data["actions/permissions/workflow"] = { default_workflow_permissions: "invalid" };
  data["branches/main/protection"] = { required_pull_request_reviews: {} };
  const report = inspect(data);

  // Then: unsupported evidence is inconclusive, distinct from a confirmed control failure.
  expect(report.status).toBe("unknown");
  expect(report.checks).toMatchObject({
    staging: "unknown",
    production: "ready",
    codeowners: "unknown",
    readDefault: "unknown",
    reviewedPRs: "unknown",
    ownerReview: "unknown",
  });
});

test("an explicitly unprotected main is a gap even when protection details are hidden", () => {
  // Given: main reports no protection and the detailed API refuses access.
  // When: an operator inspects live settings.
  const report = inspect({ "branches/main": { protected: false, commit: { sha } } });
  // Then: unknown permissions elsewhere do not erase the confirmed merge risk.
  expect(report.status).toBe("gap");
  expect(report.checks.protectedMain).toBe("gap");
  expect(report.missingChecks).toEqual(requiredChecks);
});
