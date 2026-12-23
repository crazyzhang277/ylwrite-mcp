import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const DEFAULT_ORIGIN = "https://www.ylwrite.com";
export const DEFAULT_API_ORIGIN = "https://api.ylwrite.com";
export const SESSION_DIR = path.join(os.homedir(), ".ylwrite-mcp");
export const SESSION_FILE = process.env.YLWRITE_SESSION_FILE || path.join(SESSION_DIR, "session.json");
export const DEFAULT_OUTPUT_DIR =
  process.env.YLWRITE_OUTPUT_DIR || path.join(os.homedir(), "Downloads");

export interface StoredCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
}

export interface SessionData {
  origin: string;
  updatedAt: string;
  cookies: StoredCookie[];
  authHeaders: Record<string, string>;
  localStorage: Record<string, string>;
}

export interface SessionSummary {
  sessionFile: string;
  exists: boolean;
  origin?: string;
  updatedAt?: string;
  cookieNames: string[];
  authHeaderNames: string[];
  localStorageKeys: string[];
  defaultOutputDir: string;
  expiredCookies: string[];
}

export async function loadSession(filePath = SESSION_FILE): Promise<SessionData | null> {
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<SessionData>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      origin: typeof parsed.origin === "string" && parsed.origin ? parsed.origin : DEFAULT_ORIGIN,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      cookies: Array.isArray(parsed.cookies) ? parsed.cookies : [],
      authHeaders: isStringRecord(parsed.authHeaders) ? parsed.authHeaders : {},
      localStorage: isStringRecord(parsed.localStorage) ? parsed.localStorage : {},
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

export async function saveSession(data: SessionData, filePath = SESSION_FILE): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
}

export function buildCookieHeader(session: SessionData, targetUrl: URL): string {
  const nowSec = Date.now() / 1000;
  const host = targetUrl.hostname.toLowerCase();
  const pairs: string[] = [];

  for (const cookie of session.cookies) {
    if (!cookie.name) continue;
    if (typeof cookie.expires === "number" && cookie.expires > 0 && cookie.expires < nowSec) {
      continue;
    }
    const domain = (cookie.domain || "").replace(/^\./, "").toLowerCase();
    if (domain && host !== domain && !host.endsWith(`.${domain}`)) {
      continue;
    }
    if (cookie.path && !targetUrl.pathname.startsWith(cookie.path)) {
      continue;
    }
    pairs.push(`${cookie.name}=${cookie.value}`);
  }
  return pairs.join("; ");
}

export async function summarizeSession(filePath = SESSION_FILE): Promise<SessionSummary> {
  const session = await loadSession(filePath);
  if (!session) {
    return {
      sessionFile: filePath,
      exists: false,
      cookieNames: [],
      authHeaderNames: [],
      localStorageKeys: [],
      defaultOutputDir: DEFAULT_OUTPUT_DIR,
      expiredCookies: [],
    };
  }

  const nowSec = Date.now() / 1000;
  const expiredCookies = session.cookies
    .filter((c) => typeof c.expires === "number" && c.expires > 0 && c.expires < nowSec)
    .map((c) => c.name);

  return {
    sessionFile: filePath,
    exists: true,
    origin: session.origin,
    updatedAt: session.updatedAt,
    cookieNames: session.cookies.map((c) => c.name),
    authHeaderNames: Object.keys(session.authHeaders),
    localStorageKeys: Object.keys(session.localStorage),
    defaultOutputDir: DEFAULT_OUTPUT_DIR,
    expiredCookies,
  };
}

function isStringRecord(val: unknown): val is Record<string, string> {
  if (!val || typeof val !== "object" || Array.isArray(val)) return false;
  return Object.values(val).every((v) => typeof v === "string");
}
