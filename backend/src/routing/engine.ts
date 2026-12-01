import crypto from "node:crypto";
import type { GatewayStore } from "../db/store.js";
import { decryptSecret, redactSecrets } from "../security/crypto.js";
import { invokeProviderChat } from "../providers/adapters.js";
import type {
  ChatCompletionRequest,
  ErrorCategory,
  FallbackAttempt,
  ModelEntry,
  Provider,
  ProviderHealthSnapshot,
  RoutingStrategy,
} from "../types/index.js";

interface RuntimeHealthState {
  ewmaLatencyMs: number | null;
  consecutiveFailures: number;
  cooldownUntilMs: number;
  lastError: string | null;
  lastErrorAt: string | null;
  lastSuccessAt: string | null;
  requestsToday: number;
  tokensToday: number;
  dayKey: string;
}

export interface RouteCandidate {
  provider: Provider;
  model: ModelEntry | null;
  upstreamModelId: string;
}

export interface RoutingResult {
  ok: boolean;
  status: number;
  streamed: boolean;
  json?: Record<string, unknown>;
  stream?: ReadableStream<Uint8Array>;
  selectedProvider?: Provider;
  resolvedModel?: string;
  routingStrategy: RoutingStrategy;
  fallbackChain: FallbackAttempt[];
  ttfbMs: number | null;
  durationMs: number;
  errorBody?: { error: { message: string; type: string; code: string } };
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Classify upstream failure into actionable category + whether fallback is appropriate. */
export function classifyError(status: number, message: string): {
  category: ErrorCategory;
  shouldFallback: boolean;
  cooldownMs: number;
} {
  const lower = message.toLowerCase();
  if (status === 401 || status === 403) {
    return { category: "auth_error", shouldFallback: true, cooldownMs: 10 * 60_000 };
  }
  if (status === 429) {
    const isQuota = /quota|insufficient|exceeded|billing|credit|daily/i.test(lower);
    return {
      category: isQuota ? "quota_exhausted" : "rate_limit",
      shouldFallback: true,
      cooldownMs: isQuota ? 5 * 60_000 : 60_000,
    };
  }
  if (status === 408 || /abort|timeout/i.test(lower)) {
    return { category: "timeout", shouldFallback: true, cooldownMs: 30_000 };
  }
  if (status === 0) {
    return { category: "network_error", shouldFallback: true, cooldownMs: 30_000 };
  }
  if (status >= 500) {
    return { category: "transient_error", shouldFallback: true, cooldownMs: 30_000 };
  }
  // 400 / 404 / 422 are client-side or model-mismatch errors — do NOT blindly retry/duplicate
  return { category: "client_error", shouldFallback: false, cooldownMs: 0 };
}

/**
 * In-memory Smart Routing & Resilience Engine.
 * Tracks provider health, EWMA latency, circuit-breaker cooldowns, and daily estimated usage
 * with zero database queries on the request path.
 */
export class RoutingEngine {
  private healthMap = new Map<string, RuntimeHealthState>();

  constructor(private store: GatewayStore, private encryptionKey: string) {}

  private getState(providerId: string): RuntimeHealthState {
    const today = todayKey();
    let state = this.healthMap.get(providerId);
    if (!state) {
      state = {
        ewmaLatencyMs: null,
        consecutiveFailures: 0,
        cooldownUntilMs: 0,
        lastError: null,
        lastErrorAt: null,
        lastSuccessAt: null,
        requestsToday: 0,
        tokensToday: 0,
        dayKey: today,
      };
      this.healthMap.set(providerId, state);
    } else if (state.dayKey !== today) {
      state.requestsToday = 0;
      state.tokensToday = 0;
      state.dayKey = today;
    }
    return state;
  }

