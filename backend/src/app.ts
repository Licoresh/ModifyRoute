import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { getConfig, type AppConfig } from "./config/env.js";
import { GatewayStore } from "./db/store.js";
import { RoutingEngine } from "./routing/engine.js";
import { createManagementRoutes } from "./routes/management.js";
import { createV1Routes } from "./routes/v1.js";

export interface ModifyRouteRuntime {
  app: Hono;
  store: GatewayStore;
  engine: RoutingEngine;
  config: AppConfig;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

export async function createModifyRouteApp(
  configOverrides?: Partial<AppConfig>,
  staticDir?: string
): Promise<ModifyRouteRuntime> {
  const config = getConfig(configOverrides);
  const store = new GatewayStore(config);
  await store.init();
  const engine = new RoutingEngine(store, config.encryptionKey);

  const app = new Hono();

  // Security headers + CORS
  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header("Referrer-Policy", "same-origin");
  });

  app.use(
    "/api/*",
    cors({
      origin: (origin) => {
        if (!origin) return config.corsOrigin;
        if (
          origin === config.corsOrigin ||
          origin.startsWith("http://localhost:") ||
          origin.startsWith("http://127.0.0.1:") ||
          (process.env.VERCEL_URL && origin === `https://${process.env.VERCEL_URL}`) ||
          origin.endsWith(".vercel.app")
        ) {
          return origin;
        }
        return config.corsOrigin;
      },
      credentials: true,
      allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization", "X-ModifyRoute-Strategy"],
    })
  );

  app.use(
    "/v1/*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization", "X-ModifyRoute-Strategy"],
    })
  );

  // Keep multi-instance Vercel serverless functions consistent with Supabase Postgres
  app.use("/api/*", async (c, next) => {
    await store.syncFromPostgres(true);
    await next();
    c.header("Cache-Control", "no-store, no-cache, must-revalidate");
  });

  app.use("/v1/*", async (_c, next) => {
    await store.syncFromPostgres(false, 15_000);
    await next();
  });

  // Mount OpenAI-compatible v1 API + Management API
  app.route("/v1", createV1Routes({ store, engine, sessionSecret: config.sessionSecret }));
  app.route(
    "/api",
    createManagementRoutes({
      store,
      engine,
      sessionSecret: config.sessionSecret,
      encryptionKey: config.encryptionKey,
      isProduction:
        process.env.VERCEL === "1" ||
        (config.nodeEnv === "production" && !config.host.startsWith("127.0.0.1")),
    })
  );

  // Serve built Vite SPA when staticDir exists (Production & Electron Desktop)
  if (staticDir && fs.existsSync(staticDir)) {
    const resolvedStatic = path.resolve(staticDir);
    const indexPath = path.join(resolvedStatic, "index.html");

    app.get("*", (c) => {
      const reqPath = c.req.path === "/" ? "/index.html" : c.req.path;
      const safeRel = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, "");
      const candidate = path.join(resolvedStatic, safeRel);
      if (candidate.startsWith(resolvedStatic) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        const ext = path.extname(candidate).toLowerCase();
        const body = fs.readFileSync(candidate);
        return new Response(body, {
          status: 200,
          headers: {
            "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
            "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
          },
        });
      }
      if (fs.existsSync(indexPath)) {
        return new Response(fs.readFileSync(indexPath), {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" },
        });
      }
      return c.text("Not Found", 404);
    });
  }

  return { app, store, engine, config };
}

// Default Hono export for Vercel (`framework: "hono"` auto-detects src/app.ts -> /var/task/app.js)
let sharedRuntimePromise: ReturnType<typeof createModifyRouteApp> | null = null;

function getSharedRuntime() {
  if (!sharedRuntimePromise) {
    sharedRuntimePromise = createModifyRouteApp().catch((err) => {
      sharedRuntimePromise = null;
      throw err;
    });
  }
  return sharedRuntimePromise;
}

const defaultApp = new Hono();
defaultApp.all("*", async (c) => {
  try {
    const { app: coreApp } = await getSharedRuntime();
    return await coreApp.fetch(c.req.raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[ModifyRoute Vercel] Runtime error:", msg);
    return c.json({ error: `Gateway initialization failed: ${msg}` }, 500);
  }
});

export default defaultApp;
