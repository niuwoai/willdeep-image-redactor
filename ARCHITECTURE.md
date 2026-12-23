# 架构说明 0.5.0-rc1

## 组件边界

```text
WillDeep 侧栏 localWeb                   WillDeep Agent 或脚本
  ui/index.html + editor.css               JSON-RPC stdio
  ui/io.js + ui/ai.js + ui/editor.js        server/server.py
    原始画布 → ui/regions.js                   server/image_redactor.py
    可选 VL → window.willdeep.ai / 自定义接口    server/vision_media.py
      自动候选 → 当前选区和撤销历史                  ImageMagick 本机进程
    原始画布 + 模糊副本 + 当前选区                    新的输出图片
      → 预览画布 → PNG
```

## 页面数据流

1. 文件选择器、页面 `paste` 事件（`⌘V` / `Ctrl+V`）或“粘贴图片”按钮（`navigator.clipboard.read()`）将用户选中的图片解码到只读原图画布。新图片使旧加载、拖动、历史与导出失效。剪贴板读取优先选择 PNG/JPEG/WebP/GIF，无名图片使用 `clipboard-redacted.png` 作为默认导出名。文件对象 URL 在解码结束时释放。页面限制原图边长 32767 像素、总量 3200 万像素，浏览器可用内存仍可能进一步限制画布尺寸。
2. `regions.js` 限制分析副本宽度为 960 像素、总量约 240 万像素。采样背景，扫描八邻域前景连通块，以位置、尺寸、形状筛选头像，查找左侧头像旁的短文字带。边界向外取整后映射到原图。识别基于布局，不读取文字内容。
3. `Edits` 保留初始候选、当前数组以及最多 100 次选区编辑的撤销历史。点击优先命中选区本体，其次命中扩展边缘。选中块从活动数组移除，候选仍可用于补选。撤销后新增编辑会清除重做分支。
4. 拖框按实际显示宽高换算坐标。中心和交叠比例匹配时复用候选，否则从原图裁取邻域，使用更低前景阈值扫描任意位置的方形组件或合并同一行文字。无法定位时保留手工框并反馈。忽略已覆盖的重复框，取消拖动不修改选区。
5. `editor.js` 按强度缓存模糊副本，缺少 Canvas 滤镜时使用像素化。初次显示、参数变化和撤销重做按当前选区合成画布。点击还原或补选时只重绘目标小块，其他选区与该块的交集仍使用不透明模糊层，范围外不写入像素。拖框、悬停、键盘焦点和图片右上角的关闭按钮（`#clear`）均使用画布外的独立元素，点击关闭会回收画布与导出 URL 并恢复初始页。
6. 用户主动导出时由 `ui/io.js` 协调保存与预览画布的 `toBlob`。在支持 `showSaveFilePicker` 的上下文中直接弹出系统保存对话框写入 PNG；否则直接触发带 `-redacted.png` 文件名的下载。内嵌环境同时在状态栏提供按需打开的手动另存入口；若检测到内嵌沙箱明确缺少 `allow-downloads`，直接回退到另存预览弹窗。异步结果必须匹配当前编辑版本，修改、换图和页面卸载会回收旧 URL。原图不经宿主桥、网络或工作区。

7. 可选 AI 敏感信息识别由 `ui/ai.js` 实现，默认关闭自动触发。在 WillDeep 容器具备 `ai.complete` 与 `ai.images` 能力时，优先通过 `window.willdeep.ai.providers()` 读取宿主模型列表，经内部命令 `redactor.stage_vision` 将长边不超过 1280px 的缩放 JPEG 写入插件媒体目录，调用 `window.willdeep.ai.complete`（附 `imagePaths`）并在 `finally` 中通过 `redactor.cleanup_vision` 立即删除临时文件，密钥永不出宿主。在无宿主能力的独立浏览器中，回落为前端直连用户配置的 OpenAI 兼容 VL 接口。返回坐标按 0–1000 或像素基准还原到原图并通过 `Edits.addBatch` 一次性合入撤销历史。

## MCP 数据流

1. 任意受支持的图片都可直接以绝对路径和像素矩形调用 `redact_chat_image`。为兼容既有调用，工具名保持不变。`detect_chat_regions` 是可选的聊天布局检测工具。`stage_vision_image` 与 `cleanup_vision_image` 仅作为内部命令供页面桥调用，不暴露到 Agent 工具列表。
2. 服务校验路径、格式、尺寸与边界，拒绝覆盖原图与指定的已有文件。通过参数数组和 `shell=False` 调用 ImageMagick。
3. 模糊结果先写入目标目录临时文件，成功后原子替换到新路径。仅返回处理摘要和输出路径。
4. 插件声明 `process.execute` 与 `ai.chat` 两项权限。Python 以 `-B` 运行以免产生包内缓存，初始化版本从 `.codex-plugin/plugin.json` 读取。`.willdeep-plugin/plugin.json` 的 `schemaVersion` 标识宿主契约。功能变化同步更新包版本、产品文档与更新日志。

## 插件包

Git 标签 `v{版本号}` 指向默认分支中的提交。该标签的 ZIP 源码包解压后即可安装，保留隐藏清单、MCP 配置、页面、服务、测试和图文说明。README 中的相对路径指向 `docs/screenshots/` 下的虚构示例。持续集成检查标签归属、版本一致性、图文链接和单元测试。
