import React, { useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Server,
  Trash2,
} from "lucide-react";
import { api, type ProviderPreset, type PublicProvider, type PublicUser } from "../lib/api";
import { Badge, Button, Card, EmptyState, inputClass, Modal, PageHeader, Toggle } from "../components/ui";

export function ProvidersPage({ user }: { user: PublicUser }) {
  const isAdmin = user.role === "admin";
  const [providers, setProviders] = useState<PublicProvider[]>([]);
  const [presets, setPresets] = useState<ProviderPreset[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PublicProvider | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    type: "groq",
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    apiKey: "",
    priority: 10,
    timeoutMs: 30000,
    dailyRequestLimit: "",
    seedDefaultModels: true,
  });

  async function load() {
    setLoading(true);
    try {
      const [pRes, preRes] = await Promise.all([api.providers(), api.presets()]);
      setProviders(pRes.providers);
      setPresets(preRes.presets);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function openAdd() {
    setEditing(null);
    setShowAdvanced(false);
    setError(null);
    const defaultPreset = presets.find((p) => p.type === "groq") || presets[0];
    setForm({
      type: defaultPreset?.type || "openai",
      name: defaultPreset?.label || "OpenAI",
      baseUrl: defaultPreset?.defaultBaseUrl || "https://api.openai.com/v1",
      apiKey: "",
      priority: (providers.length + 1) * 10,
      timeoutMs: 30000,
      dailyRequestLimit: "",
      seedDefaultModels: true,
    });
    setModalOpen(true);
  }

  function openEdit(p: PublicProvider) {
    setEditing(p);
    setShowAdvanced(true);
    setError(null);
    setForm({
      type: p.type,
      name: p.name,
      baseUrl: p.baseUrl,
      apiKey: "",
      priority: p.priority,
      timeoutMs: p.timeoutMs,
      dailyRequestLimit: p.dailyRequestLimit ? String(p.dailyRequestLimit) : "",
      seedDefaultModels: false,
    });
    setModalOpen(true);
  }

  function handlePresetChange(type: string) {
    const preset = presets.find((p) => p.type === type);
    setForm((f) => ({
      ...f,
      type,
      name: preset ? preset.label : f.name,
      baseUrl: preset ? preset.defaultBaseUrl : f.baseUrl,
    }));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        type: form.type,
        name: form.name,
        baseUrl: form.baseUrl,
        priority: Number(form.priority),
        timeoutMs: Number(form.timeoutMs),
        dailyRequestLimit: form.dailyRequestLimit ? Number(form.dailyRequestLimit) : null,
      };
      if (form.apiKey.trim()) payload.apiKey = form.apiKey.trim();
      if (!editing) payload.seedDefaultModels = form.seedDefaultModels;

      if (editing) await api.updateProvider(editing.id, payload);
      else await api.createProvider(payload);

      setModalOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save provider");
    }
  }

  async function handleToggle(p: PublicProvider, enabled: boolean) {
    await api.updateProvider(p.id, { enabled });
    await load();
  }

  async function handleDelete(p: PublicProvider) {
    if (!window.confirm(`Delete provider "${p.name}" and its registered models?`)) return;
    await api.deleteProvider(p.id);
    await load();
  }

  async function handleTest(p: PublicProvider) {
    setTestingId(p.id);
    try {
      const res = await api.testProvider(p.id);
      setTestFeedback((prev) => ({
        ...prev,
        [p.id]: {
          ok: res.ok,
          msg: res.ok
            ? `Connected in ${res.latencyMs}ms (${res.discoveredModels.length} models visible)`
            : `Failed (${res.statusCode || "network"}): ${res.error || "Check key/URL"}`,
        },
      }));
      await load();
    } finally {
      setTestingId(null);
    }
  }

  async function handleResetCooldown(p: PublicProvider) {
    await api.resetCooldown(p.id);
    await load();
  }

  return (
    <div>
      <PageHeader
        breadcrumb="Dashboard > Providers"
        title="Providers"
        subtitle="Manage AI provider connections, priorities, health, and credentials"
        action={
          isAdmin && (
            <Button onClick={openAdd}>
              <Plus className="h-4 w-4" /> Add Provider
            </Button>
          )
        }
      />

      {!loading && providers.length === 0 ? (
        <EmptyState
          icon={<Server className="h-5 w-5" />}
          title="Add your first provider"
          description="Connect an AI provider (OpenAI, Anthropic, Gemini, Groq, OpenRouter, or local Ollama) to start routing requests through ModifyRoute."
          action={
            isAdmin && (
              <Button onClick={openAdd}>
                <Plus className="h-4 w-4" /> Add Provider
              </Button>
            )
          }
        />
      ) : (
        <div className="space-y-3">
          {providers.map((p) => {
            const fb = testFeedback[p.id];
            return (
              <Card key={p.id} className="p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-[var(--mr-ink)]">{p.name}</h3>
                      <Badge tone="neutral">{p.type}</Badge>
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
                      <Badge tone={p.quotaSource === "verified" ? "info" : "neutral"}>
                        Quota: {p.quotaSource}
                        {p.quotaSource === "verified" && p.verifiedRemainingRequests !== null
                          ? ` (${p.verifiedRemainingRequests} left)`
                          : p.dailyRequestLimit
                          ? ` (${p.health.requestsToday}/${p.dailyRequestLimit} today)`
                          : ` (${p.health.requestsToday} today)`}
                      </Badge>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--mr-ink-muted)]">
                      <span className="truncate font-mono-code">{p.baseUrl}</span>
                      <span className="tabular-nums">Priority: {p.priority}</span>
                      <span className="tabular-nums">
                        Latency: {p.health.ewmaLatencyMs !== null ? `${p.health.ewmaLatencyMs}ms` : "—"}
                      </span>
                      <span>Key: {p.hasApiKey ? "Encrypted on server" : "None"}</span>
                    </div>
                    {p.health.lastError && (
                      <div className="mt-2 rounded-lg bg-[var(--mr-danger-bg)] px-3 py-1.5 text-xs text-[var(--mr-danger)]">
                        Last error: {p.health.lastError}
                      </div>
                    )}
                    {fb && (
                      <div
                        className={`mt-2 rounded-lg px-3 py-1.5 text-xs ${
                          fb.ok
                            ? "bg-[var(--mr-success-bg)] text-[var(--mr-success)]"
                            : "bg-[var(--mr-danger-bg)] text-[var(--mr-danger)]"
                        }`}
                      >
                        {fb.msg}
                      </div>
                    )}
                  </div>

                  {isAdmin && (
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <Toggle
                        checked={p.enabled}
                        onChange={(v) => void handleToggle(p, v)}
                        label={`Enable ${p.name}`}
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={testingId === p.id}
                        onClick={() => void handleTest(p)}
                      >
                        <Play className="h-3.5 w-3.5" />
                        {testingId === p.id ? "Testing..." : "Test"}
                      </Button>
                      {p.health.status === "cooldown" && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleResetCooldown(p)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> Reset
                        </Button>
                      )}
                      <Button variant="ghost" size="sm" onClick={() => openEdit(p)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => void handleDelete(p)}>
                        <Trash2 className="h-3.5 w-3.5 text-[var(--mr-danger)]" />
                      </Button>
                    </div>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.name}` : "Add AI Provider"}
        subtitle="Upstream API keys are encrypted with AES-256-GCM and never returned to the browser."
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">
                Provider Preset
              </label>
              <select
                value={form.type}
                onChange={(e) => handlePresetChange(e.target.value)}
                className={inputClass}
              >
                {presets.map((pre) => (
                  <option key={pre.type} value={pre.type}>
                    {pre.label} {pre.freeTierAvailable ? "(Free tier)" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">
                Display Name
              </label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className={inputClass}
                placeholder="e.g. Groq Free"
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="block text-xs font-medium text-[var(--mr-ink-muted)]">
                API Key {editing ? "(leave blank to keep existing)" : "(optional for Ollama)"}
              </label>
              {(() => {
                const activePreset = presets.find((p) => p.type === form.type);
                if (!activePreset?.apiKeyUrl) return null;
                return (
                  <a
                    href={activePreset.apiKeyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--mr-accent-ink)] hover:underline"
                  >
                    {activePreset.requiresApiKey ? "Get key:" : "Install:"}{" "}
                    {activePreset.apiKeyUrlLabel || activePreset.label}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                );
              })()}
            </div>
            <input
              type="password"
              value={form.apiKey}
              onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
              className={`${inputClass} font-mono-code`}
              placeholder={editing?.hasApiKey ? "•••••••• (stored securely)" : "sk-... or gsk_..."}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">
              Priority (lower number = routed first)
            </label>
            <input
              type="number"
              min={1}
              max={1000}
              value={form.priority}
              onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}
              className={inputClass}
            />
          </div>

          {/* Progressive Disclosure for Advanced Options */}
          <div>
            <button
              type="button"
              onClick={() => setShowAdvanced((s) => !s)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--mr-accent-ink)] cursor-pointer"
            >
              {showAdvanced ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              Advanced Options (Base URL, Timeout, Daily Quota Cap)
            </button>
            {showAdvanced && (
              <div className="mt-3 space-y-3 rounded-xl border border-[var(--mr-border)] bg-[var(--mr-bg)]/50 p-3.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">
                    Base URL
                  </label>
                  <input
                    required
                    type="url"
                    value={form.baseUrl}
                    onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                    className={`${inputClass} font-mono-code`}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">
                      Timeout (ms)
                    </label>
                    <input
                      type="number"
                      min={1000}
                      max={120000}
                      value={form.timeoutMs}
                      onChange={(e) => setForm({ ...form, timeoutMs: Number(e.target.value) })}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">
                      Est. Daily Request Cap
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={form.dailyRequestLimit}
                      onChange={(e) => setForm({ ...form, dailyRequestLimit: e.target.value })}
                      className={inputClass}
                      placeholder="Optional"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {!editing && (
            <label className="flex items-center gap-2 text-xs text-[var(--mr-ink-muted)]">
              <input
                type="checkbox"
                checked={form.seedDefaultModels}
                onChange={(e) => setForm({ ...form, seedDefaultModels: e.target.checked })}
              />
              Register recommended models for this provider automatically
            </label>
          )}

          {error && (
            <div className="rounded-lg bg-[var(--mr-danger-bg)] px-3 py-2 text-xs text-[var(--mr-danger)]">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">{editing ? "Save Changes" : "Add Provider"}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
