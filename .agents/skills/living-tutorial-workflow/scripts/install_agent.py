#!/usr/bin/env python3
"""Register a bundled native tutorial creator, without replacing existing definitions."""
import argparse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HOSTS = {
    "claude-code": ("agents/claude-code/tutorial-creator.md", ".claude/agents/tutorial-creator.md"),
    "codex": ("agents/codex/tutorial-creator.toml", ".codex/agents/tutorial-creator.toml"),
    "opencode": ("agents/opencode/tutorial-creator.md", ".opencode/agents/tutorial-creator.md"),
}

def install(host, project_root, dry_run=False):
    root = Path(project_root).resolve(strict=True)
    if not root.is_dir():
        raise ValueError("Project root must be a directory")
    src, dest = HOSTS[host]
    content = (ROOT / src).read_bytes()
    target = root / dest
    # Reject symlinks or redirections outside the chosen project.
    for component in (target, *target.parents):
        if component == root:
            break
        if component.is_symlink():
            raise ValueError(f"Refusing symlinked destination: {component}")
    if root not in target.resolve().parents:
        raise ValueError("Destination escapes project root")
    if target.exists():
        if target.is_file() and target.read_bytes() == content:
            return f"Already installed: {target}"
        raise FileExistsError(f"Different existing definition: {target}; review and update manually")
    if dry_run:
        return f"Would install: {target}"
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("xb") as f:
        f.write(content)
    return f"Installed: {target}"

if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--host", choices=HOSTS, required=True)
    p.add_argument("--project-root", required=True, type=Path)
    p.add_argument("--dry-run", action="store_true")
    args = p.parse_args()
    try:
        print(install(args.host, args.project_root, args.dry_run))
    except (OSError, ValueError) as e:
        p.exit(1, f"Error: {e}\n")
