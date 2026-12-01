import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import { z } from "zod";
import type { GatewayStore } from "../db/store.js";
import type { RoutingEngine } from "../routing/engine.js";
import {
  hashApiKey,
  SlidingWindowRateLimiter,
  verifySessionToken,
} from "../security/crypto.js";
import type { ChatCompletionRequest, RoutingStrategy } from "../types/index.js";

const chatSchema = z
  .object({
    model: z.string().min(1, "model is required"),
    messages: z
      .array(
        z.object({
          role: z.enum(["system", "user", "assistant", "tool", "developer"]),
          content: z.union([z.string(), z.array(z.any())]),
          name: z.string().optional(),
          tool_call_id: z.string().optional(),
          tool_calls: z.array(z.any()).optional(),
        })
      )
      .min(1, "messages must contain at least one message"),
    temperature: z.number().min(0).max(2).optional(),
    top_p: z.number().min(0).max(1).optional(),
    max_tokens: z.number().int().positive().optional(),
    max_completion_tokens: z.number().int().positive().optional(),
    stream: z.boolean().optional(),
    stop: z.union([z.string(), z.array(z.string())]).optional(),
    tools: z.array(z.any()).optional(),
    tool_choice: z.any().optional(),
    presence_penalty: z.number().min(-2).max(2).optional(),
    frequency_penalty: z.number().min(-2).max(2).optional(),
    seed: z.number().int().optional(),
    response_format: z.any().optional(),
    user: z.string().optional(),
    routing_strategy: z
      .enum(["priority", "availability", "quota", "fastest", "manual"])
      .optional(),
  })
  .passthrough();

