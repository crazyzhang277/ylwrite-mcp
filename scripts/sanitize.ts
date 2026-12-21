const SENSITIVE_KEY_RE =
  /(pass(word|wd)?|pwd|captcha|verify|secret|token|auth|cookie|session|sign(ature)?|phone|mobile|email|id_?card|credential|apikey|api_?key)/i;

const SENSITIVE_HEADER_RE =
  /^(authorization|cookie|set-cookie|proxy-authorization|x-.*(token|auth|key|sign|session)|token|satoken|access-token)$/i;

export function isAuthHeaderName(name: string): boolean {
  return SENSITIVE_HEADER_RE.test(name.trim());
}

export function sanitizeHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rawKey, value] of Object.entries(headers)) {
    const key = rawKey.toLowerCase();
    if (key.startsWith(":")) continue;
    if (SENSITIVE_HEADER_RE.test(key)) {
      out[key] = "<REDACTED>";
    } else if (["content-type", "accept", "x-requested-with", "referer", "origin"].includes(key)) {
      out[key] = key === "referer" ? redactUrlQuery(value) : value;
    } else {
      out[key] = value.length > 60 ? `<string:len=${value.length}>` : value;
    }
  }
  return out;
}

export function redactUrlQuery(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    for (const key of Array.from(u.searchParams.keys())) {
      if (SENSITIVE_KEY_RE.test(key)) {
        u.searchParams.set(key, "<REDACTED>");
      }
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

export function sanitizeJsonValue(value: unknown, keyName = "", depth = 0): unknown {
  if (depth > 8) return "<MAX_DEPTH>";
  if (value === null || value === undefined) return value;

  if (SENSITIVE_KEY_RE.test(keyName)) {
    if (typeof value === "boolean" || typeof value === "number") return value;
    if (typeof value === "string") return value ? `<REDACTED:len=${value.length}>` : "";
    return "<REDACTED>";
  }

  if (typeof value === "string") {
    if (/^bearer\s+/i.test(value)) return "Bearer <REDACTED>";
    if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) {
      return `<JWT:len=${value.length}>`;
    }
    if (/^https?:\/\//i.test(value)) {
      return redactUrlQuery(value);
    }
    if (value.length > 120) {
      return `<string:len=${value.length}>`;
    }
    return value;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return [];
    const sample = value.slice(0, 3).map((item) => sanitizeJsonValue(item, keyName, depth + 1));
    if (value.length > 3) {
      sample.push(`<+${value.length - 3} more items>`);
    }
    return sample;
  }

  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeJsonValue(v, k, depth + 1);
    }
    return out;
  }

  return `<${typeof value}>`;
}

export function parseMaybeJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return `<non-json:len=${trimmed.length}>`;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return `<invalid-json:len=${trimmed.length}>`;
  }
}
