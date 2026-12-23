---
name: ylwrite
description: Upload reference images and generate single or batch AI images (including character sheets, scene master plates, prop three-views, script-to-storyboard prompt batches, and image-to-image edits) via ylwrite.com (/aiImage) using ylwrite-mcp tools.
---

# 阅灵 (/aiImage) MCP 使用指南

使用 `ylwrite_ylwrite` MCP 工具控制 `https://www.ylwrite.com/aiImage`（直连 `https://api.ylwrite.com/admin-api`）。

## 极速调用原则（避免多余轮次与串行等待）

1. **禁止读取 schema 文件**：下方已给出全部工具完整参数，直接调用 `call_mcp_tool(ServerName: "ylwrite_ylwrite", ...)`，**不要**先读 `mcp/ylwrite_ylwrite/*.json`。
2. **跳过冗余预检**：生图前**不要**先调 `ylwrite_auth_status` 或 `ylwrite_list_models`——生图接口会自动选择并缓存默认模型，登录失效时会直接返回明确 401 报错。仅在遇到 401 或用户明确要求检查登录/模型时才调用它们。
3. **2 张及以上必须单次批量调用（传 JSON 字符串）**：宿主对同一 MCP 工具的多次调用会串行排队，且懒加载模式下嵌套对象数组容易被序列化丢弃。**凡是生成 `>=2` 张图，必须合并为 1 次 `ylwrite_batch_generate_images` 调用，并把 `items` 作为 JSON 字符串传入**（服务端内部并发提交、合并 `/page` 轮询、并发落盘）。
4. **按需轻查历史保一致性**：若用户未指定角色图/分镜版式，允许在提交前做**最多 1 次** `ylwrite_list_images(pageSize: 5, status: 1)`（紧凑输出不落盘）对齐历史画风与避坑要求；用户已指定版式/画风时直接提交，严禁大拉取或翻页。
5. **画质与展示**：默认 `quality: "medium"`（草图才用 `low`），提示词不缩水；批量在 `items` 填 `name`（自动防重复数字编号）、单张传 `fileName` 直接落盘。完成后表格主入口放**本地已命名文件链接与目录路径**，不要把远端 OSS URL 写成「查看原图」诱导点击下载（浏览器点 OSS 原链只会下到随机 UUID 名；远端 URL 仅标为「远端备份」或供 `referenceImages` 复用）。除非用户明确要求检查/返修，不额外起质检子 Agent。

## 通用提示词工艺（GPT-Image 优化）

- **具体名词 > 空洞形容词**：禁用「高级感/电影感/震撼/古代/陈旧氛围」等虚词；锁定**具体年代/地域**（如 `1990s 美国南方`、`明代`）+ **可画出的实体地标/材质** + **明确新旧档位**（日常磨损 vs 整洁维护）。
- **去片场黑话，写几何视角**：不用「反打镜/轴线左侧」，改写为可画的构图：`比例 + 景别切点 + 机位高度/焦段`（如 `16:9 中近景，50mm 胸高微仰`）→ 躯干朝向 vs 头部转向与视线 → 静止微表情 → 主光方向。
- **多参考图 `/edit` 显式编号映射**：同时传多张 `referenceImages` 时，在提示词里明确写 `图1=场景母图，图2=角色母图，图3=道具母图；严格保留图1的……，仅改变……`。
- **精准短避坑 + 文字不冲突 + 禁透明底**：避坑词只留 3–5 条最易翻车的点（不堆长列表反噬画面）。**所有设定图/母图一律只输出纯白实色不透明背景（#FFFFFF），不要透明背景、alpha 通道或灰白棋盘格**。**若招牌/书信/道具必须出现准确文字**（如 `"DARLA'S KITCHEN"`），用引号给出精确文本和位置，并**严禁同时写全局 `no text` / `无文字`**（防规则冲突出乱码）；不需要文字时写「无可读乱码/无水印」。

## 资产与工作流

- **单张生图 / 改图**：直接调 `ylwrite_generate_image`（传 `fileName` 省去改名；无 `referenceImages` 走 `/generate`，传本地路径或 URL 自动上传并走 `/edit`）。
- **角色母图（定妆 + 三视图）**：
  - 推荐 16:9 **纯白实色不透明背景（#FFFFFF，严禁透明背景/棋盘格）**：**左区约 34% 正面胸像特写**（锁定五官/发型/眼神，底边直切、完整双肩与左右留白）+ **右区等比例全身正/侧/背三视图**（无分割线/无边框/无标注文字）。
  - **分区打光**：左区胸像用柔和定向主光保立体五官，右区三视图用均匀正交平光保比例与抠图干净。
  - **景别裁剪**：后续写手部/眼神特写分镜时**不要塞入全身服饰描述**，防止模型强行塞全身破坏构图。
- **找参考图融脸 → 原创角色母图**：
  1. 根据人设/场景/道具提取英文关键词，调用 `ylwrite_search_references`（默认 `perPage: 6`，人像用 `orientation: "portrait"`；支持 `unsplash` / `pexels` / `pixabay` 以及免 Key 的 `openverse` / `wikimedia`——古建/复古家具/文物道具优先 `wikimedia`），列出候选图链接与简述**请用户挑选 2–3 张**。
  2. 用 `ylwrite_download_image` 将选中参考图按有序短名（如 `ref-01-骨相`）下载到本地，避免远程链接失效或被防盗链拦截。
  3. 调 `ylwrite_generate_image` 将这 2–3 张图传入 `referenceImages` 走 `/edit`，**拆解特征融合成全新原创角色**（严禁单图照搬真人/明星脸）：`图1=提取眉眼与脸型骨相，图2=提取发型与发色，图3=提取气质与服装剪影；自然融合为一名全新原创角色，输出 16:9 纯白实色不透明背景（#FFFFFF）左胸像 + 右全身三视图`。
