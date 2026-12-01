import { useEffect, useState } from "react";
import { api, type PublicUser } from "./lib/api";
import { ThemeProvider } from "./context/ThemeContext";
import { Layout, type NavId } from "./components/Layout";
import { LoginPage } from "./pages/LoginPage";
import { OverviewPage } from "./pages/OverviewPage";
import { ProvidersPage } from "./pages/ProvidersPage";
import { ModelsPage } from "./pages/ModelsPage";
import { ApiKeysPage } from "./pages/ApiKeysPage";
import { UsageLogsPage } from "./pages/UsageLogsPage";
import { PlaygroundPage } from "./pages/PlaygroundPage";
import { SettingsPage } from "./pages/SettingsPage";

function AppShell() {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [nav, setNav] = useState<NavId>("overview");

  useEffect(() => {
    void api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  if (checking) {
    return (
      <div className="flex h-dvh items-center justify-center bg-[var(--mr-bg)] text-sm text-[var(--mr-ink-muted)]">
        Loading ModifyRoute...
      </div>
    );
  }

  if (!user) {
    return <LoginPage onSuccess={setUser} />;
  }

  async function handleLogout() {
    await api.logout();
    setUser(null);
    setNav("overview");
  }

  return (
    <Layout active={nav} onNavigate={setNav} user={user} onLogout={() => void handleLogout()}>
      {nav === "overview" && <OverviewPage onNavigate={setNav} />}
      {nav === "providers" && <ProvidersPage user={user} />}
      {nav === "models" && <ModelsPage user={user} />}
      {nav === "keys" && <ApiKeysPage user={user} />}
      {nav === "usage" && <UsageLogsPage />}
      {nav === "playground" && <PlaygroundPage />}
      {nav === "settings" && <SettingsPage user={user} />}
    </Layout>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AppShell />
    </ThemeProvider>
  );
}
