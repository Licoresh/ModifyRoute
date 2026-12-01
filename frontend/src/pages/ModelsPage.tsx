import React, { useEffect, useState } from "react";
import { Layers, Plus, Sparkles, Trash2 } from "lucide-react";
import {
  api,
  type GatewaySettings,
  type ModelItem,
  type PublicProvider,
  type PublicUser,
  type RoutingStrategy,
} from "../lib/api";
import { Badge, Button, Card, EmptyState, inputClass, Modal, PageHeader, Toggle } from "../components/ui";

const STRATEGIES: Array<{ id: RoutingStrategy; label: string; desc: string }> = [
  { id: "priority", label: "Priority", desc: "Routes to lowest priority number first, failing over in order." },
  { id: "fastest", label: "Fastest Known", desc: "Prefers the provider with lowest observed EWMA latency." },
  { id: "availability", label: "Availability", desc: "Prefers providers with zero recent consecutive failures." },
  { id: "quota", label: "Quota-Aware", desc: "Prefers providers with highest remaining verified or estimated quota." },
  { id: "manual", label: "Manual", desc: "Uses explicit provider/model selection without reordering." },
];

export function ModelsPage({ user }: { user: PublicUser }) {
  const isAdmin = user.role === "admin";
  const [models, setModels] = useState<ModelItem[]>([]);
  const [providers, setProviders] = useState<PublicProvider[]>([]);
  const [settings, setSettings] = useState<GatewaySettings | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discovered, setDiscovered] = useState<string[]>([]);
  const [form, setForm] = useState({
    providerId: "",
    modelId: "",
    alias: "",
    displayName: "",
    contextWindow: "128000",
    supportsVision: false,
    supportsTools: true,
    inputCostPer1m: "0",
    outputCostPer1m: "0",
  });

  async function load() {
    const [mRes, pRes, sRes] = await Promise.all([api.models(), api.providers(), api.settings()]);
    setModels(mRes.models);
    setProviders(pRes.providers);
    setSettings(sRes.settings);
    if (!form.providerId && pRes.providers[0]) {
      setForm((f) => ({ ...f, providerId: pRes.providers[0].id }));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function selectStrategy(strategy: RoutingStrategy) {
    if (!isAdmin) return;
    const res = await api.updateSettings({ defaultRoutingStrategy: strategy });
    setSettings(res.settings);
  }

  async function handleDiscover() {
    if (!form.providerId) return;
    setDiscovering(true);
    try {
      const res = await api.testProvider(form.providerId);
      setDiscovered(res.discoveredModels);
    } finally {
      setDiscovering(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    await api.createModel({
      providerId: form.providerId,
      modelId: form.modelId,
      alias: form.alias || null,
      displayName: form.displayName || form.modelId,
      contextWindow: form.contextWindow ? Number(form.contextWindow) : null,
      supportsStreaming: true,
      supportsVision: form.supportsVision,
      supportsTools: form.supportsTools,
      inputCostPer1m: Number(form.inputCostPer1m) || 0,
      outputCostPer1m: Number(form.outputCostPer1m) || 0,
    });
    setModalOpen(false);
    setForm((f) => ({ ...f, modelId: "", alias: "", displayName: "" }));
    await load();
  }

  async function toggleModel(m: ModelItem, enabled: boolean) {
    await api.updateModel(m.id, { enabled });
    await load();
  }

  async function removeModel(m: ModelItem) {
    await api.deleteModel(m.id);
    await load();
  }

  return (
    <div>
      <PageHeader
        breadcrumb="Dashboard > Models & Routing"
        title="Models & Routing"
        subtitle="Configure smart routing strategies, model aliases, and provider-model mappings"
        action={
          isAdmin && (
            <Button onClick={() => setModalOpen(true)} disabled={providers.length === 0}>
              <Plus className="h-4 w-4" /> Register Model
            </Button>
          )
        }
      />

      {/* Routing Strategy Selector */}
      <div className="mb-6">
        <h2 className="mb-3 text-xs font-semibold tracking-wider text-[var(--mr-ink-muted)]">
          DEFAULT SMART ROUTING STRATEGY
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {STRATEGIES.map((st) => {
            const active = settings?.defaultRoutingStrategy === st.id;
            return (
              <button
                key={st.id}
                type="button"
                disabled={!isAdmin}
                onClick={() => void selectStrategy(st.id)}
                className={`rounded-xl border p-4 text-left transition-colors cursor-pointer disabled:cursor-default ${
                  active
                    ? "border-[var(--mr-accent-ink)] bg-[var(--mr-accent-subtle)]"
                    : "border-[var(--mr-border)] bg-[var(--mr-surface)] hover:bg-[var(--mr-surface-subtle)]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[var(--mr-ink)]">{st.label}</span>
                  {active && <Badge tone="accent">Active</Badge>}
                </div>
                <p className="mt-1.5 text-xs text-[var(--mr-ink-muted)]">{st.desc}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Model Registry */}
      {models.length === 0 ? (
        <EmptyState
          icon={<Layers className="h-5 w-5" />}
          title="No models registered"
          description="Add a provider first, then register or discover models and assign shared aliases (like 'fast' or 'smart') for automatic fallback."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--mr-border)] bg-[var(--mr-surface-muted)]/60 text-xs text-[var(--mr-ink-muted)]">
                <tr>
                  <th className="px-4 py-3 font-medium">Model</th>
                  <th className="px-4 py-3 font-medium">Alias</th>
                  <th className="px-4 py-3 font-medium">Provider</th>
                  <th className="px-4 py-3 font-medium">Capabilities</th>
                  <th className="px-4 py-3 font-medium">Est. Price / 1M</th>
                  {isAdmin && <th className="px-4 py-3 text-right font-medium">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--mr-border)]">
                {models.map((m) => (
                  <tr key={m.id} className="hover:bg-[var(--mr-surface-subtle)]/50">
                    <td className="px-4 py-3">
                      <div className="font-medium text-[var(--mr-ink)]">{m.displayName}</div>
                      <div className="font-mono-code text-xs text-[var(--mr-ink-muted)]">{m.modelId}</div>
                    </td>
                    <td className="px-4 py-3">
                      {m.alias ? <Badge tone="accent">{m.alias}</Badge> : <span className="text-xs text-[var(--mr-ink-muted)]">—</span>}
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--mr-ink)]">{m.providerName}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {m.supportsStreaming && <Badge tone="neutral">Stream</Badge>}
                        {m.supportsTools && <Badge tone="neutral">Tools</Badge>}
                        {m.supportsVision && <Badge tone="info">Vision</Badge>}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono-code text-xs tabular-nums text-[var(--mr-ink-muted)]">
                      ${m.inputCostPer1m} / ${m.outputCostPer1m}
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Toggle checked={m.enabled} onChange={(v) => void toggleModel(m, v)} label={`Toggle ${m.displayName}`} />
                          <Button variant="ghost" size="sm" onClick={() => void removeModel(m)}>
                            <Trash2 className="h-3.5 w-3.5 text-[var(--mr-danger)]" />
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Register Model"
        subtitle="Assign the same alias across multiple providers to enable automatic fallback."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">Provider</label>
              <select
                value={form.providerId}
                onChange={(e) => {
                  setForm({ ...form, providerId: e.target.value });
                  setDiscovered([]);
                }}
                className={inputClass}
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={() => void handleDiscover()} disabled={discovering}>
              <Sparkles className="h-3.5 w-3.5" />
              {discovering ? "Discovering..." : "Discover"}
            </Button>
          </div>

          {discovered.length > 0 && (
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">
                Discovered from Provider ({discovered.length})
              </label>
              <select
                className={inputClass}
                value=""
                onChange={(e) => {
                  if (e.target.value) {
                    setForm((f) => ({ ...f, modelId: e.target.value, displayName: e.target.value }));
                  }
                }}
              >
                <option value="">Select a discovered model...</option>
                {discovered.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">Upstream Model ID</label>
              <input
                required
                value={form.modelId}
                onChange={(e) => setForm({ ...form, modelId: e.target.value })}
                className={`${inputClass} font-mono-code`}
                placeholder="e.g. llama-3.3-70b-versatile"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">
                Alias (optional)
              </label>
              <input
                value={form.alias}
                onChange={(e) => setForm({ ...form, alias: e.target.value })}
                className={`${inputClass} font-mono-code`}
                placeholder="e.g. fast, smart, coding"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">Display Name</label>
            <input
              required
              value={form.displayName}
              onChange={(e) => setForm({ ...form, displayName: e.target.value })}
              className={inputClass}
              placeholder="e.g. Llama 3.3 70B"
            />
          </div>

          <div className="flex flex-wrap gap-4 text-xs text-[var(--mr-ink)]">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.supportsTools}
                onChange={(e) => setForm({ ...form, supportsTools: e.target.checked })}
              />
              Supports Tools
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.supportsVision}
                onChange={(e) => setForm({ ...form, supportsVision: e.target.checked })}
              />
              Supports Vision
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Register Model</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
