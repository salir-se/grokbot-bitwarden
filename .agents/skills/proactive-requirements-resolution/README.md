# Proactive Requirements Resolution (PSRE) — Agent Skill v1.1.0

An installable, vendor-neutral [Agent Skill](https://agentskills.io/specification) that makes coding agents **solve requirement uncertainty before asking stakeholders**. It favors proven patterns, project conventions, low-regret defaults, meaningful option spectra, cheap corrections, and prepared execution plans. It turns selected behaviors into verifiable **EARS** (Easy Approach to Requirements Syntax) statements without treating draft decisions as approved. Critical business/legal/security commitments remain explicit human decisions.

## Contents

```text
proactive-requirements-resolution/
├── SKILL.md                       # Short, auto-discoverable instructions
├── references/
│   ├── ears-syntax.md           # EARS patterns, writing gates, payment/NFR examples
│   ├── solution-patterns.md       # 69 techniques → 16 proactive plays
│   ├── decision-policy.md         # Risk gates, surprise check, change cost
│   ├── output-and-verification.md # Response/record and validation rules
│   └── evaluation.md              # 21 probes and a scoring rubric
├── examples/
│   └── cases.md                   # 10 worked cases
├── scripts/
│   └── install.py                 # Optional cross-platform installer
├── LICENSE
└── README.md
```

## Installation

Unzip the bundle. The archive has **one root skill directory**. Install it into an agent's skill search path, either manually or with the included Python 3 installer (stdlib only).

### Automatic installer (recommended)

From the unzipped folder's parent directory:

```bash
# OpenAI Codex — current repository, plus a short always-on trigger in AGENTS.md
python proactive-requirements-resolution/scripts/install.py --tool codex --scope project --repo /path/to/project --add-trigger

# Claude Code — current repository, plus trigger in CLAUDE.md
python proactive-requirements-resolution/scripts/install.py --tool claude --scope project --repo /path/to/project --add-trigger

# GitHub Copilot — current repository, plus trigger in .github/copilot-instructions.md
python proactive-requirements-resolution/scripts/install.py --tool copilot --scope project --repo /path/to/project --add-trigger
```

For a dry run append `--dry-run`. When upgrading from v1.0.0, pass `--force`. Existing installations will not be overwritten without `--force` (the previous folder is backed up when forced). The installer **does not** install dependencies or run anything from the skill besides copying files. `--add-trigger` appends a marked, short instruction and preserves existing project instructions.

Personal use across repositories:

```bash
python proactive-requirements-resolution/scripts/install.py --tool codex --scope user
python proactive-requirements-resolution/scripts/install.py --tool claude --scope user
python proactive-requirements-resolution/scripts/install.py --tool copilot --scope user
```

| Agent | Project-level skill path | Personal skill path | Optional project trigger |
|---|---|---|---|
| Codex | `.agents/skills/proactive-requirements-resolution/` | `~/.agents/skills/proactive-requirements-resolution/` | `AGENTS.md` |
| Claude Code | `.claude/skills/proactive-requirements-resolution/` | `~/.claude/skills/proactive-requirements-resolution/` | `CLAUDE.md` |
| GitHub Copilot | `.github/skills/proactive-requirements-resolution/` | `~/.copilot/skills/proactive-requirements-resolution/` | `.github/copilot-instructions.md` |

Agent support and availability vary by version/surface. A skill's `description` informs automatic selection, but **no skill can guarantee invocation on every task**. The short `--add-trigger` project instruction materially increases the chance of it being invoked when gaps arise. For predictable execution, explicitly tell the agent: `Use proactive-requirements-resolution to resolve all uncertainties before escalating.` Restart/reload the agent session if it does not discover newly added skills.

Official format/install references: [Agent Skills standard](https://agentskills.io/specification), [GitHub Copilot skills](https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/customize-cloud-agent/add-skills), [Claude Code skill overview](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview), [Codex skills collection](https://github.com/openai/skills).

### Manual installation

```bash
# From the directory containing proactive-requirements-resolution/
mkdir -p /path/to/project/.agents/skills
cp -R proactive-requirements-resolution /path/to/project/.agents/skills/
```

For other agents, place the directory under their documented skill directory and optionally put this short trigger in their global/project instruction file:

> During planning, coding, review, and triage, whenever a software requirement is missing, unclear, conflicting, weak, unverified or incomplete, load and follow the `proactive-requirements-resolution` skill before asking the stakeholder. Discover proven precedent; propose a safe, adjustable recommendation and ordered tasks; minimize open questions; honor risk and approval gates.

## What to expect

Input: `Users should be able to pay. Currency and amount not specified. First market probably Sweden.`

Expected: recommend **SEK as an inferred initial currency** (EUR next candidate); keep amount `UNSET` and unchargeable; implement safe test-mode payment plumbing and versioned price configuration if justified; ask for business price approval only before real activation. No invented price, no unnecessary initial questionnaire. Write proposed EARS statements for SEK default, draft/activation, and no-price checkout refusal, with statuses outside each statement.

Input: `Should we support export? Yes/No.`

Expected: generate implementable scope spectrum (none, assisted export, self-service CSV, advanced formats), recommend a fit from context, define acceptance tests, and leave direction adjustable.

Input: `30- or 90-day retention?` with conflicting applicable sources.

Expected: do **not** silently choose a midpoint or delete production data; isolate destructive activation and raise the narrow priority/owner decision.

## EARS requirement output

After selecting a proposed solution, express meaningful system behavior using the five EARS patterns:

```text
The <system> shall <response>.
When <event>, the <system> shall <response>.
While <state>, the <system> shall <response>.
If <unwanted condition>, then the <system> shall <safe response>.
Where <feature is included>, the <system> shall <response>.
```

Combined state/event patterns are allowed. Keep statuses (`PROVISIONAL`, `APPROVAL_REQUIRED`, etc.) **outside** the sentence and add acceptance tests. See [EARS syntax guide](references/ears-syntax.md), based on [Alistair Mavin's EARS reference](https://alistairmavin.com/ears/). Writing `shall` does not make a proposed price or SLA approved.

## Evaluation

Run [the evaluation prompts](references/evaluation.md) against your chosen model and development harness. Inspect the real repo for evidence, then check first-pass recommendation quality, acceptance, correction time, question count, and safety violations. The presence of instructions does not prove agent compliance: validate actual behavior on project scenarios.

## Design principles

- No mandatory network calls, libraries, external services, or runtime scripts for the skill itself.
- Read only the main `SKILL.md` for ordinary gaps; use references only as needed.
- Do not add a giant requirements report for a small implementation detail.
- No hidden commitments or invented standards, numerical targets, price points, or approvals.
- Prefer verified/local conventions over global assumptions.
- Avoid feature-flag/configuration frameworks unless they save expected overall cost.
- Keep risky activation gated without blocking independent engineering work.

License: MIT. Version: 1.1.0.
