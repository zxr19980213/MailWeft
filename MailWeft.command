#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if [[ ! -x .venv/bin/python || ! -s frontend/dist/index.html ]]; then
  ./setup.sh
fi
umask 077
export NO_PROXY="127.0.0.1,localhost,${NO_PROXY:-}"
exec .venv/bin/python run.py "$@"
