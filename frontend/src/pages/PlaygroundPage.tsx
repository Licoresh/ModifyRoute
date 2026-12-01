import React, { useEffect, useState } from "react";
import { Send } from "lucide-react";
import { api, type ModelItem, type RoutingStrategy } from "../lib/api";
import { Badge, Button, Card, inputClass, PageHeader, Toggle } from "../components/ui";

export function PlaygroundPage() {
  const [models, setModels] = useState<ModelItem[]>([]);
  const [model, setModel] = useState("auto");
  const [strategy, setStrategy] = useState<RoutingStrategy>("priority");
  const [stream, setStream] = useState(true);
  const [prompt, setPrompt] = useState("Explain in two sentences why an AI API gateway improves reliability.");
  const [output, setOutput] = useState("");
  const [meta, setMeta] = useState<{
    provider?: string;
    model?: string;
    ttfbMs?: string;
    totalMs?: number;
    fallbacks?: string;
    error?: string;
  } | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    void api.models().then((res) => {
      setModels(res.models.filter((m) => m.enabled));
    });
  }, []);

  async function handleRun(e: React.FormEvent) {
    e.preventDefault();
    setRunning(true);
    setOutput("");
    setMeta(null);
    const t0 = performance.now();

    try {
      const res = await fetch("/v1/chat/completions", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-ModifyRoute-Strategy": strategy,
        },
        body: JSON.stringify({
          model,
          stream,
          messages: [{ role: "user", content: prompt }],
        }),
      });

      const baseMeta = {
        provider: res.headers.get("X-ModifyRoute-Provider") || undefined,
        model: res.headers.get("X-ModifyRoute-Model") || undefined,
        ttfbMs: res.headers.get("X-ModifyRoute-TTFB-Ms") || undefined,
        fallbacks: res.headers.get("X-ModifyRoute-Fallbacks") || "0",
      };

      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        setMeta({
          ...baseMeta,
          totalMs: Math.round(performance.now() - t0),
          error: err.error?.message || `HTTP ${res.status}`,
        });
        return;
      }

      if (stream && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        let acc = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() || "";
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:") || trimmed === "data: [DONE]") continue;
            try {
              const parsed = JSON.parse(trimmed.slice(5).trim()) as {
                choices?: Array<{ delta?: { content?: string } }>;
              };
              const piece = parsed.choices?.[0]?.delta?.content;
              if (piece) {
                acc += piece;
                setOutput(acc);
              }
            } catch {
              // ignore
            }
          }
        }
        setMeta({ ...baseMeta, totalMs: Math.round(performance.now() - t0) });
      } else {
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        setOutput(data.choices?.[0]?.message?.content || JSON.stringify(data, null, 2));
        setMeta({ ...baseMeta, totalMs: Math.round(performance.now() - t0) });
      }
    } catch (err) {
      setMeta({
        totalMs: Math.round(performance.now() - t0),
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setRunning(false);
    }
  }

  return (
    <div>
      <PageHeader
        breadcrumb="Dashboard > Playground"
        title="Playground"
        subtitle="Test live routing, streaming SSE, and automatic fallback directly against /v1/chat/completions"
      />

      <Card className="p-6">
        <form onSubmit={handleRun} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">Model or Alias</label>
              <select value={model} onChange={(e) => setModel(e.target.value)} className={inputClass}>
                <option value="auto">auto (Smart Select)</option>
                {models.map((m) => (
                  <option key={m.id} value={m.alias || m.modelId}>
                    {m.alias ? `${m.alias} → ${m.modelId}` : m.modelId} ({m.providerName})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">Routing Strategy</label>
              <select
                value={strategy}
                onChange={(e) => setStrategy(e.target.value as RoutingStrategy)}
                className={inputClass}
              >
                <option value="priority">Priority</option>
                <option value="fastest">Fastest Known</option>
                <option value="availability">Availability</option>
                <option value="quota">Quota-Aware</option>
                <option value="manual">Manual</option>
              </select>
            </div>
            <div className="flex items-end pb-2">
              <div className="flex items-center gap-2.5">
                <Toggle checked={stream} onChange={setStream} label="Enable streaming" />
                <span className="text-xs font-medium text-[var(--mr-ink)]">Stream SSE</span>
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">Prompt</label>
            <textarea
              rows={3}
              required
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className={inputClass}
              placeholder="Enter a test message..."
            />
          </div>

          <div className="flex justify-end">
            <Button type="submit" disabled={running}>
              <Send className="h-4 w-4" />
              {running ? "Routing..." : "Send Request"}
            </Button>
          </div>
        </form>

        {(output || meta) && (
          <div className="mt-6 border-t border-[var(--mr-border)] pt-5">
            {meta && (
              <div className="mb-3 flex flex-wrap items-center gap-2">
                {meta.provider && <Badge tone="accent">Provider: {meta.provider}</Badge>}
                {meta.model && <Badge tone="neutral">{meta.model}</Badge>}
                {meta.ttfbMs && <Badge tone="info">TTFB: {meta.ttfbMs}ms</Badge>}
                {meta.totalMs !== undefined && <Badge tone="neutral">Total: {meta.totalMs}ms</Badge>}
                {meta.fallbacks && meta.fallbacks !== "0" && (
                  <Badge tone="warning">Fallbacks: {meta.fallbacks}</Badge>
                )}
              </div>
            )}
            {meta?.error ? (
              <div className="rounded-xl bg-[var(--mr-danger-bg)] p-4 text-sm text-[var(--mr-danger)]">
                {meta.error}
              </div>
            ) : (
              <div className="whitespace-pre-wrap rounded-xl border border-[var(--mr-border)] bg-[var(--mr-bg)]/60 p-4 text-sm leading-relaxed text-[var(--mr-ink)]">
                {output || (running ? "Waiting for first token..." : "")}
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
