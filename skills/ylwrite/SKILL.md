---
name: ylwrite
description: Upload reference images and generate character sheets, scene master plates, prop three-views, and image-to-image edits directly from scripts via ylwrite.com (/aiImage) using ylwrite-mcp tools.
---

# 阅灵 (/aiImage) MCP 使用指南

使用 `ylwrite-mcp` 提供的 8 个 MCP 工具控制 `https://www.ylwrite.com/aiImage`（直连 `https://api.ylwrite.com/admin-api`）。兼容 Antigravity、WorkBuddy / CodeBuddy、豆包桌面端、Cursor、Claude Desktop、Cline 等任意支持 stdio MCP 或 Agent Skills 的客户端。

## 极速调用原则（避免多余轮次与串行等待）

1. **禁止读取多余 schema 文件**：下方已给出全部工具完整参数，直接调用对应工具即可（Antigravity 懒加载模式下使用 `ServerName: "ylwrite_ylwrite"` 调用，**不要**先读 `mcp/ylwrite_ylwrite/*.json`）。
2. **跳过冗余预检**：生图前**不要**先调 `ylwrite_auth_status` 或 `ylwrite_list_models`——生图接口会自动选择并缓存默认模型，登录失效时会直接返回明确 401 报错。仅在遇到 401 或用户明确要求检查登录/模型时才调用它们。
3. **只按点名直接开跑（不拆解分镜、不二次确认）**：上传剧本后，**用户点名生成哪几个人物 / 场景 / 道具，就直接出对应母图**，不要主动拆解分镜，也不引入 `assets.json` 等清单文件。**无论多少张，只要用户点名要求生成就直接提交**（超过 `20` 张自动按每批 `<=20` 张连续调用）。
4. **2 张及以上必须单次批量调用**：凡生成 `>=2` 张图，必须合并为 1 次 `ylwrite_batch_generate_images` 调用（宿主懒加载模式下 `items` 优先传 JSON 字符串，服务端内部并发提交、合并 `/page` 轮询、并发落盘）。
5. **归档目录与精简汇报**：默认输出目录为系统下载目录（`~/Downloads`），按类型建子目录：`角色/`、`场景/`、`道具/`（如 `~/Downloads/角色/01-女主.png`、`~/Downloads/场景/01-客厅-日.png`、`~/Downloads/道具/01-玉佩.png`）。完成后**只回精简结果表**（名称、类型、关键设定摘要、本地文件链接、保存目录），**不贴大段完整提示词**；**不要**把远端 OSS URL 写成「查看原图」引导点击下载（远端链仅标「远端备份」或供 `referenceImages` 复用）。除非用户要求检查/返修，不额外起质检子 Agent。
6. **按需轻查历史保一致性**：若用户未指定角色图/版式，允许提交前做**最多 1 次** `ylwrite_list_images(pageSize: 5, status: 1)` 对齐历史画风（严禁翻页/大拉取）。

## 通用提示词工艺（GPT-Image 优化）

- **默认画质**：`quality: "medium"`（草图才用 `low`），提示词不缩水。
- **具体名词 > 空洞形容词**：禁用「高级感/电影感/震撼/古代/陈旧氛围」等虚词；锁定**具体年代/地域**（如 `1990s 美国南方`、`明代`）+ **可画出的实体地标/材质** + **明确新旧档位**（日常磨损 vs 整洁维护）。
- **去片场黑话，写几何视角**：不用「反打镜/轴线左侧」，改写为可画的构图：`比例 + 景别切点 + 机位高度/焦段` → 躯干朝向 vs 头部转向与视线 → 静止微表情 → 主光方向。
- **多参考图 `/edit` 显式编号映射**：同时传多张 `referenceImages` 时，明写 `图1=场景母图，图2=角色母图，图3=道具母图；严格保留图1的……，仅改变……`。
- **精准短避坑 + 文字不冲突 + 禁透明底**：避坑词只留 3–5 条精准项。**所有设定图/母图一律只输出纯白实色不透明背景（#FFFFFF），严禁透明背景、alpha 通道或灰白棋盘格**。**若招牌/书信/道具必须出现准确文字**（如 `"DARLA'S KITCHEN"`），用引号给出精确文本和位置，并**严禁同时写全局 `no text` / `无文字`**；不需要文字时写「无可读乱码/无水印」。

## 资产规范

