#!/usr/bin/env python3
"""Dependency-free, non-destructive installer for the PSRE Agent Skill.

Usage: python scripts/install.py --tool codex --scope project --repo /repo --add-trigger
Run --dry-run first if you want to inspect paths. Existing skill directories are
never overwritten unless --force is supplied; --force makes a backup.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
from pathlib import Path
import shutil
import sys

SKILL_NAME = "proactive-requirements-resolution"
PROJECT_DEST = {
    "codex": Path(".agents/skills"),
    "claude": Path(".claude/skills"),
    "copilot": Path(".github/skills"),
}
USER_DEST = {
    "codex": Path(".agents/skills"),
    "claude": Path(".claude/skills"),
    "copilot": Path(".copilot/skills"),
}
TRIGGER_PATH = {
    "codex": Path("AGENTS.md"),
    "claude": Path("CLAUDE.md"),
    "copilot": Path(".github/copilot-instructions.md"),
}
START = "<!-- PSRE-SKILL-TRIGGER:START -->"
END = "<!-- PSRE-SKILL-TRIGGER:END -->"
TRIGGER = (
    f"{START}\n"
    "When planning, implementing, reviewing, or triaging software work, if any "
    "requirement, acceptance criterion, value, UX behavior, NFR, rule, or dependency "
    "is missing, vague, conflicting, incomplete, or unvalidated, automatically load "
    f"and apply the `{SKILL_NAME}` skill before escalating. Search existing proven "
    "solutions, recommend a low-risk adjustable baseline, write proposed behavior "
    "as testable EARS SHALL requirements with decision status outside the sentence, define verification and "
    "ordered work, and ask only for consequential decisions. Preserve explicit "
    "requirements, security/legal obligations, and production approval gates.\n"
    f"{END}\n"
)


def run() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tool", choices=sorted(PROJECT_DEST), required=True)
    parser.add_argument("--scope", choices=("project", "user"), default="project")
    parser.add_argument("--repo", default=".", help="project root directory (project scope)")
    parser.add_argument("--add-trigger", action="store_true", help="append a short always-on trigger in the project's instruction file")
    parser.add_argument("--dry-run", action="store_true", help="print planned changes without writing")
    parser.add_argument("--force", action="store_true", help="backup and replace existing installed copy")
    args = parser.parse_args()

    if args.add_trigger and args.scope != "project":
        parser.error("--add-trigger is project-only; user-wide skills activate by description")

    source = Path(__file__).resolve().parent.parent
    if not (source / "SKILL.md").is_file():
        parser.error("source SKILL.md not found next to scripts/; unzip the complete skill directory")
    base = Path(args.repo).expanduser().resolve() if args.scope == "project" else Path.home()
    if args.scope == "project" and not base.is_dir():
        parser.error(f"project path does not exist: {base}")
    dest_root = (PROJECT_DEST if args.scope == "project" else USER_DEST)[args.tool]
    target = base / dest_root / SKILL_NAME

    print(f"Source: {source}\nTarget: {target}")
    if target.resolve() == source.resolve():
        print("Already at requested install path; nothing to copy.")
    elif target.exists() and not args.force:
        print("Existing skill installation found. Use --force to backup and replace it.", file=sys.stderr)
        return 2
    else:
        if target.exists():
            stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
            backup = target.parent.parent / ".skill-backups" / f"{SKILL_NAME}-{stamp}"
            if backup.exists():
                print(f"Backup already exists: {backup}", file=sys.stderr)
                return 2
            print(f"Backup: {backup}")
            if not args.dry_run:
                backup.parent.mkdir(parents=True, exist_ok=True)
                target.rename(backup)
        print("Copying skill directory" + (" (dry run)" if args.dry_run else ""))
        if not args.dry_run:
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copytree(source, target, ignore=shutil.ignore_patterns("__pycache__", "*.pyc", ".DS_Store"))

    if args.add_trigger:
        instruction = base / TRIGGER_PATH[args.tool]
        print(f"Project instruction trigger: {instruction}")
        current = instruction.read_text(encoding="utf-8") if instruction.exists() else ""
        if START in current or END in current:
            if current.count(START) != 1 or current.count(END) != 1:
                print("Malformed existing PSRE trigger markers; refusing to edit.", file=sys.stderr)
                return 2
            before, remaining = current.split(START, 1)
            _, after = remaining.split(END, 1)
            updated = before.rstrip() + "\n\n" + TRIGGER + after.lstrip("\n")
        else:
            updated = current.rstrip() + ("\n\n" if current.strip() else "") + TRIGGER
        if updated != current:
            if args.dry_run:
                print("Would write/refresh the marked trigger (dry run)")
            else:
                instruction.parent.mkdir(parents=True, exist_ok=True)
                instruction.write_text(updated, encoding="utf-8")
                print("Project trigger installed")
        else:
            print("Project trigger already current")

    print("Done. Restart/reload your agent if it does not immediately discover the new skill.")
    return 0


if __name__ == "__main__":
    raise SystemExit(run())
