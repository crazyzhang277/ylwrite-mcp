import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_API_ORIGIN,
  DEFAULT_OUTPUT_DIR,
  buildCookieHeader,
  loadSession,
  type SessionData,
} from "./session.js";

export class YlwriteAuthError extends Error {
  constructor(message = "阅灵登录态缺失或已过期，请先在项目目录运行 npm run login 重新登录。") {
    super(message);
    this.name = "YlwriteAuthError";
  }
}

export interface DownloadedImage {
  url: string;
  filePath: string;
  bytes: number;
  contentType: string;
}

const CONTENT_TYPE_EXT: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/bmp": ".bmp",
};

const EXT_CONTENT_TYPE: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
};

export class YlwriteClient {
  private readonly defaultTimeoutMs: number;
  private readonly sessionFile?: string;

  constructor(options: { defaultTimeoutMs?: number; sessionFile?: string } = {}) {
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 30_000;
    this.sessionFile = options.sessionFile;
  }

  async requireSession(): Promise<SessionData> {
    const session = await loadSession(this.sessionFile);
    if (!session) throw new YlwriteAuthError();
    return session;
  }

  async requestJson<T>(
    urlPath: string,
    init: RequestInit & { timeoutMs?: number } = {},
  ): Promise<T> {
    const session = await this.requireSession();
    const url = /^https?:\/\//i.test(urlPath)
      ? new URL(urlPath)
      : new URL(urlPath, DEFAULT_API_ORIGIN);
    const headers = this.buildHeaders(session, url, init.headers);
    if (init.body && !headers.has("content-type") && typeof init.body === "string") {
      headers.set("content-type", "application/json");
    }

    const res = await fetch(url, {
      ...init,
      headers,
      redirect: "manual",
      signal: init.signal ?? AbortSignal.timeout(init.timeoutMs ?? this.defaultTimeoutMs),
    });

    if (res.status === 401 || res.status === 403) {
      throw new YlwriteAuthError(`接口返回 HTTP ${res.status}，登录态可能已失效，请运行 npm run login。`);
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location") || "";
      if (location.includes("/login")) {
        throw new YlwriteAuthError("请求被重定向到 /login，请运行 npm run login 更新登录态。");
      }
      throw new Error(`Unexpected redirect (${res.status}) to ${location}`);
    }

    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} on ${url.pathname}: ${text.slice(0, 300)}`);
    }

    try {
      const parsed = JSON.parse(text) as T;
      if (
        parsed &&
        typeof parsed === "object" &&
        "code" in parsed &&
        (parsed as { code?: unknown }).code === 401
      ) {
        const msg = (parsed as { msg?: unknown }).msg;
        throw new YlwriteAuthError(
          `业务返回未登录 (code=401${typeof msg === "string" && msg ? `: ${msg}` : ""})，请运行 npm run login 重新登录。`,
        );
      }
      return parsed;
    } catch (err) {
      if (err instanceof YlwriteAuthError) throw err;
      throw new Error(`Expected JSON response from ${url.pathname}, got: ${text.slice(0, 200)}`);
    }
  }

  async uploadFile<T>(
    urlPath: string,
    filePath: string,
    options: { fieldName?: string; timeoutMs?: number } = {},
  ): Promise<T> {
    const resolvedPath = path.resolve(filePath);
    const buf = await readFile(resolvedPath);
    if (buf.length === 0) {
      throw new Error(`Cannot upload empty file: ${resolvedPath}`);
    }
    const ext = path.extname(resolvedPath).toLowerCase();
    const mimeType = EXT_CONTENT_TYPE[ext] || "application/octet-stream";
    const form = new FormData();
    form.append(
      options.fieldName ?? "file",
      new Blob([buf], { type: mimeType }),
      path.basename(resolvedPath),
    );
    return this.requestJson<T>(urlPath, {
      method: "POST",
      body: form,
      timeoutMs: options.timeoutMs ?? 60_000,
    });
  }

  async downloadImage(
    imageUrl: string,
    options: { outputDir?: string; fileName?: string; timeoutMs?: number } = {},
  ): Promise<DownloadedImage> {
    const parsedUrl = new URL(imageUrl);
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new Error(`Unsupported image URL protocol: ${parsedUrl.protocol}`);
    }

    const session = await loadSession(this.sessionFile);
    const headers = new Headers();
    const isYlwriteHost =
      parsedUrl.hostname === "ylwrite.com" || parsedUrl.hostname.endsWith(".ylwrite.com");
    if (session && isYlwriteHost) {
      const cookieHeader = buildCookieHeader(session, parsedUrl);
      if (cookieHeader) headers.set("cookie", cookieHeader);
      for (const [k, v] of Object.entries(session.authHeaders)) {
        headers.set(k, v);
      }
    }

    const res = await fetch(parsedUrl, {
      headers,
      signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
    });
    if (res.status === 401 || res.status === 403) {
      throw new YlwriteAuthError(`下载图片返回 HTTP ${res.status}，登录态可能已失效。`);
    }
    if (!res.ok) {
      throw new Error(`Failed to download image (HTTP ${res.status}): ${parsedUrl.origin}${parsedUrl.pathname}`);
    }

    const contentType = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) {
      throw new Error("Downloaded image is empty (0 bytes).");
    }

    const outputDir = path.resolve(options.outputDir || DEFAULT_OUTPUT_DIR);
    await mkdir(outputDir, { recursive: true });

    const ext = CONTENT_TYPE_EXT[contentType] || safeExtFromUrl(parsedUrl) || ".png";
    const safeName = sanitizeFileName(options.fileName, ext);
    const filePath = path.join(outputDir, safeName);

    await writeFile(filePath, buf);
    return {
      url: imageUrl,
      filePath,
      bytes: buf.length,
      contentType: contentType || "application/octet-stream",
    };
  }

  private buildHeaders(session: SessionData, targetUrl: URL, extra?: HeadersInit): Headers {
    const headers = new Headers(extra);
    if (!headers.has("accept")) headers.set("accept", "application/json, text/plain, */*");
    const cookieHeader = buildCookieHeader(session, targetUrl);
    if (cookieHeader && !headers.has("cookie")) headers.set("cookie", cookieHeader);
    for (const [k, v] of Object.entries(session.authHeaders)) {
      if (!headers.has(k)) headers.set(k, v);
    }
    if (!headers.has("authorization") && session.localStorage.token) {
      const raw = session.localStorage.token.trim();
      if (raw) headers.set("authorization", /^bearer\s+/i.test(raw) ? raw : `Bearer ${raw}`);
    }
    if (!headers.has("origin")) headers.set("origin", session.origin);
    if (!headers.has("referer")) headers.set("referer", `${session.origin}/`);
    return headers;
  }
}

function safeExtFromUrl(url: URL): string {
  const ext = path.extname(url.pathname).toLowerCase();
  return /^\.(png|jpe?g|webp|gif|bmp)$/.test(ext) ? ext : "";
}

export function sanitizeFileName(requested: string | undefined, fallbackExt: string): string {
  if (!requested) {
    return `ylwrite-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${fallbackExt}`;
  }
  const base = path.basename(requested).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim();
  if (!base || base === "." || base === "..") {
    throw new Error(`Invalid fileName: ${requested}`);
  }
  const ext = path.extname(base);
  return /^\.(png|jpe?g|webp|gif|bmp)$/i.test(ext) ? base : `${base}${fallbackExt}`;
}