- **场景图 / 场景母图（空镜参考图）**：
  1. **母图定位**：每个重要场景先出 1 张高信息量、结构稳定的「场景母图」，供后续多机位、日夜变体与角色入镜复用（`referenceImages`）。
  2. **提示词要素**：默认**纯空镜/无人**；写死**具体年代地域**、**3–5 个实体地标锚点**、前/中/后景布局、硬装材质（墙/地/顶/门窗）、家具灯具款式、磨损档位与固定光源；优先 **16:9 广角全景/平视或微俯 3/4 透视**。
  3. **同场景装修风格严格一致（硬约束）**：
     - 同一场景（含正反打/特写/日夜变体/相邻区域如店堂·后厨·门口）必须复用同一套「装修锚点卡」（时代风格、墙地顶材质配色、门窗形制、家具灯具款式、做旧度），严禁混搭换款。
     - **先母图、后衍生（禁止盲并发同场景多角度）**：衍生图必须传母图进 `referenceImages` 走 `/edit`，并在提示词明写「**严格沿用参考图的装修风格、墙地顶材质、门窗形制、家具配色与灯具款式，仅调整机位/时段/人物动作**」。
     - **转机位空间锚定**：旋转镜头/换侧视角时，显式写「**画面从左到右依次为：……**」以及**机位身后不可见物体**（如「木门在机位身后的墙上，画面里看不到」），防止灯具/门窗错位。
     - **严禁跨 180° 轴线连环 `/edit`**：不要拿上一张反打图继续改成下一张反打图，必须回到匹配角度的场景母图（空镜）+ 角色母图重新 `/edit`。
  4. **命名与复用**：建议命名如 `场景-01-客厅-日`；2 张及以上**独立场景**母图合并 1 次 `ylwrite_batch_generate_images`（`items` 传 JSON 字符串）。
- **道具图 / 道具母图（三视图）**：
  1. **母图定位**：仅给跨集出现或需要特写的剧情关键道具建母图（通常 3–8 件），普通摆设直接写进场景锚点。
  2. **版式与比例**：默认 **16:9 纯白实色不透明背景（#FFFFFF，严禁透明背景/棋盘格）**、同排并列**正视图/侧视图/后视图**（无分割线/无边框/无标注文字，等比例对齐同一水平基线）；**无人/无手部遮挡**，小件可加**中性比例线索**（如切割垫网格/桌面边缘，防被画成大摆件）。
  3. **提示词与避坑**：写清类别体量、具体年代、材质与做旧肌理、配色、标志纹饰/配件、均匀柔和棚拍光（弱阴影）；开合/破损等明显状态差异建议拆成单独状态图。需要准确文字按上方引号规则处理，禁用冲突的 `no text`。
  4. **命名与复用**：建议命名如 `道具-01-玉佩`；2 件及以上合并 1 次 `ylwrite_batch_generate_images`；后续手持或特写传 `referenceImages` 走 `/edit`（可叠加角色/场景母图）。
- **剧本 / 分镜批量生图**：
  1. 提取角色/场景/道具锚点卡与统一画风（画风锁放批次统一前置），每条 `prompt` 自带完整描述；有母图时传 `referenceImages`（同批共用本地路径仅上传一次）。
  2. 超过 `5` 张或用户仅说“先准备/拆解提示词”未确认开跑时，先给精简清单确认后再提交；`<=5` 张且用户已明确要求生成时**直接提交**。
  3. 1 次调用 `ylwrite_batch_generate_images`（`items` 传 JSON 字符串，默认 `concurrency: 5`；超过 `20` 张分批调用）。
  4. 汇总成功/失败条数、本地文件链接与保存目录；个别失败只重试失败项。
- **登录失效排障（401）**：提示用户在插件/仓库安装目录运行 `npm run login` 手动登录；切勿索要明文密码或绕过验证码，也不在回复中暴露 Token/Cookie。

## Quick Schemas (`ServerName: "ylwrite_ylwrite"`)

- `ylwrite_batch_generate_images`: `{ items: string | Array<{ name?, prompt, model?, aspectRatio?, size?, quality?, count?: 1..4, referenceImages?: string[] }> (1..20, 懒加载优先传 JSON 字符串), model?, aspectRatio?: "16:9"|"9:16"|"1:1"|"4:3"|"3:4"|"3:2"|"2:3" (default "16:9"), size?, quality?: "low"|"medium"|"high" (default "medium"), referenceImages?: string[], outputDir?, download?: boolean (default true), concurrency?: 1..8 (default 5), timeoutSec?: 15..300 (default 180) }`
- `ylwrite_generate_image`: `{ prompt, model?, aspectRatio? (default "16:9"), size?, quality? (default "medium"), count?: 1..4 (default 1), referenceImages?: string[], outputDir?, fileName?, download?: boolean (default true), timeoutSec?: 15..300 (default 180) }`
- `ylwrite_list_images`: `{ pageNo?: int>=1 (default 1), pageSize?: 1..50 (default 10), query?: string, status?: int }`
- `ylwrite_upload_image`: `{ filePath }`
- `ylwrite_search_references`: `{ query, provider?: "auto"|"unsplash"|"pexels"|"pixabay"|"openverse"|"wikimedia" (default "auto"), perPage?: 1..20 (default 6), orientation?: "portrait"|"landscape"|"square" }`
- `ylwrite_download_image`: `{ url, outputDir?, fileName? }`
- `ylwrite_list_models`: `{}`
- `ylwrite_auth_status`: `{ verify?: boolean (default true) }`
