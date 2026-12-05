import type { ReactNode } from "react";
import { styleText } from "../templates";
import type { PersonaInput } from "../types";

export function Avatar({ value, name, size = 56 }: { value: string; name: string; size?: number }) {
  const isImage = value.startsWith("data:image") || value.startsWith("http");
  return (
    <div className="avatar" style={{ width: size, height: size, fontSize: size * 0.5 }} aria-hidden>
      {isImage ? <img src={value} alt="" /> : value || name.slice(0, 1).toUpperCase() || "?"}
    </div>
  );
}

export function Segmented<T extends string>({
  value, options, onChange, label,
}: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? "on" : ""}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

export function Slider({ label, value, onChange, low, high }: { label: string; value: number; onChange: (n: number) => void; low: string; high: string }) {
  return (
    <div className="field">
      <span className="label">{label}</span>
      <input type="range" min={1} max={5} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} />
      <span className="range-ends"><span>{low}</span><span>{high}</span></span>
    </div>
  );
}

/** A phone-style thread so people can see how a persona texts before saving. */
export function PhonePreview({ persona, sample, extra }: {
  persona: PersonaInput;
  sample: { from: "me" | "them"; text: string }[];
  extra?: string[];
}) {
  const msgs = [...sample, ...(extra ?? []).map((text) => ({ from: "them" as const, text }))];
  return (
    <div className="phone" aria-label={`Preview of texts from ${persona.name || "your contact"}`}>
      <div className="phone-head">
        <Avatar value={persona.avatar} name={persona.name} size={36} />
        <div>
          <strong>{persona.name || "New contact"}</strong>
          <div className="muted small">{persona.relationship}</div>
        </div>
      </div>
      <div className="thread">
        {msgs.map((m, i) => (
          <div key={i} className={`bubble ${m.from}`}>
            {m.from === "them" ? styleText(m.text, persona.textingStyle) : m.text}
          </div>
        ))}
      </div>
    </div>
  );
}

export function StatusPill({ status }: { status: string }) {
  return <span className={`pill pill-${status}`}>{status}</span>;
}
