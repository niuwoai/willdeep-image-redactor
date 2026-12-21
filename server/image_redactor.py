"""安全地识别并给图片中的指定矩形区域做模糊打码。"""

from __future__ import annotations

import math
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any


SUPPORTED_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
MAX_REGIONS = 256
DEFAULT_BLUR_RADIUS = 18.0
DEFAULT_PADDING = 4
DETECTION_FUZZ = "8%"


class ImageRedactionError(ValueError):
    """可直接返回给 MCP 调用方的业务错误。"""


def _absolute_path(value: Any, field_name: str) -> Path:
    if not isinstance(value, str) or not value.strip():
        raise ImageRedactionError(f"{field_name} 必须是非空绝对路径")
    path = Path(value).expanduser()
    if not path.is_absolute():
        raise ImageRedactionError(f"{field_name} 必须是绝对路径，收到 {value!r}")
    return path


def _as_int(value: Any, field_name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ImageRedactionError(f"{field_name} 必须是整数")
    return value


def _number_in_range(value: Any, field_name: str, minimum: float, maximum: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ImageRedactionError(f"{field_name} 必须是数字")
    number = float(value)
    if not math.isfinite(number) or not minimum <= number <= maximum:
        raise ImageRedactionError(
            f"{field_name} 必须在 {minimum:g} 到 {maximum:g} 之间，收到 {value!r}"
        )
    return number


def find_imagemagick() -> str:
    configured = os.environ.get("IMAGEMAGICK_BIN", "").strip()
    if configured:
        candidate = Path(configured).expanduser()
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
        raise ImageRedactionError(
            f"IMAGEMAGICK_BIN 指向的程序不可执行: {configured}"
        )

    command = shutil.which("magick")
    if command:
        return command
    raise ImageRedactionError(
        "找不到 ImageMagick 的 magick 命令，请先安装 ImageMagick 并确认它在 PATH 中"
    )


def _run_command(args: list[str], *, action: str) -> subprocess.CompletedProcess[str]:
    try:
        result = subprocess.run(
            args,
            check=False,
            capture_output=True,
            text=True,
            shell=False,
        )
    except OSError as error:
        raise ImageRedactionError(f"{action}失败，无法启动程序: {error}") from error
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "没有错误输出").strip()
        raise ImageRedactionError(f"{action}失败，ImageMagick 返回 {result.returncode}: {detail}")
    return result


def probe_dimensions(input_path: Path, imagemagick: str) -> tuple[int, int]:
    result = _run_command(
        [imagemagick, "identify", "-format", "%w %h\\n", str(input_path)],
        action=f"读取图片尺寸 {input_path}",
    )
    first_line = next((line for line in result.stdout.splitlines() if line.strip()), "")
    parts = first_line.split()
    if len(parts) != 2:
        raise ImageRedactionError(
            f"读取图片尺寸 {input_path} 失败，ImageMagick 返回了无法解析的尺寸"
        )
    try:
        width, height = int(parts[0]), int(parts[1])
    except ValueError as error:
        raise ImageRedactionError(
            f"读取图片尺寸 {input_path} 失败，尺寸不是整数"
        ) from error
    if width <= 0 or height <= 0:
        raise ImageRedactionError(f"图片尺寸无效: {width}x{height}")
    return width, height


def _prepare_input_path(input_value: Any) -> Path:
    input_path = _absolute_path(input_value, "input_path").resolve(strict=False)
    if not input_path.is_file():
        raise ImageRedactionError(f"找不到输入图片或输入路径不是文件: {input_path}")
    if input_path.suffix.lower() not in SUPPORTED_EXTENSIONS:
        supported = ", ".join(sorted(SUPPORTED_EXTENSIONS))
        raise ImageRedactionError(
            f"不支持的输入格式 {input_path.suffix or '<无扩展名>'}，支持 {supported}"
        )
    return input_path


def _prepare_paths(input_value: Any, output_value: Any) -> tuple[Path, Path]:
    input_path = _prepare_input_path(input_value)
    if output_value is None or output_value == "":
        output_path = _default_output_path(input_path)
    else:
        output_path = _absolute_path(output_value, "output_path").resolve(strict=False)
        if output_path.suffix.lower() not in SUPPORTED_EXTENSIONS:
            raise ImageRedactionError(
                f"output_path 必须使用图片扩展名，收到 {output_path.suffix or '<无扩展名>'}"
            )
    if output_path == input_path:
        raise ImageRedactionError("为保护原图，output_path 不能和 input_path 相同")
    if output_path.exists():
        raise ImageRedactionError(f"输出文件已存在，为避免覆盖请换一个 output_path: {output_path}")
    if not output_path.parent.is_dir():
        raise ImageRedactionError(f"输出目录不存在: {output_path.parent}")
    return input_path, output_path


def normalize_regions(
    regions: Any,
    *,
    image_width: int,
    image_height: int,
    padding: int,
) -> list[dict[str, int | str]]:
    if not isinstance(regions, list) or not regions:
        raise ImageRedactionError("regions 必须是至少包含一个矩形对象的数组")
    if len(regions) > MAX_REGIONS:
        raise ImageRedactionError(f"regions 最多支持 {MAX_REGIONS} 个区域")

    normalized: list[dict[str, int | str]] = []
    for index, region in enumerate(regions):
        if not isinstance(region, dict):
            raise ImageRedactionError(f"regions[{index}] 必须是对象")
        x = _as_int(region.get("x"), f"regions[{index}].x")
        y = _as_int(region.get("y"), f"regions[{index}].y")
        width = _as_int(region.get("width"), f"regions[{index}].width")
        height = _as_int(region.get("height"), f"regions[{index}].height")
        if x < 0 or y < 0 or width <= 0 or height <= 0:
            raise ImageRedactionError(
                f"regions[{index}] 的 x/y 必须非负，width/height 必须为正数"
            )
        if x + width > image_width or y + height > image_height:
            raise ImageRedactionError(
                f"regions[{index}] 超出图片边界 {image_width}x{image_height}"
            )

        left = max(0, x - padding)
        top = max(0, y - padding)
        right = min(image_width, x + width + padding)
        bottom = min(image_height, y + height + padding)
        item: dict[str, int | str] = {
            "x": left,
            "y": top,
            "width": right - left,
            "height": bottom - top,
        }
        label = region.get("label")
        if label is not None:
            if not isinstance(label, str):
                raise ImageRedactionError(f"regions[{index}].label 必须是字符串")
            item["label"] = label
        normalized.append(item)
    return normalized


def _parse_geometry(value: str) -> tuple[int, int, int, int] | None:
    match = re.fullmatch(r"(\d+)x(\d+)\+(\d+)\+(\d+)", value)
    if not match:
        return None
    return tuple(int(part) for part in match.groups())  # type: ignore[return-value]


def _connected_components(
    input_path: Path,
    imagemagick: str,
) -> list[tuple[int, int, int, int, int]]:
    result = _run_command(
        [
            imagemagick,
            str(input_path),
            "-alpha",
            "off",
            "-fuzz",
            DETECTION_FUZZ,
            "-fill",
            "black",
            "-opaque",
            "white",
            "-fill",
            "white",
            "+opaque",
            "black",
            "-define",
            "connected-components:verbose=true",
            "-connected-components",
            "8",
            "null:",
        ],
        action=f"分析图片中的非背景区域 {input_path}",
    )
    components: list[tuple[int, int, int, int, int]] = []
    for line in result.stdout.splitlines():
        fields = line.strip().split()
        if len(fields) < 4 or not fields[0].endswith(":"):
            continue
        geometry = _parse_geometry(fields[1])
        if geometry is None:
            continue
        try:
            area = int(fields[3])
        except ValueError:
            continue
        width, height, x, y = geometry
        if width <= 0 or height <= 0:
            continue
        components.append((x, y, width, height, area))
    return components


def _trimmed_crop_bounds(
    input_path: Path,
    imagemagick: str,
    geometry: str,
) -> tuple[int, int, int, int] | None:
    result = _run_command(
        [
            imagemagick,
            str(input_path),
            "-crop",
            geometry,
            "-alpha",
            "off",
            "-fuzz",
            DETECTION_FUZZ,
            "-fill",
            "black",
            "-opaque",
            "white",
            "-fill",
            "white",
            "+opaque",
            "black",
            "-trim",
            "-format",
            "%X %Y %w %h",
            "info:",
        ],
        action=f"分析昵称候选区域 {geometry}",
    )
    fields = result.stdout.strip().split()
    crop_geometry = _parse_geometry(geometry)
    if len(fields) != 4 or crop_geometry is None:
        return None
    try:
        absolute_x, absolute_y, width, height = (int(field) for field in fields)
    except ValueError:
        return None
    crop_x, crop_y = crop_geometry[2], crop_geometry[3]
    return width, height, absolute_x - crop_x, absolute_y - crop_y


def _avatar_candidates(
    components: list[tuple[int, int, int, int, int]],
    *,
    image_width: int,
    image_height: int,
) -> list[dict[str, Any]]:
    edge_band = max(80, round(image_width * 0.18))
    max_side = min(160, max(64, round(min(image_width, image_height) * 0.16)))
    candidates: list[dict[str, Any]] = []
    for x, y, width, height, area in components:
        ratio = width / height
        rectangular_area = width * height
        on_edge = x <= edge_band or x + width >= image_width - edge_band
        if not on_edge:
            continue
        if not 40 <= width <= max_side or not 40 <= height <= max_side:
            continue
        if not 0.65 <= ratio <= 1.45 or area < rectangular_area * 0.25:
            continue
        side = "左侧" if x < image_width / 2 else "右侧"
        confidence = min(0.98, 0.78 + min(area / rectangular_area, 1) * 0.18)
        candidates.append(
            {
                "kind": "avatar",
                "label": f"{side}头像候选",
                "x": x,
                "y": y,
                "width": width,
                "height": height,
                "confidence": round(confidence, 2),
                "evidence": "边缘方形非背景区域",
            }
        )
    candidates.sort(key=lambda item: (int(item["y"]), int(item["x"])))
    return candidates


def _nickname_candidates(
    input_path: Path,
    imagemagick: str,
    avatars: list[dict[str, Any]],
    *,
    image_width: int,
    image_height: int,
) -> list[dict[str, Any]]:
    candidates: list[dict[str, Any]] = []
    for avatar in avatars:
        if avatar["x"] >= image_width / 2:
            continue
        crop_x = int(avatar["x"]) + int(avatar["width"]) + max(12, round(image_width * 0.012))
        crop_y = int(avatar["y"])
        crop_width = min(220, image_width - crop_x)
        crop_height = min(42, image_height - crop_y)
        if crop_width <= 0 or crop_height <= 0:
            continue
        geometry = f"{crop_width}x{crop_height}+{crop_x}+{crop_y}"
        trimmed = _trimmed_crop_bounds(input_path, imagemagick, geometry)
        if trimmed is None:
            continue
        trim_width, trim_height, trim_x, trim_y = trimmed
        if trim_width < 10 or trim_height < 8 or trim_height > 36:
            continue
        if trim_width > crop_width * 0.95:
            continue
        candidates.append(
            {
                "kind": "nickname",
                "label": "昵称候选",
                "x": crop_x + trim_x,
                "y": crop_y + trim_y,
                "width": trim_width,
                "height": trim_height,
                "confidence": round(min(0.9, 0.62 + min(trim_width / 80, 1) * 0.2), 2),
                "evidence": "左侧头像右侧的短文本区域",
            }
        )
    candidates.sort(key=lambda item: (int(item["y"]), int(item["x"])))
    return candidates


def detect_chat_regions(
    *,
    input_path: Any,
    include_nicknames: Any = True,
) -> dict[str, Any]:
    source = _prepare_input_path(input_path)
    if not isinstance(include_nicknames, bool):
        raise ImageRedactionError("include_nicknames 必须是布尔值")
    imagemagick = find_imagemagick()
    width, height = probe_dimensions(source, imagemagick)
    components = _connected_components(source, imagemagick)
    avatars = _avatar_candidates(components, image_width=width, image_height=height)
    nicknames = (
        _nickname_candidates(
            source,
            imagemagick,
            avatars,
            image_width=width,
            image_height=height,
        )
        if include_nicknames
        else []
    )
    regions = avatars + nicknames
    for index, region in enumerate(regions, start=1):
        region["id"] = f"region-{index}"
    if not avatars:
        status = "no_chat_layout"
        message = "未找到靠近图片边缘的方形头像。可直接向 redact_chat_image 传入要打码的矩形区域。"
    elif not nicknames and include_nicknames:
        status = "avatars_only"
        message = "找到了头像，但没有找到可信的昵称文本候选，请人工补选昵称。"
    else:
        status = "ok"
        message = "已生成头像和昵称候选，请先复核后再打码。"
    return {
        "status": status,
        "message": message,
        "input_path": str(source),
        "width": width,
        "height": height,
        "avatar_count": len(avatars),
        "nickname_count": len(nicknames),
        "candidate_regions": regions,
    }


def build_magick_args(
    imagemagick: str,
    input_path: Path,
    output_path: Path,
    regions: list[dict[str, int | str]],
    blur_radius: float,
) -> list[str]:
    args = [imagemagick, str(input_path)]
    radius = f"{blur_radius:g}"
    for region in regions:
        geometry = (
            f"{region['width']}x{region['height']}+{region['x']}+{region['y']}"
        )
        args.extend(["-region", geometry, "-blur", f"0x{radius}", "+region"])
    args.append(str(output_path))
    return args


def _default_output_path(input_path: Path) -> Path:
    stem = input_path.stem
    suffix = input_path.suffix.lower()
    candidate = input_path.with_name(f"{stem}-redacted{suffix}")
    counter = 2
    while candidate.exists():
        candidate = input_path.with_name(f"{stem}-redacted-{counter}{suffix}")
        counter += 1
    return candidate


def redact_image(
    *,
    input_path: Any,
    regions: Any,
    output_path: Any = None,
    blur_radius: Any = DEFAULT_BLUR_RADIUS,
    padding: Any = DEFAULT_PADDING,
) -> dict[str, Any]:
    source, destination = _prepare_paths(input_path, output_path)
    radius = _number_in_range(blur_radius, "blur_radius", 1, 50)
    pad = _as_int(padding, "padding")
    if pad < 0 or pad > 32:
        raise ImageRedactionError("padding 必须在 0 到 32 之间")

    imagemagick = find_imagemagick()
    width, height = probe_dimensions(source, imagemagick)
    normalized = normalize_regions(
        regions,
        image_width=width,
        image_height=height,
        padding=pad,
    )
    command = build_magick_args(imagemagick, source, destination, normalized, radius)

    file_descriptor, temporary_name = tempfile.mkstemp(
        prefix=".willdeep-image-redactor-",
        suffix=destination.suffix,
        dir=destination.parent,
    )
    os.close(file_descriptor)
    temporary_path = Path(temporary_name)
    try:
        _run_command(command[:-1] + [str(temporary_path)], action=f"处理图片 {source}")
        os.replace(temporary_path, destination)
    except Exception:
        temporary_path.unlink(missing_ok=True)
        raise

    return {
        "output_path": str(destination),
        "width": width,
        "height": height,
        "region_count": len(normalized),
        "blur_radius": radius,
        "padding": pad,
    }
