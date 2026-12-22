import path from "node:path";
import { YlwriteAuthError, type DownloadedImage, type YlwriteClient } from "../client.js";

export const aiImageConfig = {
  configured: true,
  permissionPath: "/admin-api/system/auth/get-permission-info",
  modelsPath: "/admin-api/agent/ai-client-model/query-enabled-image",
  pagePath: "/admin-api/biz/ai-image/page",
  uploadPath: "/admin-api/biz/ai-image/upload",
  submitPath: "/admin-api/biz/ai-image/generate",
  editPath: "/admin-api/biz/ai-image/edit",
} as const;

export const DEFAULT_ASPECT_SIZES: Record<string, string> = {
  "1:1": "1024x1024",
  "16:9": "1280x720",
  "9:16": "720x1280",
  "4:3": "1024x768",
  "3:4": "768x1024",
  "3:2": "1200x800",
  "2:3": "800x1200",
};

interface ApiEnvelope<T> {
  code: number;
  data: T;
  msg?: string;
}

export interface PermissionInfo {
  user?: { id?: number; nickname?: string; deptId?: number };
  roles?: string[];
  permissions?: string[];
}

export interface ImageModelInfo {
  id: number;
  modelName: string;
  modelType: string;
  modelDisplayName: string;
  alias?: string | null;
  status: number;
}

export interface AiImageRecord {
  id: string;
  prompt?: string;
  referenceImage?: string | null;
  status: number;
  statusName?: string;
  model?: string;
  modelDisplayName?: string;
  aspectRatio?: string;
  quality?: string | null;
  resultImage?: string | null;
  createTime?: string;
  finishTime?: string | null;
  errorMsg?: string | null;
  timedOut?: boolean;
  inputTokens?: number;
  outputTokens?: number;
}

export interface PageResult<T> {
  list: T[];
  total: number;
}

export interface GenerateImageInput {
  prompt: string;
  model?: string;
  aspectRatio?: string;
  size?: string;
  quality?: string;
  count?: number;
  referenceImages?: string[];
  outputDir?: string;
  fileName?: string;
  download?: boolean;
  timeoutSec?: number;
}

export interface UploadedImageResult {
  filePath: string;
  url: string;
}

export interface GeneratedImageItem {
  id: string;
  statusName?: string;
  url: string;
  createTime?: string;
  finishTime?: string | null;
  downloaded?: DownloadedImage;
}

export interface GenerateImageResult {
  model: string;
  aspectRatio: string;
  size: string;
  quality: string;
  images: GeneratedImageItem[];
}

export interface BatchImageItemInput {
  name?: string;
  prompt: string;
  model?: string;
  aspectRatio?: string;
  size?: string;
  quality?: string;
  count?: number;
  referenceImages?: string[];
}

export interface BatchGenerateInput {
  items: BatchImageItemInput[];
  model?: string;
  aspectRatio?: string;
  size?: string;
  quality?: string;
  referenceImages?: string[];
  outputDir?: string;
  download?: boolean;
  concurrency?: number;
  timeoutSec?: number;
}

export interface BatchImageItemResult {
  index: number;
  name?: string;
  ok: boolean;
  model?: string;
  aspectRatio?: string;
  size?: string;
  quality?: string;
  images?: GeneratedImageItem[];
  error?: string;
}

export interface BatchGenerateResult {
  total: number;
  succeeded: number;
  failed: number;
  outputDir?: string;
  results: BatchImageItemResult[];
}

export function unwrapApi<T>(res: ApiEnvelope<T>, context: string): T {
  if (res.code === 401) {
    throw new YlwriteAuthError(`${context}: 未登录 (code=401)，请运行 npm run login。`);
  }
  if (res.code !== 0) {
    throw new Error(`${context} 失败 (code=${res.code}): ${res.msg || "unknown error"}`);
  }
  return res.data;
}

export function formatModelId(model: Pick<ImageModelInfo, "modelDisplayName" | "modelName">): string {
  return model.modelDisplayName ? `${model.modelDisplayName}/${model.modelName}` : model.modelName;
}

