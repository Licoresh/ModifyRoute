import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  GitFork,
  Home,
  KeyRound,
  Layers,
  LogOut,
  Menu,
  MessageSquareCode,
  Moon,
  Search,
  Server,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { useTheme } from "../context/ThemeContext";
import type { PublicUser } from "../lib/api";

export type NavId =
  | "overview"
  | "providers"
  | "models"
  | "keys"
  | "usage"
  | "playground"
  | "settings";

export interface NavItem {
  id: NavId;
  label: string;
  subtitle: string;
  group: "GATEWAY" | "OBSERVABILITY";
  icon: React.ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItem[] = [
  { id: "overview", label: "Home", subtitle: "Gateway overview", group: "GATEWAY", icon: Home },
  { id: "providers", label: "Providers", subtitle: "Manage AI connections", group: "GATEWAY", icon: Server },
  { id: "models", label: "Models & Routing", subtitle: "Aliases & smart strategies", group: "GATEWAY", icon: Layers },
  { id: "keys", label: "API Keys", subtitle: "Access keys & rate limits", group: "GATEWAY", icon: KeyRound },
  { id: "usage", label: "Usage & Logs", subtitle: "Metrics, costs & traces", group: "OBSERVABILITY", icon: Activity },
  { id: "playground", label: "Playground", subtitle: "Test streaming completions", group: "OBSERVABILITY", icon: MessageSquareCode },
  { id: "settings", label: "Settings", subtitle: "Appearance, users & limits", group: "OBSERVABILITY", icon: Settings },
];

export function Layout({
  active,
  onNavigate,
  user,
  onLogout,
  children,
}: {
  active: NavId;
  onNavigate: (id: NavId) => void;
  user: PublicUser;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const { theme, toggleTheme } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        setQuery("");
      }
      if (e.key === "Escape") {
        setPaletteOpen(false);
        setMobileOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const filteredNav = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return NAV_ITEMS;
    return NAV_ITEMS.filter(
      (n) => n.label.toLowerCase().includes(q) || n.subtitle.toLowerCase().includes(q)
    );
  }, [query]);

