# Living Tutorial Workflow — Agent Skill v1.4.1

Portable [Agent Skills](https://agentskills.io/specification) package converted from Living Tutorial Workflow v1.0.0. All 16 stages, creative libraries, JSON schemas, validation policies, tests, examples and all three supplied research documents are retained as Markdown and compact figure images. The skill entry point activates the workflow and loads references progressively; it is not a bundled renderer.

## Install

Extract the archive into the appropriate skill directory. Keep the folder name `living-tutorial-workflow` (matching frontmatter). For a repository-local install:

| Agent | Destination |
|---|---|
| Claude Code | `.claude/skills/living-tutorial-workflow/` |
| Codex | `.agents/skills/living-tutorial-workflow/` |
| OpenCode | `.opencode/skills/living-tutorial-workflow/` (also discovers `.agents/skills/`) |

From the product repository root, on Unix-like shells (adjust the archive path):

```sh
# Choose ONE destination for your harness.
mkdir -p .agents/skills
unzip /path/to/living-tutorial-workflow-skill-v1.4.1.zip -d .agents/skills
```

For Claude Code use `.claude/skills` instead; for OpenCode use `.opencode/skills` or the shared `.agents/skills`. Global locations: `~/.claude/skills/`, `~/.agents/skills/`, or `~/.config/opencode/skills/` respectively. Do not overwrite an existing version without reviewing changes. Restart/reload the agent if it does not discover the skill.

See the [Agent Skills specification](https://agentskills.io/specification) and [OpenCode skills docs](https://opencode.ai/docs/skills/). Platform-specific invocation syntax varies; the plain-language request below is portable.

## Optional dedicated sub-agent registration

The skill includes a tutorial-only sub-agent, `tutorial-creator`, with native definitions for Claude Code, Codex and OpenCode. After installing the skill, run the matching command from the project root (adjust paths for your installation):

```sh
python .claude/skills/living-tutorial-workflow/scripts/install_agent.py --host claude-code --project-root .
python .agents/skills/living-tutorial-workflow/scripts/install_agent.py --host codex --project-root .
python .opencode/skills/living-tutorial-workflow/scripts/install_agent.py --host opencode --project-root .
```

Choose only the command for your host; change the skill path if installed elsewhere. `--dry-run` previews registration. Existing differing definitions are not overwritten. See `references/SUBAGENT.md` for manual copy, global paths, parent handoff and limitations. Merely extracting the skill does not register a native agent. Reload the host as needed. No model or permission escalation is configured.

## Invoke

> Delegate to the tutorial-creator sub-agent using the living-tutorial-workflow skill to create a video about [feature or issue]. Investigate the repository and available tools autonomously. Do not publish. If the agent is unavailable, run the skill directly.

Use `START_PROMPT.md` for the fuller human launch prompt. Default `video` mode; `script` and `preview` are available. The agent discovers the feature, verifies claims, selects a unique story, writes audio and visual plans, validates the result and produces local media if authorized tools permit.

## Layout

- `SKILL.md`: standard metadata and executable agent instructions.
- `references/`: orchestrator, workflow, all stage contracts, principles, creative libraries, validation policies, research source map and searchable Markdown research library. Read progressively; use source-page ranges and the line index rather than loading full documents.
- `assets/`: schemas, templates, immutable project context and memory seeds, and synthetic example.
- `agents/`: canonical tutorial-only role and three native host definitions.
- `scripts/`: Python structural validator, regression tests, optional dependency declaration and safe sub-agent installer.

## Validate

From the skill folder (or use absolute paths):

```sh
python scripts/validate_run.py assets/examples/synthetic-run
python scripts/self_test.py
python scripts/test_agent_install.py
```

Python 3.9+ is needed for scripts. `jsonschema>=4.18,<5` enables optional full schema validation; if unavailable the built-in checks still execute and report the limitation. Dependency installation requires authorization. The scripts do not install anything or call external services.

## Boundaries

The installed skill stays read-only. Product-specific state and generated run artifacts live outside the skill, scoped to the current project; see `references/PROJECT_STATE.md`. No publishing, spending, production changes, or unauthorized external data transfer. Actual video output depends on available tools. The structural validator cannot verify truth, artistic quality, learning or audience response. The bundled fixture is fictional and no real product video is claimed. Creative weights and technique effectiveness are hypotheses. Research documents have been converted to Markdown and WebP figures; see `references/research/README.md` for conversion boundaries. The source claims have not been independently revalidated.

## v1.4 field-test upgrade

All 14 operator-supplied field rules are integrated into the stage contracts, not only stored as reference text. See `references/principles/field-tested-production.md`, `references/validation/field-review.md` and `references/FIELD_FEEDBACK_TRACE.md`. Resolve `assets/templates/production-profile.json` per run; defaults implement beginner-safe standalone onboarding and numbered bronze milestone medals, with reasoned exceptions. New run artifacts are `reference-environment.json`, `experience-plan.json` and (for media) `render-review.json`. Structural checks require the new contracts for ready runs. Old v1.3 runs remain readable but must reopen affected stages and regenerate/review before claiming v1.4 readiness; do not auto-pass new checks. Existing registered native agents are protected by the installer: review and manually replace their definitions if upgrading. 

The skill produces local reviewed outputs; human approval and publication remain separate per-video actions. A successful frame scan or validator does not establish artistic or instructional quality. No new real video was audited as part of this package update.

Additional test: `python scripts/test_field_contracts.py`.

## v1.4.1 soundtrack policy
FT15 adds approved demo music discovery/reuse, speech-first ducking, instrumental preference, smooth fades and loops, series consistency and explicit silence decisions. See `references/principles/soundtrack-and-mixing.md`. G18/P13 require a planned decision and actual mix review respectively. Old runs must update the plan and re-review media; no automatic pass. Run `python scripts/test_music_contracts.py`. No actual soundtrack is bundled and no real mix was audited in this release.
