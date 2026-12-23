import { type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { YlwriteClient } from "../client.js";
import {
  DEFAULT_ASPECT_SIZES,
  aiImageConfig,
  batchGenerateImagesSync,
  formatModelId,
  generateImageSync,
  listImageModels,
  listImages,
  uploadReferenceImage,
  verifyAuth,
  type BatchImageItemInput,
} from "../modules/ai-image.js";
import { searchReferences } from "../modules/references.js";
import { summarizeSession } from "../session.js";

const batchItemSchema = z.object({
  name: z.string().optional().describe("可选，分镜/角色短名，用于生成有序文件名（如 女主特写）"),
  prompt: z.string().min(1).describe("该条图片的完整正向提示词"),
  model: z.string().optional().describe("可选，覆盖批次默认模型"),
  aspectRatio: z.string().optional().describe("可选，覆盖批次默认画面比例"),
  size: z.string().optional().describe("可选，覆盖批次默认像素尺寸"),
  quality: z.string().optional().describe("可选，覆盖批次默认画质"),
  count: z.number().int().min(1).max(4).optional().describe("可选，该条生成数量（默认 1）"),
  referenceImages: z
    .array(z.string().min(1))
    .optional()
    .describe("可选，覆盖该条参考图列表（本地路径或 URL）；传值时走 /edit"),
});

const batchItemsArraySchema = z.array(batchItemSchema).min(1).max(20);

export function parseBatchItems(raw: BatchImageItemInput[] | string): BatchImageItemInput[] {
  if (typeof raw !== "string") {
    return batchItemsArraySchema.parse(raw);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`items JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  return batchItemsArraySchema.parse(parsed);
}

function okJson(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
  };
}

function errText(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

export function registerTools(server: McpServer, client = new YlwriteClient()): void {
  server.tool(
    "ylwrite_auth_status",
    "检查阅灵 (ylwrite.com) 本地登录态与接口可用性（已脱敏，不返回明文密钥）。",
    {
      verify: z.boolean().default(true).describe("是否同时向后端校验当前 Token 是否仍有效"),
    },
    async ({ verify }) => {
      try {
        const session = await summarizeSession();
        let remote: unknown = null;
        if (verify && session.exists) {
          const info = await verifyAuth(client);
          remote = {
            valid: true,
            nickname: info.user?.nickname,
            roles: info.roles ?? [],
            hasAiImagePermission: (info.permissions ?? []).includes("biz:ai-image:call"),
          };
        }
        return okJson({
          ...session,
          aiImageConfigured: aiImageConfig.configured,
          remote,
        });
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "ylwrite_list_models",
    "获取当前账号在阅灵 /aiImage 可用的生图模型列表及传参格式（displayName/modelName）。",
    {},
    async () => {
      try {
        const models = await listImageModels(client);
        return okJson({
          models: models.map((m) => ({
            id: m.id,
            modelParam: formatModelId(m),
            modelName: m.modelName,
            modelDisplayName: m.modelDisplayName,
            alias: m.alias ?? null,
          })),
          defaultAspectSizes: DEFAULT_ASPECT_SIZES,
        });
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "ylwrite_list_images",
    "分页查看阅灵 /aiImage 的历史生图记录（紧凑输出，支持按关键词/状态过滤，避免大 JSON 落盘）。",
    {
      pageNo: z.number().int().min(1).default(1).describe("页码（从 1 开始）"),
      pageSize: z.number().int().min(1).max(50).default(10).describe("每页条数（默认 10，最大 50）"),
      query: z.string().optional().describe("可选，按 prompt 关键词过滤（不区分大小写）"),
      status: z.number().int().optional().describe("可选，按状态过滤（如 1 仅返回成功记录）"),
    },
    async ({ pageNo, pageSize, query, status }) => {
      try {
        const page = await listImages(client, { pageNo, pageSize });
        const needle = query?.trim().toLowerCase();
        const filtered = page.list.filter((it) => {
          if (status !== undefined && it.status !== status) return false;
          if (needle && !(it.prompt ?? "").toLowerCase().includes(needle)) return false;
          return true;
        });
        return okJson({
          total: page.total,
          matched: filtered.length,
          list: filtered.map((it) => ({
            id: it.id,
            status: it.status,
            ...(it.statusName ? { statusName: it.statusName } : {}),
            ...(it.aspectRatio ? { aspectRatio: it.aspectRatio } : {}),
            ...(it.resultImage ? { resultImage: it.resultImage } : {}),
            ...(it.errorMsg ? { errorMsg: it.errorMsg } : {}),
            ...(it.createTime ? { createTime: it.createTime } : {}),
            promptPreview: it.prompt ? it.prompt.slice(0, 80) : "",
          })),
        });
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "ylwrite_search_references",
    "按人设/建筑/道具关键词搜索高清参考图（用于挑图与多图融脸）。支持 Unsplash / Pexels / Pixabay（需 Key）以及免 Key 的 Openverse / Wikimedia Commons（历史建筑、复古家具、文物道具极好用）；provider='auto' 优先已配 Key 的图库，无 Key 时自动回退到免 Key 的 Openverse。",
    {
      query: z.string().min(1).describe("搜索关键词（英文效果最佳，如 asian woman 28yo bob hair editorial portrait）"),
      provider: z
        .enum(["auto", "unsplash", "pexels", "pixabay", "openverse", "wikimedia"])
        .default("auto")
        .describe("图库来源（默认 auto；免 Key 可直接选 openverse 或 wikimedia）"),
      perPage: z.number().int().min(1).max(20).default(6).describe("返回条数（默认 6，上限 20）"),
      orientation: z.enum(["portrait", "landscape", "square"]).optional().describe("可选，构图方向（人像参考推荐 portrait；wikimedia 不筛方向）"),
    },
    async (input) => {
      try {
        const result = await searchReferences(input);
        return okJson(result);
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "ylwrite_upload_image",
    "上传本地图片到阅灵 /aiImage 作为参考图（POST /admin-api/biz/ai-image/upload），返回可用于图生图/编辑的 OSS 图片 URL。",
    {
      filePath: z.string().min(1).describe("本地图片文件路径（支持 png/jpg/jpeg/webp/gif/bmp）"),
    },
    async ({ filePath }) => {
      try {
        const result = await uploadReferenceImage(client, filePath);
        return okJson(result);
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "ylwrite_download_image",
    "将指定图片 URL 下载到本地输出目录，返回本地路径和字节数。",
    {
      url: z.string().url().describe("图片 HTTP/HTTPS URL"),
      outputDir: z.string().optional().describe("可选，本地保存目录（默认 ~/.ylwrite-mcp/outputs）"),
      fileName: z.string().optional().describe("可选，自定义文件名（自动防止路径穿越）"),
    },
    async ({ url, outputDir, fileName }) => {
      try {
        const result = await client.downloadImage(url, { outputDir, fileName });
        return okJson(result);
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "ylwrite_generate_image",
    "纯同步调用阅灵 /aiImage 生成单组图片（无参考图走 /generate，传入 referenceImages 自动上传并走 /edit）。默认返回远端 URL 并自动下载到本地输出目录。",
    {
      prompt: z.string().min(1).describe("正向提示词"),
      model: z
        .string()
        .optional()
        .describe("模型标识（如 GPT/gpt-image-2.5-sunburst；省略则自动选首个可用模型）"),
      aspectRatio: z
        .string()
        .default("16:9")
        .describe("画面比例（默认 16:9；支持 1:1、16:9、9:16、4:3、3:4、3:2、2:3）"),
      size: z.string().optional().describe("可选，像素尺寸（如 1280x720；省略则按 aspectRatio 映射）"),
      quality: z.string().default("medium").describe("画质档位（如 low / medium / high，默认 medium 保证成片质感）"),
      count: z.number().int().min(1).max(4).default(1).describe("生成数量（默认 1，上限 4）"),
      referenceImages: z
        .array(z.string().min(1))
        .optional()
        .describe("可选，参考图列表（支持本地文件路径自动上传，或已上传的 HTTP/HTTPS URL）；传值时自动切换为 /edit 图生图接口"),
      outputDir: z.string().optional().describe("可选，图片自动下载目录（默认 ~/.ylwrite-mcp/outputs）"),
      fileName: z.string().optional().describe("可选，自定义本地保存文件名（如 01-新娘）"),
      download: z.boolean().default(true).describe("是否自动下载到本地目录（默认 true）"),
      timeoutSec: z.number().int().min(15).max(300).default(180).describe("同步等待超时秒数（默认 180）"),
    },
    async (input) => {
      try {
        const result = await generateImageSync(client, input);
        return okJson(result);
      } catch (err) {
        return errText(err);
      }
    },
  );

  server.tool(
    "ylwrite_batch_generate_images",
    "按分镜/提示词列表批量并发同步生成图片（一次调用同时提交与下载，远快于多次单图调用）。支持 items 传对象数组或 JSON 字符串（懒加载 MCP 强烈建议传 JSON 字符串），按顺序命名自动落盘。",
    {
      items: z
        .union([batchItemsArraySchema, z.string().min(2)])
        .describe(
          "批量提示词列表（1~20 条）：对象数组或 JSON 字符串（如 '[{\"name\":\"01-新娘\",\"prompt\":\"...\"}]'；懒加载 MCP 优先传 JSON 字符串）",
        ),
      model: z.string().optional().describe("批次默认模型（省略则自动选首个可用模型并缓存）"),
      aspectRatio: z.string().default("16:9").describe("批次默认画面比例（默认 16:9）"),
      size: z.string().optional().describe("批次默认像素尺寸（省略则按比例映射）"),
      quality: z.string().default("medium").describe("批次默认画质（默认 medium 保证成片质感）"),
      referenceImages: z
        .array(z.string().min(1))
        .optional()
        .describe("可选，批次共用参考图列表（本地路径只上传一次并复用到本批所有条目，自动走 /edit）"),
      outputDir: z.string().optional().describe("可选，统一输出目录（默认 ~/.ylwrite-mcp/outputs）"),
      download: z.boolean().default(true).describe("是否自动下载到本地目录（默认 true）"),
      concurrency: z.number().int().min(1).max(8).default(5).describe("并发在途任务数（默认 5，上限 8）"),
      timeoutSec: z.number().int().min(15).max(300).default(180).describe("单条任务同步等待超时秒数（默认 180）"),
    },
    async (input) => {
      try {
        const items = parseBatchItems(input.items);
        const result = await batchGenerateImagesSync(client, { ...input, items });
        return okJson(result);
      } catch (err) {
        return errText(err);
      }
    },
  );
}
