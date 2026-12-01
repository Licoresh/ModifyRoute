import React, { useState } from "react";
import { GitFork, Lock, User } from "lucide-react";
import { api, type PublicUser } from "../lib/api";
import { Button, Card, inputClass } from "../components/ui";

export function LoginPage({ onSuccess }: { onSuccess: (user: PublicUser) => void }) {
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { user } = await api.login(username.trim(), password);
      onSuccess(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[var(--mr-bg)] px-4 py-10">
      <Card className="w-full max-w-md p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--mr-accent)] text-[var(--mr-accent-fg)]">
            <GitFork className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[var(--mr-ink)]">
              ModifyRoute
            </h1>
            <p className="text-xs text-[var(--mr-ink-muted)]">
              One Gateway. Multiple AI Providers. Smarter Routing.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--mr-ink-muted)]">
              Username
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[var(--mr-ink-muted)]" />
              <input
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className={`${inputClass} pl-9`}
                placeholder="admin or member"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--mr-ink-muted)]">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[var(--mr-ink-muted)]" />
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={`${inputClass} pl-9`}
                placeholder="Enter password"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-lg bg-[var(--mr-danger-bg)] px-3 py-2 text-xs font-medium text-[var(--mr-danger)]">
              {error}
            </div>
          )}

          <Button type="submit" disabled={loading} className="w-full">
            {loading ? "Signing in..." : "Sign in to ModifyRoute"}
          </Button>
        </form>

        <p className="mt-5 text-center text-xs text-[var(--mr-ink-muted)]">
          Personal 2-user gateway · Default local accounts: <code className="font-mono-code">admin</code> /{" "}
          <code className="font-mono-code">member</code>
        </p>
      </Card>
    </div>
  );
}
