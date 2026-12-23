# ylwrite-mcp

控制 [阅灵 — 超级AI智能写作助手](https://www.ylwrite.com/aiImage) 的通用 stdio MCP Server 与 Antigravity 插件（Node.js 18+ / TypeScript）。

面向剧本角色、场景母图、道具三视图的极速批量生产：直连 `ylwrite.com` 内部 HTTP API（平时零常驻浏览器），内置多图库参考图检索与融脸规范、纯白底与同场景装修一致性规则，以及零阻塞后台自动更新。

## 核心亮点

- **点名即出（极速工作流）**：上传剧本后，点名生成哪几个人物 / 场景 / 道具就直接开跑（不主动拆解分镜、不引入多余清单文件，无论多少张直接按批次并发提交）。
- **多图库参考图搜图 + 按需融脸**：内置 `ylwrite_search_references`，支持 **Unsplash / Pexels / Pixabay**（可选免费 Key）及**免 Key 的 Openverse / Wikimedia Commons**；仅当你明确说「融脸 / 找参考图」时才先搜图挑选 2–3 张，按 `图1/图2/图3` 拆解融合出原创角色母图。
- **三大母图与一致性硬规则**（`skills/ylwrite/SKILL.md` & `rules/AGENTS.md`）：
  - **角色母图**：16:9 纯白实色不透明底（`#FFFFFF`，严禁透明背景/棋盘格）；左区正面胸像（柔和定向主光、底边直切留白）+ 右区全身三视图（均匀正交平光、无分割线/标注）。
  - **场景母图**：纯空镜无人、16:9 广角全景；锁定具体年代 + 3–5 个实体地标 + 装修锚点卡；同场景衍生视图必传母图走 `/edit`，转机位写明「画面从左到右依次为……」及机位身后不可见物，严禁跨 180° 轴线连环 `/edit`。
  - **道具母图（三视图）**：16:9 纯白实色不透明底（`#FFFFFF`，严禁透明背景/棋盘格）；正/侧/后三视图同排等比例对齐、无人无手持（小件可加切割垫/桌沿等中性比例线索）。
  - **文字防冲突**：需画面内准确文字（如招牌 `"DARLA'S KITCHEN"`）时用引号写死，并严禁同时写全局 `no text` / 无文字。
- **默认归档到系统下载目录**：自动按类型落盘至 `~/Downloads/角色`、`~/Downloads/场景`、`~/Downloads/道具`（自动防止 `03-03-` 重复编号，含 `.` 的文件名自动补齐 `.png`）。
- **零阻塞无感自动更新**：通过 `scripts/auto-update-start.mjs` 启动，立即拉起 MCP 服务并在后台静默 `git pull --ff-only`（10 分钟冷却、锁文件防并发、脏工作区跳过、不污染 `stdout` JSON-RPC）。

## 环境要求

- Node.js 18+（推荐 Node 22/24）
- Google Chrome 或 Microsoft Edge（仅首次 `npm run login` 弹窗登录使用，平时纯 HTTP 调用）

## 安装方式

### 1. 作为 Antigravity 插件（推荐）

**Windows (PowerShell)：**

```powershell
git clone https://github.com/crazyzhang277/ylwrite-mcp.git "$env:USERPROFILE\.gemini\config\plugins\ylwrite"
cd "$env:USERPROFILE\.gemini\config\plugins\ylwrite"
npm install   # prepare 脚本会自动执行 tsc 构建 dist/
```

**macOS / Linux：**

```bash
git clone https://github.com/crazyzhang277/ylwrite-mcp.git ~/.gemini/config/plugins/ylwrite
cd ~/.gemini/config/plugins/ylwrite
npm install   # prepare 脚本会自动执行 tsc 构建 dist/
```

`mcp_config.json` 使用 `${PLUGIN_ROOT}/scripts/auto-update-start.mjs`，零硬编码路径，开箱即用。

### 2. 接入 WorkBuddy / CodeBuddy

**方式 A（MCP 配置文件，最稳）：**

将下面内容合并到 `~/.workbuddy/mcp.json`（注意文件名是 `mcp.json`，没有点号）：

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

保存后重启 WorkBuddy，在右上角 **连接器管理** 中找到 `ylwrite`，点击 **信任** 并开启开关。

**方式 B（原生插件目录加载）：** 仓库已内置 `.codebuddy-plugin/plugin.json` 和 `skills/ylwrite/SKILL.md`，可直接通过 `--plugin-dir <path-to-ylwrite-mcp>` 调试或安装。

### 3. 接入豆包桌面端

打开豆包客户端 → **连接器 / 插件管理** → **手动添加（本地命令 / stdio）**：

- **名称**：`ylwrite`
- **传输方式**：`stdio`
- **命令 (Command)**：`node`
- **参数 (Args)**：`<path-to-ylwrite-mcp>/scripts/auto-update-start.mjs`

或直接导入 JSON（支持 JSON 配置入口时）：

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

> 保存后完全重启豆包客户端生效。同时可将 `skills/ylwrite/SKILL.md` 的内容贴进自定义 Agent / 技能指令里，让模型自动按「纯白底母图 + 场景装修锚点 + 道具三视图 + 批量并发」规范调用工具。

### 4. 接入任意其他 MCP 客户端（Cursor / Claude Desktop / Cline / Trae / Cherry Studio 等）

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

> 仅支持 Skills / 自定义指令但不支持 MCP 的对话端，可只复用 `skills/ylwrite/SKILL.md` 中的提示词工艺规范；需要实际代调 `ylwrite.com` 出图时，宿主需支持 `stdio` MCP。

## 首次登录与图库配置

### 1. 登录阅灵（必做）

在安装目录运行：

```bash
npm run login
```

1. 在弹出的浏览器中手动输入用户名、密码和验证码登录。
2. 进入 `/aiImage` 后回到终端按 `Enter`（或直接关闭浏览器窗口）。
3. 凭证自动保存到仓库外的 `~/.ylwrite-mcp/session.json`（已自动过滤网站“记住密码”写入的 `saved_password` / `saved_username`）。

### 2. 参考图图库 Key（可选）

**不配置任何 Key 也能直接用**（`auto` 会自动回退到免 Key 的 `openverse`，也可手动指定 `wikimedia` 查古建/复古家具/文物道具）。

如需更高质感的人像与道具摄影，可免费申请以下任一 Key 写入 `~/.ylwrite-mcp/config.json`（或设为对应环境变量）：

```json
{
  "unsplashAccessKey": "你的_Unsplash_Access_Key",
  "pixabayApiKey": "你的_Pixabay_API_Key",
  "pexelsApiKey": "你的_Pexels_API_Key"
}
```

- Unsplash：[https://unsplash.com/developers](https://unsplash.com/developers) （建应用后取 **Access Key**）
- Pixabay：[https://pixabay.com/api/docs/](https://pixabay.com/api/docs/) （登录后在 Parameters 栏直接复制 `key`）
- Pexels：[https://www.pexels.com/api/](https://www.pexels.com/api/) （若暂停新发 Key 可先忽略）

## MCP 工具一览（共 8 个）

| 工具名 | 说明 |
| :--- | :--- |
| `ylwrite_batch_generate_images` | 批量并发同步生图/改图（`items` 1–20 条，支持对象数组或 JSON 字符串；默认 `quality: "medium"`、`concurrency: 5` 上限 `8`；支持批次/单条 `referenceImages` 自动去重上传并走 `/edit`；共用单次 `/page` 轮询） |
| `ylwrite_generate_image` | 单组同步生图/改图（默认 `16:9`、`quality: "medium"`，支持 `fileName`；无参考图走 `/generate`，传入 `referenceImages` 自动上传并切到 `/edit`） |
| `ylwrite_search_references` | 搜索参考图（`provider`: `auto` / `unsplash` / `pexels` / `pixabay` / `openverse` / `wikimedia`；支持 `perPage` 与 `orientation`） |
| `ylwrite_upload_image` | 上传本地参考图（`multipart/form-data`，字段名 `file`），返回可用于 `referenceImages` 的 OSS URL |
| `ylwrite_download_image` | 按 URL 下载图片到本地并支持 `fileName` 重命名（不向第三方 OSS 发送登录 Token） |
| `ylwrite_list_images` | 分页查看历史生图记录与 OSS URL（支持 `query` 关键词与 `status` 状态过滤） |
| `ylwrite_list_models` | 查询当前账号可用图像模型及默认比例像素映射 |
| `ylwrite_auth_status` | 检查本地凭证并向后端校验 Token 是否有效（严格脱敏，不回显密钥） |

## 输出目录与文件命名

- 默认输出目录：系统下载目录 `~/Downloads`（可通过 `YLWRITE_OUTPUT_DIR` 或工具参数 `outputDir` 覆盖）。
- 按资产类型自动归档：`~/Downloads/角色/`、`~/Downloads/场景/`、`~/Downloads/道具/`（如 `01-女主.png`、`01-客厅-日.png`、`01-玉佩.png`）。
- 传入已带编号的 `name`（如 `03-后厨`）不会再重复拼出 `03-03-后厨`；含 `.` 的文件名（如 `第1.5幕-特写`）会自动补齐 `.png` 后缀。
- 回复表格主入口为本地已命名文件链接与保存目录；远端 OSS URL 仅作「远端备份」或供后续 `referenceImages` 复用（避免浏览器直点下载得到随机 UUID 文件名）。

## 自动无感更新

`mcp_config.json` 默认通过 `scripts/auto-update-start.mjs` 启动：

- **零启动延迟**：立即拉起 `dist/src/index.js`，不阻塞 MCP `initialize`。
- **静默不常驻**：启动时异步 detached 检查一次（`windowsHide: true`，不弹黑框、不污染 `stdout`），查完立刻退出；无新版时仅执行一次轻量 `git fetch`。
- **安全护栏**：`10` 分钟冷却、`~/.ylwrite-mcp/update.lock` 防并发、存在本地未提交改动时自动跳过、仅执行 `git pull --ff-only`；只有 `package*.json` 变更才跑 `npm install`，只有源码变更才跑 `npm run build`。
- **日志 / 手动 / 关闭**：
  - 更新日志：`~/.ylwrite-mcp/update.log`
  - 手动立即更新：`npm run update`
  - 关闭自动更新：设置环境变量 `YLWRITE_AUTO_UPDATE=0`

> 注：拉取完成后，下次重启桌面端或刷新插件即加载新版代码、`rules/AGENTS.md` 与 `SKILL.md`。

## 环境变量（可选）

| 变量名 | 说明 |
| :--- | :--- |
| `YLWRITE_OUTPUT_DIR` | 自定义图片下载目录（默认 `~/Downloads`） |
| `YLWRITE_SESSION_FILE` | 自定义登录凭证文件路径（默认 `~/.ylwrite-mcp/session.json`） |
| `YLWRITE_CONFIG_FILE` | 自定义参考图 API 配置文件路径（默认 `~/.ylwrite-mcp/config.json`） |
| `YLWRITE_STATE_DIR` | 自定义更新状态与日志目录（默认 `~/.ylwrite-mcp`） |
| `YLWRITE_AUTO_UPDATE` | 设为 `0` 关闭自动后台更新（默认开启） |
| `UNSPLASH_ACCESS_KEY` / `PEXELS_API_KEY` / `PIXABAY_API_KEY` | 参考图图库 API Key（优先级高于 `config.json`） |

## 对接的接口（`https://api.ylwrite.com/admin-api`）

- `GET /system/auth/get-permission-info`
- `GET /agent/ai-client-model/query-enabled-image`
- `GET /biz/ai-image/page?pageNo=1&pageSize=20`
- `POST /biz/ai-image/upload`
- `POST /biz/ai-image/generate`
- `POST /biz/ai-image/edit`

## 开发与测试

```bash
npm run build
npm test
```

## 安全与说明

- 仓库不含任何账号密码、Cookie、Bearer Token、图库 Key 或抓包样本（`captured-api-schema.json`、`session.json`、`dist/`、`node_modules/` 均在 `.gitignore` 中）。
- 本项目依赖阅灵前端内部 HTTP 接口，若站点发版调整接口路径或字段可能需要同步更新。
- 使用参考图融脸时，请使用多张参考图拆解融合生成**原创角色**，避免直接照搬真人肖像或受版权保护的人物形象。