  const renderNavContent = (isCompact: boolean) => {
    const groups: Array<"GATEWAY" | "OBSERVABILITY"> = ["GATEWAY", "OBSERVABILITY"];
    return (
      <div className="flex h-full flex-col">
        {/* Brand Lockup — matches OmniRoute's recognizable top-left icon + wordmark */}
        <div className="flex items-center justify-between px-4 py-4">
          <button
            type="button"
            onClick={() => {
              onNavigate("overview");
              setMobileOpen(false);
            }}
            className="flex items-center gap-2.5 text-left cursor-pointer"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--mr-accent)] text-[var(--mr-accent-fg)]">
              <GitFork className="h-4 w-4" />
            </div>
            {!isCompact && (
              <div className="leading-tight">
                <div className="text-sm font-bold tracking-tight text-[var(--mr-ink)]">
                  ModifyRoute
                </div>
                <div className="text-[11px] text-[var(--mr-ink-muted)]">v1.0.0</div>
              </div>
            )}
          </button>
          {mobileOpen && (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="rounded-lg p-1.5 text-[var(--mr-ink-muted)] hover:bg-[var(--mr-surface-subtle)] lg:hidden cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Navigation Sections */}
        <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label="Primary navigation">
          {groups.map((grp) => {
            const items = NAV_ITEMS.filter((i) => i.group === grp);
            return (
              <div key={grp} className="mb-5">
                {!isCompact && (
                  <div className="mb-1.5 px-2.5 text-[11px] font-semibold tracking-wider text-[var(--mr-ink-muted)]">
                    {grp}
                  </div>
                )}
                <div className="space-y-1">
                  {items.map((item) => {
                    const Icon = item.icon;
                    const isActive = active === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        title={isCompact ? item.label : undefined}
                        onClick={() => {
                          onNavigate(item.id);
                          setMobileOpen(false);
                        }}
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer ${
                          isActive
                            ? "bg-[var(--mr-sidebar-active-bg)] text-[var(--mr-sidebar-active-fg)]"
                            : "text-[var(--mr-ink)] hover:bg-[var(--mr-surface-subtle)]"
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        {!isCompact && (
                          <div className="min-w-0 flex-1 leading-tight">
                            <div className="truncate text-sm font-medium">{item.label}</div>
                            <div
                              className={`truncate text-[11px] ${
                                isActive ? "opacity-75" : "text-[var(--mr-ink-muted)]"
                              }`}
                            >
                              {item.subtitle}
                            </div>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* Compact Footer User Badge */}
        <div className="border-t border-[var(--mr-border)] p-3">
          {!isCompact ? (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-[var(--mr-surface-subtle)]/70 px-3 py-2">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-[var(--mr-ink)]">
                  {user.displayName}
                </div>
                <div className="truncate text-[11px] text-[var(--mr-ink-muted)]">
                  @{user.username} · {user.role}
                </div>
              </div>
              <button
                type="button"
                onClick={onLogout}
                title="Sign out"
                className="rounded-lg p-1.5 text-[var(--mr-ink-muted)] hover:bg-[var(--mr-surface)] hover:text-[var(--mr-ink)] cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onLogout}
              title="Sign out"
              className="flex w-full items-center justify-center rounded-lg p-2 text-[var(--mr-ink-muted)] hover:bg-[var(--mr-surface-subtle)] cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[var(--mr-bg)] text-[var(--mr-ink)]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden shrink-0 border-r border-[var(--mr-border)] bg-[var(--mr-bg)] transition-all duration-150 lg:block ${
          collapsed ? "w-[68px]" : "w-[248px]"
        }`}
      >
        {renderNavContent(collapsed)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileOpen(false);
          }}
        >
          <div className="fixed inset-0 bg-black/45" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-50 h-full w-[264px] border-r border-[var(--mr-border)] bg-[var(--mr-bg)]">
            {renderNavContent(false)}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Header Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--mr-border)] bg-[var(--mr-bg)] px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth < 1024) setMobileOpen(true);
                else setCollapsed((c) => !c);
              }}
              aria-label="Toggle sidebar"
              className="rounded-lg p-2 text-[var(--mr-ink-muted)] hover:bg-[var(--mr-surface-subtle)] hover:text-[var(--mr-ink)] cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className="hidden text-xs font-medium text-[var(--mr-ink-muted)] sm:inline">
              One Gateway. Multiple AI Providers. Smarter Routing.
            </span>
          </div>

          <div className="flex items-center gap-2">
            {/* Quick Nav (Ctrl+K) — recognizable OmniRoute header pill */}
            <button
              type="button"
              onClick={() => {
                setPaletteOpen(true);
                setQuery("");
              }}
              className="inline-flex items-center gap-2 rounded-full border border-[var(--mr-border-strong)] bg-[var(--mr-surface)] px-3 py-1.5 text-xs text-[var(--mr-ink-muted)] hover:text-[var(--mr-ink)] cursor-pointer"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Quick nav</span>
              <kbd className="hidden rounded border border-[var(--mr-border)] bg-[var(--mr-bg)] px-1.5 py-0.5 text-[10px] font-medium sm:inline">
                Ctrl K
              </kbd>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle light or dark theme"
              className="rounded-lg p-2 text-[var(--mr-ink-muted)] hover:bg-[var(--mr-surface-subtle)] hover:text-[var(--mr-ink)] cursor-pointer"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Scrollable Content Region */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden px-4 py-6 sm:px-6 lg:px-10">
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>
      </div>

      {/* Command Palette Modal */}
      {paletteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 p-4 pt-20"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPaletteOpen(false);
          }}
        >
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[var(--mr-border-strong)] bg-[var(--mr-surface)]">
            <div className="flex items-center gap-2 border-b border-[var(--mr-border)] px-4 py-3">
              <Search className="h-4 w-4 text-[var(--mr-ink-muted)]" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Jump to page..."
                className="w-full bg-transparent text-sm text-[var(--mr-ink)] placeholder:text-[var(--mr-ink-muted)] focus:outline-none"
              />
            </div>
            <div className="max-h-72 overflow-y-auto p-2">
              {filteredNav.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onNavigate(item.id);
                      setPaletteOpen(false);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-[var(--mr-surface-subtle)] cursor-pointer"
                  >
                    <Icon className="h-4 w-4 text-[var(--mr-accent-ink)]" />
                    <div>
                      <div className="text-sm font-medium text-[var(--mr-ink)]">{item.label}</div>
                      <div className="text-xs text-[var(--mr-ink-muted)]">{item.subtitle}</div>
                    </div>
                  </button>
                );
              })}
              {filteredNav.length === 0 && (
                <div className="px-3 py-6 text-center text-xs text-[var(--mr-ink-muted)]">
                  No matching pages
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
