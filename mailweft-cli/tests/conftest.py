"""mailweft-cli 测试夹具：复用后端一次性临时数据目录，Client 走 ASGI TestClient 传输。"""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "backend"))
sys.path.insert(0, str(REPO_ROOT / "mailweft-cli"))

os.environ.setdefault("MAILWEFT_DATA_DIR", tempfile.mkdtemp(prefix="mailweft-cli-pytest-"))

# Tests must never modify the login keychain.
from app import security
security._USE_KEYCHAIN = False
from mailweft_cli import cli
cli._USE_KEYCHAIN = False
