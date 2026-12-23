import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { sanitizeHeaders, sanitizeJsonValue, redactUrlQuery } from "../scripts/sanitize.js";
import { YlwriteAuthError, sanitizeFileName, type YlwriteClient } from "../src/client.js";
import {
  batchGenerateImagesSync,
  generateImageSync,
  listImageModels,
  pollUntilDone,
  resolveModelId,
  resolveSize,
  unwrapApi,
  uploadReferenceImage,
} from "../src/modules/ai-image.js";
import { loadReferenceKeys, searchReferences } from "../src/modules/references.js";
import { parseBatchItems } from "../src/tools/register.js";
import { DEFAULT_OUTPUT_DIR, buildCookieHeader, loadSession, saveSession, summarizeSession } from "../src/session.js";

test("session save/load/summarize masks secrets and filters expired cookies", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ylwrite-test-"));
  const file = path.join(dir, "session.json");
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    await saveSession(
      {
        origin: "https://www.ylwrite.com",
        updatedAt: "2026-12-21T00:00:00.000Z",
        cookies: [
          { name: "sid", value: "super-secret-value", domain: ".ylwrite.com", path: "/", expires: nowSec + 3600 },
          { name: "old", value: "expired", domain: ".ylwrite.com", path: "/", expires: nowSec - 60 },
        ],
        authHeaders: { authorization: "Bearer secret-jwt" },
        localStorage: { token: "ls-secret" },
      },
      file,
    );

    const loaded = await loadSession(file);
    assert.ok(loaded);
    if (!process.env.YLWRITE_OUTPUT_DIR) {
      assert.equal(DEFAULT_OUTPUT_DIR, path.join(os.homedir(), "Downloads"));
    }
    assert.equal(
      buildCookieHeader(loaded, new URL("https://www.ylwrite.com/api/image")),
      "sid=super-secret-value",
    );

    const summary = await summarizeSession(file);
    assert.equal(summary.exists, true);
    assert.deepEqual(summary.expiredCookies, ["old"]);
    const raw = JSON.stringify(summary);
    assert.ok(!raw.includes("super-secret-value"));
    assert.ok(!raw.includes("secret-jwt"));
    assert.ok(!raw.includes("ls-secret"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("sanitize helpers redact headers, tokens, passwords, and query secrets", () => {
  const headers = sanitizeHeaders({
    Authorization: "Bearer eyJabc.def.ghi",
    Cookie: "sid=123",
    "Content-Type": "application/json",
    "X-Custom-Token": "xyz",
  });
  assert.equal(headers.authorization, "<REDACTED>");
  assert.equal(headers.cookie, "<REDACTED>");
  assert.equal(headers["x-custom-token"], "<REDACTED>");
  assert.equal(headers["content-type"], "application/json");

  const body = sanitizeJsonValue({
    username: "alice",
    password: "my-password",
    nested: { accessToken: "abc123", ratio: "16:9", items: [1, 2, 3, 4] },
  }) as Record<string, unknown>;
  assert.equal(body.password, "<REDACTED:len=11>");
  assert.equal((body.nested as Record<string, unknown>).accessToken, "<REDACTED:len=6>");
  assert.equal((body.nested as Record<string, unknown>).ratio, "16:9");
  assert.equal(((body.nested as Record<string, unknown>).items as unknown[]).length, 4);

  assert.equal(
    redactUrlQuery("https://www.ylwrite.com/api/test?token=secret&page=1"),
    "https://www.ylwrite.com/api/test?token=%3CREDACTED%3E&page=1",
  );
});

test("sanitizeFileName prevents path traversal", () => {
  assert.equal(sanitizeFileName("../../evil?.png", ".png"), "evil_.png");
  assert.equal(sanitizeFileName("cover", ".webp"), "cover.webp");
  assert.equal(sanitizeFileName("第1.5幕-特写", ".png"), "第1.5幕-特写.png");
  assert.throws(() => sanitizeFileName("..", ".png"));
});

test("ai-image helpers resolve models, sizes, and API envelopes", () => {
  const models = [
    { id: 34, modelName: "gpt-image-2.5-sunburst", modelType: "image", modelDisplayName: "GPT", status: 1 },
  ];
  assert.equal(resolveModelId(undefined, models), "GPT/gpt-image-2.5-sunburst");
  assert.equal(resolveModelId("gpt-image-2.5-sunburst", models), "GPT/gpt-image-2.5-sunburst");
  assert.equal(resolveModelId("Custom/m1", models), "Custom/m1");
  assert.equal(resolveSize("16:9"), "1280x720");
  assert.equal(resolveSize("custom", "900x600"), "900x600");
  assert.throws(() => resolveSize("7:5"));
  assert.equal(unwrapApi({ code: 0, data: 42 }, "ok"), 42);
  assert.throws(() => unwrapApi({ code: 401, data: null, msg: "expired" }, "auth"), /401/);
  assert.throws(() => unwrapApi({ code: 500, data: null, msg: "boom" }, "op"), /boom/);
});

test("generateImageSync submits, polls until status=1, and downloads", async () => {
  let polls = 0;
  let downloadedUrl = "";
  const mockClient = {
    async requestJson(urlPath: string, init?: RequestInit) {
      if (urlPath.includes("query-enabled-image")) {
        return {
          code: 0,
          data: [
            {
              id: 34,
              modelName: "gpt-image-2.5-sunburst",
              modelType: "image",
              modelDisplayName: "GPT",
              status: 1,
            },
          ],
        };
      }
      if (urlPath.includes("/generate")) {
        assert.equal(init?.method, "POST");
        const body = JSON.parse(String(init?.body));
        assert.equal(body.model, "GPT/gpt-image-2.5-sunburst");
        assert.deepEqual(body.aspectRatios, ["16:9"]);
        assert.deepEqual(body.sizes, ["1280x720"]);
        return { code: 0, data: ["task-1"] };
      }
      if (urlPath.includes("/page")) {
        polls += 1;
        return {
          code: 0,
          data: {
            total: 1,
            list: [
              {
                id: "task-1",
                status: polls >= 2 ? 1 : 0,
                statusName: polls >= 2 ? "生成成功" : "生成中",
                resultImage: polls >= 2 ? "https://img.example.com/out.png" : null,
              },
            ],
          },
        };
      }
      throw new Error(`unexpected path: ${urlPath}`);
    },
    async downloadImage(url: string) {
      downloadedUrl = url;
      return { url, filePath: "C:\\tmp\\out.png", bytes: 1234, contentType: "image/png" };
    },
  } as unknown as YlwriteClient;

  const result = await generateImageSync(mockClient, { prompt: "a cat", timeoutSec: 15 }, 1);
  assert.equal(polls, 2);
  assert.equal(downloadedUrl, "https://img.example.com/out.png");
  assert.equal(result.images[0].downloaded?.filePath, "C:\\tmp\\out.png");
});

test("pollUntilDone resolves on completion, throws on failure and timeout", async () => {
  let count = 0;
  const ok = await pollUntilDone(
    async () => ({ status: ++count >= 3 ? "done" : "pending", n: count }),
    (v) => v.status === "done",
    (v) => (v.status === "failed" ? "boom" : null),
    { timeoutMs: 1000, intervalMs: 1, sleep: async () => {} },
  );
  assert.equal(ok.n, 3);

  await assert.rejects(
    pollUntilDone(
      async () => ({ status: "failed" }),
      () => false,
      () => "backend error",
      { timeoutMs: 1000, intervalMs: 1, sleep: async () => {} },
    ),
    /backend error/,
  );

  await assert.rejects(
    pollUntilDone(
      async () => ({ status: "pending" }),
      () => false,
      () => null,
      { timeoutMs: 0, intervalMs: 1, sleep: async () => {} },
    ),
    /超时/,
  );
});

test("batchGenerateImagesSync limits concurrency, isolates failures, and names files in order", async () => {
  const submitted: string[] = [];
  const downloaded: Array<{ url: string; fileName?: string }> = [];
  let pollCalls = 0;

  const mockClient = {
    async requestJson(urlPath: string, init?: RequestInit) {
      if (urlPath.includes("query-enabled-image")) {
        return {
          code: 0,
          data: [
            {
              id: 34,
              modelName: "gpt-image-2.5-sunburst",
              modelType: "image",
              modelDisplayName: "GPT",
              status: 1,
            },
          ],
        };
      }
      if (urlPath.includes("/generate")) {
        const body = JSON.parse(String(init?.body));
        submitted.push(body.prompt);
        if (body.prompt === "bad-submit") {
          return { code: 500, data: null, msg: "content blocked" };
        }
        return { code: 0, data: [`task-${submitted.length}`] };
      }
      if (urlPath.includes("/page")) {
        pollCalls += 1;
        return {
          code: 0,
          data: {
            total: 4,
            list: [
              { id: "task-1", status: 1, statusName: "生成成功", resultImage: "https://img.example.com/1.png" },
              { id: "task-2", status: 2, statusName: "生成失败", errorMsg: "backend fail" },
              { id: "task-4", status: pollCalls >= 2 ? 1 : 0, statusName: pollCalls >= 2 ? "生成成功" : "生成中", resultImage: pollCalls >= 2 ? "https://img.example.com/4.png" : null },
            ],
          },
        };
      }
      throw new Error(`unexpected path: ${urlPath}`);
    },
    async downloadImage(url: string, opts?: { fileName?: string }) {
      downloaded.push({ url, fileName: opts?.fileName });
      return { url, filePath: `C:\\tmp\\${opts?.fileName}.png`, bytes: 100, contentType: "image/png" };
    },
  } as unknown as YlwriteClient;

  const res = await batchGenerateImagesSync(
    mockClient,
    {
      concurrency: 2,
      items: [
        { name: "女主特写", prompt: "shot-1" },
        { name: "雨夜街道", prompt: "shot-2" },
        { name: "敏感词测试", prompt: "bad-submit" },
        { name: "04-尾声全景", prompt: "shot-4" },
      ],
    },
    { pollIntervalMs: 1, sleep: async () => {} },
  );

  assert.equal(res.total, 4);
  assert.equal(res.succeeded, 2);
  assert.equal(res.failed, 2);
  assert.equal(res.results[0].ok, true);
  assert.equal(res.results[1].ok, false);
  assert.match(res.results[1].error ?? "", /backend fail/);
  assert.equal(res.results[2].ok, false);
  assert.match(res.results[2].error ?? "", /content blocked/);
  assert.equal(res.results[3].ok, true);
  assert.deepEqual(
    downloaded.map((d) => d.fileName),
    ["01-女主特写", "04-尾声全景"],
  );
  assert.equal(pollCalls, 2);
});

test("batchGenerateImagesSync fails fast on YlwriteAuthError", async () => {
  const mockClient = {
    async requestJson() {
      throw new YlwriteAuthError("expired");
    },
  } as unknown as YlwriteClient;

  await assert.rejects(
    batchGenerateImagesSync(
      mockClient,
      { model: "GPT/gpt-image-2.5-sunburst", items: [{ prompt: "a" }, { prompt: "b" }] },
      { sleep: async () => {} },
    ),
    YlwriteAuthError,
  );
});

test("uploadReferenceImage uploads via file field and generate/batch route to /edit with deduped cache", async () => {
  const uploadedPaths: string[] = [];
  const calledEndpoints: Array<{ urlPath: string; body: Record<string, unknown> }> = [];
  const localRef = "C:\\refs\\hero.png";
  const remoteRef = "https://img.example.com/already-uploaded.png";

  const mockClient = {
    async uploadFile(urlPath: string, filePath: string, opts?: { fieldName?: string }) {
      assert.equal(urlPath, "/admin-api/biz/ai-image/upload");
      assert.equal(opts?.fieldName, "file");
      uploadedPaths.push(filePath);
      return { code: 0, data: "https://oss.example.com/hero-uploaded.png" };
    },
    async requestJson(urlPath: string, init?: RequestInit) {
      if (urlPath.includes("/generate") || urlPath.includes("/edit")) {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        calledEndpoints.push({ urlPath, body });
        return { code: 0, data: [`task-${calledEndpoints.length}`] };
      }
      if (urlPath.includes("/page")) {
        return {
          code: 0,
          data: {
            total: calledEndpoints.length,
            list: calledEndpoints.map((_, i) => ({
              id: `task-${i + 1}`,
              status: 1,
              statusName: "生成成功",
              resultImage: `https://img.example.com/out-${i + 1}.png`,
            })),
          },
        };
      }
      throw new Error(`unexpected: ${urlPath}`);
    },
    async downloadImage(url: string) {
      return { url, filePath: "C:\\tmp\\ok.png", bytes: 42, contentType: "image/png" };
    },
  } as unknown as YlwriteClient;

  const uploaded = await uploadReferenceImage(mockClient, localRef);
  assert.equal(uploaded.url, "https://oss.example.com/hero-uploaded.png");
  assert.equal(uploadedPaths.length, 1);

  uploadedPaths.length = 0;
  calledEndpoints.length = 0;

  await generateImageSync(
    mockClient,
    {
      model: "GPT/gpt-image-2.5-sunburst",
      prompt: "turn left",
      referenceImages: [localRef, remoteRef],
    },
    1,
  );
  assert.equal(uploadedPaths.length, 1);
  assert.equal(calledEndpoints[0].urlPath, "/admin-api/biz/ai-image/edit");
  assert.deepEqual(calledEndpoints[0].body.referenceImages, [
    "https://oss.example.com/hero-uploaded.png",
    remoteRef,
  ]);

  uploadedPaths.length = 0;
  calledEndpoints.length = 0;

  await batchGenerateImagesSync(
    mockClient,
    {
      model: "GPT/gpt-image-2.5-sunburst",
      referenceImages: [localRef],
      items: [
        { name: "s1", prompt: "shot 1" },
        { name: "s2", prompt: "shot 2" },
        { name: "s3", prompt: "shot 3 no ref", referenceImages: [] },
      ],
    },
    { pollIntervalMs: 1, sleep: async () => {} },
  );
  assert.equal(uploadedPaths.length, 1);
  assert.equal(calledEndpoints[0].urlPath, "/admin-api/biz/ai-image/edit");
  assert.equal(calledEndpoints[1].urlPath, "/admin-api/biz/ai-image/edit");
  assert.equal(calledEndpoints[2].urlPath, "/admin-api/biz/ai-image/generate");
  assert.equal(calledEndpoints[2].body.referenceImages, undefined);
});

test("parseBatchItems accepts JSON string and validates items", () => {
  const fromStr = parseBatchItems(JSON.stringify([{ name: "01-新娘", prompt: "bride" }]));
  assert.equal(fromStr.length, 1);
  assert.equal(fromStr[0].name, "01-新娘");
  assert.throws(() => parseBatchItems("not-json"), /JSON 解析失败/);
  assert.throws(() => parseBatchItems("[]"));
});

test("listImageModels caches per client and generateImageSync forwards custom fileName", async () => {
  let modelCalls = 0;
  let savedFileName: string | undefined;
  const mockClient = {
    async requestJson(urlPath: string) {
      if (urlPath.includes("query-enabled-image")) {
        modelCalls += 1;
        return {
          code: 0,
          data: [
            {
              id: 34,
              modelName: "gpt-image-2.5-sunburst",
              modelType: "image",
              modelDisplayName: "GPT",
              status: 1,
            },
          ],
        };
      }
      if (urlPath.includes("/generate")) return { code: 0, data: ["t-1"] };
      if (urlPath.includes("/page")) {
        return {
          code: 0,
          data: {
            total: 1,
            list: [{ id: "t-1", status: 1, statusName: "生成成功", resultImage: "https://img.example.com/a.png" }],
          },
        };
      }
      throw new Error(`unexpected: ${urlPath}`);
    },
    async downloadImage(url: string, opts?: { fileName?: string }) {
      savedFileName = opts?.fileName;
      return { url, filePath: `C:\\tmp\\${opts?.fileName}.png`, bytes: 10, contentType: "image/png" };
    },
  } as unknown as YlwriteClient;

  await listImageModels(mockClient);
  await listImageModels(mockClient);
  assert.equal(modelCalls, 1);

  await generateImageSync(mockClient, { prompt: "hi", fileName: "01-新娘", timeoutSec: 15 }, 1);
  assert.equal(modelCalls, 1);
  assert.equal(savedFileName, "01-新娘");
});

test("searchReferences queries Pexels and Unsplash APIs and handles missing keys", async () => {
  await assert.rejects(
    searchReferences({ query: "portrait", provider: "pexels" }, { keys: {} }),
    /PEXELS_API_KEY/,
  );
  await assert.rejects(
    searchReferences({ query: "portrait", provider: "pixabay" }, { keys: {} }),
    /PIXABAY_API_KEY/,
  );

  const pexelsCalls: Array<{ url: string; auth: string }> = [];
  const pexelsRes = await searchReferences(
    { query: "woman bob hair", perPage: 3, orientation: "portrait" },
    {
      keys: { pexelsApiKey: "px-test-key" },
      fetchImpl: (async (url: string | URL, init?: RequestInit) => {
        pexelsCalls.push({
          url: String(url),
          auth: String((init?.headers as Record<string, string>)?.Authorization),
        });
        return new Response(
          JSON.stringify({
            total_results: 42,
            photos: [
              {
                id: 101,
                width: 2000,
                height: 3000,
                alt: "studio portrait",
                photographer: "Alice",
                url: "https://www.pexels.com/photo/101/",
                src: { medium: "https://img/med.jpg", large2x: "https://img/l2x.jpg" },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    },
  );
  assert.equal(pexelsRes.provider, "pexels");
  assert.equal(pexelsRes.total, 42);
  assert.equal(pexelsRes.items[0].downloadUrl, "https://img/l2x.jpg");
  assert.equal(pexelsCalls[0].auth, "px-test-key");
  assert.match(pexelsCalls[0].url, /orientation=portrait/);

  let unsplashUrl = "";
  let unsplashAuth = "";
  const unsplashRes = await searchReferences(
    { query: "man suit", provider: "unsplash", orientation: "square" },
    {
      keys: { unsplashAccessKey: "un-test-key" },
      fetchImpl: (async (url: string | URL, init?: RequestInit) => {
        unsplashUrl = String(url);
        unsplashAuth = String((init?.headers as Record<string, string>)?.Authorization);
        return new Response(
          JSON.stringify({
            total: 9,
            results: [
              {
                id: "u1",
                width: 1000,
                height: 1000,
                alt_description: "suit portrait",
                user: { name: "Bob" },
                links: { html: "https://unsplash.com/photos/u1" },
                urls: { small: "https://u/small.jpg", regular: "https://u/reg.jpg" },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    },
  );
  assert.equal(unsplashRes.provider, "unsplash");
  assert.equal(unsplashAuth, "Client-ID un-test-key");
  assert.match(unsplashUrl, /orientation=squarish/);
  assert.equal(unsplashRes.items[0].photographer, "Bob");

  // loadReferenceKeys reads config.json cleanly when present.
  const dir = await mkdtemp(path.join(os.tmpdir(), "ylwrite-cfg-"));
  const cfgPath = path.join(dir, "config.json");
  try {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(cfgPath, JSON.stringify({ pexelsApiKey: "from-file" }), "utf8");
    const keys = await loadReferenceKeys(cfgPath);
    assert.equal(keys.pexelsApiKey, "from-file");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("searchReferences supports Pixabay, Wikimedia, Openverse, and zero-key auto fallback", async () => {
  let seenUrl = "";
  const pixabayRes = await searchReferences(
    { query: "vintage lamp", provider: "pixabay", perPage: 1, orientation: "landscape" },
    {
      keys: { pixabayApiKey: "pb-key" },
      fetchImpl: (async (url: string | URL) => {
        seenUrl = String(url);
        return new Response(
          JSON.stringify({
            totalHits: 20,
            hits: [
              { id: 1, tags: "lamp", user: "C", imageWidth: 800, imageHeight: 600, webformatURL: "https://pb/w.jpg", largeImageURL: "https://pb/l.jpg", pageURL: "https://pixabay.com/1" },
              { id: 2, tags: "lamp2", user: "D", imageWidth: 800, imageHeight: 600, webformatURL: "https://pb/w2.jpg", largeImageURL: "https://pb/l2.jpg", pageURL: "https://pixabay.com/2" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    },
  );
  assert.equal(pixabayRes.provider, "pixabay");
  assert.match(seenUrl, /per_page=3/);
  assert.match(seenUrl, /orientation=horizontal/);
  assert.equal(pixabayRes.items.length, 1);

  const wikiRes = await searchReferences(
    { query: "jade pendant", provider: "wikimedia", perPage: 2 },
    {
      keys: {},
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            query: {
              pages: {
                "1": { pageid: 1, title: "File:Bad.svg", imageinfo: [{ url: "https://w/b.svg", mime: "image/svg+xml" }] },
                "2": { pageid: 2, title: "File:Jade.jpg", imageinfo: [{ url: "https://w/j.jpg", thumburl: "https://w/jt.jpg", width: 1200, height: 900, mime: "image/jpeg", descriptionurl: "https://commons.wikimedia.org/wiki/File:Jade.jpg" }] },
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )) as typeof fetch,
    },
  );
  assert.equal(wikiRes.provider, "wikimedia");
  assert.equal(wikiRes.items.length, 1);
  assert.equal(wikiRes.items[0].title, "Jade.jpg");

  let ovUrl = "";
  const ovRes = await searchReferences(
    { query: "diner", provider: "auto", orientation: "portrait" },
    {
      keys: {},
      fetchImpl: (async (url: string | URL) => {
        ovUrl = String(url);
        return new Response(
          JSON.stringify({
            result_count: 5,
            results: [{ id: "o1", title: "retro diner", creator: "E", width: 600, height: 900, url: "https://o/1.jpg", thumbnail: "https://o/t1.jpg", foreign_landing_url: "https://o/p1" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    },
  );
  assert.equal(ovRes.provider, "openverse");
  assert.match(ovUrl, /aspect_ratio=tall/);
  assert.equal(ovRes.items[0].title, "retro diner");
});
