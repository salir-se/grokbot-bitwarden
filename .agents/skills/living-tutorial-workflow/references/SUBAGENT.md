# Dedicated tutorial-creator sub-agent

The shared skill defines the method; the dedicated sub-agent owns execution in a separate context. Native definitions are bundled under `agents/` but Agent Skills has no portable automatic registration mechanism for arbitrary child agents. Install the native definition separately with the installer or copy it manually. No model is pinned; the host selects the model and permissions. Claude Code preloads the skill; Codex and OpenCode are instructed to load it at startup. The canonical role is `agents/tutorial-creator.md`; the three native wrappers contain the same role text.

## Parent routing

When the user requests tutorial creation, revision or production, prefer the registered `tutorial-creator` if the host supports delegation and it is authorized. Do not spawn for ordinary coding, questions about the skill itself, or unrelated tasks. If the sub-agent is absent or delegation is disabled, execute the skill directly and report the fallback. Do not register agents or change host configuration without the user's request. If already running as tutorial-creator, never delegate to yourself. Do not spawn multiple agents to write the same run.

Pass a complete handoff, not just a feature name:

```yaml
role: tutorial-creator
feature: <feature, issue, PR or user workflow>
project_root: <resolved absolute project path>
skill_root: <resolved absolute installed skill path>
mode: video # script | preview | video
run_dir: <explicit new or existing run path, if assigned>
constraints: <user language, audience, channel, duration and other overrides>
authorized_tools_and_actions: <known permissions and limitations; no expansion>
resume: <existing manifest path, if requested>
```

Omit unknown optional values rather than inventing them. If a parent cannot determine a path, ask the child to resolve it. The child owns the complete workflow and produces existing run artifacts; the parent must not independently rewrite those artifacts during execution. Wait for the child result using the host's actual delegation facilities, inspect manifest and relevant artifacts, and report only verified readiness. For a blocking question, obtain user input only if needed and resume the same child/run if supported.

## Registration

From the product repository root, after extracting the skill, run `python <SKILL_ROOT>/scripts/install_agent.py --host claude-code --project-root .` (or `--host codex` or `--host opencode`). Optional `--dry-run` prints the planned operation. The installer copies only the selected definition; it refuses to replace a different existing file. Update an older definition manually after comparing it. Restart/reload the host if needed.

| Host | Bundled definition | Native project destination |
|---|---|---|
| Claude Code | `agents/claude-code/tutorial-creator.md` | `.claude/agents/tutorial-creator.md` |
| Codex | `agents/codex/tutorial-creator.toml` | `.codex/agents/tutorial-creator.toml` |
| OpenCode | `agents/opencode/tutorial-creator.md` | `.opencode/agents/tutorial-creator.md` |

For user-level registration copy to `~/.claude/agents/`, `~/.codex/agents/`, or `~/.config/opencode/agents/` respectively. Install the shared skill in its matching discovery location first. For Codex, custom-agent execution requires the host's multi-agent functionality; for OpenCode, the parent must be allowed to launch the named subagent. Do not automatically change configuration to enable delegation. The definitions intentionally use minimal host metadata and inherit configured tool/model access. They do not enforce filesystem isolation; apply host sandbox or permission rules separately if hard isolation is needed.

## References for native formats

- Claude Code: https://code.claude.com/docs/en/sub-agents and https://academy.claude.com/courses/introduction-to-subagents/creating-a-subagent
- Codex: https://learn.chatgpt.com/docs/agent-configuration/subagents
- OpenCode: https://opencode.ai/docs/agents/ and https://opencode.ai/docs/tools/

The native definitions are static configuration adapters, not tested live sessions. The portable direct mode remains available even without a native sub-agent.
