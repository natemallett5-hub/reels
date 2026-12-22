#!/usr/bin/env bash
# One-time setup on a new machine: Python + Node packages and the Kokoro voice model.
set -euo pipefail
cd "$(dirname "$0")/.."
pip install kokoro-onnx soundfile numpy
npm install
mkdir -p .models/kokoro
for f in kokoro-v1.0.onnx voices-v1.0.bin; do
  [ -f .models/kokoro/$f ] || curl -L -o .models/kokoro/$f "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/$f"
done
echo "Ready. Build a reel with: engine/build.sh reels/001-homepage-checklist"
