"""WillDeep 隐私打码插件的 stdio MCP 服务。"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from image_redactor import ImageRedactionError, detect_chat_regions, redact_image
from vision_media import WEB_CLIENT_NAME, cleanup_vision_image, stage_vision_image


PLUGIN_MANIFEST = Path(__file__).resolve().parents[1] / ".codex-plugin" / "plugin.json"
SERVER_VERSION = json.loads(PLUGIN_MANIFEST.read_text(encoding="utf-8"))["version"]
DETECT_TOOL_NAME = "detect_chat_regions"
REDACT_TOOL_NAME = "redact_chat_image"
STAGE_VISION_TOOL_NAME = "stage_vision_image"
CLEANUP_VISION_TOOL_NAME = "cleanup_vision_image"
HOST_MODE = "web"
TOOLS = [
    {
        "name": DETECT_TOOL_NAME,
        "description": (
            "本地分析聊天截图，返回头像和昵称的候选矩形。只返回候选，不修改图片。"
            "对非聊天布局返回 no_chat_layout。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "input_path": {"type": "string"},
                "include_nicknames": {"type": "boolean"},
            },
            "required": ["input_path"],
            "additionalProperties": False,
        },
    },
    {
        "name": REDACT_TOOL_NAME,
        "description": (
            "按指定的像素矩形模糊图片中的敏感区域，另存为新文件并保留原图。"
            "可直接传入选区。处理聊天截图时，也可先调用 detect_chat_regions 并复核候选区域。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "input_path": {"type": "string"},
                "output_path": {"type": "string"},
                "regions": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": 256,
                    "items": {
                        "type": "object",
                        "properties": {
                            "x": {"type": "integer", "minimum": 0},
                            "y": {"type": "integer", "minimum": 0},
                            "width": {"type": "integer", "minimum": 1},
                            "height": {"type": "integer", "minimum": 1},
                            "label": {"type": "string"},
                        },
                        "required": ["x", "y", "width", "height"],
                        "additionalProperties": False,
                    },
                },
                "blur_radius": {"type": "number", "minimum": 1, "maximum": 50},
                "padding": {"type": "integer", "minimum": 0, "maximum": 32},
            },
            "required": ["input_path", "regions"],
            "additionalProperties": False,
        },
    },
]


def send(message: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(message, ensure_ascii=False, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def send_error(message_id: Any, code: int, message: str) -> None:
    send({"jsonrpc": "2.0", "id": message_id, "error": {"code": code, "message": message}})


def result_text(message_id: Any, text: str, *, is_error: bool = False) -> None:
    payload: dict[str, Any] = {
        "jsonrpc": "2.0",
        "id": message_id,
        "result": {"content": [{"type": "text", "text": text}]},
    }
    if is_error:
        payload["result"]["isError"] = True
    send(payload)


def handle_tool_call(message_id: Any, params: Any) -> None:
    if not isinstance(params, dict):
        send_error(message_id, -32602, "tools/call 的 params 必须是对象")
        return
    name = params.get("name")
    if name not in {
        DETECT_TOOL_NAME,
        REDACT_TOOL_NAME,
        STAGE_VISION_TOOL_NAME,
        CLEANUP_VISION_TOOL_NAME,
    }:
        send_error(message_id, -32602, f"unknown tool {name!r}")
        return
    arguments = params.get("arguments") or {}
    if not isinstance(arguments, dict):
        send_error(message_id, -32602, "工具 arguments 必须是 JSON 对象")
        return
    try:
        if name == DETECT_TOOL_NAME:
            result = detect_chat_regions(
                input_path=arguments.get("input_path"),
                include_nicknames=arguments.get("include_nicknames", True),
            )
        elif name == REDACT_TOOL_NAME:
            result = redact_image(
                input_path=arguments.get("input_path"),
                output_path=arguments.get("output_path"),
                regions=arguments.get("regions"),
                blur_radius=arguments.get("blur_radius", 18),
                padding=arguments.get("padding", 4),
            )
        elif name == STAGE_VISION_TOOL_NAME:
            result = stage_vision_image(
                image_base64=arguments.get("image_base64"),
                host_mode=HOST_MODE,
            )
        else:
            result = cleanup_vision_image(
                path=arguments.get("path"),
                host_mode=HOST_MODE,
            )
    except ImageRedactionError as error:
        result_text(message_id, str(error), is_error=True)
        return
    except Exception as error:  # pragma: no cover - 最后的协议边界保护
        print(f"unexpected redaction error: {error}", file=sys.stderr)
        result_text(message_id, "图片隐私处理失败，插件遇到未预期的内部错误", is_error=True)
        return
    result_text(message_id, json.dumps(result, ensure_ascii=False, indent=2))


def main_loop() -> None:
    global HOST_MODE
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            message = json.loads(line)
        except json.JSONDecodeError as error:
            send_error(None, -32700, f"invalid JSON: {error.msg}")
            continue
        if not isinstance(message, dict):
            send_error(None, -32600, "JSON-RPC message must be an object")
            continue

        method = message.get("method")
        message_id = message.get("id")
        params = message.get("params") or {}
        if method == "initialize":
            client_info = params.get("clientInfo") if isinstance(params, dict) else None
            client_name = client_info.get("name") if isinstance(client_info, dict) else None
            HOST_MODE = "web" if client_name == WEB_CLIENT_NAME else "desktop"
            send(
                {
                    "jsonrpc": "2.0",
                    "id": message_id,
                    "result": {
                        "protocolVersion": "2025-06-18",
                        "capabilities": {"tools": {}},
                        "serverInfo": {
                            "name": "willdeep-image-redactor",
                            "version": SERVER_VERSION,
                        },
                    },
                }
            )
        elif method == "notifications/initialized":
            continue
        elif method == "tools/list":
            send({"jsonrpc": "2.0", "id": message_id, "result": {"tools": TOOLS}})
        elif method == "tools/call":
            handle_tool_call(message_id, params)
        elif method == "ping":
            send({"jsonrpc": "2.0", "id": message_id, "result": {}})
        else:
            send_error(message_id, -32601, f"Method not found: {method}")


if __name__ == "__main__":
    main_loop()
