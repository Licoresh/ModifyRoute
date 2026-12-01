import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
const { Pool } = pg;
import type {
  ApiKeyRecord,
  GatewaySettings,
  ModelEntry,
  Provider,
  RequestLog,
  UsageSummary,
  User,
} from "../types/index.js";
import { hashPassword } from "../security/crypto.js";
import type { AppConfig } from "../config/env.js";

export const DEFAULT_SETTINGS: GatewaySettings = {
  defaultRoutingStrategy: "priority",
  maxFallbackAttempts: 3,
  defaultTimeoutMs: 30_000,
  maxRequestBodyBytes: 2 * 1024 * 1024, // 2 MB
  allowSessionPlayground: true,
  defaultPalette: "editions",
  defaultTheme: "light",
};

interface PersistedState {
  users: User[];
  providers: Provider[];
  models: ModelEntry[];
  apiKeys: ApiKeyRecord[];
  logs: RequestLog[];
  settings: GatewaySettings;
}

/**
 * Dual-mode high-performance GatewayStore.
 * - Maintains an in-memory hot-path cache for ZERO database queries during /v1/chat/completions.
 * - Persists to Supabase PostgreSQL when DATABASE_URL is configured, or atomic local JSON otherwise.
 * - Request log writes are batched/non-blocking so gateway latency stays sub-millisecond.
 */
export class GatewayStore {
  private users = new Map<string, User>();
  private providers = new Map<string, Provider>();
  private models = new Map<string, ModelEntry>();
  private apiKeys = new Map<string, ApiKeyRecord>();
  private apiKeyByHash = new Map<string, ApiKeyRecord>();
  private logs: RequestLog[] = [];
  private settings: GatewaySettings = { ...DEFAULT_SETTINGS };

  private pool: InstanceType<typeof Pool> | null = null;
  private filePath: string | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly maxInMemoryLogs = 1000;
  private lastSyncMs = 0;
  private syncInFlight: Promise<void> | null = null;

  constructor(private config: AppConfig) {}

  async init(): Promise<void> {
    if (this.config.databaseUrl) {
      const isLocal =
        this.config.databaseUrl.includes("localhost") ||
        this.config.databaseUrl.includes("127.0.0.1");
      // Strip sslmode query param so node-postgres uses our explicit SSL config cleanly with Supabase pooler
      const cleanConnStr = this.config.databaseUrl.replace(/([?&])sslmode=[^&]*&?/i, "$1").replace(/[?&]$/, "");
      this.pool = new Pool({
        connectionString: cleanConnStr,
        max: 5,
        connectionTimeoutMillis: 8_000,
        idleTimeoutMillis: 30_000,
        ssl: isLocal ? undefined : { rejectUnauthorized: false },
      });
      await this.loadFromPostgres();
    } else {
      fs.mkdirSync(this.config.dataDir, { recursive: true });
      this.filePath = path.join(this.config.dataDir, "modifyroute-db.json");
      this.loadFromFile();
    }

    // Seed initial 2 users (Admin + Member) if empty
    if (this.users.size === 0) {
      const now = new Date().toISOString();
      await this.upsertUser({
        id: "usr_admin",
        username: this.config.adminUsername,
        displayName: "Administrator",
        role: "admin",
        passwordHash: hashPassword(this.config.adminPassword),
        createdAt: now,
      });
      await this.upsertUser({
        id: "usr_member",
        username: this.config.memberUsername,
        displayName: "Team Member",
        role: "member",
        passwordHash: hashPassword(this.config.memberPassword),
        createdAt: now,
      });
    }
  }

