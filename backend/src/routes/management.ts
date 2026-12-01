import crypto from "node:crypto";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { PROVIDER_PRESETS } from "../config/presets.js";
import type { GatewayStore } from "../db/store.js";
import { testAndDiscoverProvider } from "../providers/adapters.js";
import type { RoutingEngine } from "../routing/engine.js";
import {
  decryptSecret,
  encryptSecret,
  generateGatewayApiKey,
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  type SessionPayload,
} from "../security/crypto.js";
import type { ModelEntry, Provider, ProviderType, PublicProvider, PublicUser } from "../types/index.js";

const providerSchema = z.object({
  name: z.string().min(1).max(80),
  type: z.enum([
    "openai",
    "anthropic",
    "gemini",
    "groq",
    "openrouter",
    "together",
    "mistral",
    "deepseek",
    "ollama",
    "custom",
  ]),
  baseUrl: z.string().url(),
  apiKey: z.string().optional(),
  enabled: z.boolean().default(true),
  priority: z.number().int().min(1).max(1000).default(10),
  timeoutMs: z.number().int().min(1000).max(120_000).default(30_000),
  dailyRequestLimit: z.number().int().positive().nullable().optional(),
  dailyTokenLimit: z.number().int().positive().nullable().optional(),
  seedDefaultModels: z.boolean().optional(),
});

const modelSchema = z.object({
  providerId: z.string().min(1),
  modelId: z.string().min(1).max(160),
  alias: z.string().max(80).nullable().optional(),
  displayName: z.string().min(1).max(120),
  enabled: z.boolean().default(true),
  contextWindow: z.number().int().positive().nullable().optional(),
  supportsStreaming: z.boolean().default(true),
  supportsVision: z.boolean().default(false),
  supportsTools: z.boolean().default(false),
  inputCostPer1m: z.number().min(0).default(0),
  outputCostPer1m: z.number().min(0).default(0),
});

const settingsSchema = z.object({
  defaultRoutingStrategy: z.enum(["priority", "availability", "quota", "fastest", "manual"]).optional(),
  maxFallbackAttempts: z.number().int().min(1).max(10).optional(),
  defaultTimeoutMs: z.number().int().min(1000).max(120_000).optional(),
  maxRequestBodyBytes: z.number().int().min(1024).max(20 * 1024 * 1024).optional(),
  allowSessionPlayground: z.boolean().optional(),
  defaultPalette: z.enum(["editions", "classic"]).optional(),
  defaultTheme: z.enum(["light", "dark"]).optional(),
});

