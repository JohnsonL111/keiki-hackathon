import { useState } from "react";
import { go, type AppCtx } from "../App";
import { Avatar } from "../components/bits";
import { templates } from "../templates";

export default function Onboarding({ ctx }: { ctx: AppCtx }) {
  const [intro, setIntro] = useState(!ctx.user.onboarded);

  if (intro) {
    return (
      <main className="page narrow hero">
        <div className="hero-art" aria-hidden>🫶</div>
        <h1>Your backup plan should be a contact, not another app.</h1>
        <p className="lead">
          Create AI contacts who text and call your real phone: a roommate who “forgot his keys” when you need an out,
          a best friend who checks you got home.
        </p>
        <ul className="bullets">
          <li>💬 They live in your Messages and Phone apps</li>
          <li>🍋 Secret signals get you out fast</li>
          <li>🏠 Check-ins until you're home safe</li>
        </ul>
        <button className="btn primary wide" onClick={() => setIntro(false)}>Create my first contact</button>
        <p className="muted small center">
          Your contacts are AI. They're not emergency services and can't guarantee your safety. In an emergency, call 911.
        </p>
      </main>
    );
  }

  return (
    <main className="page narrow">
      <header className="page-head">
        {ctx.user.onboarded && <a href="#/" className="back" aria-label="Back">←</a>}
        <div>
          <h1>Who do you need?</h1>
          <p className="muted">Start from one of these, then make them yours.</p>
        </div>
      </header>
      <div className="stack">
        {templates.map((t) => (
          <button key={t.key} className="card template" onClick={() => go(`/new/${t.key}`)}>
            <Avatar value={t.persona.avatar} name={t.persona.name} />
            <div className="grow left">
              <strong>{t.persona.name}</strong> <span className="muted">· {t.label}</span>
              <div className="muted small">{t.blurb}</div>
            </div>
            <span aria-hidden>→</span>
          </button>
        ))}
        <button className="card template" onClick={() => go("/new")}>
          <Avatar value="✏️" name="" />
          <div className="grow left">
            <strong>Start from scratch</strong>
            <div className="muted small">A sibling, a coworker, anyone.</div>
          </div>
          <span aria-hidden>→</span>
        </button>
      </div>
    </main>
  );
}
