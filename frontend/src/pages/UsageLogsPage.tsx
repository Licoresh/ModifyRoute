import { Fragment, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { api, type RequestLogItem, type UsageSummary } from "../lib/api";
import { Badge, Button, Card, inputClass, PageHeader } from "../components/ui";

export function UsageLogsPage() {
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [logs, setLogs] = useState<RequestLogItem[]>([]);
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const [uRes, lRes] = await Promise.all([api.usage(), api.logs(100)]);
      setUsage(uRes.usage);
      setLogs(lRes.logs);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const filteredLogs = logs.filter((l) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      l.resolvedModel.toLowerCase().includes(q) ||
      l.providerName.toLowerCase().includes(q) ||
      l.routingStrategy.toLowerCase().includes(q) ||
      (l.errorMessage || "").toLowerCase().includes(q)
    );
  });

  return (
    <div>
      <PageHeader
        breadcrumb="Dashboard > Usage & Logs"
        title="Usage & Logs"
        subtitle="Token consumption, estimated costs, provider latency, and routing fallback traces"
        action={
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        }
      />

      {/* Usage Breakdown Cards */}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <div className="text-xs text-[var(--mr-ink-muted)]">Total Tokens</div>
          <div className="mt-1.5 text-xl font-semibold tabular-nums">
            {(usage?.totalTokens ?? 0).toLocaleString()}
          </div>
          <div className="mt-0.5 text-xs text-[var(--mr-ink-muted)]">
            {(usage?.totalPromptTokens ?? 0).toLocaleString()} in · {(usage?.totalCompletionTokens ?? 0).toLocaleString()} out
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--mr-ink-muted)]">Estimated Cost</div>
          <div className="mt-1.5 text-xl font-semibold tabular-nums">
            ${(usage?.estimatedCostUsd ?? 0).toFixed(4)}
          </div>
          <div className="mt-0.5 text-xs text-[var(--mr-ink-muted)]">Based on registered model pricing</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--mr-ink-muted)]">Avg Latency / TTFB</div>
          <div className="mt-1.5 text-xl font-semibold tabular-nums">
            {usage?.avgLatencyMs ?? 0}ms / {usage?.avgTtfbMs ?? 0}ms
          </div>
          <div className="mt-0.5 text-xs text-[var(--mr-ink-muted)]">End-to-end vs first byte</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--mr-ink-muted)]">Fallback Events</div>
          <div className="mt-1.5 text-xl font-semibold tabular-nums">
            {usage?.fallbackEvents ?? 0}
          </div>
          <div className="mt-0.5 text-xs text-[var(--mr-ink-muted)]">
            {usage?.failedRequests ?? 0} final failure(s)
          </div>
        </Card>
      </div>

      {/* Per-Provider Summary */}
      {usage && usage.byProvider.length > 0 && (
        <Card className="mb-6 p-5">
          <h3 className="mb-3 text-sm font-semibold text-[var(--mr-ink)]">Usage by Provider</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--mr-border)] text-[var(--mr-ink-muted)]">
                <tr>
                  <th className="py-2 pr-4 font-medium">Provider</th>
                  <th className="py-2 pr-4 font-medium">Requests</th>
                  <th className="py-2 pr-4 font-medium">Failures</th>
                  <th className="py-2 pr-4 font-medium">Tokens</th>
                  <th className="py-2 pr-4 font-medium">Avg Latency</th>
                  <th className="py-2 font-medium">Est. Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--mr-border)] tabular-nums">
                {usage.byProvider.map((p) => (
                  <tr key={p.providerId}>
                    <td className="py-2.5 pr-4 font-medium text-[var(--mr-ink)]">{p.providerName}</td>
                    <td className="py-2.5 pr-4">{p.requests}</td>
                    <td className="py-2.5 pr-4">{p.failures}</td>
                    <td className="py-2.5 pr-4">{p.tokens.toLocaleString()}</td>
                    <td className="py-2.5 pr-4">{p.avgLatencyMs}ms</td>
                    <td className="py-2.5 font-mono-code">${p.estimatedCostUsd.toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Request Logs Table with Expandable Trace */}
      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-[var(--mr-border)] p-4 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-sm font-semibold text-[var(--mr-ink)]">
            Request History ({filteredLogs.length})
          </h3>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by model, provider, or error..."
            className={`${inputClass} sm:max-w-xs`}
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--mr-border)] bg-[var(--mr-surface-muted)]/60 text-[var(--mr-ink-muted)]">
              <tr>
                <th className="w-8 px-3 py-2.5" />
                <th className="px-3 py-2.5 font-medium">Time</th>
                <th className="px-3 py-2.5 font-medium">Model</th>
                <th className="px-3 py-2.5 font-medium">Provider</th>
                <th className="px-3 py-2.5 font-medium">Strategy</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 font-medium">Latency</th>
                <th className="px-3 py-2.5 font-medium">Tokens</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--mr-border)]">
              {filteredLogs.map((l) => {
                const expanded = expandedId === l.id;
                return (
                  <Fragment key={l.id}>
                    <tr
                      onClick={() => setExpandedId(expanded ? null : l.id)}
                      className="cursor-pointer hover:bg-[var(--mr-surface-subtle)]/50"
                    >
                      <td className="px-3 py-2.5 text-[var(--mr-ink-muted)]">
                        {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                      </td>
                      <td className="px-3 py-2.5 tabular-nums text-[var(--mr-ink-muted)]">
                        {new Date(l.createdAt).toLocaleTimeString()}
                      </td>
                      <td className="px-3 py-2.5 font-mono-code font-medium text-[var(--mr-ink)]">
                        {l.resolvedModel}
                      </td>
                      <td className="px-3 py-2.5">{l.providerName}</td>
                      <td className="px-3 py-2.5">
                        <Badge tone="neutral">{l.routingStrategy}</Badge>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1">
                          <Badge tone={l.success ? "success" : "danger"}>{l.statusCode}</Badge>
                          {l.fallbackCount > 0 && <Badge tone="warning">+{l.fallbackCount} fb</Badge>}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 tabular-nums">{l.durationMs}ms</td>
                      <td className="px-3 py-2.5 tabular-nums">{l.totalTokens}</td>
                    </tr>
                    {expanded && (
                      <tr className="bg-[var(--mr-bg)]/60">
                        <td colSpan={8} className="px-6 py-3">
                          <div className="space-y-2 text-xs">
                            <div className="flex flex-wrap gap-4 text-[var(--mr-ink-muted)]">
                              <span>Requested: <code className="font-mono-code text-[var(--mr-ink)]">{l.requestedModel}</code></span>
                              <span>Streamed: {l.streamed ? "Yes" : "No"}</span>
                              <span>TTFB: {l.ttfbMs !== null ? `${l.ttfbMs}ms` : "—"}</span>
                              <span>Est. Cost: ${l.estimatedCostUsd.toFixed(6)}</span>
                            </div>
                            {l.errorMessage && (
                              <div className="rounded-lg bg-[var(--mr-danger-bg)] p-2.5 text-[var(--mr-danger)]">
                                <strong>{l.errorType}:</strong> {l.errorMessage}
                              </div>
                            )}
                            {l.fallbackChain.length > 0 && (
                              <div>
                                <div className="mb-1 font-semibold text-[var(--mr-ink)]">Fallback Attempts:</div>
                                <div className="space-y-1">
                                  {l.fallbackChain.map((fb, idx) => (
                                    <div key={idx} className="rounded border border-[var(--mr-border)] bg-[var(--mr-surface)] px-3 py-1.5">
                                      #{idx + 1} <strong>{fb.providerName}</strong> ({fb.modelId}) → {fb.errorType} ({fb.statusCode}) in {fb.durationMs}ms: {fb.errorMessage}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {filteredLogs.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-[var(--mr-ink-muted)]">
                    No request logs recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