export function createManagementRoutes(params: {
  store: GatewayStore;
  engine: RoutingEngine;
  sessionSecret: string;
  encryptionKey: string;
  isProduction: boolean;
}) {
  const { store, engine, sessionSecret, encryptionKey, isProduction } = params;
  const app = new Hono<{ Variables: { session: SessionPayload } }>();
  const startedAt = Date.now();

  function toPublicProvider(p: Provider): PublicProvider {
    const { encryptedApiKey, ...rest } = p;
    return {
      ...rest,
      hasApiKey: Boolean(encryptedApiKey),
      health: engine.getProviderHealth(p),
    };
  }

  function toPublicUser(u: { id: string; username: string; displayName: string; role: "admin" | "member"; createdAt: string }): PublicUser {
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      createdAt: u.createdAt,
    };
  }

  // ── Public Health & Presets ───────────────────────────────────────────────
  app.get("/health", (c) => {
    const providers = store.getProviders();
    const enabledCount = providers.filter((p) => p.enabled).length;
    return c.json({
      status: "ok",
      service: "modifyroute",
      version: "1.0.0",
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      storage: store.getStorageMode(),
      providers: { total: providers.length, enabled: enabledCount },
      models: store.getModels().filter((m) => m.enabled).length,
      memoryRssMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
    });
  });

  app.get("/presets", (c) => {
    return c.json({ presets: Object.values(PROVIDER_PRESETS) });
  });

  // ── Auth Routes ───────────────────────────────────────────────────────────
  app.post("/auth/login", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({ username: z.string().min(1), password: z.string().min(1) })
      .safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Username and password are required" }, 400);
    }

    const user = store.getUserByUsername(parsed.data.username);
    if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
      return c.json({ error: "Invalid username or password" }, 401);
    }

    const token = signSessionToken(
      { userId: user.id, username: user.username, role: user.role },
      sessionSecret
    );
    setCookie(c, "mr_session", token, {
      httpOnly: true,
      sameSite: "Lax",
      secure: isProduction,
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });
    return c.json({ user: toPublicUser(user) });
  });

  app.post("/auth/logout", (c) => {
    deleteCookie(c, "mr_session", { path: "/" });
    return c.json({ ok: true });
  });

  app.get("/auth/me", (c) => {
    const token = getCookie(c, "mr_session");
    if (!token) return c.json({ user: null }, 200);
    const session = verifySessionToken(token, sessionSecret);
    if (!session) return c.json({ user: null }, 200);
    const user = store.getUserById(session.userId);
    if (!user) return c.json({ user: null }, 200);
    return c.json({ user: toPublicUser(user) });
  });

  // ── Session Auth Middleware for all remaining /api/* routes ───────────────
  app.use("/*", async (c, next) => {
    const token = getCookie(c, "mr_session");
    if (!token) return c.json({ error: "Authentication required" }, 401);
    const session = verifySessionToken(token, sessionSecret);
    if (!session) return c.json({ error: "Session expired" }, 401);
    c.set("session", session);
    await next();
  });

  function requireAdmin(session: SessionPayload): boolean {
    return session.role === "admin";
  }

  // ── Providers ─────────────────────────────────────────────────────────────
  app.get("/providers", (c) => {
    return c.json({ providers: store.getProviders().map(toPublicProvider) });
  });

  app.post("/providers", async (c) => {
    if (!requireAdmin(c.get("session"))) {
      return c.json({ error: "Administrator access required" }, 403);
    }
    const body = await c.req.json().catch(() => null);
    const parsed = providerSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message || "Invalid provider payload" }, 400);
    }

    const now = new Date().toISOString();
    const id = `prv_${crypto.randomBytes(5).toString("hex")}`;
    const provider: Provider = {
      id,
      name: parsed.data.name.trim(),
      type: parsed.data.type,
      baseUrl: parsed.data.baseUrl.trim(),
      encryptedApiKey: parsed.data.apiKey ? encryptSecret(parsed.data.apiKey.trim(), encryptionKey) : "",
      enabled: parsed.data.enabled,
      priority: parsed.data.priority,
      timeoutMs: parsed.data.timeoutMs,
      dailyRequestLimit: parsed.data.dailyRequestLimit ?? null,
      dailyTokenLimit: parsed.data.dailyTokenLimit ?? null,
      quotaSource: "estimated",
      verifiedRemainingRequests: null,
      verifiedRemainingTokens: null,
      verifiedQuotaUpdatedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await store.upsertProvider(provider);

    // Optionally seed preset models for quick start
    if (parsed.data.seedDefaultModels !== false) {
      const preset = PROVIDER_PRESETS[provider.type as ProviderType];
      if (preset) {
        for (const m of preset.defaultModels) {
          await store.upsertModel({
            id: `mdl_${crypto.randomBytes(5).toString("hex")}`,
            providerId: provider.id,
            modelId: m.modelId,
            alias: null,
            displayName: m.displayName,
            enabled: true,
            contextWindow: m.contextWindow,
            supportsStreaming: true,
            supportsVision: Boolean(m.supportsVision),
            supportsTools: Boolean(m.supportsTools),
            inputCostPer1m: m.inputCostPer1m,
            outputCostPer1m: m.outputCostPer1m,
            createdAt: now,
          });
        }
      }
    }

    return c.json({ provider: toPublicProvider(provider) }, 201);
  });

  app.patch("/providers/:id", async (c) => {
    if (!requireAdmin(c.get("session"))) {
      return c.json({ error: "Administrator access required" }, 403);
    }
    const existing = store.getProviderById(c.req.param("id"));
    if (!existing) return c.json({ error: "Provider not found" }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = providerSchema.partial().safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message || "Invalid update payload" }, 400);
    }

    const updated: Provider = {
      ...existing,
      name: parsed.data.name?.trim() ?? existing.name,
      type: parsed.data.type ?? existing.type,
      baseUrl: parsed.data.baseUrl?.trim() ?? existing.baseUrl,
      encryptedApiKey:
        parsed.data.apiKey !== undefined && parsed.data.apiKey.trim() !== ""
          ? encryptSecret(parsed.data.apiKey.trim(), encryptionKey)
          : existing.encryptedApiKey,
      enabled: parsed.data.enabled ?? existing.enabled,
      priority: parsed.data.priority ?? existing.priority,
      timeoutMs: parsed.data.timeoutMs ?? existing.timeoutMs,
      dailyRequestLimit:
        parsed.data.dailyRequestLimit !== undefined
          ? parsed.data.dailyRequestLimit
          : existing.dailyRequestLimit,
      dailyTokenLimit:
        parsed.data.dailyTokenLimit !== undefined
          ? parsed.data.dailyTokenLimit
          : existing.dailyTokenLimit,
      updatedAt: new Date().toISOString(),
    };

    await store.upsertProvider(updated);
    return c.json({ provider: toPublicProvider(updated) });
  });

  app.delete("/providers/:id", async (c) => {
    if (!requireAdmin(c.get("session"))) {
      return c.json({ error: "Administrator access required" }, 403);
    }
    const deleted = await store.deleteProvider(c.req.param("id"));
    if (!deleted) return c.json({ error: "Provider not found" }, 404);
    return c.json({ ok: true });
  });

  app.post("/providers/:id/test", async (c) => {
    if (!requireAdmin(c.get("session"))) {
      return c.json({ error: "Administrator access required" }, 403);
    }
    const provider = store.getProviderById(c.req.param("id"));
    if (!provider) return c.json({ error: "Provider not found" }, 404);

    let apiKey = "";
    if (provider.encryptedApiKey) {
      try {
        apiKey = decryptSecret(provider.encryptedApiKey, encryptionKey);
      } catch {
        apiKey = "";
      }
    }

    const result = await testAndDiscoverProvider(provider, apiKey);
    if (result.ok) {
      engine.clearCooldown(provider.id);
      engine.recordSuccess(provider.id, result.latencyMs, 0);
    } else {
      engine.recordFailure(provider.id, result.error || `HTTP ${result.statusCode}`, 0);
    }
    return c.json(result);
  });

  app.post("/providers/:id/reset-cooldown", (c) => {
    if (!requireAdmin(c.get("session"))) {
      return c.json({ error: "Administrator access required" }, 403);
    }
    const provider = store.getProviderById(c.req.param("id"));
    if (!provider) return c.json({ error: "Provider not found" }, 404);
    engine.clearCooldown(provider.id);
    return c.json({ provider: toPublicProvider(provider) });
  });

  // ── Models ────────────────────────────────────────────────────────────────
  app.get("/models", (c) => {
    const providerMap = new Map(store.getProviders().map((p) => [p.id, p.name]));
    const models = store.getModels().map((m) => ({
      ...m,
      providerName: providerMap.get(m.providerId) || "Unknown",
    }));
    return c.json({ models });
  });

  app.post("/models", async (c) => {
    if (!requireAdmin(c.get("session"))) {
      return c.json({ error: "Administrator access required" }, 403);
    }
    const body = await c.req.json().catch(() => null);
    const parsed = modelSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message || "Invalid model payload" }, 400);
    }
    if (!store.getProviderById(parsed.data.providerId)) {
      return c.json({ error: "Provider does not exist" }, 400);
    }

    const entry: ModelEntry = {
      id: `mdl_${crypto.randomBytes(5).toString("hex")}`,
      providerId: parsed.data.providerId,
      modelId: parsed.data.modelId.trim(),
      alias: parsed.data.alias?.trim() || null,
      displayName: parsed.data.displayName.trim(),
      enabled: parsed.data.enabled,
      contextWindow: parsed.data.contextWindow ?? null,
      supportsStreaming: parsed.data.supportsStreaming,
      supportsVision: parsed.data.supportsVision,
      supportsTools: parsed.data.supportsTools,
      inputCostPer1m: parsed.data.inputCostPer1m,
      outputCostPer1m: parsed.data.outputCostPer1m,
      createdAt: new Date().toISOString(),
    };
    await store.upsertModel(entry);
    return c.json({ model: entry }, 201);
  });

  app.patch("/models/:id", async (c) => {
    if (!requireAdmin(c.get("session"))) {
      return c.json({ error: "Administrator access required" }, 403);
    }
    const existing = store.getModelById(c.req.param("id"));
    if (!existing) return c.json({ error: "Model not found" }, 404);
    const body = await c.req.json().catch(() => null);
    const parsed = modelSchema.partial().safeParse(body);
    if (!parsed.success) return c.json({ error: "Invalid model update" }, 400);

    const updated: ModelEntry = {
      ...existing,
      ...parsed.data,
      alias: parsed.data.alias !== undefined ? parsed.data.alias?.trim() || null : existing.alias,
    };
    await store.upsertModel(updated);
    return c.json({ model: updated });
  });

  app.delete("/models/:id", async (c) => {
    if (!requireAdmin(c.get("session"))) {
      return c.json({ error: "Administrator access required" }, 403);
    }
    const deleted = await store.deleteModel(c.req.param("id"));
    if (!deleted) return c.json({ error: "Model not found" }, 404);
    return c.json({ ok: true });
  });

  // ── API Keys (Separate keys per user; Admin sees all, Member sees own) ────
  app.get("/keys", (c) => {
    const session = c.get("session");
    const usersMap = new Map(store.getUsers().map((u) => [u.id, u.username]));
    const keys = store
      .getApiKeys()
      .filter((k) => session.role === "admin" || k.userId === session.userId)
      .map(({ keyHash: _hash, ...rest }) => ({
        ...rest,
        ownerUsername: usersMap.get(rest.userId) || rest.userId,
      }));
    return c.json({ keys });
  });

  app.post("/keys", async (c) => {
    const session = c.get("session");
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        name: z.string().min(1).max(80),
        rpmLimit: z.number().int().min(1).max(10_000).default(60),
        userId: z.string().optional(),
      })
      .safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Valid key name is required" }, 400);
    }

    const ownerId =
      session.role === "admin" && parsed.data.userId && store.getUserById(parsed.data.userId)
        ? parsed.data.userId
        : session.userId;

    const { rawKey, keyPrefix, keyHash } = generateGatewayApiKey();
    const record = {
      id: `key_${crypto.randomBytes(5).toString("hex")}`,
      userId: ownerId,
      name: parsed.data.name.trim(),
      keyPrefix,
      keyHash,
      rpmLimit: parsed.data.rpmLimit,
      revoked: false,
      totalRequests: 0,
      lastUsedAt: null,
      createdAt: new Date().toISOString(),
    };
    await store.upsertApiKey(record);

    const { keyHash: _h, ...pub } = record;
    return c.json({ key: pub, rawKey }, 201);
  });

  app.post("/keys/:id/revoke", async (c) => {
    const session = c.get("session");
    const existing = store.getApiKeyById(c.req.param("id"));
    if (!existing) return c.json({ error: "API key not found" }, 404);
    if (session.role !== "admin" && existing.userId !== session.userId) {
      return c.json({ error: "Forbidden" }, 403);
    }
    await store.upsertApiKey({ ...existing, revoked: true });
    return c.json({ ok: true });
  });

  app.delete("/keys/:id", async (c) => {
    const session = c.get("session");
    const existing = store.getApiKeyById(c.req.param("id"));
    if (!existing) return c.json({ error: "API key not found" }, 404);
    if (session.role !== "admin" && existing.userId !== session.userId) {
      return c.json({ error: "Forbidden" }, 403);
    }
    await store.deleteApiKey(existing.id);
    return c.json({ ok: true });
  });

  // ── Usage & Logs ──────────────────────────────────────────────────────────
  app.get("/usage", (c) => {
    return c.json({ usage: store.getUsageSummary() });
  });

  app.get("/logs", (c) => {
    const limit = Math.min(200, Math.max(1, Number(c.req.query("limit") || 50)));
    const providerId = c.req.query("providerId") || undefined;
    return c.json({ logs: store.getLogs(limit, providerId) });
  });

  // ── Settings & 2-User Management ──────────────────────────────────────────
  app.get("/settings", (c) => {
    return c.json({ settings: store.getSettings() });
  });

  app.patch("/settings", async (c) => {
    if (!requireAdmin(c.get("session"))) {
      return c.json({ error: "Administrator access required" }, 403);
    }
    const body = await c.req.json().catch(() => null);
    const parsed = settingsSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "Invalid settings payload" }, 400);
    const updated = await store.updateSettings(parsed.data);
    return c.json({ settings: updated });
  });

  app.get("/users", (c) => {
    if (!requireAdmin(c.get("session"))) {
      return c.json({ error: "Administrator access required" }, 403);
    }
    return c.json({ users: store.getUsers().map(toPublicUser) });
  });

  app.patch("/users/:id/password", async (c) => {
    const session = c.get("session");
    const targetId = c.req.param("id");
    if (session.role !== "admin" && session.userId !== targetId) {
      return c.json({ error: "Forbidden" }, 403);
    }
    const user = store.getUserById(targetId);
    if (!user) return c.json({ error: "User not found" }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = z.object({ newPassword: z.string().min(6).max(128) }).safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Password must be at least 6 characters" }, 400);
    }
    await store.upsertUser({ ...user, passwordHash: hashPassword(parsed.data.newPassword) });
    return c.json({ ok: true });
  });

  return app;
}
