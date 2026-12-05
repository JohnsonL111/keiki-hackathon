import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { AppCtx } from "../App";
import { Avatar, StatusPill } from "../components/bits";
import type { Intervention, Session } from "../types";
import { IntegrationBanner } from "./Dashboard";

type Data = { interventions: Intervention[]; sessions: Session[]; personas: Record<string, { name: string; avatar: string }> };

const kindLabel: Record<Intervention["kind"], string> = {
  text: "💬 Text",
  call: "📞 Call",
  checkin_text: "💬 Check-in text",
  checkin_call: "📞 Check-in call",
  trusted_notify: "🚨 Alert trusted contact",
};

function when(ts: number, tz: string) {
  const d = Math.round((ts - Date.now()) / 1000);
  const abs = new Intl.DateTimeFormat(undefined, { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(ts);
  if (d > 0 && d < 3600) return `in ${d < 90 ? `${d}s` : `${Math.round(d / 60)} min`} · ${abs}`;
  return abs;
}

export default function Timeline({ ctx }: { ctx: AppCtx }) {
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(() => api<Data>("/timeline").then(setData).catch((e) => setErr(e.message)), []);
  useEffect(() => {
    void load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [load]);

  const act = async (path: string, body: unknown = {}) => {
    try {
      await api(path, { body });
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const tz = ctx.user.timezone;
  const active = data?.sessions.filter((s) => s.status === "active") ?? [];
  const upcoming = data?.interventions.filter((i) => i.status === "scheduled" || i.status === "running") ?? [];
  const past = (data?.interventions.filter((i) => i.status !== "scheduled" && i.status !== "running") ?? []).reverse();

  return (
    <main className="page narrow">
      <header className="page-head">
        <div>
          <h1>Plans</h1>
          <p className="muted">Everything your people are about to do. Change plans by text, or here.</p>
        </div>
      </header>
      <IntegrationBanner ctx={ctx} />
      {err && <div className="card error">{err}</div>}

      {active.map((s) => (
        <div key={s.id} className="card session">
          <div className="row">
            <Avatar value={data!.personas[s.personaId]?.avatar ?? ""} name={data!.personas[s.personaId]?.name ?? ""} size={40} />
            <div className="grow">
              <strong>{s.description}</strong>
              <div className="muted small">
                with {data!.personas[s.personaId]?.name}
                {s.expectedEndAt && ` · expected ${when(s.expectedEndAt, tz)}`}
              </div>
            </div>
            <span className="chip live"><span className="dot" aria-hidden /> Active</span>
          </div>
          <div className="actions">
            <button className="btn" onClick={() => act(`/sessions/${s.id}/close`, { status: "completed" })}>I'm safe, end it</button>
            <button className="btn ghost" onClick={() => act(`/sessions/${s.id}/close`, { status: "canceled" })}>Cancel</button>
          </div>
        </div>
      ))}

      <h2 className="section">Coming up</h2>
      {data && upcoming.length === 0 && <p className="muted">Nothing scheduled. Text one of your people, e.g. “need an out in 5”.</p>}
      <ol className="timeline">
        {upcoming.map((i) => (
          <li key={i.id} className="card tl-item">
            <div className="tl-time">{when(i.runAt, tz)}</div>
            <div className="row">
              <Avatar value={data!.personas[i.personaId]?.avatar ?? ""} name={data!.personas[i.personaId]?.name ?? ""} size={32} />
              <div className="grow">
                <strong>{kindLabel[i.kind]}</strong> from {data!.personas[i.personaId]?.name}
                {i.kind.includes("text") && <div className="quote">“{i.body}”</div>}
                {i.condition === "no_user_activity" && <div className="muted small">Only if you haven't replied</div>}
              </div>
              <StatusPill status={i.status} />
            </div>
            {i.status === "scheduled" && (
              <div className="actions">
                <button className="btn ghost small" onClick={() => act(`/interventions/${i.id}/postpone`, { minutes: 10 })}>+10 min</button>
                <button className="btn ghost small" onClick={() => act(`/interventions/${i.id}/cancel`)}>Cancel</button>
              </div>
            )}
          </li>
        ))}
      </ol>

      {past.length > 0 && (
        <>
          <h2 className="section">Earlier</h2>
          <ol className="timeline past">
            {past.slice(0, 30).map((i) => (
              <li key={i.id} className="tl-item compact">
                <span className="tl-time">{when(i.executedAt ?? i.runAt, tz)}</span>
                <span className="grow">
                  {kindLabel[i.kind]} · {data!.personas[i.personaId]?.name}
                  {i.lastError && <span className="muted small"> · {i.lastError}</span>}
                </span>
                <StatusPill status={i.status} />
              </li>
            ))}
          </ol>
        </>
      )}
    </main>
  );
}