export function resolveModelId(requested: string | undefined, models: ImageModelInfo[]): string {
  if (requested && requested.includes("/")) return requested;
  if (requested) {
    const exact = models.find(
      (m) =>
        m.modelName === requested ||
        m.modelDisplayName === requested ||
        formatModelId(m) === requested,
    );
    if (exact) return formatModelId(exact);
    return requested;
  }
  if (models.length === 0) {
    throw new Error("未找到可用的图像模型，请检查账号权限或显式传入 model 参数。");
  }
  return formatModelId(models[0]);
}

export function resolveSize(aspectRatio: string, explicitSize?: string): string {
  if (explicitSize) return explicitSize;
  const mapped = DEFAULT_ASPECT_SIZES[aspectRatio];
  if (!mapped) {
    throw new Error(
      `未知画面比例 "${aspectRatio}"，请传入 size（例如 1280x720）或使用常用比例: ${Object.keys(DEFAULT_ASPECT_SIZES).join(", ")}`,
    );
  }
  return mapped;
}

export async function verifyAuth(client: YlwriteClient): Promise<PermissionInfo> {
  const res = await client.requestJson<ApiEnvelope<PermissionInfo>>(aiImageConfig.permissionPath);
  return unwrapApi(res, "获取账号权限");
}

const MODEL_CACHE_TTL_MS = 5 * 60_000;
const modelCache = new WeakMap<YlwriteClient, { expiresAt: number; models: ImageModelInfo[] }>();

export async function listImageModels(
  client: YlwriteClient,
  options: { forceRefresh?: boolean } = {},
): Promise<ImageModelInfo[]> {
  if (!options.forceRefresh) {
    const cached = modelCache.get(client);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.models;
    }
  }
  const res = await client.requestJson<ApiEnvelope<ImageModelInfo[]>>(aiImageConfig.modelsPath);
  const models = unwrapApi(res, "获取可用生图模型");
  modelCache.set(client, { expiresAt: Date.now() + MODEL_CACHE_TTL_MS, models });
  return models;
}

export async function listImages(
  client: YlwriteClient,
  options: { pageNo?: number; pageSize?: number } = {},
): Promise<PageResult<AiImageRecord>> {
  const pageNo = options.pageNo ?? 1;
  const pageSize = options.pageSize ?? 20;
  const qs = new URLSearchParams({ pageNo: String(pageNo), pageSize: String(pageSize) });
  const res = await client.requestJson<ApiEnvelope<PageResult<AiImageRecord>>>(
    `${aiImageConfig.pagePath}?${qs.toString()}`,
  );
  return unwrapApi(res, "查询生图历史");
}

export async function uploadReferenceImage(
  client: YlwriteClient,
  filePath: string,
): Promise<UploadedImageResult> {
  const resolved = path.resolve(filePath);
  const res = await client.uploadFile<ApiEnvelope<string>>(aiImageConfig.uploadPath, resolved, {
    fieldName: "file",
  });
  const url = unwrapApi(res, "上传参考图");
  if (typeof url !== "string" || !url) {
    throw new Error("上传参考图成功，但接口未返回图片 URL。");
  }
  return { filePath: resolved, url };
}