  async close(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      this.flushFileSync();
    }
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }

  getStorageMode(): "postgres" | "local-json" {
    return this.pool ? "postgres" : "local-json";
  }

  /**
   * Keep multi-instance serverless containers (Vercel) 100% consistent with Supabase PostgreSQL.
   * - Management routes call syncFromPostgres(true) so every add/edit/delete is immediately visible across all instances.
   * - Hot-path /v1 routes call syncFromPostgres(false, 15_000) so bursts stay in-memory with zero DB latency.
   */
  async syncFromPostgres(force = false, maxAgeMs = 5_000): Promise<void> {
    if (!this.pool) return;
    if (!force && Date.now() - this.lastSyncMs < maxAgeMs) return;
    if (this.syncInFlight) {
      await this.syncInFlight;
      return;
    }
    this.syncInFlight = this.loadFromPostgres().finally(() => {
      this.syncInFlight = null;
    });
    await this.syncInFlight;
  }

  // ── Hot-Path In-Memory Reads (O(1) / zero I/O) ────────────────────────────
  getUsers(): User[] {
    return Array.from(this.users.values());
  }

  getUserByUsername(username: string): User | undefined {
    for (const u of this.users.values()) {
      if (u.username.toLowerCase() === username.toLowerCase()) return u;
    }
    return undefined;
  }

  getUserById(id: string): User | undefined {
    return this.users.get(id);
  }

  getProviders(): Provider[] {
    return Array.from(this.providers.values()).sort((a, b) => a.priority - b.priority);
  }

  getProviderById(id: string): Provider | undefined {
    return this.providers.get(id);
  }

  getModels(): ModelEntry[] {
    return Array.from(this.models.values());
  }

  getModelById(id: string): ModelEntry | undefined {
    return this.models.get(id);
  }

  getApiKeys(): ApiKeyRecord[] {
    return Array.from(this.apiKeys.values());
  }

  getApiKeyByHash(hash: string): ApiKeyRecord | undefined {
    return this.apiKeyByHash.get(hash);
  }

  getApiKeyById(id: string): ApiKeyRecord | undefined {
    return this.apiKeys.get(id);
  }

  getSettings(): GatewaySettings {
    return { ...this.settings };
  }

  getLogs(limit = 100, providerId?: string): RequestLog[] {
    const filtered = providerId
      ? this.logs.filter((l) => l.providerId === providerId)
      : this.logs;
    return filtered.slice(0, limit);
  }

  getUsageSummary(): UsageSummary {
    let totalRequests = 0;
    let successfulRequests = 0;
    let failedRequests = 0;
    let fallbackEvents = 0;
    let totalPromptTokens = 0;
    let totalCompletionTokens = 0;
    let totalTokens = 0;
    let estimatedCostUsd = 0;
    let totalLatency = 0;
    let totalTtfb = 0;
    let ttfbCount = 0;

    const byProviderMap = new Map<string, {
      providerId: string;
      providerName: string;
      requests: number;
      failures: number;
      tokens: number;
      estimatedCostUsd: number;
      totalLatency: number;
    }>();

    const byModelMap = new Map<string, {
      model: string;
      requests: number;
      tokens: number;
      estimatedCostUsd: number;
      totalLatency: number;
    }>();

    for (const log of this.logs) {
      totalRequests++;
      if (log.success) successfulRequests++;
      else failedRequests++;
      fallbackEvents += log.fallbackCount;
      totalPromptTokens += log.promptTokens;
      totalCompletionTokens += log.completionTokens;
      totalTokens += log.totalTokens;
      estimatedCostUsd += log.estimatedCostUsd;
      totalLatency += log.durationMs;
      if (log.ttfbMs !== null) {
        totalTtfb += log.ttfbMs;
        ttfbCount++;
      }

      const p = byProviderMap.get(log.providerId) || {
        providerId: log.providerId,
        providerName: log.providerName,
        requests: 0,
        failures: 0,
        tokens: 0,
        estimatedCostUsd: 0,
        totalLatency: 0,
      };
      p.requests++;
      if (!log.success) p.failures++;
      p.tokens += log.totalTokens;
      p.estimatedCostUsd += log.estimatedCostUsd;
      p.totalLatency += log.durationMs;
      byProviderMap.set(log.providerId, p);

      const m = byModelMap.get(log.resolvedModel) || {
        model: log.resolvedModel,
        requests: 0,
        tokens: 0,
        estimatedCostUsd: 0,
        totalLatency: 0,
      };
      m.requests++;
      m.tokens += log.totalTokens;
      m.estimatedCostUsd += log.estimatedCostUsd;
      m.totalLatency += log.durationMs;
      byModelMap.set(log.resolvedModel, m);
    }

    return {
      totalRequests,
      successfulRequests,
      failedRequests,
      fallbackEvents,
      totalPromptTokens,
      totalCompletionTokens,
      totalTokens,
      estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
      avgLatencyMs: totalRequests ? Math.round(totalLatency / totalRequests) : 0,
      avgTtfbMs: ttfbCount ? Math.round(totalTtfb / ttfbCount) : 0,
      byProvider: Array.from(byProviderMap.values()).map((p) => ({
        providerId: p.providerId,
        providerName: p.providerName,
        requests: p.requests,
        failures: p.failures,
        tokens: p.tokens,
        estimatedCostUsd: Number(p.estimatedCostUsd.toFixed(6)),
        avgLatencyMs: p.requests ? Math.round(p.totalLatency / p.requests) : 0,
      })),
      byModel: Array.from(byModelMap.values()).map((m) => ({
        model: m.model,
        requests: m.requests,
        tokens: m.tokens,
        estimatedCostUsd: Number(m.estimatedCostUsd.toFixed(6)),
        avgLatencyMs: m.requests ? Math.round(m.totalLatency / m.requests) : 0,
      })),
    };
  }

  // ── Writes (Update In-Memory Immediately + Persist) ───────────────────────
  async upsertUser(user: User): Promise<User> {
    this.users.set(user.id, user);
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO mr_users (id, username, display_name, role, password_hash, created_at)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (id) DO UPDATE SET username=EXCLUDED.username, display_name=EXCLUDED.display_name, role=EXCLUDED.role, password_hash=EXCLUDED.password_hash`,
        [user.id, user.username, user.displayName, user.role, user.passwordHash, user.createdAt]
      );
    } else {
      this.scheduleFileSave();
    }
    return user;
  }

  async upsertProvider(provider: Provider): Promise<Provider> {
    this.providers.set(provider.id, provider);
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO mr_providers (id, name, type, base_url, encrypted_api_key, enabled, priority, timeout_ms, daily_request_limit, daily_token_limit, quota_source, verified_remaining_requests, verified_remaining_tokens, verified_quota_updated_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, type=EXCLUDED.type, base_url=EXCLUDED.base_url, encrypted_api_key=EXCLUDED.encrypted_api_key, enabled=EXCLUDED.enabled, priority=EXCLUDED.priority, timeout_ms=EXCLUDED.timeout_ms, daily_request_limit=EXCLUDED.daily_request_limit, daily_token_limit=EXCLUDED.daily_token_limit, quota_source=EXCLUDED.quota_source, verified_remaining_requests=EXCLUDED.verified_remaining_requests, verified_remaining_tokens=EXCLUDED.verified_remaining_tokens, verified_quota_updated_at=EXCLUDED.verified_quota_updated_at, updated_at=EXCLUDED.updated_at`,
        [
          provider.id, provider.name, provider.type, provider.baseUrl, provider.encryptedApiKey,
          provider.enabled, provider.priority, provider.timeoutMs, provider.dailyRequestLimit,
          provider.dailyTokenLimit, provider.quotaSource, provider.verifiedRemainingRequests,
          provider.verifiedRemainingTokens, provider.verifiedQuotaUpdatedAt, provider.createdAt, provider.updatedAt,
        ]
      );
    } else {
      this.scheduleFileSave();
    }
    return provider;
  }

  async deleteProvider(id: string): Promise<boolean> {
    if (!this.providers.delete(id)) return false;
    for (const [mId, m] of this.models) {
      if (m.providerId === id) this.models.delete(mId);
    }
    if (this.pool) {
      await this.pool.query("DELETE FROM mr_providers WHERE id = $1", [id]);
    } else {
      this.scheduleFileSave();
    }
    return true;
  }

  async upsertModel(model: ModelEntry): Promise<ModelEntry> {
    this.models.set(model.id, model);
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO mr_models (id, provider_id, model_id, alias, display_name, enabled, context_window, supports_streaming, supports_vision, supports_tools, input_cost_per_1m, output_cost_per_1m, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (id) DO UPDATE SET provider_id=EXCLUDED.provider_id, model_id=EXCLUDED.model_id, alias=EXCLUDED.alias, display_name=EXCLUDED.display_name, enabled=EXCLUDED.enabled, context_window=EXCLUDED.context_window, supports_streaming=EXCLUDED.supports_streaming, supports_vision=EXCLUDED.supports_vision, supports_tools=EXCLUDED.supports_tools, input_cost_per_1m=EXCLUDED.input_cost_per_1m, output_cost_per_1m=EXCLUDED.output_cost_per_1m`,
        [
          model.id, model.providerId, model.modelId, model.alias, model.displayName, model.enabled,
          model.contextWindow, model.supportsStreaming, model.supportsVision, model.supportsTools,
          model.inputCostPer1m, model.outputCostPer1m, model.createdAt,
        ]
      );
    } else {
      this.scheduleFileSave();
    }
    return model;
  }

  async deleteModel(id: string): Promise<boolean> {
    if (!this.models.delete(id)) return false;
    if (this.pool) {
      await this.pool.query("DELETE FROM mr_models WHERE id = $1", [id]);
    } else {
      this.scheduleFileSave();
    }
    return true;
  }

  async upsertApiKey(record: ApiKeyRecord): Promise<ApiKeyRecord> {
    this.apiKeys.set(record.id, record);
    this.apiKeyByHash.set(record.keyHash, record);
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO mr_api_keys (id, user_id, name, key_prefix, key_hash, rpm_limit, revoked, total_requests, last_used_at, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, rpm_limit=EXCLUDED.rpm_limit, revoked=EXCLUDED.revoked, total_requests=EXCLUDED.total_requests, last_used_at=EXCLUDED.last_used_at`,
        [
          record.id, record.userId, record.name, record.keyPrefix, record.keyHash,
          record.rpmLimit, record.revoked, record.totalRequests, record.lastUsedAt, record.createdAt,
        ]
      );
    } else {
      this.scheduleFileSave();
    }
    return record;
  }

  async deleteApiKey(id: string): Promise<boolean> {
    const existing = this.apiKeys.get(id);
    if (!existing) return false;
    this.apiKeys.delete(id);
    this.apiKeyByHash.delete(existing.keyHash);
    if (this.pool) {
      await this.pool.query("DELETE FROM mr_api_keys WHERE id = $1", [id]);
    } else {
      this.scheduleFileSave();
    }
    return true;
  }

  /** Non-blocking usage touch for an API key on the hot path. */
  touchApiKeyUsage(id: string): void {
    const rec = this.apiKeys.get(id);
    if (!rec) return;
    rec.totalRequests += 1;
    rec.lastUsedAt = new Date().toISOString();
    if (this.pool) {
      void this.pool
        .query("UPDATE mr_api_keys SET total_requests = total_requests + 1, last_used_at = NOW() WHERE id = $1", [id])
        .catch(() => {});
    } else {
      this.scheduleFileSave();
    }
  }

  /** Non-blocking request log append (zero hot-path await). */
  appendLog(log: RequestLog): void {
    this.logs.unshift(log);
    if (this.logs.length > this.maxInMemoryLogs) {
      this.logs.length = this.maxInMemoryLogs;
    }
    if (this.pool) {
      void this.pool
        .query(
          `INSERT INTO mr_request_logs (id, api_key_id, user_id, requested_model, resolved_model, provider_id, provider_name, routing_strategy, status_code, success, streamed, ttfb_ms, duration_ms, prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd, fallback_count, fallback_chain, error_type, error_message, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
          [
            log.id, log.apiKeyId, log.userId, log.requestedModel, log.resolvedModel,
            log.providerId, log.providerName, log.routingStrategy, log.statusCode, log.success,
            log.streamed, log.ttfbMs, log.durationMs, log.promptTokens, log.completionTokens,
            log.totalTokens, log.estimatedCostUsd, log.fallbackCount, JSON.stringify(log.fallbackChain),
            log.errorType, log.errorMessage, log.createdAt,
          ]
        )
        .catch(() => {});
    } else {
      this.scheduleFileSave();
    }
  }

  async updateSettings(patch: Partial<GatewaySettings>): Promise<GatewaySettings> {
    this.settings = { ...this.settings, ...patch };
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO mr_settings (key, value, updated_at) VALUES ('gateway', $1::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [JSON.stringify(this.settings)]
      );
    } else {
      this.scheduleFileSave();
    }
    return { ...this.settings };
  }

  // ── Internal Persistence Helpers ──────────────────────────────────────────
  private loadFromFile(): void {
    if (!this.filePath || !fs.existsSync(this.filePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as Partial<PersistedState>;
      for (const u of raw.users || []) this.users.set(u.id, u);
      for (const p of raw.providers || []) this.providers.set(p.id, p);
      for (const m of raw.models || []) this.models.set(m.id, m);
      for (const k of raw.apiKeys || []) {
        this.apiKeys.set(k.id, k);
        this.apiKeyByHash.set(k.keyHash, k);
      }
      this.logs = (raw.logs || []).slice(0, this.maxInMemoryLogs);
      if (raw.settings) this.settings = { ...DEFAULT_SETTINGS, ...raw.settings };
    } catch {
      // Corrupt file ignored; starts fresh
    }
  }

  private scheduleFileSave(): void {
    if (!this.filePath || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushFileSync();
    }, 150);
  }

  private flushFileSync(): void {
    if (!this.filePath) return;
    const state: PersistedState = {
      users: Array.from(this.users.values()),
      providers: Array.from(this.providers.values()),
      models: Array.from(this.models.values()),
      apiKeys: Array.from(this.apiKeys.values()),
      logs: this.logs,
      settings: this.settings,
    };
    const tmp = `${this.filePath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, this.filePath);
  }

  private async loadFromPostgres(): Promise<void> {
    if (!this.pool) return;
    const [usersRes, provRes, modRes, keyRes, logRes, setRes] = await Promise.all([
      this.pool.query("SELECT * FROM mr_users"),
      this.pool.query("SELECT * FROM mr_providers"),
      this.pool.query("SELECT * FROM mr_models"),
      this.pool.query("SELECT * FROM mr_api_keys"),
      this.pool.query("SELECT * FROM mr_request_logs ORDER BY created_at DESC LIMIT 500"),
      this.pool.query("SELECT value FROM mr_settings WHERE key = 'gateway'"),
    ]);

    this.users.clear();
    this.providers.clear();
    this.models.clear();
    this.apiKeys.clear();
    this.apiKeyByHash.clear();

    for (const r of usersRes.rows) {
      this.users.set(r.id, {
        id: r.id, username: r.username, displayName: r.display_name,
        role: r.role, passwordHash: r.password_hash, createdAt: new Date(r.created_at).toISOString(),
      });
    }
    for (const r of provRes.rows) {
      this.providers.set(r.id, {
        id: r.id, name: r.name, type: r.type, baseUrl: r.base_url,
        encryptedApiKey: r.encrypted_api_key, enabled: r.enabled, priority: r.priority,
        timeoutMs: r.timeout_ms, dailyRequestLimit: r.daily_request_limit,
        dailyTokenLimit: r.daily_token_limit ? Number(r.daily_token_limit) : null,
        quotaSource: r.quota_source, verifiedRemainingRequests: r.verified_remaining_requests,
        verifiedRemainingTokens: r.verified_remaining_tokens ? Number(r.verified_remaining_tokens) : null,
        verifiedQuotaUpdatedAt: r.verified_quota_updated_at ? new Date(r.verified_quota_updated_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(),
      });
    }
    for (const r of modRes.rows) {
      this.models.set(r.id, {
        id: r.id, providerId: r.provider_id, modelId: r.model_id, alias: r.alias,
        displayName: r.display_name, enabled: r.enabled, contextWindow: r.context_window,
        supportsStreaming: r.supports_streaming, supportsVision: r.supports_vision,
        supportsTools: r.supports_tools, inputCostPer1m: Number(r.input_cost_per_1m),
        outputCostPer1m: Number(r.output_cost_per_1m), createdAt: new Date(r.created_at).toISOString(),
      });
    }
    for (const r of keyRes.rows) {
      const rec: ApiKeyRecord = {
        id: r.id, userId: r.user_id, name: r.name, keyPrefix: r.key_prefix,
        keyHash: r.key_hash, rpmLimit: r.rpm_limit, revoked: r.revoked,
        totalRequests: r.total_requests, lastUsedAt: r.last_used_at ? new Date(r.last_used_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
      };
      this.apiKeys.set(rec.id, rec);
      this.apiKeyByHash.set(rec.keyHash, rec);
    }
    this.logs = logRes.rows.map((r) => ({
      id: r.id, apiKeyId: r.api_key_id, userId: r.user_id,
      requestedModel: r.requested_model, resolvedModel: r.resolved_model,
      providerId: r.provider_id, providerName: r.provider_name,
      routingStrategy: r.routing_strategy, statusCode: r.status_code,
      success: r.success, streamed: r.streamed, ttfbMs: r.ttfb_ms, durationMs: r.duration_ms,
      promptTokens: r.prompt_tokens, completionTokens: r.completion_tokens,
      totalTokens: r.total_tokens, estimatedCostUsd: Number(r.estimated_cost_usd),
      fallbackCount: r.fallback_count, fallbackChain: r.fallback_chain || [],
      errorType: r.error_type, errorMessage: r.error_message,
      createdAt: new Date(r.created_at).toISOString(),
    }));
    if (setRes.rows[0]?.value) {
      this.settings = { ...DEFAULT_SETTINGS, ...setRes.rows[0].value };
    }
    this.lastSyncMs = Date.now();
  }
}
