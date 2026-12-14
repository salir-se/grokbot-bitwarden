/** Local evidence only. No raw GitHub responses, actor names or diagnostic text escape. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { TEST_LAYERS } from "./test-layers.ts";

const repo = "salir-se/grokbot-bitwarden";
export const requiredChecks = ["Gate", "Docs", "Static", ...TEST_LAYERS];
const teams = ["maintainers", "security", "platform"] as const;
type Status = "ready" | "gap" | "unknown";
type RecordValue = Record<string, unknown>;
const object = (value: unknown): RecordValue | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as RecordValue) : undefined;
const records = (value: unknown): RecordValue[] | undefined =>
  Array.isArray(value) && value.every(object) ? (value as RecordValue[]) : undefined;
const result = (value: unknown, expected = true): Status =>
  value === expected ? "ready" : typeof value === typeof expected ? "gap" : "unknown";
const gh = (args: readonly string[]) =>
  execFileSync("gh", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 15_000,
    env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_DEBUG: "" },
  });

export function assessGovernance(read: (args: readonly string[]) => string = gh) {
  function get(path: string, paginate = false): unknown {
    try {
      return JSON.parse(
        read([
          "api",
          "--hostname",
          "github.com",
          "--method",
          "GET",
          `repos/${repo}/${path}`,
          ...(paginate ? ["--paginate", "--slurp"] : []),
        ]),
      );
    } catch {
      return undefined;
    }
  }
  function list(path: string) {
    const pages = get(path + "?per_page=100", true);
    return Array.isArray(pages) && pages.length && pages.every(Array.isArray)
      ? records(pages.flat())
      : undefined;
  }
  const branch = object(get("branches/main"));
  const head = object(branch?.commit)?.sha;
  const sha = typeof head === "string" && /^[a-f0-9]{40}$/.test(head) ? head : null;
  const classic = object(get("branches/main/protection"));
  const rules = list("rules/branches/main");
  const applicable = (type: string) => rules?.filter((rule) => rule.type === type) ?? [];
  const unprotected = branch?.protected === false;
  // Either protection mechanism can prove a restriction. Missing evidence cannot disprove it.
  const protection = (present: boolean, classicKnown: boolean): Status =>
    unprotected ? "gap" : present ? "ready" : classicKnown && rules ? "gap" : "unknown";
  const reviews = [
    classic?.required_pull_request_reviews,
    ...applicable("pull_request").map((r) => r.parameters),
  ].map(object);
  const required = object(classic?.required_status_checks);
  const names = new Set<unknown>(Array.isArray(required?.contexts) ? required.contexts : []);
  const collect = (checks: unknown) => {
    for (const check of records(checks) ?? []) names.add(check.context);
  };
  collect(required?.checks);
  for (const rule of applicable("required_status_checks"))
    collect(object(rule.parameters)?.required_status_checks);
  const observed = unprotected ? [] : requiredChecks.filter((name) => names.has(name));
  const checksStatus = protection(
    observed.length === requiredChecks.length,
    classic?.required_status_checks === null ||
      Array.isArray(required?.contexts) ||
      !!records(required?.checks),
  );
  const restriction = (rule: string, key: string) => {
    const enabled = object(classic?.[key])?.enabled;
    return protection(
      applicable(rule).length > 0 || enabled === false,
      typeof enabled === "boolean",
    );
  };

  const errors = sha ? records(object(get(`codeowners/errors?ref=${sha}`))?.errors) : undefined;
  const file = sha ? object(get(`contents/.github/CODEOWNERS?ref=${sha}`)) : undefined;
  function owners(): Status {
    if (errors?.length) return "gap";
    if (!errors || file?.encoding !== "base64" || typeof file.content !== "string")
      return "unknown";
    try {
      const local = readFileSync(new URL("../.github/CODEOWNERS", import.meta.url), "utf8");
      if (Buffer.from(file.content, "base64").toString("utf8") !== local) return "unknown";
      const assigned = local
        .split("\n")
        .flatMap((line) => line.split("#")[0]!.trim().split(/\s+/).slice(1));
      return result(teams.every((team) => assigned.includes("@salir-se/" + team)));
    } catch {
      return "unknown";
    }
  }
  const teamList = list("teams");
  function teamStatus(slug: string): Status {
    if (!teamList || teamList.some((team) => typeof team.slug !== "string")) return "unknown";
    const team = teamList.find((team) => team.slug === slug);
    if (!team || team.privacy === "secret") return "gap";
    if (team.privacy !== "closed" || typeof team.permission !== "string") return "unknown";
    return result(["push", "maintain", "admin"].includes(team.permission));
  }

  const permissions = object(get("actions/permissions/workflow"));
  const defaultAccess = permissions?.default_workflow_permissions;
  const pages = records(get("environments?per_page=100", true));
  const environments = pages?.flatMap((page) => records(page.environments) ?? []);
  function environment(name: string): Status {
    if (
      !pages?.length ||
      !environments ||
      pages.some(
        (page) => !records(page.environments) || page.total_count !== environments.length,
      ) ||
      environments.some((entry) => typeof entry.name !== "string") ||
      new Set(environments.map((entry) => entry.name)).size !== environments.length
    )
      return "unknown";
    const entry = environments.find((entry) => entry.name === name);
    if (!entry) return "gap";
    const rules = records(entry.protection_rules);
    if (!rules || rules.some((rule) => typeof rule.type !== "string")) return "unknown";
    const policy = object(entry.deployment_branch_policy);
    if (
      !policy ||
      policy.custom_branch_policies !== true ||
      policy.protected_branches !== false ||
      rules.length !== 1 ||
      rules[0]?.type !== "branch_policy"
    )
      return "gap";
    const response = object(get(`environments/${name}/deployment-branch-policies`));
    const branches = records(response?.branch_policies);
    if (!branches || response?.total_count !== branches.length) return "unknown";
    return branches.length === 1 && branches[0]?.name === "main" && branches[0].type === "branch"
      ? "ready"
      : "gap";
  }

  const checks = {
    protectedMain: result(branch?.protected),
    reviewedPRs: protection(
      reviews.some(
        (r) =>
          typeof r?.required_approving_review_count === "number" &&
          Number.isSafeInteger(r.required_approving_review_count) &&
          r.required_approving_review_count >= 1,
      ),
      classic?.required_pull_request_reviews === null ||
        reviews[0]?.required_approving_review_count === 0,
    ),
    ownerReview: protection(
      reviews.some((r) => r?.require_code_owner_reviews === true),
      classic?.required_pull_request_reviews === null ||
        reviews[0]?.require_code_owner_reviews === false,
    ),
    forcePushRestricted: restriction("non_fast_forward", "allow_force_pushes"),
    deletionRestricted: restriction("deletion", "allow_deletions"),
    requiredChecks: checksStatus,
    codeowners: owners(),
    ...Object.fromEntries(teams.map((team) => [team, teamStatus(team)])),
    staging: environment("staging"),
    production: environment("production"),
    readDefault: defaultAccess === "write" ? "gap" : defaultAccess === "read" ? "ready" : "unknown",
    botApprovalDisabled: result(permissions?.can_approve_pull_request_reviews, false),
  } satisfies Record<string, Status>;
  const states = Object.values(checks);
  const status: Status = states.includes("gap")
    ? "gap"
    : states.includes("unknown")
      ? "unknown"
      : "ready";
  return {
    status,
    repo,
    sha,
    checks,
    codeownerErrors: errors?.length ?? null,
    requiredChecks: observed,
    missingChecks:
      checksStatus === "unknown" ? null : requiredChecks.filter((name) => !observed.includes(name)),
  };
}

if (import.meta.main) {
  const report = assessGovernance();
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.status === "ready" ? 0 : report.status === "gap" ? 1 : 2;
}
