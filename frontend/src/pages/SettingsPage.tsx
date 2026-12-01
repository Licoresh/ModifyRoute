import React, { useEffect, useState } from "react";
import { api, type GatewaySettings, type HealthInfo, type PublicUser } from "../lib/api";
import { useTheme } from "../context/ThemeContext";
import { Badge, Button, Card, inputClass, PageHeader, Toggle } from "../components/ui";

export function SettingsPage({ user }: { user: PublicUser }) {
  const isAdmin = user.role === "admin";
  const { palette, setPalette, theme, setTheme } = useTheme();
  const [settings, setSettings] = useState<GatewaySettings | null>(null);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [pwForm, setPwForm] = useState({ userId: user.id, newPassword: "" });

  useEffect(() => {
    void api.settings().then((r) => setSettings(r.settings));
    void api.health().then(setHealth);
    if (isAdmin) void api.users().then((r) => setUsers(r.users));
  }, [isAdmin]);

  async function saveGatewaySettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    const res = await api.updateSettings(settings);
    setSettings(res.settings);
    setSavedMsg("Gateway settings saved");
    setTimeout(() => setSavedMsg(null), 2000);
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    await api.updatePassword(pwForm.userId, pwForm.newPassword);
    setPwForm({ ...pwForm, newPassword: "" });
    setSavedMsg("Password updated");
    setTimeout(() => setSavedMsg(null), 2000);
  }

  return (
    <div>
      <PageHeader
        breadcrumb="Dashboard > Settings"
        title="Settings"
        subtitle="Appearance, routing defaults, 2-user account security, and runtime diagnostics"
      />

      {savedMsg && (
        <div className="mb-4 rounded-xl bg-[var(--mr-success-bg)] px-4 py-2.5 text-xs font-medium text-[var(--mr-success)]">
          {savedMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Appearance (Preserves OmniRoute's Editions Copper vs Classic Lime palettes) */}
        <Card className="p-6">
          <h3 className="text-base font-semibold text-[var(--mr-ink)]">Appearance</h3>
          <p className="mt-0.5 text-xs text-[var(--mr-ink-muted)]">
            Switch between OmniRoute-inspired Editions (warm stone & copper) and Classic (off-white & lime).
          </p>

          <div className="mt-4 space-y-4">
            <div>
              <div className="mb-2 text-xs font-medium text-[var(--mr-ink-muted)]">Color Palette</div>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setPalette("editions")}
                  className={`rounded-xl border p-3 text-left cursor-pointer ${
                    palette === "editions"
                      ? "border-[var(--mr-accent-ink)] bg-[var(--mr-accent-subtle)]"
                      : "border-[var(--mr-border)] bg-[var(--mr-bg)]/50"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="h-3.5 w-3.5 rounded-full bg-[#e5ac82]" />
                    <span className="text-sm font-medium">Editions</span>
                  </div>
                  <div className="mt-1 text-xs text-[var(--mr-ink-muted)]">Warm stone & copper</div>
                </button>
                <button
                  type="button"
                  onClick={() => setPalette("classic")}
                  className={`rounded-xl border p-3 text-left cursor-pointer ${
                    palette === "classic"
                      ? "border-[var(--mr-accent-ink)] bg-[var(--mr-accent-subtle)]"
                      : "border-[var(--mr-border)] bg-[var(--mr-bg)]/50"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="h-3.5 w-3.5 rounded-full bg-[#d8ff00] border border-black/15" />
                    <span className="text-sm font-medium">Classic</span>
                  </div>
                  <div className="mt-1 text-xs text-[var(--mr-ink-muted)]">Crisp ivory & lime</div>
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-[var(--mr-border)] bg-[var(--mr-bg)]/40 px-4 py-3">
              <div>
                <div className="text-sm font-medium">Dark Mode</div>
                <div className="text-xs text-[var(--mr-ink-muted)]">Low-glare dark surfaces</div>
              </div>
              <Toggle checked={theme === "dark"} onChange={(d) => setTheme(d ? "dark" : "light")} label="Dark mode" />
            </div>
          </div>
        </Card>

        {/* Routing & Resilience Defaults */}
        <Card className="p-6">
          <h3 className="text-base font-semibold text-[var(--mr-ink)]">Routing & Resilience</h3>
          <p className="mt-0.5 text-xs text-[var(--mr-ink-muted)]">
            Bounds fallback retries and request timeouts to keep responses fast.
          </p>
          {settings && (
            <form onSubmit={saveGatewaySettings} className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">
                    Max Fallback Attempts
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    disabled={!isAdmin}
                    value={settings.maxFallbackAttempts}
                    onChange={(e) =>
                      setSettings({ ...settings, maxFallbackAttempts: Number(e.target.value) })
                    }
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">
                    Default Timeout (ms)
                  </label>
                  <input
                    type="number"
                    min={1000}
                    max={120000}
                    disabled={!isAdmin}
                    value={settings.defaultTimeoutMs}
                    onChange={(e) =>
                      setSettings({ ...settings, defaultTimeoutMs: Number(e.target.value) })
                    }
                    className={inputClass}
                  />
                </div>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-[var(--mr-border)] bg-[var(--mr-bg)]/40 px-4 py-3">
                <div>
                  <div className="text-sm font-medium">Playground Session Auth</div>
                  <div className="text-xs text-[var(--mr-ink-muted)]">
                    Allow signed-in users to test /v1/chat/completions from the UI
                  </div>
                </div>
                <Toggle
                  checked={settings.allowSessionPlayground}
                  disabled={!isAdmin}
                  onChange={(v) => setSettings({ ...settings, allowSessionPlayground: v })}
                  label="Playground session auth"
                />
              </div>
              {isAdmin && (
                <div className="pt-1">
                  <Button type="submit" size="sm">
                    Save Routing Settings
                  </Button>
                </div>
              )}
            </form>
          )}
        </Card>

        {/* Two-User Password Management */}
        <Card className="p-6">
          <h3 className="text-base font-semibold text-[var(--mr-ink)]">Authorized Users (2-User Model)</h3>
          <p className="mt-0.5 text-xs text-[var(--mr-ink-muted)]">
            Update passwords for your personal Administrator and Team Member accounts.
          </p>
          <form onSubmit={changePassword} className="mt-4 space-y-3">
            {isAdmin && users.length > 0 && (
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">Account</label>
                <select
                  value={pwForm.userId}
                  onChange={(e) => setPwForm({ ...pwForm, userId: e.target.value })}
                  className={inputClass}
                >
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName} (@{u.username} · {u.role})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--mr-ink-muted)]">New Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={pwForm.newPassword}
                onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                className={inputClass}
                placeholder="Minimum 6 characters"
              />
            </div>
            <Button type="submit" size="sm" variant="secondary">
              Update Password
            </Button>
          </form>
        </Card>

        {/* Runtime Diagnostics */}
        <Card className="p-6">
          <h3 className="text-base font-semibold text-[var(--mr-ink)]">Runtime & Zero-Cost Status</h3>
          <p className="mt-0.5 text-xs text-[var(--mr-ink-muted)]">
            Lightweight Node.js + Hono gateway with in-memory hot-path routing.
          </p>
          {health && (
            <div className="mt-4 space-y-2.5 text-xs">
              <div className="flex justify-between border-b border-[var(--mr-border)] pb-2">
                <span className="text-[var(--mr-ink-muted)]">Storage Backend</span>
                <Badge tone="info">{health.storage}</Badge>
              </div>
              <div className="flex justify-between border-b border-[var(--mr-border)] pb-2">
                <span className="text-[var(--mr-ink-muted)]">Process Memory (RSS)</span>
                <span className="font-mono-code font-medium tabular-nums">{health.memoryRssMb} MB</span>
              </div>
              <div className="flex justify-between border-b border-[var(--mr-border)] pb-2">
                <span className="text-[var(--mr-ink-muted)]">Uptime</span>
                <span className="font-mono-code tabular-nums">{health.uptimeSec}s</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--mr-ink-muted)]">Version</span>
                <span className="font-mono-code">v{health.version}</span>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
