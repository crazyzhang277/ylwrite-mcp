---
name: ylwrite
description: Upload reference images and generate single or batch AI images (including script-to-storyboard prompt batches and image-to-image edits) via ylwrite.com (/aiImage) using ylwrite-mcp tools.
---

# 阅灵 (/aiImage) MCP 使用指南

使用 `ylwrite_ylwrite` MCP 工具控制 `https://www.ylwrite.com/aiImage`（直连 `https://api.ylwrite.com/admin-api`）。

## 极速调用原则（避免多余轮次与串行等待）

1. **禁止读取 schema 文件**：下方已给出全部工具完整参数，直接调用 `call_mcp_tool(ServerName: "ylwrite_ylwrite", ...)`，**不要**先读 `mcp/ylwrite_ylwrite/*.json`。
2. **跳过冗余预检**：生图前**不要**先调 `ylwrite_auth_status` 或 `ylwrite_list_models`——生图接口会自动选择并缓存默认模型，登录失效时会直接返回明确 401 报错。仅在遇到 401 或用户明确要求检查登录/模型时才调用它们。
3. **2 张及以上必须单次批量调用（传 JSON 字符串）**：宿主对同一 MCP 工具的多次调用会串行排队，且懒加载模式下嵌套对象数组容易被序列化丢弃。**凡是生成 `>=2` 张图，必须合并为 1 次 `ylwrite_batch_generate_images` 调用，并把 `items` 作为 JSON 字符串传入**（服务端内部并发提交、合并 `/page` 轮询、并发落盘，3–5 张图总耗时接近单张）。
4. **按需轻查历史保一致性**：若用户未指定角色图/分镜版式，允许在提交前做**最多 1 次** `ylwrite_list_images(pageSize: 5, status: 1)`（紧凑输出不落盘）对齐历史画风与避坑要求；用户已指定版式/画风时直接提交，严禁大拉取或翻页。
5. **画质与提示词不缩水**：默认使用 `quality: "medium"`（除非用户明确要草图才用 `low`），必须完整提取剧本角色细节与避坑要求；批量在 `items` 每项填 `name`、单张传 `fileName` 直接落盘，完成后**优先展示本地已命名文件链接与保存目录**，不要把远端 OSS URL 写成「查看原图」诱导点击下载（浏览器点 OSS 原链只会下到随机 UUID 文件名；远端 URL 仅作「远端备份」或供后续 `referenceImages` 复用）。除非用户明确要求检查/返修，不额外起质检子 Agent。

## 工作流

- **单张生图 / 改图**：直接调 `ylwrite_generate_image`（传 `fileName` 省去改名；无 `referenceImages` 走 `/generate`，传本地路径或 URL 自动上传并走 `/edit`）。
- **场景图 / 场景母图（空镜参考图）**：
  1. **母图定位**：为每个重要场景先出 1 张高信息量、结构稳定的「场景母图」，供后续同场景多机位、日夜变体与角色入镜分镜复用（`referenceImages`）。
  2. **提示词要素**：默认**纯空镜/无人**（除非用户指定群演/路人，避免串脸和遮挡空间）；明确**前/中/景深层次**、建筑与家具/道具相对位置、出入口朝向、材质肌理、固定光源位置；优先 **16:9 广角全景/平视或微俯 3/4 透视**（避免极端鱼眼畸变）；锁定时代地域、时段天气、色板色温与全剧画风。
  3. **同场景装修风格严格一致（硬约束）**：
     - **先锁「装修锚点卡」**：同一场景的所有图（正打/反打/特写/日夜切换/相邻区域如店堂·后厨·门口）必须复用同一套描述——时代地域风格、**硬装材质与配色**（墙面/半高护墙板/地面/天花/门窗形制）、**固定软装与家具款式**（桌椅/台面/灯具/五金/招牌材质）、**做旧与整洁度**，严禁前后混搭风格或无故换款换色。
     - **先母图、后衍生（禁止盲并发同场景多角度）**：同场景需要衍生视角、换时段或角色入镜时，**先生成并锁定该场景母图**，再把母图放入 `referenceImages` 走 `/edit`（批量出多张同场景分镜时可把母图放批次级 `referenceImages`，只上传一次）；提示词里必须显式写明「**严格沿用参考图的装修风格、墙地顶材质、门窗形制、家具配色与灯具款式，仅调整机位/时段/人物动作**」。
  4. **避坑约束**：无文字水印、无乱码招牌/海报文字、无跨时代穿帮物件（古装/年代剧必写）、透视准确且无畸变/重复拼接。
  5. **命名与复用**：单张用 `fileName`（如 `场景-01-客厅-日`）；2 张及以上**独立场景**母图合并 1 次 `ylwrite_batch_generate_images`（`items` 传 JSON 字符串）。生成后保留母图路径/OSS URL，后续同场景切镜、转夜景或角色入镜时将其传入 `referenceImages` 走 `/edit`（可同时叠加角色母图）。
