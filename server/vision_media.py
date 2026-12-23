"""管理供 WillDeep 宿主视觉模型临时读取的图片缓存。

仅在用户主动触发或启用宿主 AI 识别时写入缩放后的临时 JPEG，识别完成后立即删除。
"""

from __future__ import annotations

import base64
import binascii
import os
import tempfile
import time
import uuid
from pathlib import Path
from typing import Any

from image_redactor import ImageRedactionError


PLUGIN_ID = "willdeep-image-redactor"
WEB_CLIENT_NAME = "willdeep"
FILE_PREFIX = "redactor-vl-"
FILE_SUFFIX = ".jpg"
MAX_IMAGE_BYTES = 900 * 1024
STALE_AGE_SECONDS = 600
JPEG_SIGNATURE = b"\xff\xd8\xff"
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def resolve_media_dir(*, host_mode: str = "web") -> Path:
    """按宿主类型解析 WillDeep 允许的插件媒体目录。"""
    override = os.environ.get("REDACTOR_MEDIA_DIR", "").strip()
    if override:
        return Path(override).expanduser().resolve()

    if host_mode == "desktop":
        return (
            Path.home()
            / "Library"
            / "Application Support"
            / "WillDeep"
            / "plugin-data"
            / PLUGIN_ID
            / "generated-images"
        )

    willdeep_home = os.environ.get("WILLDEEP_HOME", "").strip()
    base = Path(willdeep_home).expanduser() if willdeep_home else Path.home() / ".willdeep"
    return base / "plugin-media" / PLUGIN_ID


def _purge_stale_files(media_dir: Path, *, now: float | None = None) -> None:
    cutoff = (time.time() if now is None else now) - STALE_AGE_SECONDS
    try:
        entries = list(media_dir.iterdir())
    except OSError:
        return
    for entry in entries:
        if not entry.name.startswith(FILE_PREFIX) or entry.is_symlink() or not entry.is_file():
            continue
        try:
            if entry.stat().st_mtime < cutoff:
                entry.unlink(missing_ok=True)
        except OSError:
            continue


def _decode_image_payload(image_base64: Any) -> tuple[bytes, str]:
    if not isinstance(image_base64, str) or not image_base64.strip():
        raise ImageRedactionError("image_base64 必须是非空字符串")
    payload = image_base64.strip()
    if payload.startswith("data:"):
        comma = payload.find(",")
        if comma == -1:
            raise ImageRedactionError("无效的 data URL 格式")
        payload = payload[comma + 1 :]
    if len(payload) > (MAX_IMAGE_BYTES * 4) // 3 + 16:
        raise ImageRedactionError("待识别图片体积过大，请缩小后重试")
    try:
        raw = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as error:
        raise ImageRedactionError("图片 base64 解码失败") from error
    if not raw or len(raw) > MAX_IMAGE_BYTES:
        raise ImageRedactionError("待识别图片体积超出限制")
    if raw.startswith(JPEG_SIGNATURE):
        return raw, ".jpg"
    if raw.startswith(PNG_SIGNATURE):
        return raw, ".png"
    raise ImageRedactionError("仅支持 JPEG 或 PNG 格式的临时视觉识别图片")


def stage_vision_image(*, image_base64: Any, host_mode: str = "web") -> dict[str, Any]:
    """将待识别图片原子写入插件媒体目录并返回绝对路径。"""
    raw, suffix = _decode_image_payload(image_base64)
    media_dir = resolve_media_dir(host_mode=host_mode)
    media_dir.mkdir(parents=True, exist_ok=True)
    _purge_stale_files(media_dir)

    filename = f"{FILE_PREFIX}{uuid.uuid4().hex}{suffix}"
    target = media_dir.resolve() / filename
    fd, temp_name = tempfile.mkstemp(prefix=f".{FILE_PREFIX}", dir=str(media_dir))
    temp_path = Path(temp_name)
    try:
        os.chmod(temp_path, 0o600)
        with os.fdopen(fd, "wb") as handle:
            handle.write(raw)
        os.replace(temp_path, target)
    except Exception:
        temp_path.unlink(missing_ok=True)
        raise

    return {"path": str(target), "bytes": len(raw)}


def cleanup_vision_image(*, path: Any, host_mode: str = "web") -> dict[str, Any]:
    """仅删除位于插件媒体目录内的临时视觉识别图片。"""
    if not isinstance(path, str) or not path.strip():
        return {"deleted": False}
    candidate = Path(path.strip())
    if not candidate.is_absolute() or not candidate.name.startswith(FILE_PREFIX):
        raise ImageRedactionError("仅允许清理本插件创建的临时识别图片")
    media_dir = resolve_media_dir(host_mode=host_mode)
    if not media_dir.exists():
        return {"deleted": False}
    if candidate.is_symlink():
        raise ImageRedactionError("拒绝清理符号链接路径")
    resolved_dir = media_dir.resolve()
    try:
        resolved_parent = candidate.parent.resolve()
    except OSError as error:
        raise ImageRedactionError("临时识别图片路径超出插件媒体目录") from error
    if resolved_parent != resolved_dir:
        raise ImageRedactionError("临时识别图片路径超出插件媒体目录")
    if not candidate.exists():
        return {"deleted": False}
    resolved_file = candidate.resolve()
    if resolved_file.parent != resolved_dir or not resolved_file.is_file():
        raise ImageRedactionError("临时识别图片路径超出插件媒体目录")
    resolved_file.unlink(missing_ok=True)
    return {"deleted": True}
