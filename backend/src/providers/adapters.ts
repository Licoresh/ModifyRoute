import { Agent, fetch as undiciFetch, type Dispatcher } from "undici";
import { PROVIDER_PRESETS } from "../config/presets.js";
import type { ChatCompletionRequest, ChatMessage, Provider } from "../types/index.js";

/** Shared persistent HTTP/1.1 keep-alive connection pool across all upstream providers. */
const sharedAgent = new Agent({
  keepAliveTimeout: 60_000,
  keepAliveMaxTimeout: 120_000,
  connections: 32,
  pipelining: 1,
});

export interface UpstreamQuotaHints {
  remainingRequests: number | null;
  remainingTokens: number | null;
  retryAfterMs: number | null;
}

export interface UpstreamInvokeResult {
  status: number;
  ok: boolean;
  streamed: boolean;
  /** Non-streaming OpenAI-formatted JSON body */
  json?: Record<string, unknown>;
  /** Streaming OpenAI-formatted SSE ReadableStream */
  stream?: ReadableStream<Uint8Array>;
  /** Extracted token usage (for non-streaming; streaming reports via onUsage callback) */
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
  ttfbMs: number;
  quotaHints: UpstreamQuotaHints;
  errorText?: string;
}

function parseIntHeader(headers: Headers, ...names: string[]): number | null {
  for (const name of names) {
    const val = headers.get(name);
    if (val !== null && val.trim() !== "") {
      const n = Number.parseInt(val, 10);
      if (Number.isFinite(n) && n >= 0) return n;
    }
  }
  return null;
}

function parseRetryAfterMs(headers: Headers): number | null {
  const raw = headers.get("retry-after");
  if (!raw) return null;
  const secs = Number.parseFloat(raw);
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
  return null;
}

export function extractQuotaHints(headers: Headers): UpstreamQuotaHints {
  return {
    remainingRequests: parseIntHeader(
      headers,
      "x-ratelimit-remaining-requests",
      "anthropic-ratelimit-requests-remaining",
      "x-ratelimit-remaining"
    ),
    remainingTokens: parseIntHeader(
      headers,
      "x-ratelimit-remaining-tokens",
      "anthropic-ratelimit-tokens-remaining"
    ),
    retryAfterMs: parseRetryAfterMs(headers),
  };
}

function messageText(content: ChatMessage["content"]): string {
  if (typeof content === "string") return content;
  return content
    .filter((p) => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text)
    .join("\n");
}

function getProtocol(provider: Provider): "openai" | "anthropic" | "gemini" {
  return PROVIDER_PRESETS[provider.type]?.protocol ?? "openai";
}

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Invoke an upstream provider and normalize both non-streaming and SSE streaming
 * responses into OpenAI Chat Completions format.
 */
export async function invokeProviderChat(params: {
  provider: Provider;
  apiKey: string;
  modelId: string;
  request: ChatCompletionRequest;
  timeoutMs: number;
  onStreamComplete?: (usage: { promptTokens: number; completionTokens: number; totalTokens: number }) => void;
}): Promise<UpstreamInvokeResult> {
  const protocol = getProtocol(params.provider);
  if (protocol === "anthropic") return invokeAnthropic(params);
  if (protocol === "gemini") return invokeGemini(params);
  return invokeOpenAICompatible(params);
}

