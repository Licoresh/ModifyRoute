import { Hono } from "hono";
import { createModifyRouteApp } from "./app.js";

let runtimePromise: ReturnType<typeof createModifyRouteApp> | null = null;

function getRuntime() {
  if (!runtimePromise) {
    runtimePromise = createModifyRouteApp();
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
  const { app: coreApp } = await getRuntime();
  return coreApp.fetch(c.req.raw);
});

export default app;