  getProviderHealth(provider: Provider): ProviderHealthSnapshot {
    const state = this.getState(provider.id);
    const now = Date.now();
    let status: ProviderHealthSnapshot["status"] = "healthy";
    if (!provider.enabled) status = "disabled";
    else if (state.cooldownUntilMs > now) status = "cooldown";
    else if (state.consecutiveFailures > 0) status = "degraded";

    return {
      status,
      ewmaLatencyMs: state.ewmaLatencyMs !== null ? Math.round(state.ewmaLatencyMs) : null,
      consecutiveFailures: state.consecutiveFailures,
      cooldownUntil: state.cooldownUntilMs > now ? new Date(state.cooldownUntilMs).toISOString() : null,
      lastError: state.lastError,
      lastErrorAt: state.lastErrorAt,
      lastSuccessAt: state.lastSuccessAt,
      requestsToday: state.requestsToday,
      tokensToday: state.tokensToday,
    };
  }

  clearCooldown(providerId: string): void {
    const state = this.getState(providerId);
    state.cooldownUntilMs = 0;
    state.consecutiveFailures = 0;
  }

  recordSuccess(providerId: string, latencyMs: number, tokens: number): void {
    const state = this.getState(providerId);
    state.consecutiveFailures = 0;
    state.cooldownUntilMs = 0;
    state.lastError = null;
    state.lastSuccessAt = new Date().toISOString();
    state.requestsToday += 1;
    state.tokensToday += tokens;
    state.ewmaLatencyMs =
      state.ewmaLatencyMs === null ? latencyMs : state.ewmaLatencyMs * 0.7 + latencyMs * 0.3;
  }

  recordFailure(providerId: string, errorMessage: string, cooldownMs: number): void {
    const state = this.getState(providerId);
    state.consecutiveFailures += 1;
    state.lastError = redactSecrets(errorMessage).slice(0, 400);
    state.lastErrorAt = new Date().toISOString();
    if (cooldownMs > 0) {
      state.cooldownUntilMs = Date.now() + cooldownMs;
    }
  }

  /**
   * Resolve candidate (provider, model) pairs for a requested model string and rank them
   * according to the chosen RoutingStrategy.
   */
  resolveCandidates(requestedModel: string, strategy: RoutingStrategy): RouteCandidate[] {
    const providers = this.store.getProviders().filter((p) => p.enabled);
    const providerMap = new Map(providers.map((p) => [p.id, p]));
    const models = this.store.getModels().filter((m) => m.enabled && providerMap.has(m.providerId));

    const candidates: RouteCandidate[] = [];
    const trimmed = requestedModel.trim();

    // 1. Explicit "providerName/modelId" or "providerId/modelId" manual selection
    if (trimmed.includes("/")) {
      const slashIdx = trimmed.indexOf("/");
      const prefix = trimmed.slice(0, slashIdx).toLowerCase();
      const rest = trimmed.slice(slashIdx + 1);
      const matchedProvider = providers.find(
        (p) => p.id.toLowerCase() === prefix || p.name.toLowerCase() === prefix || p.type.toLowerCase() === prefix
      );
      if (matchedProvider) {
        const regModel = models.find((m) => m.providerId === matchedProvider.id && (m.modelId === rest || m.alias === rest)) || null;
        candidates.push({
          provider: matchedProvider,
          model: regModel,
          upstreamModelId: regModel ? regModel.modelId : rest,
        });
      }
    }

    // 2. Match by alias or exact modelId across enabled models
    if (candidates.length === 0) {
      const matching = models.filter(
        (m) =>
          (m.alias && m.alias.toLowerCase() === trimmed.toLowerCase()) ||
          m.modelId.toLowerCase() === trimmed.toLowerCase()
      );
      for (const m of matching) {
        const p = providerMap.get(m.providerId);
        if (p) candidates.push({ provider: p, model: m, upstreamModelId: m.modelId });
      }
    }

    // 3. "auto" / wildcard fallback: pick across all enabled models (or providers if no models registered)
    if (candidates.length === 0 && (trimmed === "auto" || trimmed === "default")) {
      for (const m of models) {
        const p = providerMap.get(m.providerId);
        if (p) candidates.push({ provider: p, model: m, upstreamModelId: m.modelId });
      }
    }

    // 4. Direct pass-through to enabled providers if user passed an unregistered upstream model name
    if (candidates.length === 0 && providers.length > 0 && trimmed !== "auto") {
      for (const p of providers) {
        candidates.push({ provider: p, model: null, upstreamModelId: trimmed });
      }
    }

    const now = Date.now();
    // Filter out providers currently in cooldown unless ALL candidates are in cooldown
    const healthy = candidates.filter((c) => this.getState(c.provider.id).cooldownUntilMs <= now);
    const pool = healthy.length > 0 ? healthy : candidates;

    if (strategy === "manual") return pool;

    return [...pool].sort((a, b) => {
      const ha = this.getState(a.provider.id);
      const hb = this.getState(b.provider.id);

      if (strategy === "fastest") {
        const la = ha.ewmaLatencyMs ?? 10_000 + a.provider.priority;
        const lb = hb.ewmaLatencyMs ?? 10_000 + b.provider.priority;
        return la - lb;
      }

      if (strategy === "availability") {
        if (ha.consecutiveFailures !== hb.consecutiveFailures) {
          return ha.consecutiveFailures - hb.consecutiveFailures;
        }
        return a.provider.priority - b.provider.priority;
      }

      if (strategy === "quota") {
        const remA = this.remainingQuotaRatio(a.provider, ha);
        const remB = this.remainingQuotaRatio(b.provider, hb);
        if (remA !== remB) return remB - remA; // higher remaining quota first
        return a.provider.priority - b.provider.priority;
      }

      // Default: priority (lower number = higher priority)
      return a.provider.priority - b.provider.priority;
    });
  }

