from __future__ import annotations

import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from server.image_redactor import (
    ImageRedactionError,
    build_magick_args,
    detect_chat_regions,
    normalize_regions,
    redact_image,
)


class ImageRedactorTests(unittest.TestCase):
    def test_normalize_regions_adds_padding(self) -> None:
        regions = normalize_regions(
            [{"x": 10, "y": 20, "width": 30, "height": 40, "label": "头像"}],
            image_width=100,
            image_height=100,
            padding=4,
        )
        self.assertEqual(regions, [{"x": 6, "y": 16, "width": 38, "height": 48, "label": "头像"}])

    def test_normalize_regions_clamps_padding_to_image_bounds(self) -> None:
        regions = normalize_regions(
            [{"x": 0, "y": 0, "width": 10, "height": 12}],
            image_width=20,
            image_height=20,
            padding=4,
        )
        self.assertEqual(regions, [{"x": 0, "y": 0, "width": 14, "height": 16}])

    def test_normalize_regions_rejects_out_of_bounds_input(self) -> None:
        with self.assertRaisesRegex(ImageRedactionError, "超出图片边界"):
            normalize_regions(
                [{"x": 90, "y": 10, "width": 20, "height": 10}],
                image_width=100,
                image_height=100,
                padding=4,
            )

    def test_build_magick_args_uses_region_blur_without_shell(self) -> None:
        args = build_magick_args(
            "magick",
            Path("/tmp/input.png"),
            Path("/tmp/output.png"),
            [{"x": 1, "y": 2, "width": 30, "height": 40}],
            18,
        )
        self.assertEqual(
            args,
            [
                "magick",
                "/tmp/input.png",
                "-region",
                "30x40+1+2",
                "-blur",
                "0x18",
                "+region",
                "/tmp/output.png",
            ],
        )

    def test_detect_chat_regions_returns_avatar_and_nickname_candidates(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "chat.png"
            source.write_bytes(b"fixture")
            components = [
                (34, 258, 72, 73, 4800),
                (858, 30, 72, 73, 5000),
                (433, 144, 408, 74, 29000),
            ]
            with patch("server.image_redactor.find_imagemagick", return_value="magick"), patch(
                "server.image_redactor.probe_dimensions", return_value=(955, 1260)
            ), patch("server.image_redactor._connected_components", return_value=components), patch(
                "server.image_redactor._trimmed_crop_bounds", return_value=(46, 23, 11, 6)
            ):
                result = detect_chat_regions(input_path=str(source))

            self.assertEqual(result["status"], "ok")
            self.assertEqual(result["avatar_count"], 2)
            self.assertEqual(result["nickname_count"], 1)
            self.assertEqual(len(result["candidate_regions"]), 3)
            self.assertEqual(result["candidate_regions"][2]["kind"], "nickname")
            self.assertEqual(result["candidate_regions"][2]["x"], 129)
            self.assertEqual(result["candidate_regions"][2]["y"], 264)

    def test_detect_chat_regions_rejects_non_chat_layout(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "panel.png"
            source.write_bytes(b"fixture")
            with patch("server.image_redactor.find_imagemagick", return_value="magick"), patch(
                "server.image_redactor.probe_dimensions", return_value=(2000, 475)
            ), patch(
                "server.image_redactor._connected_components",
                return_value=[(0, 0, 604, 74, 43957)],
            ):
                result = detect_chat_regions(input_path=str(source))

            self.assertEqual(result["status"], "no_chat_layout")
            self.assertEqual(result["candidate_regions"], [])

    def test_redact_image_keeps_source_and_atomically_writes_destination(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "chat.png"
            source.write_bytes(b"source")

            def fake_run(args: list[str], **_: object) -> subprocess.CompletedProcess[str]:
                if args[1] == "identify":
                    return subprocess.CompletedProcess(args, 0, "100 80\n", "")
                Path(args[-1]).write_bytes(b"redacted")
                return subprocess.CompletedProcess(args, 0, "", "")

            with patch("server.image_redactor.find_imagemagick", return_value="magick"), patch(
                "server.image_redactor.subprocess.run", side_effect=fake_run
            ):
                result = redact_image(
                    input_path=str(source),
                    regions=[{"x": 10, "y": 10, "width": 20, "height": 20}],
                )

            destination = Path(result["output_path"])
            self.assertEqual(source.read_bytes(), b"source")
            self.assertEqual(destination.read_bytes(), b"redacted")
            self.assertEqual(result["region_count"], 1)

    def test_redact_image_rejects_overwriting_source(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "chat.png"
            source.write_bytes(b"source")
            with self.assertRaisesRegex(ImageRedactionError, "不能和 input_path 相同"):
                redact_image(
                    input_path=str(source),
                    output_path=str(source),
                    regions=[{"x": 0, "y": 0, "width": 1, "height": 1}],
                )


if __name__ == "__main__":
    unittest.main()
