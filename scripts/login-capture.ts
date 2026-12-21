import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { chromium, type BrowserContext, type Page, type Request, type Response } from "playwright-core";
import { DEFAULT_ORIGIN, SESSION_FILE, saveSession, type StoredCookie } from "../src/session.js";
import { isAuthHeaderName, parseMaybeJson, redactUrlQuery, sanitizeHeaders, sanitizeJsonValue } from "./sanitize.js";

const TARGET_URL = `${DEFAULT_ORIGIN}/aiImage`;
const SCHEMA_OUTPUT = path.resolve(process.cwd(), "captured-api-schema.json");
const SKIP_PATH_RE = /\.(js|css|map|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|eot)(\?|$)/i;
const SKIP_HOST_RE = /(google-analytics|googletagmanager|hm\.baidu\.com|cnzz\.com|sentry\.io|fonts\.googleapis|fonts\.gstatic)/i;
const SKIP_LOCAL_STORAGE_KEY_RE = /(pass(word|wd)?|pwd|saved_username)/i;

interface CapturedCall {
  timestamp: string;
  pagePath: string;
  method: string;
  url: string;
  path: string;
  queryKeys: string[];
  status: number;
  requestHeaders: Record<string, string>;
  responseContentType: string;
  requestBody: unknown;
  responseBody: unknown;
}

const capturedCalls: CapturedCall[] = [];
const observedAuthHeaders: Record<string, string> = {};
const seenSignatures = new Set<string>();

function detectChromeExecutable(): string | undefined {
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
        ]
      : process.platform === "darwin"
        ? [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
          ]
        : [
            "/usr/bin/google-chrome",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
          ];
  return candidates.find((p) => existsSync(p));
}

async function persistSession(context: BrowserContext, page: Page): Promise<void> {
  const rawCookies = await context.cookies(DEFAULT_ORIGIN);
  const cookies: StoredCookie[] = rawCookies.map((c) => ({
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path,
    expires: c.expires,
    httpOnly: c.httpOnly,
    secure: c.secure,
  }));

  let localStorageData: Record<string, string> = {};
  if (!page.isClosed()) {
    try {
      const origin = new URL(page.url()).origin;
      if (origin !== DEFAULT_ORIGIN) return;
      localStorageData = await page.evaluate(() => {
        const out: Record<string, string> = {};
        for (let i = 0; i < window.localStorage.length; i++) {
          const k = window.localStorage.key(i);
          if (k) out[k] = window.localStorage.getItem(k) ?? "";
        }
        return out;
      });
      for (const k of Object.keys(localStorageData)) {
        if (SKIP_LOCAL_STORAGE_KEY_RE.test(k)) delete localStorageData[k];
      }
    } catch {
      // Ignore evaluation errors during navigation or close.
    }
  }

  await saveSession({
    origin: DEFAULT_ORIGIN,
    updatedAt: new Date().toISOString(),
    cookies,
    authHeaders: { ...observedAuthHeaders },
    localStorage: localStorageData,
  });
}

async function persistSchema(): Promise<void> {
  const payload = {
    origin: DEFAULT_ORIGIN,
    capturedAt: new Date().toISOString(),
    note: "已自动脱敏：密码、验证码、Cookie、Token、手机号等敏感值已被掩码，仅保留接口路径与数据结构。",
    observedAuthHeaderNames: Object.keys(observedAuthHeaders),
    calls: capturedCalls,
  };
  await writeFile(SCHEMA_OUTPUT, JSON.stringify(payload, null, 2), "utf8");
}

function recordAuthHeaders(req: Request): void {
  const rawUrl = req.url();
  let host = "";
  try {
    host = new URL(rawUrl).hostname;
  } catch {
    return;
  }
  if (SKIP_HOST_RE.test(host)) return;
  if (host !== "ylwrite.com" && !host.endsWith(".ylwrite.com")) return;
  const headers = req.headers();
  for (const [rawKey, value] of Object.entries(headers)) {
    const key = rawKey.toLowerCase();
    if (key === "cookie") continue; // Cookies are persisted via context.cookies()
    if (isAuthHeaderName(key) && value) {
      observedAuthHeaders[key] = value;
    }
  }
}

function extractMultipartFields(req: Request): Record<string, string> | null {
  const ct = req.headers()["content-type"] || "";
  if (!ct.toLowerCase().includes("multipart/form-data")) return null;
  const buf = req.postDataBuffer();
  if (!buf) return { _multipart: "binary (no buffer)" };
  const text = buf.toString("latin1");
  const fields: Record<string, string> = {};
  const re = /Content-Disposition:\s*form-data;\s*name="([^"]+)"(?:;\s*filename="([^"]*)")?/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    fields[match[1]] = match[2] !== undefined ? `<file:${match[2]}>` : "<field>";
  }
  return Object.keys(fields).length > 0 ? fields : { _multipart: "binary" };
}

