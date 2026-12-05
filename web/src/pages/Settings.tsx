import { useEffect, useState } from "react";
import { api, getToken, setToken } from "../api";
import type { AppCtx } from "../App";
import { Field } from "../components/bits";
import type { Contact } from "../types";

const zones = (() => {
  try {
    return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf("timeZone");
  } catch {
    return ["America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York", "Europe/London", "UTC"];
  }
})();

export default function Settings({ ctx, onTokenSaved }: { ctx: AppCtx | null; onTokenSaved: () => Promise<void> }) {
  const [token, setTok] = useState(getToken());

  if (!ctx) {
    return (
      <main className="page narrow">
        <h1>Sign in</h1>
        <p className="muted">This dashboard is protected. Enter the admin token from the server's ADMIN_TOKEN.</p>
        <Field label="Admin token">
          <input type="password" value={token} onChange={(e) => setTok(e.target.value)} />
        </Field>
        <button className="btn primary" onClick={() => { setToken(token); void onTokenSaved(); }}>Continue</button>
      </main>
    );
  }
  return <SettingsInner ctx={ctx} />;
}

function SettingsInner({ ctx }: { ctx: AppCtx }) {
  const [name, setName] = useState(ctx.user.name);
  const [phone, setPhone] = useState(ctx.user.phone);
  const [tz, setTz] = useState(ctx.user.timezone);
  const [msg, setMsg] = useState("");
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [newC, setNewC] = useState({ name: "", phone: "" });
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [err, setErr] = useState("");

  const loadContacts = () => api<{ contacts: Contact[] }>("/contacts").then((r) => setContacts(r.contacts));
  useEffect(() => void loadContacts().catch((e) => setErr(e.message)), []);

  async function saveProfile() {
    setErr("");
    try {
      await api("/me", { method: "PUT", body: { name, phone: phone.replace(/[\s()-]/g, ""), timezone: tz } });
      await ctx.refreshMe();
      setMsg("Saved");
      setTimeout(() => setMsg(""), 2000);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function addContact() {
    setErr("");
    try {
      await api("/contacts", { body: { name: newC.name, phone: newC.phone.replace(/[\s()-]/g, "") } });
      setNewC({ name: "", phone: "" });
      await loadContacts();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function verify(id: string) {
    const r = await api<{ verified: boolean }>(`/contacts/${id}/verify`, { body: { code: codes[id] ?? "" } });
    if (!r.verified) setErr("That code didn't match.");
    await loadContacts();
  }

  return (
    <main className="page narrow">
      <header className="page-head"><h1>Settings</h1></header>
      {err && <div className="card error" role="alert">{err}</div>}

      <section className="card">
        <h2>You</h2>
        <Field label="Your name" hint="Used only in messages to your trusted contacts.">
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Your phone number" hint="Where your people text and call you. International format, e.g. +14155550123">
          <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+14155550123" />
        </Field>
        <Field label="Time zone">
          <select value={tz} onChange={(e) => setTz(e.target.value)}>
            {zones.map((z) => <option key={z}>{z}</option>)}
          </select>
        </Field>
        <div className="row">
          <button className="btn primary" onClick={saveProfile}>Save</button>
          {msg && <span className="ok-text" role="status">{msg}</span>}
        </div>
      </section>

      <section className="card">
        <h2>Trusted contacts</h2>
        <p className="muted small">
          Real people who may get a text if you miss every check-in in a plan where you chose them. They're never contacted otherwise.
          The text says what you were doing (e.g. “walking home from Jen's”) and when you were expected. No location is shared.
          Not a replacement for 911.
        </p>
        {contacts.map((c) => (
          <div key={c.id} className="row contact">
            <div className="grow">
              <strong>{c.name}</strong> <span className="muted small">{c.phone}</span>
              {c.verified ? <span className="pill pill-done">verified</span> : <span className="pill pill-scheduled">waiting for code</span>}
            </div>
            {!c.verified && (
              <>
                <input className="code" inputMode="numeric" placeholder="Code" aria-label={`Code for ${c.name}`}
                  value={codes[c.id] ?? ""} onChange={(e) => setCodes((x) => ({ ...x, [c.id]: e.target.value }))} />
                <button className="btn small" onClick={() => verify(c.id)}>Verify</button>
              </>
            )}
            <button className="btn ghost small" aria-label={`Remove ${c.name}`}
              onClick={() => api(`/contacts/${c.id}`, { method: "DELETE" }).then(loadContacts)}>✕</button>
          </div>
        ))}
        <div className="row wrap">
          <input placeholder="Name" value={newC.name} onChange={(e) => setNewC({ ...newC, name: e.target.value })} aria-label="Contact name" />
          <input type="tel" placeholder="+1…" value={newC.phone} onChange={(e) => setNewC({ ...newC, phone: e.target.value })} aria-label="Contact phone" />
          <button className="btn" onClick={addContact} disabled={!newC.name || !newC.phone}>Add</button>
        </div>
        <p className="muted small">We text them a code. They give it to you only if they agree.</p>
      </section>

      <section className="card">
        <h2>Privacy</h2>
        <p className="muted small">
          Recent texts and call snippets are kept for 24 hours so your people stay consistent, then deleted. Each contact's
          memory and history can be deleted from its Edit → Phone tab. Deleting a contact deletes everything about it.
        </p>
      </section>
    </main>
  );
}
