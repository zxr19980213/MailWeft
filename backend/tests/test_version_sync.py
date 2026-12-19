"""MailWeft 版本号在后端、前端和命令行之间保持一致。"""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _version_of(rel: str, pattern: str) -> str:
    text = (ROOT / rel).read_text(encoding="utf-8")
    m = re.search(pattern, text, re.M)
    assert m, f"{rel} 里找不到版本行（pattern={pattern}）"
    return m.group(1)


def test_四处版本一致():
    app_v = _version_of("pyproject.toml", r'^version = "([0-9][0-9.]*)"')
    assert _version_of("mailweft-cli/pyproject.toml", r'^version = "([0-9][0-9.]*)"') == app_v
    assert _version_of("mailweft-cli/mailweft_cli/__init__.py",
                       r'^__version__ = "([0-9][0-9.]*)"') == app_v
    assert json.loads((ROOT / "frontend/package.json").read_text())["version"] == app_v
