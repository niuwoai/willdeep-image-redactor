"""检查插件清单、文档和随包发布的示例图片。"""

import json
import re
import subprocess
import sys
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SCREENSHOTS = ROOT / "docs" / "screenshots"
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


class PackageTests(unittest.TestCase):
    def test_version_matches_docs_and_download(self) -> None:
        manifest = json.loads((ROOT / ".codex-plugin/plugin.json").read_text(encoding="utf-8"))
        version = manifest["version"]
        self.assertRegex(version, r"^\d+\.\d+\.\d+(?:-rc\d+)?$")
        for filename in ("ARCHITECTURE.md", "PRODUCT_OVERVIEW.md"):
            with self.subTest(filename=filename):
                title = (ROOT / filename).read_text(encoding="utf-8").splitlines()[0]
                self.assertTrue(title.endswith(f" {version}"), title)
        changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
        self.assertEqual(next(line for line in changelog.splitlines() if line.startswith("## ")).split()[1], version)
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertIn(f"https://github.com/niuwoai/{manifest['name']}/archive/refs/tags/v{version}.zip", readme)

    def test_display_name_and_entry_points(self) -> None:
        package = json.loads((ROOT / ".codex-plugin/plugin.json").read_text(encoding="utf-8"))
        host = json.loads((ROOT / ".willdeep-plugin/plugin.json").read_text(encoding="utf-8"))["contributes"]
        name = package["interface"]["displayName"]
        self.assertEqual(name, "隐私打码")
        destination = host["destinations"][0]
        command = next(c for c in host["commands"] if c["id"] == "redactor.open")
        self.assertEqual(command["handler"]["destination"], destination["id"])
        for language, title, action in [("zh-Hans", name, f"打开{name}"), ("en", "Privacy Redactor", "Open Privacy Redactor")]:
            with self.subTest(language=language):
                locale = json.loads((ROOT / f".willdeep-plugin/locales/{language}.json").read_text(encoding="utf-8"))
                self.assertEqual(locale[destination["titleKey"]], title)
                self.assertEqual(locale[command["titleKey"]], action)
        self.assertEqual((ROOT / "README.md").read_text(encoding="utf-8").splitlines()[0], f"# {name}")
        self.assertRegex((ROOT / "ui/editor.js").read_text(encoding="utf-8"), rf"\btitle:\s*['\"]{name}['\"]")

    def test_mcp_version_and_tool_names(self) -> None:
        package = json.loads((ROOT / ".codex-plugin/plugin.json").read_text(encoding="utf-8"))
        host = json.loads((ROOT / ".willdeep-plugin/plugin.json").read_text(encoding="utf-8"))
        config = json.loads((ROOT / "mcp.json").read_text(encoding="utf-8"))["mcpServers"]["redactor"]
        args = [arg.replace("${pluginRoot}", str(ROOT)) for arg in config["args"]]
        requests = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize"},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
        ]
        result = subprocess.run(
            [sys.executable, *args], input="".join(json.dumps(r) + "\n" for r in requests),
            text=True, capture_output=True, check=True, timeout=10,
        )
        init, listing = [json.loads(line) for line in result.stdout.splitlines()]
        self.assertEqual(init["result"]["serverInfo"], {"name": package["name"], "version": package["version"]})
        tools = {tool["name"]: tool for tool in listing["result"]["tools"]}
        declared = {tool["name"]: tool for tool in host["contributes"]["tools"]}
        self.assertEqual(set(tools), {"detect_chat_regions", "redact_chat_image"})
        self.assertEqual(set(tools), set(declared))
        self.assertEqual(tools["redact_chat_image"]["description"], declared["redact_chat_image"]["description"])

    def test_readme_includes_all_example_images(self) -> None:
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        urls = re.findall(r"\]\(([^)]+\.png)\)", readme)
        required = {"open", "pickup", "select", "manual", "sample", "automatic", "restore",
                    "dragging", "expanded", "settings", "export"}
        self.assertEqual(set(urls), {f"docs/screenshots/{name}.png" for name in required})
        self.assertEqual(set(ROOT / url for url in urls), set(SCREENSHOTS.glob("*.png")))
        for url in urls:
            with self.subTest(url=url):
                image = ROOT / url
                self.assertEqual(image.resolve().parent, SCREENSHOTS)
                self.assertTrue(image.read_bytes().startswith(PNG_SIGNATURE))

    def test_local_web_and_mcp_files_are_present(self) -> None:
        manifest = json.loads((ROOT / ".willdeep-plugin/plugin.json").read_text(encoding="utf-8"))
        page = manifest["contributes"]["pages"][0]
        entry = ROOT / page["entryPath"]
        for asset in re.findall(r'(?:src|href)="(\./[^"]+)"', entry.read_text(encoding="utf-8")):
            with self.subTest(asset=asset):
                self.assertTrue((entry.parent / asset).is_file())
        servers = json.loads((ROOT / "mcp.json").read_text(encoding="utf-8"))["mcpServers"]
        for name in manifest["dependencies"]["mcpServers"]:
            script = servers[name]["args"][-1].replace("${pluginRoot}", str(ROOT))
            self.assertTrue(Path(script).is_file(), name)
