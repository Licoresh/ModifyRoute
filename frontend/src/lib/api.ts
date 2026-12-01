export type UserRole = "admin" | "member";
export type RoutingStrategy = "priority" | "availability" | "quota" | "fastest" | "manual";

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
}

export interface ProviderPreset {
  type: string;
  label: string;
  defaultBaseUrl: string;
  requiresApiKey: boolean;
  protocol: "openai" | "anthropic" | "gemini";
  freeTierAvailable: boolean;
  apiKeyUrl?: string;
  apiKeyUrlLabel?: string;
}

export interface ProviderHealthSnapshot {
  status: "healthy" | "degraded" | "cooldown" | "disabled";
  ewmaLatencyMs: number | null;
  consecutiveFailures: number;
  cooldownUntil: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  lastSuccessAt: string | null;
  requestsToday: number;
  tokensToday: number;
}

export interface PublicProvider {
  id: string;
  name: string;
  type: string;
  baseUrl: string;
  hasApiKey: boolean;
  enabled: boolean;
  priority: number;
  timeoutMs: number;
  dailyRequestLimit: number | null;
  dailyTokenLimit: number | null;
  quotaSource: "verified" | "estimated";
  verifiedRemainingRequests: number | null;
  verifiedRemainingTokens: number | null;
  verifiedQuotaUpdatedAt: string | null;
  health: ProviderHealthSnapshot;
}

export interface ModelItem {
  id: string;
  providerId: string;
  providerName?: string;
  modelId: string;
  alias: string | null;
  displayName: string;
  enabled: boolean;
  contextWindow: number | null;
  supportsStreaming: boolean;
  supportsVision: boolean;
  supportsTools: boolean;
  inputCostPer1m: number;
  outputCostPer1m: number;
}

export interface ApiKeyItem {
  id: string;
  userId: string;
  ownerUsername?: string;
  name: string;
  keyPrefix: string;
  rpmLimit: number;
  revoked: boolean;
  totalRequests: number;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface FallbackAttempt {
  providerId: string;
  providerName: string;
  modelId: string;
  statusCode: number;
  errorType: string;
  errorMessage: string;
  durationMs: number;
}

export interface RequestLogItem {
  id: string;
  requestedModel: string;
  resolvedModel: string;
  providerId: string;
  providerName: string;
  routingStrategy: RoutingStrategy;
  statusCode: number;
  success: boolean;
  streamed: boolean;
  ttfbMs: number | null;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  fallbackCount: number;
  fallbackChain: FallbackAttempt[];
  errorType: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface UsageSummary {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  fallbackEvents: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  avgLatencyMs: number;
  avgTtfbMs: number;
  byProvider: Array<{
    providerId: string;
    providerName: string;
    requests: number;
    failures: number;
    tokens: number;
    estimatedCostUsd: number;
    avgLatencyMs: number;
  }>;
  byModel: Array<{
    model: string;
    requests: number;
    tokens: number;
    estimatedCostUsd: number;
    avgLatencyMs: number;
  }>;
}

export interface GatewaySettings {
  defaultRoutingStrategy: RoutingStrategy;
  maxFallbackAttempts: number;
  defaultTimeoutMs: number;
  maxRequestBodyBytes: number;
  allowSessionPlayground: boolean;
  defaultPalette: "editions" | "classic";
  defaultTheme: "light" | "dark";
}

export interface HealthInfo {
  status: string;
  service: string;
  version: string;
  uptimeSec: number;
  storage: "postgres" | "local-json";
  providers: { total: number; enabled: number };
  models: number;
  memoryRssMb: number;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  health: () => req<HealthInfo>("/api/health"),
  presets: () => req<{ presets: ProviderPreset[] }>("/api/presets"),
  me: () => req<{ user: PublicUser | null }>("/api/auth/me"),
  login: (username: string, password: string) =>
    req<{ user: PublicUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  logout: () => req<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),

  providers: () => req<{ providers: PublicProvider[] }>("/api/providers"),
  createProvider: (body: Record<string, unknown>) =>
    req<{ provider: PublicProvider }>("/api/providers", { method: "POST", body: JSON.stringify(body) }),
  updateProvider: (id: string, body: Record<string, unknown>) =>
    req<{ provider: PublicProvider }>(`/api/providers/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteProvider: (id: string) =>
    req<{ ok: boolean }>(`/api/providers/${id}`, { method: "DELETE" }),
  testProvider: (id: string) =>
    req<{ ok: boolean; latencyMs: number; statusCode: number; error?: string; discoveredModels: string[] }>(
      `/api/providers/${id}/test`,
      { method: "POST" }
    ),
  resetCooldown: (id: string) =>
    req<{ provider: PublicProvider }>(`/api/providers/${id}/reset-cooldown`, { method: "POST" }),

  models: () => req<{ models: ModelItem[] }>("/api/models"),
  createModel: (body: Record<string, unknown>) =>
    req<{ model: ModelItem }>("/api/models", { method: "POST", body: JSON.stringify(body) }),
  updateModel: (id: string, body: Record<string, unknown>) =>
    req<{ model: ModelItem }>(`/api/models/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteModel: (id: string) =>
    req<{ ok: boolean }>(`/api/models/${id}`, { method: "DELETE" }),

  keys: () => req<{ keys: ApiKeyItem[] }>("/api/keys"),
  createKey: (body: { name: string; rpmLimit: number; userId?: string }) =>
    req<{ key: ApiKeyItem; rawKey: string }>("/api/keys", { method: "POST", body: JSON.stringify(body) }),
  revokeKey: (id: string) =>
    req<{ ok: boolean }>(`/api/keys/${id}/revoke`, { method: "POST" }),
  deleteKey: (id: string) =>
    req<{ ok: boolean }>(`/api/keys/${id}`, { method: "DELETE" }),

  usage: () => req<{ usage: UsageSummary }>("/api/usage"),
  logs: (limit = 50) => req<{ logs: RequestLogItem[] }>(`/api/logs?limit=${limit}`),

  settings: () => req<{ settings: GatewaySettings }>("/api/settings"),
  updateSettings: (patch: Partial<GatewaySettings>) =>
    req<{ settings: GatewaySettings }>("/api/settings", { method: "PATCH", body: JSON.stringify(patch) }),

  users: () => req<{ users: PublicUser[] }>("/api/users"),
  updatePassword: (id: string, newPassword: string) =>
    req<{ ok: boolean }>(`/api/users/${id}/password`, {
      method: "PATCH",
      body: JSON.stringify({ newPassword }),
    }),
};
