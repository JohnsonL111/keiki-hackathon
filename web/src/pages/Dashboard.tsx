import { useEffect, useState } from "react";
import { api, downloadVCard } from "../api";
import type { AppCtx } from "../App";
import { Avatar } from "../components/bits";
import type { Persona } from "../types";

const sessionLabel: Record<string, string> = {
  walk_home: "Walking home", date: "On a date", rideshare: "In a ride", meetup: "Meeting someone",
  travel: "Traveling", event: "At an event", other: "Checking in",
};

export function IntegrationBanner({ ctx }: { ctx: AppCtx }) {
  const { keiki, twilio } = ctx.integrations;
  if (keiki && twilio) return null;
  return (
    <div className="card notice small">
      <strong>Demo mode.</strong>{" "}
      {!keiki && "Texts are logged on the server instead of sent (no Keiki key). "}
      {!twilio && "Calls are logged instead of placed (no Twilio credentials)."}
    </div>
  );
}

export default function Dashboard({ ctx }: { ctx: AppCtx }) {
  const [personas, setPersonas] = useState<Persona[] | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    api<{ personas: Persona[] }>("/personas").then((r) => setPersonas(r.personas)).catch((e) => setErr(e.message));
  }, []);

  return (
    <main className="page">
      <header className="page-head">
        <div>
          <h1>Your people</h1>
          <p className="muted">Text them from your phone like anyone else. They're AI, and they've got you.</p>
        </div>
      </header>
      <IntegrationBanner ctx={ctx} />
      {!ctx.user.phone && (
        <a className="card notice small" href="#/settings">Add your phone number so your people can text and call you →</a>
      )}
      {err && <div className="card error">{err}</div>}
      {!personas && !err && <p className="muted">Loading…</p>}
      <div className="grid">
        {personas?.map((p) => (
          <article key={p.id} className="card persona-card">
            <div className="persona-top">
              <Avatar value={p.avatar} name={p.name} />
              <div className="grow">
                <h2>{p.name}</h2>
                <div className="muted">{p.relationship}</div>
              </div>
              <a className="btn ghost small" href={`#/persona/${p.id}`} aria-label={`Edit ${p.name}`}>Edit</a>
            </div>
            {p.purpose && <p className="purpose">{p.purpose}</p>}
            {p.activeSession && (
              <a href="#/timeline" className="chip live">
                <span className="dot" aria-hidden /> {sessionLabel[p.activeSession.kind] ?? "Active"}: {p.activeSession.description}
              </a>
            )}
            <div className="actions">
              {p.smsNumber ? (
                <a className="btn" href={`sms:${p.smsNumber}`}>💬 Text</a>
              ) : (
                <a className="btn disabled" href={`#/persona/${p.id}`} title="Add a texting number in Edit → Phone">💬 Text</a>
              )}
              {p.callNumber && <a className="btn" href={`tel:${p.callNumber}`}>📞 Call</a>}
              <button className="btn ghost" onClick={() => downloadVCard(p.id, p.name).catch((e) => setErr(e.message))}>
                ＋ Contacts
              </button>
            </div>
          </article>
        ))}
        <a className="card add-card" href="#/welcome">
          <span className="plus" aria-hidden>＋</span>
          <span>Add someone</span>
        </a>
      </div>
    </main>
  );
}