async function resolveReferenceImageUrls(
  client: YlwriteClient,
  refs: string[] | undefined,
  cache: Map<string, Promise<string>>,
): Promise<string[]> {
  if (!refs || refs.length === 0) return [];
  const cleaned = refs.map((r) => r.trim()).filter(Boolean);
  if (cleaned.length === 0) return [];

  return Promise.all(
    cleaned.map((ref) => {
      if (/^https?:\/\//i.test(ref)) return Promise.resolve(ref);
      const resolved = path.resolve(ref);
      let pending = cache.get(resolved);
      if (!pending) {
        pending = uploadReferenceImage(client, resolved)
          .then((u) => u.url)
          .catch((err) => {
            cache.delete(resolved);
            throw err;
          });
        cache.set(resolved, pending);
      }
      return pending;
    }),
  );
}

function buildSingleFileName(requested: string | undefined, index: number, total: number): string | undefined {
  if (!requested) return undefined;
  if (total <= 1) return requested;
  const ext = path.extname(requested);
  const stem = ext ? requested.slice(0, -ext.length) : requested;
  return `${stem}-${index + 1}${ext}`;
}

export async function generateImageSync(
  client: YlwriteClient,
  input: GenerateImageInput,
  pollIntervalMs = 2_000,
): Promise<GenerateImageResult> {
  const aspectRatio = input.aspectRatio ?? "16:9";
  const size = resolveSize(aspectRatio, input.size);
  const quality = input.quality ?? "medium";
  const imageCount = input.count ?? 1;
  const timeoutMs = (input.timeoutSec ?? 180) * 1000;
  const shouldDownload = input.download ?? true;

  let model = input.model;
  if (!model || !model.includes("/")) {
    const models = await listImageModels(client);
    model = resolveModelId(model, models);
  }

  const refUrls = await resolveReferenceImageUrls(client, input.referenceImages, new Map());
  const endpoint = refUrls.length > 0 ? aiImageConfig.editPath : aiImageConfig.submitPath;
  const payload: Record<string, unknown> = {
    prompt: input.prompt,
    model,
    aspectRatios: [aspectRatio],
    sizes: [size],
    imageCount,
    quality,
    ...(refUrls.length > 0 ? { referenceImages: refUrls } : {}),
  };

  const submitRes = await client.requestJson<ApiEnvelope<string[]>>(endpoint, {
    method: "POST",
    body: JSON.stringify(payload),
  });
  const taskIds = unwrapApi(submitRes, "提交生图任务");
  if (!Array.isArray(taskIds) || taskIds.length === 0) {
    throw new Error("提交生图任务成功，但未返回任何任务 ID。");
  }

  const targetIds = new Set(taskIds);
  const pageSize = Math.max(20, taskIds.length + 10);

  const completed = await pollUntilDone(
    async () => {
      const page = await listImages(client, { pageNo: 1, pageSize });
      const matched = new Map<string, AiImageRecord>();
      for (const item of page.list) {
        if (targetIds.has(item.id)) matched.set(item.id, item);
      }
      return taskIds.map((id) => matched.get(id)).filter((x): x is AiImageRecord => Boolean(x));
    },
    (records) =>
      records.length === taskIds.length && records.every((r) => r.status === 1 && Boolean(r.resultImage)),
    (records) => {
      for (const r of records) {
        if (r.timedOut) return r.errorMsg || `任务 ${r.id} 已超时`;
        if (r.status !== 0 && r.status !== 1) {
          return r.errorMsg || `${r.statusName || "状态异常"} (status=${r.status})`;
        }
        if (r.status === 1 && !r.resultImage) {
          return r.errorMsg || `任务 ${r.id} 返回成功但缺少 resultImage`;
        }
      }
      return null;
    },
    { timeoutMs, intervalMs: pollIntervalMs },
  );

  const images = await Promise.all(
    completed.map(async (rec, i) => {
      const url = rec.resultImage as string;
      const fileName = buildSingleFileName(input.fileName, i, completed.length);
      const downloaded = shouldDownload
        ? await client.downloadImage(url, { outputDir: input.outputDir, fileName })
        : undefined;
      return {
        id: rec.id,
        statusName: rec.statusName,
        url,
        createTime: rec.createTime,
        finishTime: rec.finishTime,
        ...(downloaded ? { downloaded } : {}),
      } satisfies GeneratedImageItem;
    }),
  );

  return { model, aspectRatio, size, quality, images };
}

export interface PollOptions {
  timeoutMs: number;
  intervalMs: number;
  sleep?: (ms: number) => Promise<void>;
}

interface ActiveBatchTask {
  index: number;
  name?: string;
  model: string;
  aspectRatio: string;
  size: string;
  quality: string;
  taskIds: string[];
  submittedAt: number;
  records: Map<string, AiImageRecord>;
}

function buildOrderedBaseName(index: number, name?: string, total = 1): string {
  const width = Math.max(2, String(total).length);
  const prefix = String(index + 1).padStart(width, "0");
  const slug = (name ?? "")
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f\s]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  if (!slug) return prefix;
  // Avoid double prefixes like "03-03-foo" when caller already numbered `name`.
  if (/^\d{1,3}[-_.]/.test(slug)) return slug;
  return `${prefix}-${slug}`;
}

/**
 * Sliding-window batch generation using one shared `/page` poll loop.
 * Isolates per-item failures while failing fast on `YlwriteAuthError`.
 */
