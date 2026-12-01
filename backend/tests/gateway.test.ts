import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createModifyRouteApp, type ModifyRouteRuntime } from "../src/app.js";
import {
  decryptSecret,
  encryptSecret,
  generateGatewayApiKey,
  hashPassword,
  redactSecrets,
  signSessionToken,
  SlidingWindowRateLimiter,
  verifyPassword,
  verifySessionToken,
} from "../src/security/crypto.js";
import { classifyError } from "../src/routing/engine.js";

function startMockUpstream(handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => handler(req, body, res));
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({ server, url: `http://127.0.0.1:${addr.port}/v1` });
    });
  });
}

describe("ModifyRoute Security & Crypto", () => {
  it("encrypts and decrypts upstream secrets with AES-256-GCM", () => {
    const enc = encryptSecret("sk-super-secret-123456", "master-key-xyz");
    expect(enc).not.toContain("sk-super-secret");
    expect(decryptSecret(enc, "master-key-xyz")).toBe("sk-super-secret-123456");
    expect(() => decryptSecret(enc, "wrong-key")).toThrow();
  });

  it("hashes and verifies passwords with scrypt", () => {
    const hash = hashPassword("correct-horse-battery");
    expect(verifyPassword("correct-horse-battery", hash)).toBe(true);
    expect(verifyPassword("wrong-password", hash)).toBe(false);
  });

  it("signs and verifies stateless HMAC session tokens", () => {
    const tok = signSessionToken({ userId: "u1", username: "admin", role: "admin" }, "sec");
    const parsed = verifySessionToken(tok, "sec");
    expect(parsed?.username).toBe("admin");
    expect(verifySessionToken(tok, "bad-sec")).toBeNull();
  });

  it("redacts API keys and bearer tokens from logs", () => {
    const clean = redactSecrets("Upstream rejected Authorization: Bearer sk-1234567890abcdef and mr_live_abcdefghijkl");
    expect(clean).not.toContain("sk-1234567890abcdef");
    expect(clean).not.toContain("mr_live_abcdefghijkl");
  });

  it("enforces sliding-window RPM rate limits", () => {
    const rl = new SlidingWindowRateLimiter();
    expect(rl.check("k1", 2).allowed).toBe(true);
    expect(rl.check("k1", 2).allowed).toBe(true);
    expect(rl.check("k1", 2).allowed).toBe(false);
  });

  it("classifies errors accurately for fallback decisions", () => {
    expect(classifyError(429, "Quota exceeded").shouldFallback).toBe(true);
    expect(classifyError(429, "Quota exceeded").category).toBe("quota_exhausted");
    expect(classifyError(503, "Service unavailable").shouldFallback).toBe(true);
    expect(classifyError(400, "Invalid temperature").shouldFallback).toBe(false);
  });
});

