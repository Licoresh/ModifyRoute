import React, { useEffect, useState } from "react";
import { Ban, Check, Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { api, type ApiKeyItem, type PublicUser } from "../lib/api";
import { Badge, Button, Card, EmptyState, inputClass, Modal, PageHeader } from "../components/ui";

export function ApiKeysPage({ user }: { user: PublicUser }) {
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [form, setForm] = useState({ name: "", rpmLimit: 60, userId: user.id });

  async function load() {
    const kRes = await api.keys();
    setKeys(kRes.keys);
    if (user.role === "admin") {
      const uRes = await api.users().catch(() => ({ users: [] }));
      setUsers(uRes.users);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const res = await api.createKey({
      name: form.name,
      rpmLimit: Number(form.rpmLimit) || 60,
      userId: user.role === "admin" ? form.userId : undefined,
    });
    setCreatedRawKey(res.rawKey);
    setModalOpen(false);
    setForm({ name: "", rpmLimit: 60, userId: user.id });
    await load();
  }

  async function handleRevoke(k: ApiKeyItem) {
    await api.revokeKey(k.id);
    await load();
  }

  async function handleDelete(k: ApiKeyItem) {
    if (!window.confirm(`Permanently delete API key "${k.name}"?`)) return;
    await api.deleteKey(k.id);
    await load();
  }

  const endpoint = `${window.location.origin}/v1/chat/completions`;
  const curlSnippet = `curl ${endpoint} \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${createdRawKey || "mr_live_YOUR_API_KEY"}" \\
  -d '{"model":"auto","messages":[{"role":"user","content":"Hello!"}]}'`;

  return (
    <div>
      <PageHeader
        breadcrumb="Dashboard > API Keys"
        title="API Keys"
        subtitle="Manage individual gateway keys, per-key rate limits, and client integration"
        action={
          <Button onClick={() => setModalOpen(true)}>
            <Plus className="h-4 w-4" /> Create API Key
          </Button>
        }
      />

      {createdRawKey && (
        <Card className="mb-6 border-[var(--mr-accent-ink)] bg-[var(--mr-accent-subtle)] p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--mr-accent-ink)]">
                NEW API KEY CREATED — COPY IT NOW (SHOWN ONLY ONCE)
              </div>
              <div className="mt-1 break-all font-mono-code text-sm font-semibold text-[var(--mr-ink)]">
                {createdRawKey}
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button
                size="sm"
                onClick={() => {
                  void navigator.clipboard.writeText(createdRawKey);
                  setCopiedKey(true);
                  setTimeout(() => setCopiedKey(false), 1800);
                }}
              >
                {copiedKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedKey ? "Copied" : "Copy Key"}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setCreatedRawKey(null)}>
                Dismiss
              </Button>
            </div>
          </div>
        </Card>
      )}

      {keys.length === 0 ? (
        <EmptyState
          icon={<KeyRound className="h-5 w-5" />}
          title="No gateway API keys yet"
          description="Create separate API keys for yourself and your team member. Keys are hashed with SHA-256 on the server."
          action={
            <Button onClick={() => setModalOpen(true)}>
              <Plus className="h-4 w-4" /> Create API Key
            </Button>
          }
        />
      ) : (
        <Card className="mb-6 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--mr-border)] bg-[var(--mr-surface-muted)]/60 text-xs text-[var(--mr-ink-muted)]">
                <tr>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">Key Prefix</th>
                  <th className="px-4 py-3 font-medium">Owner</th>
                  <th className="px-4 py-3 font-medium">Rate Limit</th>
                  <th className="px-4 py-3 font-medium">Requests</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--mr-border)]">
                {keys.map((k) => (
                  <tr key={k.id} className="hover:bg-[var(--mr-surface-subtle)]/50">
                    <td className="px-4 py-3 font-medium text-[var(--mr-ink)]">{k.name}</td>
                    <td className="px-4 py-3 font-mono-code text-xs text-[var(--mr-ink-muted)]">
                      {k.keyPrefix}
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--mr-ink)]">@{k.ownerUsername}</td>
                    <td className="px-4 py-3 text-xs tabular-nums text-[var(--mr-ink-muted)]">
                      {k.rpmLimit} req/min
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-[var(--mr-ink)]">
                      {k.totalRequests}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={k.revoked ? "danger" : "success"}>
                        {k.revoked ? "Revoked" : "Active"}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {!k.revoked && (
                          <Button variant="ghost" size="sm" onClick={() => void handleRevoke(k)} title="Revoke key">
                            <Ban className="h-3.5 w-3.5 text-[var(--mr-warning)]" />
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => void handleDelete(k)} title="Delete key">
                          <Trash2 className="h-3.5 w-3.5 text-[var(--mr-danger)]" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Quick Integration Example */}
      <Card className="p-5">
        <div className="mb-2 text-xs font-semibold tracking-wider text-[var(--mr-ink-muted)]">
          QUICK START — OPENAI-COMPATIBLE CURL
        </div>
        <pre className="overflow-x-auto rounded-xl bg-[var(--mr-bg)] p-4 font-mono-code text-xs text-[var(--mr-ink)]">
          {curlSnippet}
        </pre>
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Create Gateway API Key">
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">Key Name</label>
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className={inputClass}
              placeholder="e.g. VS Code / Personal App"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">
                Rate Limit (Requests / min)
              </label>
              <input
                type="number"
                min={1}
                max={10000}
                value={form.rpmLimit}
                onChange={(e) => setForm({ ...form, rpmLimit: Number(e.target.value) })}
                className={inputClass}
              />
            </div>
            {user.role === "admin" && users.length > 0 && (
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">
                  Assign to User
                </label>
                <select
                  value={form.userId}
                  onChange={(e) => setForm({ ...form, userId: e.target.value })}
                  className={inputClass}
                >
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName} (@{u.username})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Generate Key</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
