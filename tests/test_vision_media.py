"""测试临时视觉识别图片的暂存、校验与清理逻辑。"""

import base64
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))

from image_redactor import ImageRedactionError  # noqa: E402
from vision_media import cleanup_vision_image, stage_vision_image  # noqa: E402


SAMPLE_JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"


class VisionMediaTests(unittest.TestCase):
    def test_stage_and_cleanup_temp_jpeg(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            old_env = os.environ.get("REDACTOR_MEDIA_DIR")
            os.environ["REDACTOR_MEDIA_DIR"] = tmp
            try:
                encoded = "data:image/jpeg;base64," + base64.b64encode(SAMPLE_JPEG).decode("ascii")
                staged = stage_vision_image(image_base64=encoded, host_mode="web")
                staged_path = Path(staged["path"])
                self.assertTrue(staged_path.is_file())
                self.assertEqual(staged_path.parent, Path(tmp).resolve())
                self.assertEqual(staged_path.read_bytes(), SAMPLE_JPEG)

                cleaned = cleanup_vision_image(path=str(staged_path), host_mode="web")
                self.assertEqual(cleaned, {"deleted": True})
                self.assertFalse(staged_path.exists())
                self.assertEqual(cleanup_vision_image(path=str(staged_path), host_mode="web"), {"deleted": False})
            finally:
                if old_env is None:
                    os.environ.pop("REDACTOR_MEDIA_DIR", None)
                else:
                    os.environ["REDACTOR_MEDIA_DIR"] = old_env

    def test_rejects_invalid_payload_and_outside_cleanup(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            old_env = os.environ.get("REDACTOR_MEDIA_DIR")
            os.environ["REDACTOR_MEDIA_DIR"] = tmp
            try:
                with self.assertRaises(ImageRedactionError):
                    stage_vision_image(image_base64=base64.b64encode(b"plain-text").decode("ascii"))
                outside = Path(tmp).parent / "redactor-vl-outside.jpg"
                with self.assertRaises(ImageRedactionError):
                    cleanup_vision_image(path=str(outside))
                other = Path(tmp) / "other.jpg"
                other.write_bytes(SAMPLE_JPEG)
                with self.assertRaises(ImageRedactionError):
                    cleanup_vision_image(path=str(other))
                self.assertTrue(other.exists())
            finally:
                if old_env is None:
                    os.environ.pop("REDACTOR_MEDIA_DIR", None)
                else:
                    os.environ["REDACTOR_MEDIA_DIR"] = old_env

    def test_mcp_server_stages_and_cleans_without_changing_public_tool_list(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["REDACTOR_MEDIA_DIR"] = tmp
            encoded = base64.b64encode(SAMPLE_JPEG).decode("ascii")
            requests = [
                {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"clientInfo": {"name": "willdeep"}}},
                {"jsonrpc": "2.0", "method": "notifications/initialized"},
                {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "stage_vision_image", "arguments": {"image_base64": encoded}}},
            ]
            res1 = subprocess.run(
                [sys.executable, "-B", str(ROOT / "server/server.py")],
                input="".join(json.dumps(r) + "\n" for r in requests),
                text=True, capture_output=True, check=True, timeout=10, env=env,
            )
            _, staged_resp = [json.loads(line) for line in res1.stdout.splitlines()]
            staged = json.loads(staged_resp["result"]["content"][0]["text"])
            staged_path = Path(staged["path"])
            self.assertTrue(staged_path.is_file())

            cleanup_reqs = [
                {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"clientInfo": {"name": "willdeep"}}},
                {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "cleanup_vision_image", "arguments": {"path": str(staged_path)}}},
            ]
            res2 = subprocess.run(
                [sys.executable, "-B", str(ROOT / "server/server.py")],
                input="".join(json.dumps(r) + "\n" for r in cleanup_reqs),
                text=True, capture_output=True, check=True, timeout=10, env=env,
            )
            _, clean_resp = [json.loads(line) for line in res2.stdout.splitlines()]
            cleaned = json.loads(clean_resp["result"]["content"][0]["text"])
            self.assertEqual(cleaned, {"deleted": True})
            self.assertFalse(staged_path.exists())
