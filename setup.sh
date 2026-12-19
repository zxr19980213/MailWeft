#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
for tool in uv node npm; do
  command -v "$tool" >/dev/null || { echo "找不到 $tool，请安装 uv 和 Node.js 22.13+ 后重试。"; exit 1; }
done
if [[ ! -x .venv/bin/python ]]; then
  uv venv --python 3.12 .venv
fi
uv pip install --python .venv/bin/python -r backend/requirements.lock
(
  cd frontend
  npm ci --no-audit --no-fund --ignore-scripts
  npm run build
)
if [[ "$(uname -s)" == Darwin ]] && xcode-select -p >/dev/null 2>&1; then
  cc -framework AppKit -framework Foundation -O2 -o backend/app/assets/mailweft-stub scripts/mailweft_stub.m
fi
echo "MailWeft 已就绪，执行 ./MailWeft.command 启动。"
