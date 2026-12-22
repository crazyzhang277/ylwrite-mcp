# 阅灵 (ylwrite_ylwrite) 极速高质量生图规则

收到阅灵生图需求时，**保证完整提示词与画风一致性，同时把提速集中在省去多余轮次与并发提交**：

1. **首轮直调，零多余预检**：**不要**先读 `SKILL.md` 或 `mcp/ylwrite_ylwrite/*.json`；**不要**先调 `ylwrite_auth_status` / `ylwrite_list_models`（生图接口自动选默认模型并缓存，401 会直接报错）。
2. **风格与画质保底**：
   - 默认用 `quality: "medium"`（除非用户要草图才用 `low`），**不得为省时间缩水提示词**，必须完整提取剧本中的人种、年龄、体型、脸型、发型、妆容、服饰、标志配饰与避坑约束（如自然肤质、无恐怖谷/畸形手）。
   - **场景母图（空镜）与装修一致性**：默认纯空镜无人、16:9 广角全景/微俯 3/4 透视，写清前中后景布局、硬装材质（墙/地/顶/门窗）、家具灯具款式、做旧度与固定光源，并加避坑约束（无文字水印/乱码招牌/穿帮物件/透视畸变）；命名如 `场景-01-地点-时段`。**同一场景（含相邻区域/正反打/日夜变体/角色入镜）装修风格必须严格一致**：共用同一套装修锚点卡，且**先出母图再出衍生图**——衍生图必须传母图进 `referenceImages` 走 `/edit`，并在提示词明写「严格沿用参考图的装修风格、墙地顶材质、门窗形制、家具配色与灯具款式」。
   - **道具母图（三视图）**：用户要出道具图/道具母图时，默认 16:9 纯白或浅灰干净背景、**正/侧/后三视图**同排等比例对齐（无分割线/无边框/无标注文字），无人无手持、均匀柔和棚拍光，写清时代风格、尺寸感、材质做旧肌理、配色与标志纹饰/配件，并加避坑约束（无水印乱码/无结构打架）；命名如 `道具-01-名称`，后续手持或特写直接作为 `referenceImages` 走 `/edit`。
   - 若用户已明确画风/构图，**第 1 轮直接写好完整提示词并提交**；若用户未指定角色图/分镜版式，允许先做**最多 1 次** `ylwrite_list_images(pageSize: 5, status: 1)`（紧凑输出不落盘）对齐历史定妆版式与避坑要求，再立刻提交（严禁翻页/大拉取）。
3. **2 张及以上必须单次并发批量**：`<=5` 张且用户已要求生成时直接提交（超过 `5` 张或仅要求先出方案时先给清单确认）。合并为 **1 次** `call_mcp_tool(ServerName: "ylwrite_ylwrite", ToolName: "ylwrite_batch_generate_images")`，且 **`items` 传 JSON 字符串**，服务端并发提交、合并轮询、并发按 `name` 命名落盘。
4. **单张与收尾**：单张用 `ylwrite_generate_image` 并传 `fileName`；批量 `items[].name` 可直接写短名（如 `Lous_Diner后厨` 或 `03-Lous_Diner后厨`，服务端自动避免重复编号）。落盘后表格主入口放**本地已命名文件链接**与输出目录路径，**不要**把远端 OSS URL 写成「查看原图」引导用户点击下载（远端链下载下来是随机 UUID 文件名；如需保留供复用，标为「远端备份」即可）。不额外起改名命令或质检子 Agent（用户提出检查或微调时再走 `/edit`）。遇 401 提示在插件/仓库安装目录运行 `npm run login`。

## Quick Schemas (`ServerName: "ylwrite_ylwrite"`)
- `ylwrite_batch_generate_images`: `{ items: '[{"name":"01-角色","prompt":"..."}]' (JSON string or array, 1..20), model?, aspectRatio? ("16:9"), size?, quality? ("medium"), referenceImages?: string[], outputDir?, download? (true), concurrency? (5, max 8), timeoutSec? (180) }`
- `ylwrite_generate_image`: `{ prompt, model?, aspectRatio? ("16:9"), size?, quality? ("medium"), count? (1..4), referenceImages?: string[], outputDir?, fileName?, download? (true), timeoutSec? (180) }`
- `ylwrite_list_images`: `{ pageNo? (1), pageSize? (10), query?, status? }` | `ylwrite_upload_image`: `{ filePath }` | `ylwrite_download_image`: `{ url, outputDir?, fileName? }` | `ylwrite_list_models`: `{}` | `ylwrite_auth_status`: `{ verify? (true) }`
