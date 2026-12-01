import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createModifyRouteApp } from "./app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveFrontendDist(): string | undefined {
  const candidates = [
    process.env.STATIC_DIR,
    path.resolve(__dirname, "../../frontend/dist"),
    path.resolve(process.cwd(), "frontend/dist"),
  ].filter(Boolean) as string[];
  return candidates.find((p) => fs.existsSync(path.join(p, "index.html")));
}

async function main() {
  const t0 = performance.now();
  const staticDir = resolveFrontendDist();
  const { app, store, config } = await createModifyRouteApp(undefined, staticDir);

  const server = serve(
    {
      fetch: app.fetch,
      hostname: config.host,
      port: config.port,
    },
    (info) => {
      const bootMs = Math.round(performance.now() - t0);
      console.log(
        `[ModifyRoute] Ready in ${bootMs}ms on http://${info.address}:${info.port} (storage: ${store.getStorageMode()}, static: ${staticDir ? "enabled" : "dev"})`
      );
    }
  );

  const shutdown = async () => {
    server.close();
    await store.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[ModifyRoute] Fatal startup error:", err);
  process.exit(1);
});