export async function batchGenerateImagesSync(
  client: YlwriteClient,
  input: BatchGenerateInput,
  options: { pollIntervalMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<BatchGenerateResult> {
  if (input.items.length === 0) {
    return { total: 0, succeeded: 0, failed: 0, results: [] };
  }

  const concurrency = Math.min(Math.max(input.concurrency ?? 5, 1), 8);
  const timeoutMs = (input.timeoutSec ?? 180) * 1000;
  const shouldDownload = input.download ?? true;
  const pollIntervalMs = options.pollIntervalMs ?? 2_000;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  const needsModelLookup = input.items.some((item) => {
    const m = item.model ?? input.model;
    return !m || !m.includes("/");
  });
  const models = needsModelLookup ? await listImageModels(client) : [];

  const results: BatchImageItemResult[] = new Array(input.items.length);
  const inFlight: ActiveBatchTask[] = [];
  const uploadCache = new Map<string, Promise<string>>();
  let nextIdx = 0;

  while (nextIdx < input.items.length || inFlight.length > 0) {
    while (nextIdx < input.items.length && inFlight.length < concurrency) {
      const slots = Math.min(concurrency - inFlight.length, input.items.length - nextIdx);
      const batchIndices: number[] = [];
      for (let i = 0; i < slots; i++) batchIndices.push(nextIdx++);

      const prepared = await Promise.all(
        batchIndices.map(async (idx) => {
          const item = input.items[idx];
          try {
            const aspectRatio = item.aspectRatio ?? input.aspectRatio ?? "16:9";
            const size = resolveSize(aspectRatio, item.size ?? input.size);
            const quality = item.quality ?? input.quality ?? "medium";
            const model = resolveModelId(item.model ?? input.model, models);
            const imageCount = item.count ?? 1;
            const refUrls = await resolveReferenceImageUrls(
              client,
              item.referenceImages ?? input.referenceImages,
              uploadCache,
            );
            return { idx, item, aspectRatio, size, quality, model, imageCount, refUrls };
          } catch (err) {
            if (err instanceof YlwriteAuthError) throw err;
            results[idx] = {
              index: idx,
              ...(item.name ? { name: item.name } : {}),
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            };
            return null;
          }
        }),
      );

      const launched = await Promise.all(
        prepared.map(async (entry): Promise<ActiveBatchTask | null> => {
          if (!entry) return null;
          const { idx, item, aspectRatio, size, quality, model, imageCount, refUrls } = entry;
          try {
            const endpoint = refUrls.length > 0 ? aiImageConfig.editPath : aiImageConfig.submitPath;
            const payload: Record<string, unknown> = {
              prompt: item.prompt,
              model,
              aspectRatios: [aspectRatio],
              sizes: [size],
              imageCount,
              quality,
              ...(refUrls.length > 0 ? { referenceImages: refUrls } : {}),
            };

            const submitRes = await client.requestJson<ApiEnvelope<string[]>>(endpoint, {
              method: "POST",
              body: JSON.stringify(payload),
            });
            const taskIds = unwrapApi(submitRes, `第 ${idx + 1} 项提交生图`);
            if (!Array.isArray(taskIds) || taskIds.length === 0) {
              throw new Error("未返回任何任务 ID。");
            }
            return {
              index: idx,
              name: item.name,
              model,
              aspectRatio,
              size,
              quality,
              taskIds,
              submittedAt: Date.now(),
              records: new Map(),
            };
          } catch (err) {
            if (err instanceof YlwriteAuthError) throw err;
            results[idx] = {
              index: idx,
              ...(item.name ? { name: item.name } : {}),
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            };
            return null;
          }
        }),
      );

      for (const task of launched) {
        if (task) inFlight.push(task);
      }
    }

    if (inFlight.length === 0) continue;

    await sleep(pollIntervalMs);

    const activeCount = inFlight.reduce((sum, t) => sum + t.taskIds.length, 0);
    const pageSize = Math.min(50, Math.max(20, activeCount + 10));
    const page = await listImages(client, { pageNo: 1, pageSize });
    const byId = new Map(page.list.map((r) => [r.id, r]));

    const stillRunning: ActiveBatchTask[] = [];
    const readyTasks: ActiveBatchTask[] = [];

    for (const task of inFlight) {
      for (const id of task.taskIds) {
        const rec = byId.get(id);
        if (rec) task.records.set(id, rec);
      }

      let failedMsg: string | null = null;
      let allDone = task.records.size === task.taskIds.length;
      for (const id of task.taskIds) {
        const rec = task.records.get(id);
        if (!rec) {
          allDone = false;
          continue;
        }
        if (rec.timedOut) {
          failedMsg = rec.errorMsg || `任务 ${id} 已超时`;
          break;
        }
        if (rec.status !== 0 && rec.status !== 1) {
          failedMsg = rec.errorMsg || `${rec.statusName || "状态异常"} (status=${rec.status})`;
          break;
        }
        if (rec.status === 1 && !rec.resultImage) {
          failedMsg = rec.errorMsg || `任务 ${id} 返回成功但缺少 resultImage`;
          break;
        }
        if (rec.status !== 1) allDone = false;
      }

      if (!failedMsg && !allDone && Date.now() - task.submittedAt >= timeoutMs) {
        failedMsg = `同步等待超时（>${Math.round(timeoutMs / 1000)}s）`;
      }

      if (failedMsg) {
        results[task.index] = {
          index: task.index,
          ...(task.name ? { name: task.name } : {}),
          ok: false,
          model: task.model,
          aspectRatio: task.aspectRatio,
          size: task.size,
          quality: task.quality,
          error: failedMsg,
        };
        continue;
      }

      if (!allDone) {
        stillRunning.push(task);
        continue;
      }

      readyTasks.push(task);
    }

    if (readyTasks.length > 0) {
      await Promise.all(
        readyTasks.map(async (task) => {
          try {
            const baseName = buildOrderedBaseName(task.index, task.name, input.items.length);
            const images = await Promise.all(
              task.taskIds.map(async (id, i) => {
                const rec = task.records.get(id)!;
                const url = rec.resultImage as string;
                const fileName = task.taskIds.length === 1 ? baseName : `${baseName}-${i + 1}`;
                const downloaded = shouldDownload
                  ? await client.downloadImage(url, { outputDir: input.outputDir, fileName })
                  : undefined;
                return {
                  id: rec.id,
                  statusName: rec.statusName,
                  url,
                  createTime: rec.createTime,
                  finishTime: rec.finishTime,
                  ...(downloaded ? { downloaded } : {}),
                } satisfies GeneratedImageItem;
              }),
            );
            results[task.index] = {
              index: task.index,
              ...(task.name ? { name: task.name } : {}),
              ok: true,
              model: task.model,
              aspectRatio: task.aspectRatio,
              size: task.size,
              quality: task.quality,
              images,
            };
          } catch (err) {
            if (err instanceof YlwriteAuthError) throw err;
            results[task.index] = {
              index: task.index,
              ...(task.name ? { name: task.name } : {}),
              ok: false,
              model: task.model,
              aspectRatio: task.aspectRatio,
              size: task.size,
              quality: task.quality,
              error: err instanceof Error ? err.message : String(err),
            };
          }
        }),
      );
    }

    inFlight.length = 0;
    inFlight.push(...stillRunning);
  }

  const succeeded = results.filter((r) => r.ok).length;
  return {
    total: input.items.length,
    succeeded,
    failed: input.items.length - succeeded,
    ...(shouldDownload && input.outputDir ? { outputDir: input.outputDir } : {}),
    results,
  };
}

export async function pollUntilDone<T>(
  pollFn: () => Promise<T>,
  isDone: (value: T) => boolean,
  isFailed: (value: T) => string | null,
  options: PollOptions,
): Promise<T> {
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const deadline = Date.now() + options.timeoutMs;

  while (true) {
    const result = await pollFn();
    const failure = isFailed(result);
    if (failure) {
      throw new Error(`AI 生图任务失败: ${failure}`);
    }
    if (isDone(result)) {
      return result;
    }
    if (Date.now() >= deadline) {
      throw new Error(`AI 生图同步等待超时（>${Math.round(options.timeoutMs / 1000)}s）。`);
    }
    await sleep(options.intervalMs);
  }
}
