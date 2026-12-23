import { readFile } from "node:fs/promises";
import path from "node:path";
import { SESSION_DIR } from "../session.js";

export const CONFIG_FILE = process.env.YLWRITE_CONFIG_FILE || path.join(SESSION_DIR, "config.json");

export type ReferenceProvider = "pexels" | "unsplash" | "pixabay" | "wikimedia" | "openverse";

export interface ReferenceKeys {
  pexelsApiKey?: string;
  unsplashAccessKey?: string;
  pixabayApiKey?: string;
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

const USER_AGENT = "ylwrite-mcp/0.8.0 (https://github.com/crazyzhang277/ylwrite-mcp)";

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
      if (typeof parsed.pixabayApiKey === "string") {
        fileCfg.pixabayApiKey = parsed.pixabayApiKey.trim();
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
    pixabayApiKey: process.env.PIXABAY_API_KEY?.trim() || fileCfg.pixabayApiKey || undefined,
  };
}

function pickProvider(
  requested: SearchReferencesInput["provider"],
  keys: ReferenceKeys,
): ReferenceProvider {
  if (requested === "wikimedia" || requested === "openverse") {
    return requested;
  }
  if (requested === "pexels") {
    if (!keys.pexelsApiKey) {
      throw new Error(
        `未配置 Pexels API Key。请设置 PEXELS_API_KEY 或在 ${CONFIG_FILE} 写入 {"pexelsApiKey":"..."}（也可改用免 Key 的 openverse / wikimedia）。`,
      );
    }
    return "pexels";
  }
  if (requested === "unsplash") {
    if (!keys.unsplashAccessKey) {
      throw new Error(
        `未配置 Unsplash Access Key。请设置 UNSPLASH_ACCESS_KEY 或在 ${CONFIG_FILE} 写入 {"unsplashAccessKey":"..."}（免费申请：https://unsplash.com/developers）。`,
      );
    }
    return "unsplash";
  }
  if (requested === "pixabay") {
    if (!keys.pixabayApiKey) {
      throw new Error(
        `未配置 Pixabay API Key。请设置 PIXABAY_API_KEY 或在 ${CONFIG_FILE} 写入 {"pixabayApiKey":"..."}（免费申请：https://pixabay.com/api/docs/）。`,
      );
    }
    return "pixabay";
  }
  if (keys.pexelsApiKey) return "pexels";
  if (keys.unsplashAccessKey) return "unsplash";
  if (keys.pixabayApiKey) return "pixabay";
  // Zero-config fallback so new users can search immediately without registering any API key.
  return "openverse";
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

interface PixabayHit {
  id: number | string;
  pageURL?: string;
  tags?: string;
  user?: string;
  imageWidth?: number;
  imageHeight?: number;
  webformatURL?: string;
  largeImageURL?: string;
}

interface WikimediaPage {
  pageid?: number;
  title?: string;
  imageinfo?: Array<{
    url?: string;
    thumburl?: string;
    width?: number;
    height?: number;
    mime?: string;
    descriptionurl?: string;
  }>;
}

interface OpenverseResult {
  id: string;
  title?: string | null;
  creator?: string | null;
  width?: number | null;
  height?: number | null;
  url?: string;
  thumbnail?: string | null;
  foreign_landing_url?: string | null;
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

  if (provider === "unsplash") {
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

  if (provider === "pixabay") {
    // Pixabay rejects per_page < 3.
    const apiPerPage = Math.max(3, perPage);
    const qs = new URLSearchParams({
      key: keys.pixabayApiKey!,
      q: input.query,
      image_type: "photo",
      per_page: String(apiPerPage),
    });
    if (input.orientation === "landscape") qs.set("orientation", "horizontal");
    else if (input.orientation === "portrait") qs.set("orientation", "vertical");
    const res = await fetchFn(`https://pixabay.com/api/?${qs.toString()}`, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`Pixabay API 返回 HTTP ${res.status}（请检查 Key 是否有效或是否触发限流）。`);
    }
    const data = (await res.json()) as { totalHits?: number; hits?: PixabayHit[] };
    const items: ReferenceImageItem[] = (data.hits ?? []).slice(0, perPage).map((p) => ({
      id: String(p.id),
      title: (p.tags || "").trim(),
      photographer: p.user || "",
      size: p.imageWidth && p.imageHeight ? `${p.imageWidth}x${p.imageHeight}` : "",
      previewUrl: p.webformatURL || p.largeImageURL || "",
      downloadUrl: p.largeImageURL || p.webformatURL || "",
      pageUrl: p.pageURL || "",
    }));
    return { provider: "pixabay", total: data.totalHits ?? items.length, items };
  }

  if (provider === "wikimedia") {
    const qs = new URLSearchParams({
      action: "query",
      generator: "search",
      gsrnamespace: "6",
      gsrsearch: `${input.query} filetype:bitmap`,
      gsrlimit: String(Math.min(perPage * 2, 40)),
      prop: "imageinfo",
      iiprop: "url|size|mime",
      iiurlwidth: "800",
      format: "json",
    });
    const res = await fetchFn(`https://commons.wikimedia.org/w/api.php?${qs.toString()}`, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`Wikimedia Commons API 返回 HTTP ${res.status}。`);
    }
    const data = (await res.json()) as {
      error?: { code?: string; info?: string };
      query?: { pages?: Record<string, WikimediaPage> };
    };
    if (data.error) {
      throw new Error(
        `Wikimedia Commons 搜索暂不可用 (${data.error.code || "error"}): ${data.error.info || "请稍后重试或改用 openverse / unsplash"}`,
      );
    }
    const items: ReferenceImageItem[] = [];
    for (const page of Object.values(data.query?.pages ?? {})) {
      const info = page.imageinfo?.[0];
      if (!info?.url || !info.mime || !/^image\/(jpeg|png|webp)$/i.test(info.mime)) continue;
      items.push({
        id: String(page.pageid ?? ""),
        title: (page.title || "").replace(/^File:/i, "").trim(),
        photographer: "Wikimedia Commons",
        size: info.width && info.height ? `${info.width}x${info.height}` : "",
        previewUrl: info.thumburl || info.url,
        downloadUrl: info.url,
        pageUrl: info.descriptionurl || info.url,
      });
      if (items.length >= perPage) break;
    }
    return { provider: "wikimedia", total: items.length, items };
  }

  // Openverse (zero-key CC multi-source search)
  const qs = new URLSearchParams({ q: input.query, page_size: String(perPage) });
  if (input.orientation === "portrait") qs.set("aspect_ratio", "tall");
  else if (input.orientation === "landscape") qs.set("aspect_ratio", "wide");
  else if (input.orientation === "square") qs.set("aspect_ratio", "square");
  const res = await fetchFn(`https://api.openverse.org/v1/images/?${qs.toString()}`, {
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Openverse API 返回 HTTP ${res.status}（可能是匿名限流，可稍后重试或配置 Unsplash/Pixabay Key）。`);
  }
  const data = (await res.json()) as { result_count?: number; results?: OpenverseResult[] };
  const items: ReferenceImageItem[] = (data.results ?? []).map((p) => ({
    id: String(p.id),
    title: (p.title || "").trim(),
    photographer: p.creator || "",
    size: p.width && p.height ? `${p.width}x${p.height}` : "",
    previewUrl: p.thumbnail || p.url || "",
    downloadUrl: p.url || p.thumbnail || "",
    pageUrl: p.foreign_landing_url || p.url || "",
  }));
  return { provider: "openverse", total: data.result_count ?? items.length, items };
}
