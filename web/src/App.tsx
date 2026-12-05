import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "./api";
import type { Integrations, User } from "./types";
import Dashboard from "./pages/Dashboard";
import PersonaEditor from "./pages/PersonaEditor";
import Onboarding from "./pages/Onboarding";
import Timeline from "./pages/Timeline";
import Settings from "./pages/Settings";

/** Minimal hash router: #/, #/new, #/persona/:id, #/timeline, #/settings, #/welcome */
function useRoute() {
  const [hash, setHash] = useState(() => location.hash.slice(1) || "/");
  useEffect(() => {
    const on = () => {
      setHash(location.hash.slice(1) || "/");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

export const go = (path: string) => (location.hash = path);

export type AppCtx = { user: User; integrations: Integrations; refreshMe: () => Promise<void> };

export default function App() {
  const route = useRoute();
  const [me, setMe] = useState<{ user: User; integrations: Integrations } | null>(null);
  const [error, setError] = useState("");

  const refreshMe = useCallback(async () => {
    try {
      setMe(await api<{ user: User; integrations: Integrations }>("/me"));
      setError("");
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? "unauthorized" : (e as Error).message);
    }
  }, []);
  useEffect(() => void refreshMe(), [refreshMe]);

  if (error === "unauthorized") return <Settings ctx={null} onTokenSaved={refreshMe} />;
  if (error) return <div className="page"><div className="card error">Can't reach the backend: {error}</div></div>;
  if (!me) return <div className="page center muted">Loading…</div>;

  const ctx: AppCtx = { ...me, refreshMe };
  if (!me.user.onboarded && route === "/") return <Onboarding ctx={ctx} />;

  let page;
  if (route === "/welcome") page = <Onboarding ctx={ctx} />;
  else if (route === "/new") page = <PersonaEditor ctx={ctx} />;
  else if (route.startsWith("/new/")) page = <PersonaEditor ctx={ctx} templateKey={route.slice(5)} />;
  else if (route.startsWith("/persona/")) page = <PersonaEditor ctx={ctx} personaId={route.slice(9)} />;
  else if (route === "/timeline") page = <Timeline ctx={ctx} />;
  else if (route === "/settings") page = <Settings ctx={ctx} onTokenSaved={refreshMe} />;
  else page = <Dashboard ctx={ctx} />;

  const tab = route.startsWith("/timeline") ? "timeline" : route.startsWith("/settings") ? "settings" : "people";
  return (
    <>
      {page}
      <nav className="tabbar" aria-label="Main">
        <a href="#/" className={tab === "people" ? "on" : ""}><span aria-hidden>🫶</span>People</a>
        <a href="#/timeline" className={tab === "timeline" ? "on" : ""}><span aria-hidden>🕒</span>Plans</a>
        <a href="#/settings" className={tab === "settings" ? "on" : ""}><span aria-hidden>⚙️</span>Settings</a>
      </nav>
    </>
  );
}
