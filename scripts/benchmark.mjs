import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import { createModifyRouteApp } from "../backend/dist/app.js";

async function bench(url, init = {}, iterations = 50) {
  // Warmup
  const w = await fetch(url, init);
  await w.text();

  const times = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    const res = await fetch(url, init);
    await res.text();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  return {
    iterations,
    avgMs: Number(avg.toFixed(2)),
    p50Ms: Number(times[Math.floor(times.length * 0.5)].toFixed(2)),
    p95Ms: Number(times[Math.floor(times.length * 0.95)].toFixed(2)),
    minMs: Number(times[0].toFixed(2)),
    maxMs: Number(times[times.length - 1].toFixed(2)),
  };
}

// Local zero-delay mock upstream to isolate pure gateway routing overhead
const upstream = http.createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      id: "bench-1",
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: "bench-model",
      choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
    })
  );
});

await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
const upstreamPort = upstream.address().port;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mr-bench-"));
const bootStart = performance.now();
const { app, store } = await createModifyRouteApp({
  dataDir: tmpDir,
  databaseUrl: null,
  sessionSecret: "bench-sec",
  encryptionKey: "bench-enc",
});
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
await new Promise((r) => server.once("listening", r));
const bootMs = Number((performance.now() - bootStart).toFixed(2));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

// Seed provider, model, and gateway key
const login = await fetch(`${base}/api/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ username: "admin", password: "admin1234" }),
});
const cookie = login.headers.get("set-cookie").split(";")[0];

const pRes = await fetch(`${base}/api/providers`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Cookie: cookie },
  body: JSON.stringify({
    name: "LocalBenchUpstream",
    type: "custom",
    baseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
    priority: 1,
    seedDefaultModels: false,
  }),
});
const { provider } = await pRes.json();

await fetch(`${base}/api/models`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Cookie: cookie },
  body: JSON.stringify({
    providerId: provider.id,
    modelId: "bench-model",
    alias: "fast",
    displayName: "Bench Model",
  }),
});

const kRes = await fetch(`${base}/api/keys`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Cookie: cookie },
  body: JSON.stringify({ name: "Bench Key", rpmLimit: 10000 }),
});
const { rawKey } = await kRes.json();

const healthBench = await bench(`${base}/api/health`, {}, 50);
const modelsBench = await bench(`${base}/v1/models`, { headers: { Authorization: `Bearer ${rawKey}` } }, 50);
const chatBench = await bench(
  `${base}/v1/chat/completions`,
  {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${rawKey}` },
    body: JSON.stringify({ model: "fast", messages: [{ role: "user", content: "hi" }] }),
  },
  50
);
const rssMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));

console.log(JSON.stringify({ bootMs, rssMb, healthBench, modelsBench, chatBench }, null, 2));

server.close();
upstream.close();
await store.close();
fs.rmSync(tmpDir, { recursive: true, force: true });
