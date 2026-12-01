import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Gauge,
  KeyRound,
  RefreshCw,
  Server,
} from "lucide-react";
import {
  api,
  type HealthInfo,
  type PublicProvider,
  type RequestLogItem,
  type UsageSummary,
} from "../lib/api";
import { Badge, Button, Card, PageHeader } from "../components/ui";
import type { NavId } from "../components/Layout";

export function OverviewPage({ onNavigate }: { onNavigate: (id: NavId) => void }) {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [providers, setProviders] = useState<PublicProvider[]>([]);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [logs, setLogs] = useState<RequestLogItem[]>([]);
  const [keyCount, setKeyCount] = useState(0);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);

  const endpointUrl = `${window.location.origin}/v1`;

  async function load() {
    setLoading(true);
    try {
      const [h, p, u, l, k] = await Promise.all([
        api.health(),
        api.providers(),
        api.usage(),
        api.logs(8),
        api.keys(),
      ]);
      setHealth(h);
      setProviders(p.providers);
      setUsage(u.usage);
      setLogs(l.logs);
      setKeyCount(k.keys.filter((x) => !x.revoked).length);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const enabledProviders = providers.filter((p) => p.enabled);
  const successRate =
    usage && usage.totalRequests > 0
      ? Math.round((usage.successfulRequests / usage.totalRequests) * 100)
      : 100;

  const setupComplete = enabledProviders.length > 0 && keyCount > 0;

  function copyEndpoint() {
    void navigator.clipboard.writeText(endpointUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div>
      <PageHeader
        breadcrumb="Home"
        title="Home"
        subtitle="Welcome to ModifyRoute — your unified OpenAI-compatible AI gateway"
        action={
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        }
      />

      {/* Quick Readiness Card (shown only until 1 provider + 1 key exist; zero sponsor banners) */}
      {!setupComplete && !loading && (
        <Card className="mb-6 p-6">
          <div className="text-[11px] font-semibold tracking-wider text-[var(--mr-ink-muted)]">
            GET READY TO ROUTE
          </div>
          <h2 className="mt-1 text-lg font-semibold text-[var(--mr-ink)]">
            Send your first request
          </h2>
          <p className="mt-0.5 text-sm text-[var(--mr-ink-muted)]">
            Three quick steps to connect your apps to ModifyRoute.
          </p>
          <div className="mt-4 space-y-2.5 text-sm">
            <div className="flex items-center gap-2.5">
              <CheckCircle2
                className={`h-4 w-4 ${
                  enabledProviders.length > 0 ? "text-[var(--mr-success)]" : "text-[var(--mr-ink-muted)]"
                }`}
              />
              <span className={enabledProviders.length > 0 ? "line-through opacity-60" : ""}>
                Connect an AI provider (OpenAI, Gemini, Groq, Anthropic, or local Ollama)
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <CheckCircle2
                className={`h-4 w-4 ${
                  keyCount > 0 ? "text-[var(--mr-success)]" : "text-[var(--mr-ink-muted)]"
                }`}
              />
              <span className={keyCount > 0 ? "line-through opacity-60" : ""}>
                Create a gateway API key
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-[var(--mr-ink-muted)]" />
              <span>Test a prompt in the Playground or point any OpenAI SDK to {endpointUrl}</span>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            {enabledProviders.length === 0 ? (
              <Button onClick={() => onNavigate("providers")}>
                Connect Provider <ArrowRight className="h-4 w-4" />
              </Button>
            ) : (
              <Button onClick={() => onNavigate("keys")}>
                Create API Key <ArrowRight className="h-4 w-4" />
              </Button>
            )}
            <Button variant="secondary" onClick={() => onNavigate("playground")}>
              Open Playground
            </Button>
          </div>
        </Card>
      )}

      {/* Unified Endpoint Strip */}
      <Card className="mb-6 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="text-xs font-medium text-[var(--mr-ink-muted)]">
            OpenAI-Compatible Gateway Endpoint
          </div>
          <div className="mt-1 truncate font-mono-code text-sm font-medium text-[var(--mr-ink)]">
            {endpointUrl}/chat/completions
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge tone="success">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--mr-success)]" />
            {health ? `${health.storage} · ${health.memoryRssMb} MB` : "Online"}
          </Badge>
          <Button variant="secondary" size="sm" onClick={copyEndpoint}>
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy Base URL"}
          </Button>
        </div>
      </Card>

      {/* 4 Balanced KPI Cards */}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-5">
          <div className="flex items-center justify-between text-xs text-[var(--mr-ink-muted)]">
            <span>Total Requests</span>
            <Activity className="h-4 w-4" />
          </div>
          <div className="mt-2 text-2xl font-semibold tabular-nums text-[var(--mr-ink)]">
            {usage?.totalRequests ?? 0}
          </div>
          <div className="mt-1 text-xs text-[var(--mr-ink-muted)]">
            {usage?.fallbackEvents ?? 0} fallback event(s)
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between text-xs text-[var(--mr-ink-muted)]">
            <span>Success Rate</span>
            <CheckCircle2 className="h-4 w-4" />
          </div>
          <div className="mt-2 text-2xl font-semibold tabular-nums text-[var(--mr-ink)]">
            {successRate}%
          </div>
          <div className="mt-1 text-xs text-[var(--mr-ink-muted)]">
            {usage?.failedRequests ?? 0} failed request(s)
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between text-xs text-[var(--mr-ink-muted)]">
            <span>Avg Latency</span>
            <Gauge className="h-4 w-4" />
          </div>
          <div className="mt-2 text-2xl font-semibold tabular-nums text-[var(--mr-ink)]">
            {usage?.avgLatencyMs ?? 0} ms
          </div>
          <div className="mt-1 text-xs text-[var(--mr-ink-muted)]">
            Avg TTFB: {usage?.avgTtfbMs ?? 0} ms
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between text-xs text-[var(--mr-ink-muted)]">
            <span>Active Providers</span>
            <Server className="h-4 w-4" />
          </div>
          <div className="mt-2 text-2xl font-semibold tabular-nums text-[var(--mr-ink)]">
            {enabledProviders.length} / {providers.length}
          </div>
          <div className="mt-1 text-xs text-[var(--mr-ink-muted)]">
            {keyCount} active API key(s)
          </div>
        </Card>
      </div>

      {/* Two-Column Lower Section: Provider Health + Recent Requests */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[var(--mr-ink)]">Provider Health</h3>
            <button
              type="button"
              onClick={() => onNavigate("providers")}
              className="text-xs font-medium text-[var(--mr-accent-ink)] hover:underline cursor-pointer"
            >
              Manage →
            </button>
          </div>
          {providers.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--mr-ink-muted)]">
              No providers configured yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {providers.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-lg border border-[var(--mr-border)] bg-[var(--mr-bg)]/50 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-[var(--mr-ink)]">{p.name}</div>
                    <div className="text-xs text-[var(--mr-ink-muted)]">
                      Priority {p.priority} · {p.health.ewmaLatencyMs !== null ? `${p.health.ewmaLatencyMs}ms avg` : "No traffic yet"}
                    </div>
                  </div>
                  <Badge
                    tone={
                      p.health.status === "healthy"
                        ? "success"
                        : p.health.status === "cooldown"
                        ? "danger"
                        : p.health.status === "degraded"
                        ? "warning"
                        : "neutral"
                    }
                  >
                    {p.health.status}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[var(--mr-ink)]">Recent Requests</h3>
            <button
              type="button"
              onClick={() => onNavigate("usage")}
              className="text-xs font-medium text-[var(--mr-accent-ink)] hover:underline cursor-pointer"
            >
              View all →
            </button>
          </div>
          {logs.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--mr-ink-muted)]">
              Requests routed through <code className="font-mono-code">/v1/chat/completions</code> will appear here.
            </div>
          ) : (
            <div className="space-y-2">
              {logs.map((l) => (
                <div
                  key={l.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--mr-border)] bg-[var(--mr-bg)]/50 px-3.5 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono-code font-medium text-[var(--mr-ink)]">
                      {l.resolvedModel}
                    </div>
                    <div className="text-[var(--mr-ink-muted)]">
                      {l.providerName} · {l.routingStrategy}
                      {l.fallbackCount > 0 ? ` · ${l.fallbackCount} fallback` : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 tabular-nums">
                    <span className="text-[var(--mr-ink-muted)]">{l.durationMs}ms</span>
                    <Badge tone={l.success ? "success" : "danger"}>{l.statusCode}</Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
