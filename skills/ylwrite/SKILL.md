---
name: ylwrite
description: Upload reference images and generate single or batch AI images (including script-to-storyboard prompt batches and image-to-image edits) via ylwrite.com (/aiImage) using ylwrite-mcp tools.
---

# 阅灵 (/aiImage) MCP 使用指南

使用 `ylwrite-mcp` 提供的工具控制 `https://www.ylwrite.com/aiImage`（直连 `https://api.ylwrite.com/admin-api`）：

1. **检查登录态 / 排障**：遇 401 或首次使用时，先调 `ylwrite_auth_status`（默认向后端校验 Token）。若失效，提示用户在插件/仓库安装目录运行 `npm run login` 手动登录一次；切勿索要明文密码或尝试绕过验证码。
2. **查看模型与历史**：可先调 `ylwrite_list_models` 查看当前账号可用的 `modelParam`，或调 `ylwrite_list_images` 查看历史记录与远端 OSS URL。
3. **上传参考图 / 垫图**：需要单独上传本地图片时调用 `ylwrite_upload_image`（`multipart/form-data`，字段 `file`），返回可直接传入 `referenceImages` 的 OSS URL。
4. **单张纯同步生图 / 改图**：调用 `ylwrite_generate_image`（无 `referenceImages` 走 `/generate`；传入 `referenceImages`（本地路径或 URL）会自动上传并切到 `/edit` 图生图接口，默认自动下载到 `~/.ylwrite-mcp/outputs`）。
5. **剧本 / 分镜批量生图工作流**：
   - **第一步（拆解与一致性锁定）**：先从用户剧本中提取角色卡（固定外貌、发型、服饰、年龄、标志配饰）、统一画风/色调/光线基调，以及逐条分镜（景别、构图、动作、表情、环境、情绪）。每条 `prompt` 都必须自带完整的角色与画风描述；若有角色设定图/风格参考图，优先传入 `referenceImages`（批次共用同一本地路径时只会上传一次）。
   - **第二步（确认提示词清单）**：如果批量超过 `5` 张，或用户只说“参考剧本准备生图”尚未明确确认开跑，先展示精简的分镜清单（序号、短名、比例、提示词摘要、是否垫图、总张数）请用户确认后再提交，避免误扣额度。
   - **第三步（批量提交）**：调用 `ylwrite_batch_generate_images`，传入有序 `items`（每项带简短 `name` 以便自动生成 `01-女主特写.png` 等有序文件名）、可选 `referenceImages`（批次级或单条级）、统一 `outputDir` 和合理的 `concurrency`（默认 `3`）。超过 `20` 张时按批次分批调用。
   - **第四步（结果汇报）**：汇总成功/失败条数、本地文件清单；若个别条目失败，只针对失败条目提示用户是否重试，不要重跑整批。
6. **单独下载**：已有远端图片 URL 时直接调 `ylwrite_download_image` 落盘到本地目录。
7. **安全边界**：不要在回复或日志中暴露 Cookie / Bearer Token 等凭证。