- **道具图 / 道具母图（三视图）**：
  1. **母图定位**：为剧情关键或高频道具先出 1 张结构统一的「道具母图（三视图）」，供后续特写、角色手持与多机位分镜作为 `referenceImages` 复用。
  2. **版式要求（三视图）**：默认 **16:9 横构图**，**纯色干净背景**（纯白或浅灰），同一排并列展示**正视图、侧视图、后视图**；**无分割线、无边框线、无标注文字**，三视图**等比例对齐**于同一水平基线，轮廓、尺寸、花纹和机关位置完全一致。
  3. **提示词要素**：写清道具类别与体量感、时代地域风格、**材质与表面做旧肌理**（金属/木/玉/布/皮革/玻璃、划痕/氧化/包浆/缝线）、主色与细部配色、标志性纹饰/配件/接口；采用**均匀柔和棚拍布光**（弱阴影，便于后续垫图提取）。
  4. **避坑约束**：无人物/无手部遮挡、无杂乱环境背景、无文字水印/乱码铭文（除非剧情指定字样）、无三视图结构打架或比例失衡。
  5. **命名与复用**：单张用 `fileName`（如 `道具-01-玉佩`）；2 件及以上道具母图合并 1 次 `ylwrite_batch_generate_images`（`items` 传 JSON 字符串）。后续分镜涉及手持或特写时将其传入 `referenceImages` 走 `/edit`（可叠加角色/场景母图）。
- **剧本 / 分镜批量生图**：
  1. 提取角色卡（外貌、发型、服饰、年龄、标志配饰）与统一画风/构图规格，每条 `prompt` 自带完整描述；有设定图时传 `referenceImages`（同批共用本地路径仅上传一次）。
  2. 若超过 `5` 张，或用户仅说“先准备/拆解提示词”未确认开跑，先给精简清单确认后再提交；`<=5` 张且用户已明确要求生成时**直接提交**。
  3. 1 次调用 `ylwrite_batch_generate_images`（`items` 传 JSON 字符串，默认 `concurrency: 5`；超过 `20` 张分批调用）。
  4. 汇总成功/失败条数、本地文件链接与远端 URL；个别失败只重试失败项。
- **登录失效排障（401）**：提示用户在插件/仓库安装目录运行 `npm run login` 手动登录；切勿索要明文密码或绕过验证码，也不在回复中暴露 Token/Cookie。

## Quick Schemas (`ServerName: "ylwrite_ylwrite"`)

- `ylwrite_batch_generate_images`: `{ items: string | Array<{ name?, prompt, model?, aspectRatio?, size?, quality?, count?: 1..4, referenceImages?: string[] }> (1..20, 懒加载优先传 JSON 字符串), model?, aspectRatio?: "16:9"|"9:16"|"1:1"|"4:3"|"3:4"|"3:2"|"2:3" (default "16:9"), size?, quality?: "low"|"medium"|"high" (default "medium"), referenceImages?: string[], outputDir?, download?: boolean (default true), concurrency?: 1..8 (default 5), timeoutSec?: 15..300 (default 180) }`
- `ylwrite_generate_image`: `{ prompt, model?, aspectRatio? (default "16:9"), size?, quality? (default "medium"), count?: 1..4 (default 1), referenceImages?: string[], outputDir?, fileName?, download?: boolean (default true), timeoutSec?: 15..300 (default 180) }`
- `ylwrite_list_images`: `{ pageNo?: int>=1 (default 1), pageSize?: 1..50 (default 10), query?: string, status?: int }`
- `ylwrite_upload_image`: `{ filePath }`
- `ylwrite_download_image`: `{ url, outputDir?, fileName? }`
- `ylwrite_list_models`: `{}`
- `ylwrite_auth_status`: `{ verify?: boolean (default true) }`