describe("ModifyRoute End-to-End API, Routing, Streaming & Fallback", () => {
  let runtime: ModifyRouteRuntime;
  let tmpDir: string;
  let failingUpstream: { server: http.Server; url: string };
  let healthyUpstream: { server: http.Server; url: string };
  let adminCookie = "";
  let memberCookie = "";
  let gatewayApiKey = "";

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mr-test-"));

    // Primary mock upstream: fails with 429 rate-limit on chat completions
    failingUpstream = await startMockUpstream((req, _body, res) => {
      if (req.url?.endsWith("/models")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "mock-fast" }] }));
        return;
      }
      res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "10" });
      res.end(JSON.stringify({ error: { message: "Rate limit exceeded on primary" } }));
    });

    // Secondary mock upstream: succeeds with both JSON and SSE streaming
    healthyUpstream = await startMockUpstream((req, body, res) => {
      if (req.url?.endsWith("/models")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "mock-fast" }] }));
        return;
      }
      const parsed = JSON.parse(body || "{}");
      if (parsed.stream) {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "x-ratelimit-remaining-requests": "99",
        });
        res.write(`data: ${JSON.stringify({ id: "cmpl-1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: "Hello " }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: "cmpl-1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: "ModifyRoute!" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 } })}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/json",
        "x-ratelimit-remaining-requests": "98",
      });
      res.end(
        JSON.stringify({
          id: "cmpl-json-1",
          object: "chat.completion",
          created: Math.floor(Date.now() / 1000),
          model: parsed.model,
          choices: [{ index: 0, message: { role: "assistant", content: "Fallback succeeded!" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 },
        })
      );
    });

    runtime = await createModifyRouteApp({
      dataDir: tmpDir,
      databaseUrl: null,
      adminUsername: "admin",
      adminPassword: "admin-secret-pw",
      memberUsername: "member",
      memberPassword: "member-secret-pw",
      sessionSecret: "test-session-secret",
      encryptionKey: "test-encryption-key",
    });
  });

  afterAll(async () => {
    await runtime.store.close();
    failingUpstream.server.close();
    healthyUpstream.server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns healthy status on /api/health", async () => {
    const res = await runtime.app.request("/api/health");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { status: string; storage: string };
    expect(json.status).toBe("ok");
    expect(json.storage).toBe("local-json");
  });

  it("authenticates Admin and Member separately and enforces RBAC", async () => {
    const adminLogin = await runtime.app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "admin-secret-pw" }),
    });
    expect(adminLogin.status).toBe(200);
    adminCookie = adminLogin.headers.get("set-cookie")!.split(";")[0];

    const memberLogin = await runtime.app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "member", password: "member-secret-pw" }),
    });
    expect(memberLogin.status).toBe(200);
    memberCookie = memberLogin.headers.get("set-cookie")!.split(";")[0];

    // Member cannot create providers (403)
    const forbidden = await runtime.app.request("/api/providers", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: memberCookie },
      body: JSON.stringify({ name: "Test", type: "custom", baseUrl: healthyUpstream.url }),
    });
    expect(forbidden.status).toBe(403);
  });

  it("creates providers without exposing upstream API keys and maps shared model alias", async () => {
    const p1Res = await runtime.app.request("/api/providers", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        name: "PrimaryMock",
        type: "custom",
        baseUrl: failingUpstream.url,
        apiKey: "sk-upstream-primary-secret",
        priority: 10,
        seedDefaultModels: false,
      }),
    });
    expect(p1Res.status).toBe(201);
    const p1 = ((await p1Res.json()) as { provider: { id: string; hasApiKey: boolean; encryptedApiKey?: string } }).provider;
    expect(p1.hasApiKey).toBe(true);
    expect(p1.encryptedApiKey).toBeUndefined();

    const p2Res = await runtime.app.request("/api/providers", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        name: "BackupMock",
        type: "custom",
        baseUrl: healthyUpstream.url,
        apiKey: "sk-upstream-backup-secret",
        priority: 20,
        seedDefaultModels: false,
      }),
    });
    expect(p2Res.status).toBe(201);
    const p2 = ((await p2Res.json()) as { provider: { id: string } }).provider;

    // Register same alias "fast" on both providers
    for (const pid of [p1.id, p2.id]) {
      const mRes = await runtime.app.request("/api/models", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({
          providerId: pid,
          modelId: "mock-fast",
          alias: "fast",
          displayName: "Mock Fast",
          inputCostPer1m: 0.1,
          outputCostPer1m: 0.2,
        }),
      });
      expect(mRes.status).toBe(201);
    }

    // Create gateway API key as Member
    const kRes = await runtime.app.request("/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: memberCookie },
      body: JSON.stringify({ name: "Member Key", rpmLimit: 60 }),
    });
    expect(kRes.status).toBe(201);
    const kJson = (await kRes.json()) as { rawKey: string };
    expect(kJson.rawKey.startsWith("mr_live_")).toBe(true);
    gatewayApiKey = kJson.rawKey;
  });

  it("rejects unauthenticated /v1 requests and lists models on GET /v1/models", async () => {
    const unauth = await runtime.app.request("/v1/models");
    expect(unauth.status).toBe(401);

    const authRes = await runtime.app.request("/v1/models", {
      headers: { Authorization: `Bearer ${gatewayApiKey}` },
    });
    expect(authRes.status).toBe(200);
    const body = (await authRes.json()) as { object: string; data: Array<{ id: string }> };
    expect(body.object).toBe("list");
    expect(body.data.some((m) => m.id === "fast")).toBe(true);
  });

  it("automatically falls back from 429 primary to healthy backup on POST /v1/chat/completions", async () => {
    const res = await runtime.app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${gatewayApiKey}`,
      },
      body: JSON.stringify({
        model: "fast",
        messages: [{ role: "user", content: "Ping" }],
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("X-ModifyRoute-Provider")).toBe("BackupMock");
    expect(res.headers.get("X-ModifyRoute-Fallbacks")).toBe("1");
    const json = (await res.json()) as { choices: Array<{ message: { content: string } }> };
    expect(json.choices[0].message.content).toBe("Fallback succeeded!");
  });

  it("streams SSE responses cleanly and updates verified quota + usage logs", async () => {
    const res = await runtime.app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${gatewayApiKey}`,
      },
      body: JSON.stringify({
        model: "fast",
        stream: true,
        messages: [{ role: "user", content: "Stream test" }],
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const sseText = await res.text();
    expect(sseText).toContain("Hello ");
    expect(sseText).toContain("ModifyRoute!");
    expect(sseText).toContain("[DONE]");

    // Verify usage tracking & verified quota header capture
    const usageRes = await runtime.app.request("/api/usage", { headers: { Cookie: adminCookie } });
    const usageJson = (await usageRes.json()) as { usage: { totalRequests: number; fallbackEvents: number; totalTokens: number } };
    expect(usageJson.usage.totalRequests).toBeGreaterThanOrEqual(2);
    expect(usageJson.usage.fallbackEvents).toBeGreaterThanOrEqual(1);
    expect(usageJson.usage.totalTokens).toBeGreaterThanOrEqual(31);

    const provRes = await runtime.app.request("/api/providers", { headers: { Cookie: adminCookie } });
    const provJson = (await provRes.json()) as { providers: Array<{ name: string; quotaSource: string; verifiedRemainingRequests: number | null }> };
    const backup = provJson.providers.find((p) => p.name === "BackupMock");
    expect(backup?.quotaSource).toBe("verified");
    expect(backup?.verifiedRemainingRequests).toBe(99);
  });

  it("enforces Content-Type 415 and input validation 400", async () => {
    const badCt = await runtime.app.request("/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "text/plain", Authorization: `Bearer ${gatewayApiKey}` },
      body: "hello",
    });
    expect(badCt.status).toBe(415);

    const badBody = await runtime.app.request("/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${gatewayApiKey}` },
      body: JSON.stringify({ model: "", messages: [] }),
    });
    expect(badBody.status).toBe(400);
  });
});
