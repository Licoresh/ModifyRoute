import { Hono } from "hono";
import { createModifyRouteApp } from "./app.js";

let runtimePromise: ReturnType<typeof createModifyRouteApp> | null = null;

function getRuntime() {
  if (!runtimePromise) {
    runtimePromise = createModifyRouteApp().catch((err) => {
      runtimePromise = null;
      throw err;
    });
  }
  return runtimePromise;
}

/**
 * Standard Hono default export for Vercel (`framework: "hono"`).
 * Lazily initializes the PostgreSQL-backed GatewayStore once per warm instance
 * and delegates all /api/* and /v1/* requests (including SSE streaming).
 */
const app = new Hono();

app.all("*", async (c) => {
  try {
    const { app: coreApp } = await getRuntime();
    return await coreApp.fetch(c.req.raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[ModifyRoute Vercel] Runtime error:", msg);
    return c.json({ error: `Gateway initialization failed: ${msg}` }, 500);
  }
});

export default app;
