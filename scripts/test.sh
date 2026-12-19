#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export MAILWEFT_DATA_DIR
MAILWEFT_DATA_DIR="$(mktemp -d)"
trap 'rm -rf "$MAILWEFT_DATA_DIR"' EXIT
.venv/bin/python -m pytest -q backend/tests mailweft-cli/tests
(cd frontend && npm run build)
