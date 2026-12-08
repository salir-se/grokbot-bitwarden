"""Prepared-run ownership boundary shared by operational media recipes."""
import json
import os
from pathlib import Path


def run_dir():
    root = os.environ.get('GBB_TUTORIAL_RUN_DIR')
    repo = os.environ.get('GBB_TUTORIAL_REPO_ROOT')
    if not root or not repo:
        raise RuntimeError('VIDEO_RUN_ENV_REQUIRED')
    root, repo = Path(root).resolve(), Path(repo).resolve()
    receipt = json.loads((root / 'gbb-video-run.json').read_text())
    if receipt['run_directory'] != str(root) or receipt['repository'] != str(repo):
        raise RuntimeError('VIDEO_RUN_OWNERSHIP_MISMATCH')
    if not root.is_relative_to(repo / '.output/tutorials'):
        raise RuntimeError('UNSAFE_VIDEO_RUN')
    return root


def repo_dir():
    run_dir()
    return Path(os.environ['GBB_TUTORIAL_REPO_ROOT']).resolve()