  private remainingQuotaRatio(provider: Provider, state: RuntimeHealthState): number {
    if (provider.quotaSource === "verified" && provider.verifiedRemainingRequests !== null) {
      const cap = provider.dailyRequestLimit || Math.max(provider.verifiedRemainingRequests, 100);
      return Math.min(1, provider.verifiedRemainingRequests / cap);
    }
    if (provider.dailyRequestLimit && provider.dailyRequestLimit > 0) {
      return Math.max(0, 1 - state.requestsToday / provider.dailyRequestLimit);
    }
    return 1;
  }

  /** Execute a chat completion with smart routing and bounded automatic fallback. */
  async executeChat(params: {
    request: ChatCompletionRequest;
    apiKeyId: string | null;
    userId: string | null;
    strategyOverride?: RoutingStrategy;
  }): Promise<RoutingResult> {
    const settings = this.store.getSettings();
    const strategy = params.strategyOverride || params.request.routing_strategy || settings.defaultRoutingStrategy;
    const candidates = this.resolveCandidates(params.request.model, strategy);
    const startedAt = performance.now();

    if (candidates.length === 0) {
      return {
        ok: false,
        status: 503,
        streamed: false,
        routingStrategy: strategy,
        fallbackChain: [],
        ttfbMs: null,
        durationMs: Math.round(performance.now() - startedAt),
        errorBody: {
          error: {
            message: `No enabled provider available for model "${params.request.model}". Add and enable a provider in ModifyRoute.`,
            type: "service_unavailable",
            code: "no_provider_available",
          },
        },
      };
    }

    const maxAttempts = Math.min(candidates.length, Math.max(1, settings.maxFallbackAttempts));
    const fallbackChain: FallbackAttempt[] = [];

    for (let i = 0; i < maxAttempts; i++) {
      const candidate = candidates[i];
      const attemptStart = performance.now();
      let apiKey = "";
      if (candidate.provider.encryptedApiKey) {
        try {
          apiKey = decryptSecret(candidate.provider.encryptedApiKey, this.encryptionKey);
        } catch {
          apiKey = "";
        }
      }

      try {
        const res = await invokeProviderChat({
          provider: candidate.provider,
          apiKey,
          modelId: candidate.upstreamModelId,
          request: params.request,
          timeoutMs: candidate.provider.timeoutMs || settings.defaultTimeoutMs,
          onStreamComplete: (usage) => {
            const totalDuration = Math.round(performance.now() - startedAt);
            this.recordSuccess(candidate.provider.id, res.ttfbMs, usage.totalTokens);
            this.persistLog({
              apiKeyId: params.apiKeyId,
              userId: params.userId,
              requestedModel: params.request.model,
              resolvedModel: candidate.upstreamModelId,
              provider: candidate.provider,
              model: candidate.model,
              strategy,
              statusCode: res.status,
              success: true,
              streamed: true,
              ttfbMs: res.ttfbMs,
              durationMs: totalDuration,
              usage,
              fallbackChain,
              errorType: null,
              errorMessage: null,
            });
          },
        });

        // Update verified quota hints if upstream returned official headers
        if (res.quotaHints.remainingRequests !== null || res.quotaHints.remainingTokens !== null) {
          candidate.provider.quotaSource = "verified";
          candidate.provider.verifiedRemainingRequests = res.quotaHints.remainingRequests;
          candidate.provider.verifiedRemainingTokens = res.quotaHints.remainingTokens;
          candidate.provider.verifiedQuotaUpdatedAt = new Date().toISOString();
          void this.store.upsertProvider(candidate.provider).catch(() => {});
        }

        if (res.ok) {
          const durationMs = Math.round(performance.now() - startedAt);
          if (!res.streamed) {
            const usage = res.usage || { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
            this.recordSuccess(candidate.provider.id, durationMs, usage.totalTokens);
            this.persistLog({
              apiKeyId: params.apiKeyId,
              userId: params.userId,
              requestedModel: params.request.model,
              resolvedModel: candidate.upstreamModelId,
              provider: candidate.provider,
              model: candidate.model,
              strategy,
              statusCode: res.status,
              success: true,
              streamed: false,
              ttfbMs: res.ttfbMs,
              durationMs,
              usage,
              fallbackChain,
              errorType: null,
              errorMessage: null,
            });
          }

          return {
            ok: true,
            status: res.status,
            streamed: res.streamed,
            json: res.json,
            stream: res.stream,
            selectedProvider: candidate.provider,
            resolvedModel: candidate.upstreamModelId,
            routingStrategy: strategy,
            fallbackChain,
            ttfbMs: res.ttfbMs,
            durationMs,
          };
        }

        // Upstream returned error status
        const errMsg = redactSecrets(res.errorText || `HTTP ${res.status}`);
        const classified = classifyError(res.status, errMsg);
        const cooldown = res.quotaHints.retryAfterMs ?? classified.cooldownMs;
        this.recordFailure(candidate.provider.id, errMsg, cooldown);

        fallbackChain.push({
          providerId: candidate.provider.id,
          providerName: candidate.provider.name,
          modelId: candidate.upstreamModelId,
          statusCode: res.status,
          errorType: classified.category,
          errorMessage: errMsg.slice(0, 240),
          durationMs: Math.round(performance.now() - attemptStart),
        });

        if (!classified.shouldFallback || i === maxAttempts - 1) {
          const durationMs = Math.round(performance.now() - startedAt);
          this.persistLog({
            apiKeyId: params.apiKeyId,
            userId: params.userId,
            requestedModel: params.request.model,
            resolvedModel: candidate.upstreamModelId,
            provider: candidate.provider,
            model: candidate.model,
            strategy,
            statusCode: res.status,
            success: false,
            streamed: false,
            ttfbMs: res.ttfbMs,
            durationMs,
            usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
            fallbackChain,
            errorType: classified.category,
            errorMessage: errMsg.slice(0, 300),
          });
          return {
            ok: false,
            status: res.status >= 400 && res.status < 600 ? res.status : 502,
            streamed: false,
            selectedProvider: candidate.provider,
            resolvedModel: candidate.upstreamModelId,
            routingStrategy: strategy,
            fallbackChain,
            ttfbMs: res.ttfbMs,
            durationMs,
            errorBody: {
              error: {
                message: errMsg.slice(0, 400),
                type: classified.category,
                code: `upstream_${res.status}`,
              },
            },
          };
        }
      } catch (err) {
        const errMsg = redactSecrets(err instanceof Error ? err.message : String(err));
        const classified = classifyError(0, errMsg);
        this.recordFailure(candidate.provider.id, errMsg, classified.cooldownMs);
        fallbackChain.push({
          providerId: candidate.provider.id,
          providerName: candidate.provider.name,
          modelId: candidate.upstreamModelId,
          statusCode: 0,
          errorType: classified.category,
          errorMessage: errMsg.slice(0, 240),
          durationMs: Math.round(performance.now() - attemptStart),
        });

        if (i === maxAttempts - 1) {
          const durationMs = Math.round(performance.now() - startedAt);
          this.persistLog({
            apiKeyId: params.apiKeyId,
            userId: params.userId,
            requestedModel: params.request.model,
            resolvedModel: candidate.upstreamModelId,
            provider: candidate.provider,
            model: candidate.model,
            strategy,
            statusCode: 502,
            success: false,
            streamed: false,
            ttfbMs: null,
            durationMs,
            usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
            fallbackChain,
            errorType: classified.category,
            errorMessage: errMsg.slice(0, 300),
          });
          return {
            ok: false,
            status: 502,
            streamed: false,
            selectedProvider: candidate.provider,
            resolvedModel: candidate.upstreamModelId,
            routingStrategy: strategy,
            fallbackChain,
            ttfbMs: null,
            durationMs,
            errorBody: {
              error: {
                message: `All ${maxAttempts} provider attempt(s) failed. Last error: ${errMsg.slice(0, 300)}`,
                type: classified.category,
                code: "all_providers_failed",
              },
            },
          };
        }
      }
    }

    return {
      ok: false,
      status: 502,
      streamed: false,
      routingStrategy: strategy,
      fallbackChain,
      ttfbMs: null,
      durationMs: Math.round(performance.now() - startedAt),
      errorBody: { error: { message: "Routing failed", type: "server_error", code: "routing_failed" } },
    };
  }

  private persistLog(input: {
    apiKeyId: string | null;
    userId: string | null;
    requestedModel: string;
    resolvedModel: string;
    provider: Provider;
    model: ModelEntry | null;
    strategy: RoutingStrategy;
    statusCode: number;
    success: boolean;
    streamed: boolean;
    ttfbMs: number | null;
    durationMs: number;
    usage: { promptTokens: number; completionTokens: number; totalTokens: number };
    fallbackChain: FallbackAttempt[];
    errorType: ErrorCategory | null;
    errorMessage: string | null;
  }): void {
    const inCost = input.model ? (input.usage.promptTokens / 1_000_000) * input.model.inputCostPer1m : 0;
    const outCost = input.model ? (input.usage.completionTokens / 1_000_000) * input.model.outputCostPer1m : 0;

    this.store.appendLog({
      id: `req_${crypto.randomBytes(6).toString("hex")}`,
      apiKeyId: input.apiKeyId,
      userId: input.userId,
      requestedModel: input.requestedModel,
      resolvedModel: input.resolvedModel,
      providerId: input.provider.id,
      providerName: input.provider.name,
      routingStrategy: input.strategy,
      statusCode: input.statusCode,
      success: input.success,
      streamed: input.streamed,
      ttfbMs: input.ttfbMs,
      durationMs: input.durationMs,
      promptTokens: input.usage.promptTokens,
      completionTokens: input.usage.completionTokens,
      totalTokens: input.usage.totalTokens,
      estimatedCostUsd: Number((inCost + outCost).toFixed(6)),
      fallbackCount: input.fallbackChain.length,
      fallbackChain: input.fallbackChain,
      errorType: input.errorType,
      errorMessage: input.errorMessage,
      createdAt: new Date().toISOString(),
    });
  }
}