async function invokeOpenAICompatible(params: {
  provider: Provider;
  apiKey: string;
  modelId: string;
  request: ChatCompletionRequest;
  timeoutMs: number;
  onStreamComplete?: (usage: { promptTokens: number; completionTokens: number; totalTokens: number }) => void;
}): Promise<UpstreamInvokeResult> {
  const { provider, apiKey, modelId, request, timeoutMs, onStreamComplete } = params;
  const url = `${normalizeBaseUrl(provider.baseUrl)}/chat/completions`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: request.stream ? "text/event-stream" : "application/json",
  };
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
  if (provider.type === "openrouter") {
    headers["HTTP-Referer"] = "https://modifyroute.local";
    headers["X-Title"] = "ModifyRoute";
  }

  const payload: Record<string, unknown> = {
    ...request,
    model: modelId,
  };
  delete payload.routing_strategy;

  const t0 = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await undiciFetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
      dispatcher: sharedAgent as unknown as Dispatcher,
    });
    const ttfbMs = Math.round(performance.now() - t0);
    const quotaHints = extractQuotaHints(res.headers as unknown as Headers);

    if (!res.ok) {
      const errorText = await res.text().catch(() => res.statusText);
      clearTimeout(timer);
      return { status: res.status, ok: false, streamed: false, ttfbMs, quotaHints, errorText };
    }

    if (request.stream && res.body) {
      clearTimeout(timer);
      let promptTokens = 0;
      let completionTokens = 0;
      let totalTokens = 0;
      const decoder = new TextDecoder();
      let buffer = "";

      const transform = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, ctrl) {
          ctrl.enqueue(chunk);
          buffer += decoder.decode(chunk, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:") || trimmed === "data: [DONE]") continue;
            try {
              const parsed = JSON.parse(trimmed.slice(5).trim()) as {
                usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
              };
              if (parsed.usage) {
                promptTokens = parsed.usage.prompt_tokens ?? promptTokens;
                completionTokens = parsed.usage.completion_tokens ?? completionTokens;
                totalTokens = parsed.usage.total_tokens ?? (promptTokens + completionTokens);
              }
            } catch {
              // Ignore partial/non-JSON SSE comments
            }
          }
        },
        flush() {
          onStreamComplete?.({ promptTokens, completionTokens, totalTokens });
        },
      });

      const stream = (res.body as unknown as ReadableStream<Uint8Array>).pipeThrough(transform);
      return { status: res.status, ok: true, streamed: true, stream, ttfbMs, quotaHints };
    }

    const json = (await res.json()) as Record<string, unknown>;
    clearTimeout(timer);
    const rawUsage = json.usage as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined;
    const usage = {
      promptTokens: rawUsage?.prompt_tokens ?? 0,
      completionTokens: rawUsage?.completion_tokens ?? 0,
      totalTokens: rawUsage?.total_tokens ?? ((rawUsage?.prompt_tokens ?? 0) + (rawUsage?.completion_tokens ?? 0)),
    };
    return { status: res.status, ok: true, streamed: false, json, usage, ttfbMs, quotaHints };
  } finally {
    clearTimeout(timer);
  }
}

