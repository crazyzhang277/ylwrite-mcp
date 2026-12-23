# 阅灵 (ylwrite_ylwrite) 极速高质量生图规则

收到阅灵生图需求时，**保证完整提示词与画风一致性，同时把提速集中在省去多余轮次与并发提交**：

1. **首轮直调，零多余预检**：**不要**先读 `SKILL.md` 或 `mcp/ylwrite_ylwrite/*.json`；**不要**先调 `ylwrite_auth_status` / `ylwrite_list_models`（生图接口自动选默认模型并缓存，401 会直接报错）。
2. **点名即出（不拆解分镜、不二次确认）**：上传剧本后，**用户点名要哪几个人物/场景/道具就直接生成**，不主动拆解分镜、不建 `assets.json` 清单。**无论多少张**，只要已点名要求生成就**直接开跑**（`>20` 张自动按每批 `<=20` 张连续提交）。默认输出到系统下载目录按类型建子目录：`~/Downloads/角色`、`~/Downloads/场景`、`~/Downloads/道具`（如 `01-女主.png`、`01-客厅-日.png`、`01-玉佩.png`）。
3. **风格、画质与一致性保底**：
   - 默认 `quality: "medium"`（草图才用 `low`），用**具体年代/材质/名词**代替「高级感/古代/陈旧氛围」等虚词；需画面内准确文字（如招牌 `"DARLA'S KITCHEN"`）时用引号写死且**禁写冲突的 `no text`/无文字**；避坑词只留 3–5 条精准项。
   - **角色母图**：默认直接按剧本提取完整人设描述出图（**仅当用户明确说「融脸/找参考图」时**，才先调 `ylwrite_search_references` 搜候选图让用户挑 2–3 张，再下载并按 `图1/图2/图3` 拆解融合出原创角色）。16:9 **纯白实色不透明背景（#FFFFFF，只出白底不要透明背景/棋盘格）**，左胸像（柔和主光、底边直切留白）+ 右全身三视图（均匀平光、无分割线/标注）；特写镜不要硬塞全身服饰描述。
   - **场景母图与装修一致性**：默认纯空镜无人、16:9 广角全景，锁具体年代 + 3–5 个实体地标 + 墙地顶材质/家具灯具/磨损档位。**同场景（含相邻区域/正反打/日夜变体/角色入镜）先出母图再出衍生图**，衍生图必传母图进 `referenceImages` 走 `/edit`（多图注明 `图1=场景，图2=角色，图3=道具`），转机位写明「**画面从左到右依次为……**」及机位身后不可见物，**严禁跨 180° 轴线拿上一张反打图连环 `/edit`**。
   - **道具母图（三视图）**：16:9 **纯白实色不透明背景（#FFFFFF，只出白底不要透明背景/棋盘格）**，**正/侧/后三视图**同排等比例对齐（无分割线/边框/标注），无人无手持（小件可加中性比例线索如切割垫/桌沿），均匀柔和棚拍光。
   - 未指定版式时允许最多 1 次 `ylwrite_list_images(pageSize: 5, status: 1)` 对齐历史风格（严禁翻页/大拉取）。
4. **并发与精简汇报**：`>=2` 张必须合并为 **1 次** `call_mcp_tool(ServerName: "ylwrite_ylwrite", ToolName: "ylwrite_batch_generate_images")`（**`items` 传 JSON 字符串**）；单张用 `ylwrite_generate_image` 并传 `fileName`（服务端自动防重复编号）。完成后**只回精简结果表**（名称、类型、关键设定摘要、本地文件链接、保存目录），不贴大段完整提示词，**不要**把远端 OSS URL 写成「查看原图」引导点击下载（仅标「远端备份」供复用）。不额外起改名命令或质检子 Agent。遇 401 提示在插件/仓库安装目录运行 `npm run login`。

## Quick Schemas (`ServerName: "ylwrite_ylwrite"`)
- `ylwrite_batch_generate_images`: `{ items: '[{"name":"01-角色","prompt":"..."}]' (JSON string or array, 1..20), model?, aspectRatio? ("16:9"), size?, quality? ("medium"), referenceImages?: string[], outputDir?, download? (true), concurrency? (5, max 8), timeoutSec? (180) }`
- `ylwrite_generate_image`: `{ prompt, model?, aspectRatio? ("16:9"), size?, quality? ("medium"), count? (1..4), referenceImages?: string[], outputDir?, fileName?, download? (true), timeoutSec? (180) }`
- `ylwrite_list_images`: `{ pageNo? (1), pageSize? (10), query?, status? }` | `ylwrite_search_references`: `{ query, provider?, perPage? (6), orientation? }` | `ylwrite_upload_image`: `{ filePath }` | `ylwrite_download_image`: `{ url, outputDir?, fileName? }` | `ylwrite_list_models`: `{}` | `ylwrite_auth_status`: `{ verify? (true) }`
