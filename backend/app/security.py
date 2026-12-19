"""macOS 钥匙串。每份数据目录单独分配标识，旧文件经回读校验后迁移。"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import uuid

from app.config import get_secrets_path

_LOCK = threading.RLock()
_SERVICE = "io.github.zxr19980213.mailweft"
_USE_KEYCHAIN = sys.platform == "darwin"


class VaultError(RuntimeError):
    pass


def _backend():
    from keyring.backends.macOS import Keyring

    return Keyring()


def _parse(raw: str) -> dict[str, str]:
    value = json.loads(raw)
    if not isinstance(value, dict) or not all(isinstance(k, str) and isinstance(v, str)
                                              for k, v in value.items()):
        raise VaultError("凭据格式异常，已停止写入。")
    return value


def _atomic_write(path, value: str):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", delete=False) as f:
        try:
            f.write(value)
            f.flush()
            os.fsync(f.fileno())
            os.replace(f.name, path)
        finally:
            if os.path.exists(f.name):
                os.unlink(f.name)


def _access(key: str | None = None, value: str | None = None) -> dict[str, str]:
    with _LOCK:
        try:
            path = get_secrets_path()
            marker = path.with_name("keychain.id")
            legacy = _parse(path.read_text()) if path.exists() else None
            data = legacy if legacy is not None else {}
            if _USE_KEYCHAIN:
                ident = marker.read_text().strip() if marker.exists() else ""
                if ident:
                    raw = _backend().get_password(_SERVICE, ident)
                    if raw is None:
                        raise VaultError("未找到此数据目录对应的钥匙串条目，请检查登录钥匙串。")
                    data = _parse(raw)
                    if legacy is not None and legacy != data:
                        raise VaultError("旧文件与钥匙串内容冲突，已保留两份凭据。")
                elif legacy is not None or value:
                    ident = uuid.uuid4().hex
                    _store(ident, data)
                    _atomic_write(marker, ident)
                if legacy is not None:
                    path.unlink()
            if key is not None and data.get(key) != (value or None):
                if value:
                    data[key] = value
                else:
                    data.pop(key, None)
                if _USE_KEYCHAIN:
                    _store(ident, data)
                else:
                    _atomic_write(path, json.dumps(data, ensure_ascii=False))
            return data
        except VaultError:
            raise
        except Exception as exc:
            raise VaultError("无法读写本机凭据，请检查钥匙串授权或文件权限。") from exc


def _store(ident: str, data: dict[str, str]) -> None:
    vault = _backend()
    encoded = json.dumps(data, ensure_ascii=False, sort_keys=True)
    vault.set_password(_SERVICE, ident, encoded)
    if vault.get_password(_SERVICE, ident) != encoded:
        raise VaultError("钥匙串回读校验失败，已停止迁移。")


def get_secret(key: str) -> str | None:
    return _access().get(key)


def set_secret(key: str, value: str | None) -> None:
    _access(key, value)


def has_secret(key: str) -> bool:
    return bool(get_secret(key))


def secret_keys() -> list[str]:
    return list(_access())


def vault_status() -> str:
    return "macOS 钥匙串" if _USE_KEYCHAIN else "本地权限文件"
