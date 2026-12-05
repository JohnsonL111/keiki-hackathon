import { z } from "zod";
import { all, id, now, run } from "./db.ts";
import { complete } from "./llm.ts";
import { describeTextingStyle, personaCharacterPrompt, type Persona } from "./personas.ts";
import { recentEvents, renderEvents } from "./events.ts";
import { scheduleGroup } from "./interventions.ts";
import { activeSessionForPersona, closeSession } from "./sessions.ts";

export const TriggerInputSchema = z.object({
  phrase: z.string().min(1).max(80),
  action: z.enum(["call", "exit_texts", "urgent_text", "close_session"]),
  delaySeconds: z.number().int().min(0).max(3600).default(30),
});
export type Trigger = z.infer<typeof TriggerInputSchema> & { id: string; personaId: string };

export function listTriggers(personaId: string): Trigger[] {
  return all<Record<string, unknown>>("SELECT * FROM triggers WHERE persona_id = ? ORDER BY created_at", personaId).map((r) => ({
    id: r.id as string,
    personaId: r.persona_id as string,
    phrase: r.phrase as string,
    action: r.action as Trigger["action"],
    delaySeconds: r.delay_seconds as number,
  }));
}

export function replaceTriggers(personaId: string, triggers: z.infer<typeof TriggerInputSchema>[]) {
  run("DELETE FROM triggers WHERE persona_id = ?", personaId);
  for (const t of triggers) {
    run(
      "INSERT INTO triggers (id, persona_id, phrase, action, delay_seconds, created_at) VALUES (?,?,?,?,?,?)",
      id(), personaId, t.phrase.trim(), t.action, t.delaySeconds, now(),
    );
  }
  return listTriggers(personaId);
}

const normalize = (s: string) =>
  s.toLowerCase().normalize("NFKC").replace(/[\s.!?,'"’]+/g, " ").trim();

/** A trigger matches if the message is the phrase, or contains it as whole words. */
export function matchTrigger(triggers: Trigger[], text: string): Trigger | undefined {
  const msg = ` ${normalize(text)} `;
  // Longest phrase first, so "are you home" wins over "home".
  return [...triggers]
    .sort((a, b) => b.phrase.length - a.phrase.length)
    .find((t) => {
      const p = normalize(t.phrase);
      if (!p) return false;
      // Emoji and other symbols match anywhere; words must match on word boundaries.
      return /^[\p{L}\p{N} ]+$/u.test(p) ? msg.includes(` ${p} `) : msg.includes(p);
    });
}

function fallbackExitTexts(p: Persona, urgent: boolean): string[] {
  const rel = p.relationship.toLowerCase();
  let texts: string[];
  if (rel.includes("roommate")) texts = ["yo are you near home?", "i forgot my keys again 💀", "any chance you can come back soon?"];
  else if (rel.includes("cowork") || rel.includes("boss") || rel.includes("work"))
    texts = ["Hey, sorry to bug you. Do you have 5 min for a quick call?", "Something came up with tomorrow's thing and I need your input."];
  else if (rel.includes("sibling") || rel.includes("sister") || rel.includes("brother"))
    texts = ["hey can you call me when you get a sec", "need your help with something, not a big deal but kinda soon"];
  else texts = ["hey are you free rn?", "need to talk to you about something, can you call me?"];
  if (urgent) texts = texts.slice(0, 1).concat(["kind of need you soon if you can"]);
  if (p.textingStyle.capitalization === "lowercase") texts = texts.map((t) => t.toLowerCase());
  if (p.textingStyle.emoji === "none") texts = texts.map((t) => t.replace(/\p{Extended_Pictographic}/gu, "").trim());
  return texts;
}

/**
 * Write 1-3 believable exit texts in the persona's voice. They must not reveal
 * the exit plan, because they show up as notifications others might see.
 */
export async function generateExitTexts(p: Persona, opts: { urgent: boolean; hint?: string }): Promise<string[]> {
  const prompt = [
    personaCharacterPrompt(p),
    "",
    "Texting style: " + describeTextingStyle(p.textingStyle),
    "",
    "Recent conversation:",
    renderEvents(recentEvents(p.id, 12), p.name),
  ].join("\n");
  const ask =
    `Write the ${p.textingStyle.doubleTexting ? "2" : "1 or 2"} texts you'd send right now that give the user a natural, ` +
    `${opts.urgent ? "time-sensitive but not alarming" : "low-key"} reason to leave where they are. ` +
    (opts.hint ? `Angle: ${opts.hint}. ` : "") +
    "No medical emergencies, accidents, or anything frightening. Never mention leaving, exits, plans, or that this was requested. " +
    "Output only the texts, one per line, nothing else.";
  try {
    const out = await complete(prompt, ask, { maxTokens: 300, timeoutMs: 8000 });
    const lines = out?.split("\n").map((l) => l.replace(/^[-*\d.)\s]+/, "").trim()).filter(Boolean) ?? [];
    // The line allows 3 sends before the user replies; the acknowledgment uses one.
    if (lines.length) return lines.slice(0, 2);
  } catch (err) {
    console.warn("[triggers] text generation failed, using template:", (err as Error).message);
  }
  return fallbackExitTexts(p, opts.urgent).slice(0, 2);
}

/** Run a matched trigger. Deterministic: the backend, not the model, decides what happens. */
export async function fireTrigger(p: Persona, t: Trigger): Promise<string> {
  const start = now() + t.delaySeconds * 1000;
  switch (t.action) {
    case "call": {
      const g = scheduleGroup({
        userId: p.userId, personaId: p.id, purpose: "exit",
        steps: [{
          kind: "call",
          runAt: start,
          body: "The user sent their discreet signal and needs a believable reason to step away. Keep it consistent with anything you've texted.",
        }],
      });
      return `Trigger "${t.phrase}" fired: a call to the user is scheduled in ${t.delaySeconds}s (group ${g.groupId}).`;
    }
    case "exit_texts":
    case "urgent_text": {
      const urgent = t.action === "urgent_text" || p.behavior.urgency === "high";
      const texts = await generateExitTexts(p, { urgent });
      const chosen = t.action === "urgent_text" ? texts.slice(0, 1) : texts;
      const g = scheduleGroup({
        userId: p.userId, personaId: p.id, purpose: "exit",
        steps: chosen.map((body, i) => ({ kind: "text" as const, body, runAt: start + i * 20_000 })),
      });
      return `Trigger "${t.phrase}" fired: ${chosen.length} exit text(s) scheduled starting in ${t.delaySeconds}s (group ${g.groupId}): ${chosen.map((c) => `"${c}"`).join(", ")}.`;
    }
    case "close_session": {
      const s = activeSessionForPersona(p.id);
      if (!s) return `Trigger "${t.phrase}" received but there was no active session to close.`;
      const res = closeSession(s.id, "completed", `closed by "${t.phrase}"`);
      return `Trigger "${t.phrase}" fired: the ${s.kind.replace("_", " ")} session is complete and ${res.canceledSteps} pending check-in(s) were canceled.`;
    }
  }
}
