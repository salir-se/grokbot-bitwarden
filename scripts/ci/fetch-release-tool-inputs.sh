#!/usr/bin/env bash
set -euo pipefail

if [[ ! "${SOURCE_SHA:-}" =~ ^[0-9a-f]{40}$ ]]; then
  echo "release-tool-inputs: ERROR" >&2
  exit 1
fi

tool_dir="$RUNNER_TEMP/gbb-release-tools"
mkdir -- "$tool_dir"
for name in package.json bun.lock; do
  curl --fail --location --retry 3 --max-time 60 --max-filesize 1048576 \
    --output "$tool_dir/$name" \
    "https://raw.githubusercontent.com/$GITHUB_REPOSITORY/$SOURCE_SHA/tools/release-please/$name"
done
python3 "$(dirname -- "$0")/verify-release-tool-inputs.py" "$tool_dir"
