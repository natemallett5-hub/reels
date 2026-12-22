#!/usr/bin/env bash
# Build one or more reels: voice -> frames -> mix.
#   engine/build.sh reels/001-homepage-checklist [reels/002-... ...]
#   engine/build.sh all        (every folder in reels/)
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "${1:-}" = "all" ]; then set -- reels/*/; fi
for d in "$@"; do
  d="${d%/}"
  python3 engine/voice.py "$d"
  node engine/render.mjs "$d"
  python3 engine/mix.py "$d"
done