async function invokeAnthropic(params: {
  provider: Provider;
  apiKey: string;
  modelId: string;
  request: ChatCompletionRequest;
  timeoutMs: number;
  onStreamComplete?: (usage: { promptTokens: number; completionTokens: number; totalTokens: number }) => void;
}): Promise<UpstreamInvokeResult> {
  const { provider, apiKey, modelId, request, timeoutMs, onStreamComplete } = params;
  const url = `${normalizeBaseUrl(provider.baseUrl)}/messages`;

  const systemParts: string[] = [];
  const messages: Array<{ role: "user" | "assistant"; content: string }> = [];
  for (const m of request.messages) {
    if (m.role === "system" || m.role === "developer") {
      systemParts.push(messageText(m.content));
    } else {
      messages.push({
        role: m.role === "assistant" ? "assistant" : "user",
        content: messageText(m.content),
      });
    }
  }

  const body: Record<string, unknown> = {
    model: modelId,
    max_tokens: request.max_completion_tokens ?? request.max_tokens ?? 1024,
    messages,
    stream: Boolean(request.stream),
  };
  if (systemParts.length) body.system = systemParts.join("\n\n");
  if (request.temperature !== undefined) body.temperature = request.temperature;
  if (request.top_p !== undefined) body.top_p = request.top_p;

  const t0 = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await undiciFetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
      dispatcher: sharedAgent as unknown as Dispatcher,
    });
    const ttfbMs = Math.round(performance.now() - t0);
    const quotaHints = extractQuotaHints(res.headers as unknown as Headers);

    if (!res.ok) {
      const errorText = await res.text().catch(() => res.statusText);
      return { status: res.status, ok: false, streamed: false, ttfbMs, quotaHints, errorText };
    }

    const created = Math.floor(Date.now() / 1000);
    const id = `chatcmpl-anth-${Date.now()}`;

    if (request.stream && res.body) {
      const encoder = new TextEncoder();
      const decoder = new TextDecoder();
      let buffer = "";
      let promptTokens = 0;
      let completionTokens = 0;

      const transform = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, ctrl) {
          buffer += decoder.decode(chunk, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            try {
              const ev = JSON.parse(trimmed.slice(5).trim()) as {
                type?: string;
                delta?: { type?: string; text?: string; stop_reason?: string };
                message?: { usage?: { input_tokens?: number } };
                usage?: { output_tokens?: number };
              };
              if (ev.type === "message_start" && ev.message?.usage?.input_tokens) {
                promptTokens = ev.message.usage.input_tokens;
              } else if (ev.type === "content_block_delta" && ev.delta?.text) {
                const frame = {
                  id,
                  object: "chat.completion.chunk",
                  created,
                  model: modelId,
                  choices: [{ index: 0, delta: { content: ev.delta.text }, finish_reason: null }],
                };
                ctrl.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
              } else if (ev.type === "message_delta") {
                if (ev.usage?.output_tokens) completionTokens = ev.usage.output_tokens;
                const frame = {
                  id,
                  object: "chat.completion.chunk",
                  created,
                  model: modelId,
                  choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
                };
                ctrl.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
              }
            } catch {
              // ignore non-JSON
            }
          }
        },
        flush(ctrl) {
          ctrl.enqueue(encoder.encode("data: [DONE]\n\n"));
          onStreamComplete?.({ promptTokens, completionTokens, totalTokens: promptTokens + completionTokens });
        },
      });

      const stream = (res.body as unknown as ReadableStream<Uint8Array>).pipeThrough(transform);
      return { status: res.status, ok: true, streamed: true, stream, ttfbMs, quotaHints };
    }

    const data = (await res.json()) as {
      id?: string;
      content?: Array<{ type: string; text?: string }>;
      stop_reason?: string;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = (data.content || []).filter((c) => c.type === "text").map((c) => c.text || "").join("");
    const promptTokens = data.usage?.input_tokens ?? 0;
    const completionTokens = data.usage?.output_tokens ?? 0;
    const json = {
      id: data.id || id,
      object: "chat.completion",
      created,
      model: modelId,
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: text },
          finish_reason: data.stop_reason === "max_tokens" ? "length" : "stop",
        },
      ],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      },
    };
    return {
      status: res.status,
      ok: true,
      streamed: false,
      json,
      usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens },
      ttfbMs,
      quotaHints,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function invokeGemini(params: {
  provider: Provider;
  apiKey: string;
  modelId: string;
  request: ChatCompletionRequest;
  timeoutMs: number;
  onStreamComplete?: (usage: { promptTokens: number; completionTokens: number; totalTokens: number }) => void;
}): Promise<UpstreamInvokeResult> {
  const { provider, apiKey, modelId, request, timeoutMs, onStreamComplete } = params;
  const action = request.stream ? "streamGenerateContent?alt=sse" : "generateContent";
  const url = `${normalizeBaseUrl(provider.baseUrl)}/models/${encodeURIComponent(modelId)}:${action}`;

  const systemParts: string[] = [];
  const contents: Array<{ role: string; parts: Array<{ text: string }> }> = [];
  for (const m of request.messages) {
    if (m.role === "system" || m.role === "developer") {
      systemParts.push(messageText(m.content));
    } else {
      contents.push({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: messageText(m.content) }],
      });
    }
  }

  const body: Record<string, unknown> = { contents };
  if (systemParts.length) {
    body.systemInstruction = { parts: [{ text: systemParts.join("\n\n") }] };
  }
  const generationConfig: Record<string, unknown> = {};
  if (request.temperature !== undefined) generationConfig.temperature = request.temperature;
  if (request.top_p !== undefined) generationConfig.topP = request.top_p;
  if (request.max_completion_tokens ?? request.max_tokens) {
    generationConfig.maxOutputTokens = request.max_completion_tokens ?? request.max_tokens;
  }
  if (Object.keys(generationConfig).length) body.generationConfig = generationConfig;

  const t0 = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await undiciFetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
      dispatcher: sharedAgent as unknown as Dispatcher,
    });
    const ttfbMs = Math.round(performance.now() - t0);
    const quotaHints = extractQuotaHints(res.headers as unknown as Headers);

    if (!res.ok) {
      const errorText = await res.text().catch(() => res.statusText);
      return { status: res.status, ok: false, streamed: false, ttfbMs, quotaHints, errorText };
    }

    const created = Math.floor(Date.now() / 1000);
    const id = `chatcmpl-gem-${Date.now()}`;

    if (request.stream && res.body) {
      const encoder = new TextEncoder();
      const decoder = new TextDecoder();
      let buffer = "";
      let promptTokens = 0;
      let completionTokens = 0;

      const transform = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, ctrl) {
          buffer += decoder.decode(chunk, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            try {
              const ev = JSON.parse(trimmed.slice(5).trim()) as {
                candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
                usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
              };
              const text = ev.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
              if (ev.usageMetadata) {
                promptTokens = ev.usageMetadata.promptTokenCount ?? promptTokens;
                completionTokens = ev.usageMetadata.candidatesTokenCount ?? completionTokens;
              }
              if (text) {
                const frame = {
                  id,
                  object: "chat.completion.chunk",
                  created,
                  model: modelId,
                  choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
                };
                ctrl.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
              }
            } catch {
              // ignore non-JSON
            }
          }
        },
        flush(ctrl) {
          const endFrame = {
            id,
            object: "chat.completion.chunk",
            created,
            model: modelId,
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          };
          ctrl.enqueue(encoder.encode(`data: ${JSON.stringify(endFrame)}\n\ndata: [DONE]\n\n`));
          onStreamComplete?.({ promptTokens, completionTokens, totalTokens: promptTokens + completionTokens });
        },
      });
      const stream = (res.body as unknown as ReadableStream<Uint8Array>).pipeThrough(transform);
      return { status: res.status, ok: true, streamed: true, stream, ttfbMs, quotaHints };
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
    };
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
    const promptTokens = data.usageMetadata?.promptTokenCount ?? 0;
    const completionTokens = data.usageMetadata?.candidatesTokenCount ?? 0;
    const totalTokens = data.usageMetadata?.totalTokenCount ?? (promptTokens + completionTokens);
    const json = {
      id,
      object: "chat.completion",
      created,
      model: modelId,
      choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
      usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: totalTokens },
    };
    return {
      status: res.status,
      ok: true,
      streamed: false,
      json,
      usage: { promptTokens, completionTokens, totalTokens },
      ttfbMs,
      quotaHints,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Test connectivity to a provider and optionally discover available models. */
export async function testAndDiscoverProvider(
  provider: Provider,
  apiKey: string
): Promise<{ ok: boolean; latencyMs: number; statusCode: number; error?: string; discoveredModels: string[] }> {
  const protocol = getProtocol(provider);
  const base = normalizeBaseUrl(provider.baseUrl);
  const t0 = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(provider.timeoutMs, 10_000));

  try {
    let url = `${base}/models`;
    const headers: Record<string, string> = { Accept: "application/json" };

    if (protocol === "anthropic") {
      headers["x-api-key"] = apiKey;
      headers["anthropic-version"] = "2023-06-01";
    } else if (protocol === "gemini") {
      headers["x-goog-api-key"] = apiKey;
    } else if (apiKey) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }

    const res = await undiciFetch(url, {
      method: "GET",
      headers,
      signal: controller.signal,
      dispatcher: sharedAgent as unknown as Dispatcher,
    });
    const latencyMs = Math.round(performance.now() - t0);
    if (!res.ok) {
      const txt = await res.text().catch(() => res.statusText);
      return { ok: false, latencyMs, statusCode: res.status, error: txt.slice(0, 300), discoveredModels: [] };
    }

    const body = (await res.json().catch(() => ({}))) as {
      data?: Array<{ id?: string }>;
      models?: Array<{ name?: string; id?: string }>;
    };

    const discoveredModels: string[] = [];
    if (Array.isArray(body.data)) {
      for (const item of body.data) {
        if (item.id) discoveredModels.push(item.id);
      }
    } else if (Array.isArray(body.models)) {
      for (const item of body.models) {
        const raw = item.id || item.name || "";
        if (raw) discoveredModels.push(raw.replace(/^models\//, ""));
      }
    }

    return { ok: true, latencyMs, statusCode: res.status, discoveredModels: discoveredModels.slice(0, 100) };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - t0),
      statusCode: 0,
      error: err instanceof Error ? err.message : String(err),
      discoveredModels: [],
    };
  } finally {
    clearTimeout(timer);
  }
}
