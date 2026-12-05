import { useEffect, useMemo, useState } from "react";
import { api, downloadVCard } from "../api";
import { go, type AppCtx } from "../App";
import { Avatar, Field, PhonePreview, Segmented, Slider } from "../components/bits";
import { blankPersona, relationshipOptions, templates, traitOptions, voiceOptions } from "../templates";
import type { Action, Persona, PersonaInput, Trigger } from "../types";

const tabs = ["Who", "Personality", "Texting", "Voice", "Behavior", "Triggers", "Phone"] as const;
type Tab = (typeof tabs)[number];

const actionLabels: Record<Trigger["action"], string> = {
  call: "Call me",
  exit_texts: "Send exit texts",
  urgent_text: "Send one urgent-looking text",
  close_session: "End my check-in (I'm safe)",
};

const allowedLabels: Record<Action, string> = {
  text: "Text me", call: "Call me", checkin: "Check on me", session: "Track plans (walk home, dates…)",
};

export default function PersonaEditor({ ctx, personaId, templateKey }: { ctx: AppCtx; personaId?: string; templateKey?: string }) {
  const template = templates.find((t) => t.key === templateKey);
  const [p, setP] = useState<PersonaInput>(() => (template ? structuredClone(template.persona) : blankPersona()));
  const [triggers, setTriggers] = useState<Trigger[]>(() => (template ? structuredClone(template.triggers) : []));
  const [memories, setMemories] = useState<{ key: string; value: string }[]>([]);
  const [tab, setTab] = useState<Tab>("Who");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [savedId, setSavedId] = useState<string | null>(personaId ?? null);
  const [justCreated, setJustCreated] = useState(false);
  const [exitPreview, setExitPreview] = useState<string[]>([]);
  const [previewing, setPreviewing] = useState(false);

  useEffect(() => {
    if (!personaId) return;
    api<{ persona: Persona; triggers: Trigger[]; memories: { key: string; value: string }[] }>(`/personas/${personaId}`)
      .then((r) => {
        const { id: _id, activeSession: _s, ...rest } = r.persona as Persona & { userId?: string; createdAt?: number; updatedAt?: number };
        delete (rest as Record<string, unknown>).userId;
        delete (rest as Record<string, unknown>).createdAt;
        delete (rest as Record<string, unknown>).updatedAt;
        setP(rest);
        setTriggers(r.triggers.map(({ phrase, action, delaySeconds }) => ({ phrase, action, delaySeconds })));
        setMemories(r.memories);
      })
      .catch((e) => setMsg({ kind: "error", text: e.message }));
  }, [personaId]);

  const sample = useMemo(() => {
    const t = templates.find((t) => p.relationship.includes(t.persona.relationship.split(" ").pop()!)) ?? templates[0];
    return t.sample;
  }, [p.relationship]);

  const set = <K extends keyof PersonaInput>(k: K, v: PersonaInput[K]) => setP((x) => ({ ...x, [k]: v }));
  const setIn = <K extends "personality" | "textingStyle" | "voiceStyle" | "behavior">(k: K, patch: Partial<PersonaInput[K]>) =>
    setP((x) => ({ ...x, [k]: { ...x[k], ...patch } }));

  async function save() {
    if (!p.name.trim()) {
      setTab("Who");
      setMsg({ kind: "error", text: "Give them a name first." });
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      const body = { ...p, keikiAgentId: p.keikiAgentId?.trim() || null };
      const res = savedId
        ? await api<{ persona: Persona }>(`/personas/${savedId}`, { method: "PUT", body })
        : await api<{ persona: Persona }>("/personas", { body });
      await api(`/personas/${res.persona.id}/triggers`, { method: "PUT", body: triggers.filter((t) => t.phrase.trim()) });
      if (!savedId) {
        setSavedId(res.persona.id);
        setJustCreated(true);
        history.replaceState(null, "", `#/persona/${res.persona.id}`);
        if (!ctx.user.onboarded) await api("/me", { method: "PUT", body: { onboarded: true } }).then(ctx.refreshMe);
      } else setMsg({ kind: "ok", text: "Saved" });
    } catch (e) {
      setMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function tryExit() {
    setPreviewing(true);
    try {
      const r = await api<{ texts: string[] }>("/preview/exit-texts", { body: { ...p, name: p.name || "Preview" } });
      setExitPreview(r.texts);
    } catch (e) {
      setMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setPreviewing(false);
    }
  }

  async function remove() {
    if (!savedId || !confirm(`Delete ${p.name}? Their history and memory are deleted too.`)) return;
    await api(`/personas/${savedId}`, { method: "DELETE" });
    go("/");
  }

  async function clearHistory() {
    if (!savedId || !confirm(`Delete ${p.name}'s recent conversation history?`)) return;
    await api(`/personas/${savedId}/history`, { method: "DELETE" });
    setMsg({ kind: "ok", text: "History deleted" });
  }

  async function forgetMemory(key: string) {
    await api(`/personas/${savedId}/memories/${encodeURIComponent(key)}`, { method: "DELETE" });
    setMemories((m) => m.filter((x) => x.key !== key));
  }

  if (justCreated && savedId) {
    return <NextSteps persona={{ ...p, id: savedId }} onDone={() => go("/")} />;
  }

  return (
    <main className="page editor">
      <header className="page-head">
        <a href="#/" className="back" aria-label="Back">←</a>
        <h1>{personaId ? `Edit ${p.name || "contact"}` : "New contact"}</h1>
      </header>

      <div className="editor-layout">
        <section className="editor-form">
          <div className="tabs" role="tablist">
            {tabs.map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
          </div>

          <div className="card" role="tabpanel">
            {tab === "Who" && (
              <>
                <div className="row">
                  <Avatar value={p.avatar} name={p.name} size={64} />
                  <div className="grow">
                    <Field label="Name">
                      <input value={p.name} maxLength={40} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Finn" />
                    </Field>
                  </div>
                </div>
                <Field label="Avatar" hint="An emoji, or upload a photo for the contact card.">
                  <div className="row">
                    <input className="emoji-input" value={p.avatar.startsWith("data:") ? "" : p.avatar} maxLength={4}
                      onChange={(e) => set("avatar", e.target.value)} placeholder="🙂" aria-label="Avatar emoji" />
                    <input type="file" accept="image/png,image/jpeg" aria-label="Upload photo" onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      if (f.size > 140_000) { setMsg({ kind: "error", text: "Pick an image under 140 KB." }); return; }
                      const r = new FileReader();
                      r.onload = () => set("avatar", String(r.result));
                      r.readAsDataURL(f);
                    }} />
                  </div>
                </Field>
                <Field label="Relationship to you">
                  <input list="relationships" value={p.relationship} onChange={(e) => set("relationship", e.target.value)} />
                  <datalist id="relationships">{relationshipOptions.map((r) => <option key={r} value={r} />)}</datalist>
                </Field>
                <Field label="What they're for" hint="e.g. getting me out of awkward plans">
                  <input value={p.purpose} maxLength={300} onChange={(e) => set("purpose", e.target.value)} />
                </Field>
                <Field label="About them">
                  <textarea value={p.description} rows={3} maxLength={1000} onChange={(e) => set("description", e.target.value)}
                    placeholder="A sentence or two of backstory keeps them consistent." />
                </Field>
              </>
            )}

            {tab === "Personality" && (
              <>
                <div className="field">
                  <span className="label">Personality</span>
                  <div className="chips">
                    {traitOptions.map((t) => {
                      const on = p.personality.traits.includes(t);
                      return (
                        <button key={t} type="button" className={`chip ${on ? "on" : ""}`} aria-pressed={on}
                          onClick={() => setIn("personality", { traits: on ? p.personality.traits.filter((x) => x !== t) : [...p.personality.traits, t] })}>
                          {t}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <Slider label="Emotional attentiveness" value={p.personality.attentiveness} low="light" high="very attentive"
                  onChange={(n) => setIn("personality", { attentiveness: n })} />
                <Slider label="Familiarity" value={p.personality.familiarity} low="polite" high="very close"
                  onChange={(n) => setIn("personality", { familiarity: n })} />
                <Slider label="Directness" value={p.personality.directness} low="gentle" high="blunt"
                  onChange={(n) => setIn("personality", { directness: n })} />
                <Field label="Anything else about how they act">
                  <textarea rows={3} maxLength={2000} value={p.personality.customInstructions}
                    onChange={(e) => setIn("personality", { customInstructions: e.target.value })}
                    placeholder="Always asks about my cat. Calls me 'bestie'." />
                </Field>
              </>
            )}

            {tab === "Texting" && (
              <>
                <Field label="Capitalization">
                  <Segmented label="Capitalization" value={p.textingStyle.capitalization}
                    options={[{ value: "lowercase", label: "all lowercase" }, { value: "normal", label: "Normal" }]}
                    onChange={(v) => setIn("textingStyle", { capitalization: v })} />
                </Field>
                <Field label="Emoji">
                  <Segmented label="Emoji" value={p.textingStyle.emoji}
                    options={[{ value: "none", label: "None" }, { value: "some", label: "Some" }, { value: "lots", label: "Lots 😭" }]}
                    onChange={(v) => setIn("textingStyle", { emoji: v })} />
                </Field>
                <Field label="Slang">
                  <Segmented label="Slang" value={p.textingStyle.slang}
                    options={[{ value: "none", label: "None" }, { value: "some", label: "Some" }, { value: "lots", label: "Lots" }]}
                    onChange={(v) => setIn("textingStyle", { slang: v })} />
                </Field>
                <Field label="Message length">
                  <Segmented label="Message length" value={p.textingStyle.length}
                    options={[{ value: "short", label: "Short" }, { value: "medium", label: "A sentence or two" }]}
                    onChange={(v) => setIn("textingStyle", { length: v })} />
                </Field>
                <Field label="Punctuation">
                  <Segmented label="Punctuation" value={p.textingStyle.punctuation}
                    options={[{ value: "minimal", label: "minimal" }, { value: "normal", label: "Normal." }]}
                    onChange={(v) => setIn("textingStyle", { punctuation: v })} />
                </Field>
                <label className="toggle">
                  <input type="checkbox" checked={p.textingStyle.doubleTexting}
                    onChange={(e) => setIn("textingStyle", { doubleTexting: e.target.checked })} />
                  Sends several short texts in a row
                </label>
                <Field label="Things they say" hint="Comma-separated, e.g. say less, ofc, lowkey">
                  <input value={p.textingStyle.expressions.join(", ")}
                    onChange={(e) => setIn("textingStyle", { expressions: e.target.value.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 12) })} />
                </Field>
              </>
            )}

            {tab === "Voice" && (
              <>
                <Field label="Voice">
                  <select value={p.voiceStyle.voice} onChange={(e) => setIn("voiceStyle", { voice: e.target.value })}>
                    {voiceOptions.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                  </select>
                </Field>
                <Field label="Pace">
                  <Segmented label="Pace" value={p.voiceStyle.pace}
                    options={[{ value: "slow", label: "Slow" }, { value: "normal", label: "Normal" }, { value: "fast", label: "Fast" }]}
                    onChange={(v) => setIn("voiceStyle", { pace: v })} />
                </Field>
                <Field label="Energy">
                  <Segmented label="Energy" value={p.voiceStyle.energy}
                    options={[{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }]}
                    onChange={(v) => setIn("voiceStyle", { energy: v })} />
                </Field>
                <Field label="Delivery">
                  <Segmented label="Delivery" value={p.voiceStyle.delivery}
                    options={[{ value: "calm", label: "Calm" }, { value: "urgent", label: "A bit urgent" }]}
                    onChange={(v) => setIn("voiceStyle", { delivery: v })} />
                </Field>
                <p className="muted small">On calls they remember what they texted you, so the story stays straight.</p>
              </>
            )}

            {tab === "Behavior" && (
              <>
                <div className="field">
                  <span className="label">They're allowed to</span>
                  {(Object.keys(allowedLabels) as Action[]).map((a) => (
                    <label key={a} className="toggle">
                      <input type="checkbox" checked={p.behavior.allowedActions.includes(a)} onChange={(e) =>
                        setIn("behavior", {
                          allowedActions: e.target.checked ? [...p.behavior.allowedActions, a] : p.behavior.allowedActions.filter((x) => x !== a),
                        })} />
                      {allowedLabels[a]}
                    </label>
                  ))}
                </div>
                <Field label="When you ask for an out, they usually">
                  <Segmented label="Default" value={p.behavior.defaultIntervention}
                    options={[{ value: "text", label: "Text once" }, { value: "texts", label: "Text a few times" }, { value: "call", label: "Call" }]}
                    onChange={(v) => setIn("behavior", { defaultIntervention: v })} />
                </Field>
                <Field label="Urgency">
                  <Segmented label="Urgency" value={p.behavior.urgency}
                    options={[{ value: "low", label: "Chill" }, { value: "medium", label: "Medium" }, { value: "high", label: "Kinda urgent" }]}
                    onChange={(v) => setIn("behavior", { urgency: v })} />
                </Field>
                <Field label="Go-to excuses" hint="One per line">
                  <textarea rows={3} value={p.behavior.excuseCategories.join("\n")}
                    onChange={(e) => setIn("behavior", { excuseCategories: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 10) })} />
                </Field>
                <Field label="Check in every (minutes)" hint="When you're out and want them to keep checking">
                  <input type="number" min={5} max={240} value={p.behavior.checkInMinutes}
                    onChange={(e) => setIn("behavior", { checkInMinutes: Math.max(5, Math.min(240, Number(e.target.value) || 20)) })} />
                </Field>
                <Field label="Never bring up">
                  <textarea rows={2} maxLength={1000} value={p.behavior.avoid} onChange={(e) => setIn("behavior", { avoid: e.target.value })}
                    placeholder="e.g. family emergencies, my ex" />
                </Field>
                <p className="muted small">They'll never fake medical emergencies or anything scary.</p>
              </>
            )}

            {tab === "Triggers" && (
              <>
                <p className="muted small">Secret signals. Text one of these and they act right away, no explanation needed.</p>
                {triggers.map((t, i) => (
                  <div key={i} className="trigger-row">
                    <input aria-label="Trigger phrase" value={t.phrase} maxLength={80} placeholder="🍋 or a phrase"
                      onChange={(e) => setTriggers((ts) => ts.map((x, j) => (j === i ? { ...x, phrase: e.target.value } : x)))} />
                    <select aria-label="Action" value={t.action}
                      onChange={(e) => setTriggers((ts) => ts.map((x, j) => (j === i ? { ...x, action: e.target.value as Trigger["action"] } : x)))}>
                      {Object.entries(actionLabels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                    {t.action !== "close_session" && (
                      <label className="inline small">in
                        <input type="number" min={0} max={3600} value={t.delaySeconds} aria-label="Delay in seconds"
                          onChange={(e) => setTriggers((ts) => ts.map((x, j) => (j === i ? { ...x, delaySeconds: Number(e.target.value) || 0 } : x)))} />s
                      </label>
                    )}
                    <button className="btn ghost small" aria-label="Remove trigger" onClick={() => setTriggers((ts) => ts.filter((_, j) => j !== i))}>✕</button>
                  </div>
                ))}
                <button className="btn ghost" onClick={() => setTriggers((ts) => [...ts, { phrase: "", action: "call", delaySeconds: 30 }])}>
                  ＋ Add a signal
                </button>
              </>
            )}

            {tab === "Phone" && (
              <>
                <p className="muted small">
                  Connect this contact to its Keiki messaging agent (one agent per contact) and the numbers it texts and calls from.
                  Matching numbers in the contact card make texts and calls show up under their name.
                </p>
                <Field label="Keiki agent ID">
                  <input value={p.keikiAgentId ?? ""} onChange={(e) => set("keikiAgentId", e.target.value)} placeholder="agent_…" />
                </Field>
                <Field label="Texting number" hint="The iMessage/SMS line you text them on">
                  <input type="tel" value={p.smsNumber} onChange={(e) => set("smsNumber", e.target.value)} placeholder="+14155550123" />
                </Field>
                <Field label="Calling number" hint="Caller ID their calls come from (your Twilio number)">
                  <input type="tel" value={p.callNumber} onChange={(e) => set("callNumber", e.target.value)} placeholder="+14155550124" />
                </Field>
                {savedId && (
                  <>
                    <hr />
                    <span className="label">What {p.name || "they"} remember</span>
                    {memories.length === 0 && <p className="muted small">Nothing yet. Tell them a preference by text and they'll remember it.</p>}
                    {memories.map((m) => (
                      <div key={m.key} className="row memory">
                        <div className="grow"><strong>{m.key}</strong>: {m.value}</div>
                        <button className="btn ghost small" onClick={() => forgetMemory(m.key)}>Forget</button>
                      </div>
                    ))}
                    <hr />
                    <div className="row wrap">
                      <button className="btn ghost" onClick={clearHistory}>Delete recent history</button>
                      <button className="btn danger" onClick={remove}>Delete {p.name}</button>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </section>

        <aside className="editor-preview">
          <PhonePreview persona={p} sample={sample} extra={exitPreview} />
          <button className="btn ghost wide" onClick={tryExit} disabled={previewing}>
            {previewing ? "Writing…" : "✨ Preview an exit text"}
          </button>
          <p className="muted small center">They're AI. You'll always know that, even when it feels natural.</p>
        </aside>
      </div>

      <div className="savebar">
        {msg && <span className={msg.kind === "error" ? "error-text" : "ok-text"} role="status">{msg.text}</span>}
        <button className="btn primary" onClick={save} disabled={saving}>{saving ? "Saving…" : savedId ? "Save" : `Create ${p.name || "contact"}`}</button>
      </div>
    </main>
  );
}

function NextSteps({ persona, onDone }: { persona: PersonaInput & { id: string }; onDone: () => void }) {
  const [err, setErr] = useState("");
  return (
    <main className="page narrow">
      <div className="center stack">
        <Avatar value={persona.avatar} name={persona.name} size={88} />
        <h1>{persona.name} is ready</h1>
        <p className="muted">Two quick steps and they're in your phone.</p>
      </div>
      <ol className="steps">
        <li className="card">
          <strong>Save {persona.name} to your contacts</strong>
          <p className="muted small">So texts and calls show their name and photo.</p>
          <button className="btn primary" onClick={() => downloadVCard(persona.id, persona.name).catch((e) => setErr(e.message))}>
            Download contact card
          </button>
        </li>
        <li className="card">
          <strong>Send {persona.name} your first text</strong>
          <p className="muted small">
            They can only text you after you've said hi once. Try “hey it's me”.
          </p>
          {persona.smsNumber ? (
            <a className="btn primary" href={`sms:${persona.smsNumber}&body=${encodeURIComponent("hey it's me")}`}>Open Messages</a>
          ) : (
            <p className="small">Add their texting number in Edit → Phone first.</p>
          )}
        </li>
      </ol>
      {err && <div className="card error">{err}</div>}
      <button className="btn ghost wide" onClick={onDone}>Done</button>
    </main>
  );
}
