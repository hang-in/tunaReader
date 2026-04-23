#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/fixtures" && mkdir -p .
curl -sSL -o small_sample.pdf https://www.africau.edu/images/default/sample.pdf
echo "Downloaded small_sample.pdf"