async function handleResponse(res: Response, context: BrowserContext, page: Page): Promise<void> {
  const req = res.request();
  const type = req.resourceType();
  if (type !== "xhr" && type !== "fetch") return;

  const rawUrl = req.url();
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return;
  }
  if (SKIP_HOST_RE.test(parsedUrl.hostname)) return;
  if (SKIP_PATH_RE.test(parsedUrl.pathname)) return;
  if (/login|captcha|logout/i.test(parsedUrl.pathname)) return;

  recordAuthHeaders(req);

  const method = req.method();
  const status = res.status();
  const reqCt = req.headers()["content-type"] || "";
  const multipartFields = extractMultipartFields(req);
  let reqBodySanitized: unknown = null;
  if (multipartFields) {
    reqBodySanitized = multipartFields;
  } else if (method === "PUT" && /^image\//i.test(reqCt)) {
    reqBodySanitized = `<binary:${reqCt}>`;
  } else {
    const reqPostRaw = req.postData() ?? "";
    reqBodySanitized = reqPostRaw ? sanitizeJsonValue(parseMaybeJson(reqPostRaw)) : null;
  }

  let resText = "";
  const contentType = res.headers()["content-type"] || "";
  if (contentType.includes("json") || contentType.includes("text")) {
    try {
      resText = await res.text();
    } catch {
      resText = "";
    }
  }
  const resBodySanitized = resText ? sanitizeJsonValue(parseMaybeJson(resText)) : null;

  const pagePath = page.isClosed() ? "" : (() => {
    try {
      return new URL(page.url()).pathname;
    } catch {
      return "";
    }
  })();

  const call: CapturedCall = {
    timestamp: new Date().toISOString(),
    pagePath,
    method,
    url: redactUrlQuery(rawUrl),
    path: parsedUrl.pathname,
    queryKeys: Array.from(parsedUrl.searchParams.keys()),
    status,
    requestHeaders: sanitizeHeaders(req.headers()),
    responseContentType: contentType,
    requestBody: reqBodySanitized,
    responseBody: resBodySanitized,
  };

  // Deduplicate identical endpoint+status shapes while keeping distinct request types.
  const sig = `${method} ${parsedUrl.origin}${parsedUrl.pathname} ${status} ${JSON.stringify(Object.keys((reqBodySanitized && typeof reqBodySanitized === "object" ? reqBodySanitized : {}) as Record<string, unknown>))}`;
  if (!seenSignatures.has(sig)) {
    seenSignatures.add(sig);
    capturedCalls.push(call);
    console.log(`[captured] ${method} ${parsedUrl.origin}${parsedUrl.pathname} -> HTTP ${status}`);
    await persistSchema();
    await persistSession(context, page).catch(() => {});
  }
}

async function main() {
  const executablePath = detectChromeExecutable();
  console.log("========================================");
  console.log(" 阅灵 (ylwrite.com) 一次性登录与接口采样");
  console.log("========================================");
  console.log("1. 即将弹出浏览器并打开 /aiImage。");
  console.log("2. 请手动输入账号、密码、验证码完成登录。");
  console.log("3. 登录后停留在 /aiImage，点开模型/比例等选项（可按需测试一次生图）。");
  console.log("4. 完成后回到终端按 Enter（或直接关闭浏览器窗口）保存凭证与脱敏接口结构。\n");

  const browser = await chromium.launch({
    headless: false,
    ...(executablePath ? { executablePath } : { channel: "chrome" }),
  });

  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  // Pre-seed browser localStorage on the ylwrite origin so an existing token can be reused without re-login.
  const existingSession = await import("../src/session.js").then((m) => m.loadSession());
  if (existingSession && Object.keys(existingSession.localStorage).length > 0) {
    await context.addInitScript(
      ({ origin, entries }) => {
        if (window.location.origin !== origin) return;
        for (const [k, v] of Object.entries(entries)) {
          try {
            if (!window.localStorage.getItem(k)) window.localStorage.setItem(k, v);
          } catch {
            // ignore
          }
        }
      },
      { origin: DEFAULT_ORIGIN, entries: existingSession.localStorage },
    );
  }

  const page = await context.newPage();

  let saving = false;
  let finished = false;

  const finalize = async (reason: string) => {
    if (finished || saving) return;
    saving = true;
    try {
      await persistSchema();
      await persistSession(context, page).catch(() => {});
      console.log(`\n[done] (${reason})`);
      console.log(`- 登录凭证已保存至: ${SESSION_FILE}`);
      console.log(`- 脱敏接口结构已保存至: ${SCHEMA_OUTPUT}（共记录 ${capturedCalls.length} 条去重接口）`);
      console.log(`- 观测到的认证 Header 名称: ${Object.keys(observedAuthHeaders).join(", ") || "(仅 Cookie / localStorage)"}`);
    } finally {
      finished = true;
      await browser.close().catch(() => {});
      process.exit(0);
    }
  };

  page.on("response", (res) => {
    handleResponse(res, context, page).catch((err) => {
      console.error("[capture warn]", err instanceof Error ? err.message : String(err));
    });
  });

  // Save session as soon as the user navigates away from /login.
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) return;
    const url = frame.url();
    if (url.startsWith(DEFAULT_ORIGIN) && !url.includes("/login")) {
      persistSession(context, page).catch(() => {});
    }
  });

  page.on("close", () => {
    void finalize("浏览器窗口已关闭");
  });

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.once("line", () => {
    rl.close();
    void finalize("终端按下 Enter");
  });

  await page.goto(TARGET_URL, { waitUntil: "domcontentloaded" });
  console.log("[ready] 浏览器已打开，等待你登录并操作 /aiImage ...");
}

main().catch((err) => {
  console.error("[login-capture error]", err);
  process.exit(1);
});