- **角色母图（定妆 + 三视图，落盘到 `~/Downloads/角色/`）**：
  - **默认直接生成**：从剧本提取完整人设描述（人种/年龄/体型/脸型/发型/妆容/服饰/标志配饰）直接出图。
  - **仅当用户明确说「融脸 / 找参考图」时**：先调 `ylwrite_search_references`（支持 `unsplash`/`pexels`/`pixabay` 及免 Key 的 `openverse`/`wikimedia`，人像用 `orientation: "portrait"`，默认 `perPage: 6`）让用户挑 **2–3 张** → `ylwrite_download_image` 落盘 → 传入 `referenceImages` 走 `/edit`，按 `图1/图2/图3` 拆解骨相/发型/气质融合出**原创角色**（不照搬单张真人脸）。
  - **版式与打光**：16:9 **纯白实色不透明背景（#FFFFFF，严禁透明背景/棋盘格）**；**左区约 34% 正面胸像特写**（柔和定向主光、底边直切、完整双肩与左右留白）+ **右区等比例全身正/侧/背三视图**（均匀正交平光、无分割线/无边框/无标注文字）。特写镜不要塞入全身服饰描述。
- **场景母图（空镜参考图，落盘到 `~/Downloads/场景/`）**：
  - 默认**纯空镜/无人**、16:9 广角全景/平视或微俯 3/4 透视；写死**具体年代地域**、**3–5 个实体地标锚点**、前/中/后景布局、硬装材质（墙/地/顶/门窗）、家具灯具款式、磨损档位与固定光源。
  - **同场景装修风格严格一致**：同场景（含相邻区域/正反打/日夜变体/角色入镜）共用同一套装修锚点卡；**先母图、后衍生**（禁止盲并发同场景多角度），衍生图必传母图进 `referenceImages` 走 `/edit` 并明写「严格沿用参考图的装修风格、墙地顶材质、门窗形制、家具配色与灯具款式」；转机位写「**画面从左到右依次为：……**」及机位身后不可见物，**严禁跨 180° 轴线拿上一张反打图连环 `/edit`**。
- **道具母图（三视图，落盘到 `~/Downloads/道具/`）**：
  - 16:9 **纯白实色不透明背景（#FFFFFF，严禁透明背景/棋盘格）**、同排并列**正/侧/后三视图**（无分割线/边框/标注，等比例对齐同一水平基线）；**无人/无手部遮挡**，小件可加**中性比例线索**（切割垫网格/桌沿）；写清年代、体量、材质做旧肌理、配色、标志纹饰/配件与均匀柔和棚拍光。开合/破损等明显状态差异拆成单独状态图。
- **单张生成 / 改图**：用 `ylwrite_generate_image`（传 `fileName` 省去改名；无 `referenceImages` 走 `/generate`，有则自动上传并走 `/edit`）。
- **登录失效排障（401）**：提示用户在插件/仓库安装目录运行 `npm run login` 手动登录；切勿索要明文密码或绕过验证码，也不在回复中暴露 Token/Cookie。

## Quick Schemas

- `ylwrite_batch_generate_images`: `{ items: string | Array<{ name?, prompt, model?, aspectRatio?, size?, quality?, count?: 1..4, referenceImages?: string[] }> (1..20, 懒加载优先传 JSON 字符串), model?, aspectRatio?: "16:9"|"9:16"|"1:1"|"4:3"|"3:4"|"3:2"|"2:3" (default "16:9"), size?, quality?: "low"|"medium"|"high" (default "medium"), referenceImages?: string[], outputDir?: "~/Downloads/...", download?: boolean (default true), concurrency?: 1..8 (default 5), timeoutSec?: 15..300 (default 180) }`
- `ylwrite_generate_image`: `{ prompt, model?, aspectRatio? (default "16:9"), size?, quality? (default "medium"), count?: 1..4 (default 1), referenceImages?: string[], outputDir?: "~/Downloads/...", fileName?, download?: boolean (default true), timeoutSec?: 15..300 (default 180) }`
- `ylwrite_list_images`: `{ pageNo?: int>=1 (default 1), pageSize?: 1..50 (default 10), query?: string, status?: int }`
- `ylwrite_search_references`: `{ query, provider?: "auto"|"unsplash"|"pexels"|"pixabay"|"openverse"|"wikimedia" (default "auto"), perPage?: 1..20 (default 6), orientation?: "portrait"|"landscape"|"square" }`
- `ylwrite_upload_image`: `{ filePath }`
- `ylwrite_download_image`: `{ url, outputDir?, fileName? }`
- `ylwrite_list_models`: `{}`
- `ylwrite_auth_status`: `{ verify?: boolean (default true) }`
