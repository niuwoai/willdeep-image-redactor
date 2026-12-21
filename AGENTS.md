# AGENTS.md

## Scope

适用于整个 `willdeep-image-redactor` 插件目录。

## 约束

- 插件必须保留输入图片，默认写入新的 `-redacted` 文件。
- 所有图像处理通过参数数组调用 ImageMagick，禁止拼接 shell 命令。
- MCP 服务只向 stdout 写 JSON-RPC，诊断信息写 stderr。
- 对外可见的插件名称、工具描述和文档使用简体中文，协议字段保持 WillDeep 契约要求。
- 不把用户图片、凭据或本机绝对路径写进仓库文件。
- 修改功能时同步更新 `CHANGELOG.md` 与插件版本号。