export function createV1Routes(params: {
  store: GatewayStore;
  engine: RoutingEngine;
  sessionSecret: string;
}): Hono {
  const { store, engine, sessionSecret } = params;
  const app = new Hono();
  const rateLimiter = new SlidingWindowRateLimiter();

  /** Authenticate via Bearer gateway API key OR valid dashboard session cookie (for Playground). */
  function authenticateV1(c: Context): {
    ok: boolean;
    apiKeyId: string | null;
    userId: string | null;
    rpmLimit: number;
    errorStatus?: number;
    errorBody?: Record<string, unknown>;
  } {
    const authHeader = c.req.header("authorization") || "";
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (bearerMatch) {
      const rawKey = bearerMatch[1].trim();
      const hashed = hashApiKey(rawKey);
      const record = store.getApiKeyByHash(hashed);
      if (!record || record.revoked) {
        return {
          ok: false,
          apiKeyId: null,
          userId: null,
          rpmLimit: 0,
          errorStatus: 401,
          errorBody: {
            error: {
              message: "Invalid or revoked ModifyRoute API key",
              type: "authentication_error",
              code: "invalid_api_key",
            },
          },
        };
      }
      return { ok: true, apiKeyId: record.id, userId: record.userId, rpmLimit: record.rpmLimit };
    }

    // Fallback: dashboard session cookie for built-in Playground when enabled
    if (store.getSettings().allowSessionPlayground) {
      const cookieToken = getCookie(c, "mr_session");
      if (cookieToken) {
        const session = verifySessionToken(cookieToken, sessionSecret);
        if (session) {
          return { ok: true, apiKeyId: null, userId: session.userId, rpmLimit: 120 };
        }
      }
    }

    return {
      ok: false,
      apiKeyId: null,
      userId: null,
      rpmLimit: 0,
      errorStatus: 401,
      errorBody: {
        error: {
          message: "Missing Authorization: Bearer <API_KEY> header",
          type: "authentication_error",
          code: "missing_api_key",
        },
      },
    };
  }

  // GET /v1/models (OpenAI-compatible model list)
  app.get("/models", (c) => {
    const auth = authenticateV1(c);
    if (!auth.ok) {
      return c.json(auth.errorBody!, auth.errorStatus as 401);
    }

    const enabledProviders = new Map(
      store
        .getProviders()
        .filter((p) => p.enabled)
        .map((p) => [p.id, p])
    );

    const seen = new Set<string>();
    const data: Array<{
      id: string;
      object: "model";
      created: number;
      owned_by: string;
      modifyroute_provider?: string;
      modifyroute_alias?: string | null;
    }> = [];

    for (const m of store.getModels()) {
      if (!m.enabled) continue;
      const prov = enabledProviders.get(m.providerId);
      if (!prov) continue;

      const created = Math.floor(Date.parse(m.createdAt) / 1000) || Math.floor(Date.now() / 1000);
      if (m.alias && !seen.has(m.alias)) {
        seen.add(m.alias);
        data.push({
          id: m.alias,
          object: "model",
          created,
          owned_by: prov.name,
          modifyroute_provider: prov.id,
          modifyroute_alias: m.alias,
        });
      }
      if (!seen.has(m.modelId)) {
        seen.add(m.modelId);
        data.push({
          id: m.modelId,
          object: "model",
          created,
          owned_by: prov.name,
          modifyroute_provider: prov.id,
          modifyroute_alias: m.alias,
        });
      }
    }

    return c.json({ object: "list", data });
  });

  // POST /v1/chat/completions (OpenAI-compatible chat completions + streaming SSE)
  app.post("/chat/completions", async (c) => {
    const auth = authenticateV1(c);
    if (!auth.ok) {
      return c.json(auth.errorBody!, auth.errorStatus as 401);
    }

    // Rate limiting
    const rlKey = auth.apiKeyId || `user:${auth.userId}`;
    const rl = rateLimiter.check(rlKey, auth.rpmLimit);
    if (!rl.allowed) {
      c.header("Retry-After", String(Math.ceil(rl.resetMs / 1000)));
      return c.json(
        {
          error: {
            message: "Rate limit exceeded for this API key. Please slow down.",
            type: "rate_limit_error",
            code: "rate_limit_exceeded",
          },
        },
        429
      );
    }

    // Content-Type & body size validation
    const contentType = c.req.header("content-type") || "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return c.json(
        {
          error: {
            message: "Content-Type must be application/json",
            type: "invalid_request_error",
            code: "unsupported_media_type",
          },
        },
        415
      );
    }

    const maxBytes = store.getSettings().maxRequestBodyBytes;
    const rawText = await c.req.text();
    if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
      return c.json(
        {
          error: {
            message: `Request body exceeds maximum allowed size (${maxBytes} bytes)`,
            type: "invalid_request_error",
            code: "payload_too_large",
          },
        },
        413
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawText);
    } catch {
      return c.json(
        {
          error: {
            message: "Invalid JSON payload",
            type: "invalid_request_error",
            code: "invalid_json",
          },
        },
        400
      );
    }

    const parsed = chatSchema.safeParse(rawJson);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
            type: "invalid_request_error",
            code: "invalid_parameters",
          },
        },
        400
      );
    }

    if (auth.apiKeyId) {
      store.touchApiKeyUsage(auth.apiKeyId);
    }

    const strategyHeader = c.req.header("x-modifyroute-strategy") as RoutingStrategy | undefined;
    const result = await engine.executeChat({
      request: parsed.data as ChatCompletionRequest,
      apiKeyId: auth.apiKeyId,
      userId: auth.userId,
      strategyOverride: strategyHeader,
    });

    const headers: Record<string, string> = {
      "X-ModifyRoute-Strategy": result.routingStrategy,
      "X-ModifyRoute-Fallbacks": String(result.fallbackChain.length),
    };
    if (result.selectedProvider) {
      headers["X-ModifyRoute-Provider"] = result.selectedProvider.name;
    }
    if (result.resolvedModel) {
      headers["X-ModifyRoute-Model"] = result.resolvedModel;
    }
    if (result.ttfbMs !== null) {
      headers["X-ModifyRoute-TTFB-Ms"] = String(result.ttfbMs);
    }

    if (!result.ok) {
      for (const [k, v] of Object.entries(headers)) c.header(k, v);
      return c.json(result.errorBody!, result.status as 502);
    }

    if (result.streamed && result.stream) {
      return new Response(result.stream, {
        status: 200,
        headers: {
          ...headers,
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        },
      });
    }

    for (const [k, v] of Object.entries(headers)) c.header(k, v);
    return c.json(result.json!, 200);
  });

  return app;
}
