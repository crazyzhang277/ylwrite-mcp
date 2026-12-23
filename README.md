# ylwrite-mcp

控制 [阅灵 — 超级AI智能写作助手](https://www.ylwrite.com/aiImage) 的通用 stdio MCP Server 与 Antigravity 插件（Node.js 18+ / TypeScript）。

支持：登录态校验、可用模型查询、历史分页、参考图上传、文生图 / 图生图编辑（纯同步返回并自动下载到本地）、剧本分镜批量滑动窗口并发生成。

## 环境要求

- Node.js 18+（推荐 Node 22/24）
- 本机安装 Google Chrome 或 Microsoft Edge（仅首次 `npm run login` 弹窗登录使用，平时纯 HTTP 调用）

## 安装方式

### 1. 作为 Antigravity 插件（推荐）

```bash
# macOS / Linux
git clone https://github.com/crazyzhang277/ylwrite-mcp.git ~/.gemini/config/plugins/ylwrite
cd ~/.gemini/config/plugins/ylwrite
npm install   # prepare 脚本会自动执行 tsc 构建 dist/
```

```powershell
# Windows PowerShell
git clone https://github.com/crazyzhang277/ylwrite-mcp.git "$env:USERPROFILE\.gemini\config\plugins\ylwrite"
cd "$env:USERPROFILE\.gemini\config\plugins\ylwrite"
npm install   # prepare 脚本会自动执行 tsc 构建 dist/
```

`mcp_config.json` 使用 `${PLUGIN_ROOT}/scripts/auto-update-start.mjs`，无任何硬编码路径，开箱即用且支持启动时后台无感自动更新。

### 2. 作为通用 stdio MCP Server（Cursor / Claude Desktop / Cline 等）

```bash
git clone https://github.com/crazyzhang277/ylwrite-mcp.git
cd ylwrite-mcp
npm install
```

在客户端 MCP 配置中添加（将 `<path-to-ylwrite-mcp>` 替换为实际路径）：

```json
{
  "mcpServers": {
    "ylwrite": {
      "command": "node",
      "args": ["<path-to-ylwrite-mcp>/scripts/auto-update-start.mjs"]
    }
  }
}
```

## 首次登录 / 刷新登录态

在安装目录运行：

```bash
npm run login
```

1. 在弹出的浏览器中手动输入用户名、密码和验证码完成登录。
2. 进入 `/aiImage` 后回到终端按 `Enter`（或直接关闭浏览器窗口）。
3. 凭证自动保存到仓库外的 `~/.ylwrite-mcp/session.json`（已自动过滤 `saved_password` / `saved_username`）。

## MCP 工具

- `ylwrite_auth_status`：检查本地凭证并向后端校验 Token 是否有效（已脱敏）
- `ylwrite_list_models`：查询可用图像模型和默认比例尺寸映射
- `ylwrite_list_images`：分页查看历史生图记录与 OSS 图片 URL（支持 `query` 关键词和 `status` 状态过滤）
- `ylwrite_search_references`：搜索高清参考图（支持 `unsplash` / `pexels` / `pixabay`，以及免 Key 的 `openverse` / `wikimedia`；无 Key 时 `auto` 自动回退到 `openverse`）
- `ylwrite_upload_image`：上传本地参考图（`multipart/form-data`，字段 `file`），返回 OSS URL
- `ylwrite_download_image`：将图片 URL 下载到本地目录（不向第三方 OSS 发送登录 Token）
- `ylwrite_generate_image`：纯同步单组生图/改图（默认 `quality: "medium"`，支持自定义 `fileName`；传入 `referenceImages` 自动上传并切到 `/edit`）
- `ylwrite_batch_generate_images`：按分镜/提示词列表批量同步生图（`items` 支持对象数组或 JSON 字符串；支持批次/单条 `referenceImages` 自动去重上传并走 `/edit`；默认 `quality: "medium"`、滑动窗口并发默认 `5` / 上限 `8`，共用单次 `/page` 轮询，按 `01-名称.png` 有序落盘）

## 对接的接口（`https://api.ylwrite.com/admin-api`）

- `GET /system/auth/get-permission-info`
- `GET /agent/ai-client-model/query-enabled-image`
- `GET /biz/ai-image/page?pageNo=1&pageSize=20`
- `POST /biz/ai-image/upload`
- `POST /biz/ai-image/generate`
- `POST /biz/ai-image/edit`

## 自动无感更新

通过 `scripts/auto-update-start.mjs` 启动 MCP 时（`mcp_config.json` 已默认接入）：

- **零启动阻塞**：立即拉起 `dist/src/index.js`（不影响 MCP `initialize` 速度），同时在后台静默拉起一次独立更新检查（不污染 `stdout` JSON-RPC 协议）。
- **安全护栏**：每 `10` 分钟最多检查一次；仅在工作区干净（无本地未提交改动）时执行 `git pull --ff-only`；加锁防并发；`package.json` / `package-lock.json` 变更才执行 `npm install`，源码变更才执行 `npm run build`。
- **生效时机**：拉取完成后，下次重启桌面端或刷新插件即加载新版代码、`rules/AGENTS.md` 和 `SKILL.md`。
- **日志**：`~/.ylwrite-mcp/update.log`。
- **手动立即更新**：`npm run update`。
- **关闭自动更新**：设置环境变量 `YLWRITE_AUTO_UPDATE=0`。

## 环境变量（可选）

- `YLWRITE_AUTO_UPDATE`：设为 `0` 关闭自动后台更新（默认开启）
- `YLWRITE_STATE_DIR`：自定义更新状态与日志目录（默认 `~/.ylwrite-mcp`）
- `YLWRITE_SESSION_FILE`：自定义凭证文件路径（默认 `~/.ylwrite-mcp/session.json`）
- `YLWRITE_CONFIG_FILE`：自定义参考图 API 配置文件路径（默认 `~/.ylwrite-mcp/config.json`，支持 `unsplashAccessKey` / `pexelsApiKey` / `pixabayApiKey`）
- `UNSPLASH_ACCESS_KEY` / `PEXELS_API_KEY` / `PIXABAY_API_KEY`：可选图库免费 API Key（环境变量优先于 `config.json`；不配 Key 也可直接用免 Key 的 `openverse` 和 `wikimedia`）
- `YLWRITE_OUTPUT_DIR`：自定义图片下载目录（默认系统下载目录 `~/Downloads`；按工作流规范自动归入 `角色/`、`场景/`、`道具/` 子目录）

## 开发与测试

```bash
npm run build
npm test
```

## 安全说明

- 仓库不包含任何账号密码、Cookie、Bearer Token 或抓包文件（`captured-api-schema.json`、`session.json`、`dist/`、`node_modules/` 均在 `.gitignore` 中）。
- 本项目依赖阅灵前端非官方内部 HTTP 接口，若站点发版调整接口路径或字段可能需要同步更新。
