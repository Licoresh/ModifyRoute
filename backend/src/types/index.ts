export type UserRole = "admin" | "member";

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  passwordHash: string;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
}

export type ProviderType =
  | "openai"
  | "anthropic"
  | "gemini"
  | "groq"
  | "openrouter"
  | "together"
  | "mistral"
  | "deepseek"
  | "ollama"
  | "custom";

export type QuotaSource = "verified" | "estimated";

export interface Provider {
  id: string;
  name: string;
  type: ProviderType;
  baseUrl: string;
  encryptedApiKey: string;
  enabled: boolean;
  priority: number;
  timeoutMs: number;
  dailyRequestLimit: number | null;
  dailyTokenLimit: number | null;
  quotaSource: QuotaSource;
  verifiedRemainingRequests: number | null;
  verifiedRemainingTokens: number | null;
  verifiedQuotaUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublicProvider extends Omit<Provider, "encryptedApiKey"> {
  hasApiKey: boolean;
  health: ProviderHealthSnapshot;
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

export interface ModelEntry {
  id: string;
  providerId: string;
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
  createdAt: string;
}

export interface ApiKeyRecord {
  id: string;
  userId: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  rpmLimit: number;
  revoked: boolean;
  totalRequests: number;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface PublicApiKey extends Omit<ApiKeyRecord, "keyHash"> {
  ownerUsername?: string;
}

export type RoutingStrategy =
  | "priority"
  | "availability"
  | "quota"
  | "fastest"
  | "manual";

export interface FallbackAttempt {
  providerId: string;
  providerName: string;
  modelId: string;
  statusCode: number;
  errorType: ErrorCategory;
  errorMessage: string;
  durationMs: number;
}

export type ErrorCategory =
  | "auth_error"
  | "rate_limit"
  | "quota_exhausted"
  | "transient_error"
  | "client_error"
  | "timeout"
  | "network_error";

export interface RequestLog {
  id: string;
  apiKeyId: string | null;
  userId: string | null;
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
  errorType: ErrorCategory | null;
  errorMessage: string | null;
  createdAt: string;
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

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool" | "developer";
  content: string | Array<{ type: string; text?: string; image_url?: { url: string } }>;
  name?: string;
  tool_call_id?: string;
  tool_calls?: unknown[];
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  max_completion_tokens?: number;
  stream?: boolean;
  stop?: string | string[];
  tools?: unknown[];
  tool_choice?: unknown;
  presence_penalty?: number;
  frequency_penalty?: number;
  seed?: number;
  response_format?: unknown;
  user?: string;
  // Optional ModifyRoute extension header/field
  routing_strategy?: RoutingStrategy;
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
