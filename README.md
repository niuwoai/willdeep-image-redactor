# 隐私打码

用这个 WillDeep 插件，可以在分享照片、单据或截图前遮住敏感信息。**拖框打码，点一下只还原那一块。** 图片在本机处理，原文件保持不变。

[下载 0.4.0-rc3 插件包](https://github.com/niuwoai/willdeep-image-redactor/archive/refs/tags/v0.4.0-rc3.zip) · [首次安装](#首次安装) · [取件单练习图](docs/screenshots/pickup.png) · [聊天练习图](docs/screenshots/sample.png)

## 1. 选择或粘贴图片

在 WillDeep 左侧栏点击 **隐私打码**，可以点 **选择图片**，也可以直接按 `⌘V`（Windows / Linux 为 `Ctrl+V`）或点 **粘贴图片** 读取剪贴板里的图片或截图。编辑过程中同样可以随时粘贴替换当前图片。支持 PNG、JPEG、WebP 和 GIF，导出为静态 PNG。

![WillDeep 左侧栏选中隐私打码，页面中央显示选择图片按钮](docs/screenshots/open.png)

找不到入口时，打开左下角的 **插件**，找到 **隐私打码**，开启 **显示在左侧栏**。也可以在命令面板搜索 **打开隐私打码**。如果尚未安装，请先看[安装步骤](#首次安装)。

## 2. 拖框遮住取件码和订单编号

打开包里的 `docs/screenshots/pickup.png`。左上角显示 **已打码 0 处** 时就可以开始。按住鼠标左键，拖出一个框，把取件码完整圈进去，松手后就能看到模糊效果。

![虚线框圈住取件码，取件地点和时间都在框外](docs/screenshots/select.png)

再框住右边的订单编号。现在有两处打码，取件地点和时间仍然清楚。想保留订单编号时，直接点它所在的打码块，取件码会继续保持模糊。点 **撤销** 可恢复刚才的打码。

![取件码和订单编号都已模糊，左上角显示已打码 2 处](docs/screenshots/manual.png)

照片中的人脸、车牌，单据上的姓名、电话和地址，都可以这样手动框选。**这些内容需要自己检查和圈选。** 只处理普通图片时，可以直接[调整效果并导出](#调整效果并导出)。

## 3. 检查聊天截图的自动打码

点 **换图**，选择 `docs/screenshots/sample.png`。插件会根据布局查找两侧的方形头像和左侧头像旁的短昵称，并直接显示打码效果。练习图有 3 个头像和 2 个昵称，所以显示 **已打码 5 处**。

![自动打码后的聊天练习图，三个头像和两个昵称已模糊，正文清晰](docs/screenshots/automatic.png)

试着点一下绿色气泡右边的头像。这个头像恢复清晰，左上角变为 **已打码 4 处**。如果两个选区重叠，另一块覆盖的部分仍会保持模糊。

![单击右侧头像后只有该头像恢复，左侧四处仍有打码](docs/screenshots/restore.png)

## 4. 用小框补上漏掉的头像或昵称

在刚才恢复的头像内部拖出一个小框，松手后插件会尝试补全整个头像。圈昵称时，也可以从文字中间拖过几个笔画，让插件尝试找出同一行的文字。

| 按住拖动，只圈住头像中间 | 松开后，整个头像重新打码 |
| --- | --- |
| ![头像中间有一个小虚线框](docs/screenshots/dragging.png) | ![补码自动覆盖整个头像，气泡内容未改变](docs/screenshots/expanded.png) |

如果底部提示 **未找到清晰边界**，这次只按选框打码。请放大检查，必要时撤销后重新框住全部敏感内容。拖动中按 `Esc` 可以取消。

## 调整效果并导出

点 **放大** 检查细节，点 **适应窗口** 回到全图。打开 **调整** 可以修改所有打码块的效果。仍能辨认内容时提高 **模糊强度**，边缘有笔画露出时增大 **边缘扩展**。

![调整面板显示模糊强度和边缘扩展，默认分别为 18 和 4 像素](docs/screenshots/settings.png)

至少保留一处打码后才能点击 **导出 PNG**。导出只包含当前图片上的打码效果，不包含工具栏和选框。

- 点击 **导出 PNG** 会直接触发保存文件（优先弹出系统文件保存对话框，或直接下载带 `-redacted.png` 后缀的文件）。
- 如果所在内嵌环境限制了直接下载，可点击底部状态栏的 **未弹出？手动另存**（或自动弹出的另存窗口），右键图片选择 **图片另存为**，触屏设备可长按图片保存。需要修改时点 **返回编辑**，改完后再次导出。

![导出手动另存窗口，右键下方图片可另存，右上角可返回编辑](docs/screenshots/export.png)

**换图前先保存。** 换图会清空前一张图的选区和撤销记录。请用新文件名保存，分享前打开成图检查整张图片。自动识别可能漏选或误选，模糊处理也无法保证敏感内容不可还原。

以上操作截图来自 WillDeep Web。取件单、聊天内容和头像均为虚构示例。

## 常用操作

| 操作 | macOS | Windows / Linux |
| --- | --- | --- |
| 粘贴剪贴板图片 | `⌘ + V` | `Ctrl + V` |
| 撤销上一次还原或打码 | `⌘ + Z` | `Ctrl + Z` |
| 重做 | `⌘ + Shift + Z` | `Ctrl + Shift + Z` |
| 取消当前拖框 | `Esc` | `Esc` |
| 键盘还原一块 | `Tab` 聚焦后按 `Return` | `Tab` 聚焦后按 `Enter` |

撤销和重做只针对当前图片的选区。要恢复模糊强度或边缘扩展，请重新调节滑块。

## 首次安装

需要 WillDeep 0.184.0 或更高版本。下载页面顶部的 ZIP，解压后进入同时含有 `README.md`、`mcp.json`、`.codex-plugin` 和 `.willdeep-plugin` 的目录。后两个目录通常是隐藏的，请保留它们。首次安装或升级时，依次运行以下命令。

```bash
willdeep plugin install .
```

确认来源和权限后批准当前版本。插件声明的 `process.execute` 权限用于启动本机 Python 服务和 ImageMagick。升级后需重新批准新版。

```bash
willdeep plugin approve willdeep-image-redactor
```

```bash
willdeep plugin enable willdeep-image-redactor
```

## 脚本调用与本地测试

侧栏使用浏览器 Canvas 在本机处理图片，不上传原图。以下 MCP 工具独立运行，需要 Python 3 和 ImageMagick 的 `magick` 命令，无法读取侧栏里尚未导出的编辑。

| 工具 | 用途 |
| --- | --- |
| `plugin__willdeep-image-redactor__redact_chat_image` | 直接传入图片绝对路径和像素矩形数组，默认生成新的 `-redacted` 文件。所有支持的图片都能使用。 |
| `plugin__willdeep-image-redactor__detect_chat_regions` | 可选。分析聊天布局，返回头像和昵称的候选矩形供复核，保留原图。 |

使用 MCP 处理照片时，输出文件可能保留原图的定位信息或内嵌缩略图。分享前请检查并清理文件元数据。

在插件根目录运行后端及选区逻辑测试。

```bash
python3 -B -m unittest discover -s tests -v
```

```bash
node --test tests/regions.test.cjs tests/io.test.cjs
```
