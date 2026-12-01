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
 * Vercel Hono service entrypoint (`vercel.json` -> services.backend.entrypoint).
 * Lazily initializes the PostgreSQL-backed GatewayStore once per warm function instance
 * and delegates all /api/* and /v1/* requests (including SSE streams) to the core Hono app.
 */
const app = new Hono();

app.all("*", async (c) => {
  try {
    const { app: coreApp } = await getRuntime();
    return await coreApp.fetch(c.req.raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[ModifyRoute Vercel] Runtime error:", msg);
    return c.json(
      {
        error: `Gateway initialization failed: ${msg}`,
      },
      500
    );
  }
});

export default app;
