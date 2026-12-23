import { readFile } from "node:fs/promises";
import path from "node:path";
import { SESSION_DIR } from "../session.js";

export const CONFIG_FILE = process.env.YLWRITE_CONFIG_FILE || path.join(SESSION_DIR, "config.json");

export type ReferenceProvider = "pexels" | "unsplash";

export interface ReferenceKeys {
  pexelsApiKey?: string;
  unsplashAccessKey?: string;
}

export interface SearchReferencesInput {
  query: string;
  provider?: "auto" | ReferenceProvider;
  perPage?: number;
  orientation?: "portrait" | "landscape" | "square";
}

export interface ReferenceImageItem {
  id: string;
  title: string;
  photographer: string;
  size: string;
  previewUrl: string;
  downloadUrl: string;
  pageUrl: string;
}

export interface SearchReferencesResult {
  provider: ReferenceProvider;
  total: number;
  items: ReferenceImageItem[];
}

export async function loadReferenceKeys(configFile = CONFIG_FILE): Promise<ReferenceKeys> {
  let fileCfg: Partial<ReferenceKeys> = {};
  try {
    const raw = await readFile(configFile, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && typeof parsed === "object") {
      if (typeof parsed.pexelsApiKey === "string") fileCfg.pexelsApiKey = parsed.pexelsApiKey.trim();
      if (typeof parsed.unsplashAccessKey === "string") {
        fileCfg.unsplashAccessKey = parsed.unsplashAccessKey.trim();
      }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw err;
    }
  }

  return {
    pexelsApiKey: process.env.PEXELS_API_KEY?.trim() || fileCfg.pexelsApiKey || undefined,
    unsplashAccessKey:
      process.env.UNSPLASH_ACCESS_KEY?.trim() || fileCfg.unsplashAccessKey || undefined,
  };
}

function pickProvider(
  requested: SearchReferencesInput["provider"],
  keys: ReferenceKeys,
): ReferenceProvider {
  if (requested === "pexels") {
    if (!keys.pexelsApiKey) {
      throw new Error(
        `未配置 Pexels API Key。请在环境变量设置 PEXELS_API_KEY，或在 ${CONFIG_FILE} 写入 {"pexelsApiKey":"..."}（免费申请：https://www.pexels.com/api/）。`,
      );
    }
    return "pexels";
  }
  if (requested === "unsplash") {
    if (!keys.unsplashAccessKey) {
      throw new Error(
        `未配置 Unsplash Access Key。请在环境变量设置 UNSPLASH_ACCESS_KEY，或在 ${CONFIG_FILE} 写入 {"unsplashAccessKey":"..."}（免费申请：https://unsplash.com/developers）。`,
      );
    }
    return "unsplash";
  }
  if (keys.pexelsApiKey) return "pexels";
  if (keys.unsplashAccessKey) return "unsplash";
  throw new Error(
    `未配置参考图图库 API Key。请设置环境变量 PEXELS_API_KEY / UNSPLASH_ACCESS_KEY，或在 ${CONFIG_FILE} 写入 {"pexelsApiKey":"..."} 或 {"unsplashAccessKey":"..."}（二者填其一即可）。`,
  );
}

interface PexelsPhoto {
  id: number | string;
  width?: number;
  height?: number;
  url?: string;
  photographer?: string;
  alt?: string;
  src?: { original?: string; large2x?: string; large?: string; medium?: string };
}

interface UnsplashPhoto {
  id: string;
  width?: number;
  height?: number;
  alt_description?: string | null;
  description?: string | null;
  user?: { name?: string };
  links?: { html?: string };
  urls?: { full?: string; regular?: string; small?: string };
}

export async function searchReferences(
  input: SearchReferencesInput,
  options: { fetchImpl?: typeof fetch; keys?: ReferenceKeys; timeoutMs?: number } = {},
): Promise<SearchReferencesResult> {
  const keys = options.keys ?? (await loadReferenceKeys());
  const provider = pickProvider(input.provider ?? "auto", keys);
  const perPage = Math.min(Math.max(input.perPage ?? 6, 1), 20);
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;

  if (provider === "pexels") {
    const qs = new URLSearchParams({ query: input.query, per_page: String(perPage) });
    if (input.orientation) qs.set("orientation", input.orientation);
    const res = await fetchFn(`https://api.pexels.com/v1/search?${qs.toString()}`, {
      headers: { Authorization: keys.pexelsApiKey! },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`Pexels API 返回 HTTP ${res.status}（请检查 Key 是否有效或是否触发限流）。`);
    }
    const data = (await res.json()) as { total_results?: number; photos?: PexelsPhoto[] };
    const items: ReferenceImageItem[] = (data.photos ?? []).map((p) => ({
      id: String(p.id),
      title: (p.alt || "").trim(),
      photographer: p.photographer || "",
      size: p.width && p.height ? `${p.width}x${p.height}` : "",
      previewUrl: p.src?.medium || p.src?.large || p.src?.original || "",
      downloadUrl: p.src?.large2x || p.src?.large || p.src?.original || "",
      pageUrl: p.url || "",
    }));
    return { provider: "pexels", total: data.total_results ?? items.length, items };
  }

  const qs = new URLSearchParams({ query: input.query, per_page: String(perPage) });
  if (input.orientation) {
    qs.set("orientation", input.orientation === "square" ? "squarish" : input.orientation);
  }
  const res = await fetchFn(`https://api.unsplash.com/search/photos?${qs.toString()}`, {
    headers: { Authorization: `Client-ID ${keys.unsplashAccessKey!}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Unsplash API 返回 HTTP ${res.status}（请检查 Key 是否有效或是否触发限流）。`);
  }
  const data = (await res.json()) as { total?: number; results?: UnsplashPhoto[] };
  const items: ReferenceImageItem[] = (data.results ?? []).map((p) => ({
    id: String(p.id),
    title: (p.alt_description || p.description || "").trim(),
    photographer: p.user?.name || "",
    size: p.width && p.height ? `${p.width}x${p.height}` : "",
    previewUrl: p.urls?.small || p.urls?.regular || "",
    downloadUrl: p.urls?.regular || p.urls?.full || "",
    pageUrl: p.links?.html || "",
  }));
  return { provider: "unsplash", total: data.total ?? items.length, items };
}
