// Endpoints the eve agent calls: per-turn context, and one handler per tool.
// Every rule that matters for safety (allowed actions, verified contacts, which
// rows a persona may touch) is checked here, not left to the model.

import { z } from "zod";
import { get, now, run } from "./db.ts";
import { touchConversation } from "./conversations.ts";
import { recentEvents, recordEvent, renderEvents } from "./events.ts";
import { cancel, pendingForPersona, reschedule, scheduleGroup, updateBody } from "./interventions.ts";
import {
  deleteMemory, describeTextingStyle, getPersona, getPersonaByKeikiAgent, listPersonas, personaCharacterPrompt,
  setMemory, type Persona,
} from "./personas.ts";
import { activeSessionForPersona, closeSession, createSession } from "./sessions.ts";
import { fireTrigger, listTriggers, matchTrigger } from "./triggers.ts";
import { getContact, listContacts } from "./trusted.ts";
import { getOrCreateUser, getUser, type User } from "./users.ts";
import { formatLocal, humanDelta, localIso, zonedToUtc } from "./time.ts";
import { sendSystemSms } from "./delivery.ts";

export const CallerSchema = z.object({
  keikiAgentId: z.string().nullish(),
  conversationId: z.string().nullish(),
  /** Used by the dev TUI and tests when there is no Keiki identity. */
  personaId: z.string().nullish(),
});
export type Caller = z.infer<typeof CallerSchema>;

export class ToolError extends Error {}

export function resolvePersona(c: Caller): { persona: Persona; user: User } {
  let persona: Persona | undefined;
  if (c.keikiAgentId) persona = getPersonaByKeikiAgent(c.keikiAgentId);
  if (!persona && c.personaId) persona = getPersona(c.personaId);
  // Local dev without Keiki: fall back to the first persona.
  if (!persona && !c.keikiAgentId) persona = listPersonas(getOrCreateUser().id)[0];
  if (!persona) {
    throw new ToolError(
      c.keikiAgentId
        ? `No persona is linked to Keiki agent ${c.keikiAgentId}. Link it in the persona's Phone settings.`
        : "No personas exist yet. Create one in the web app.",
    );
  }
  return { persona, user: getUser(persona.userId)! };
}

// ---------------- per-turn context ----------------

export const TurnSchema = CallerSchema.extend({ turnId: z.string().nullish(), text: z.string().default("") });

/**
 * Called once per turn, before the model runs. Records the inbound message,
 * fires a matching discreet trigger, and returns the persona's live instructions.
 * Idempotent per turnId, so a retried call never fires a trigger twice.
 */
export async function handleTurn(input: z.infer<typeof TurnSchema>) {
  const { persona, user } = resolvePersona(input);
  let triggerNote = "";
  const firstTime =
    !input.turnId ||
    Number(run("INSERT INTO processed_turns (turn_id, created_at) VALUES (?, ?) ON CONFLICT DO NOTHING", input.turnId, now()).changes) === 1;

  if (firstTime) {
    if (input.conversationId) touchConversation(persona.id, user.id, input.conversationId);
    if (input.text.trim()) {
      recordEvent(persona.id, "text", "in", input.text, input.turnId ? `turn:${input.turnId}` : undefined);
      const trig = matchTrigger(listTriggers(persona.id), input.text);
      if (trig) triggerNote = await fireTrigger(persona, trig);
    }
    if (triggerNote) recordEvent(persona.id, "system", "out", triggerNote, input.turnId ? `trig:${input.turnId}` : undefined);
  } else {
    // A re-run of the same turn: show the note it produced the first time.
    const r = get<{ text: string }>("SELECT text FROM events WHERE dedupe_key = ?", `trig:${input.turnId}`);
    triggerNote = r?.text ?? "";
  }
  return { personaId: persona.id, instructions: buildInstructions(persona, user, triggerNote) };
}

export function buildInstructions(p: Persona, user: User, triggerNote = ""): string {
  const tz = user.timezone;
  const t = now();
  const session = activeSessionForPersona(p.id);
  const pending = pendingForPersona(p.id);
  const contacts = listContacts(user.id).filter((c) => c.verified);
  const allowed = p.behavior.allowedActions;

  const pendingText = pending.length
    ? pending
        .map((iv) => {
          const what = iv.kind.includes("call") ? "call" : iv.kind === "trusted_notify" ? "alert trusted contact" : `text "${iv.body}"`;
          return `- id=${iv.id} group=${iv.groupId} ${iv.kind} at ${localIso(iv.runAt, tz)} (in ${humanDelta(iv.runAt - t)}): ${what}${iv.condition === "no_user_activity" ? " [only if the user stays silent]" : ""}`;
        })
        .join("\n")
    : "(none)";

  return [
    "# Who you are",
    personaCharacterPrompt(p),
    "",
    "# How you text",
    describeTextingStyle(p.textingStyle),
    "",
    "# Right now",
    `Current time for the user: ${localIso(t, tz)} (${formatLocal(t, tz)}, ${tz}). Use this format, YYYY-MM-DDTHH:MM in the user's time, for at_local fields.`,
    session
      ? `Active session: ${session.kind.replace("_", " ")} - "${session.description}"${session.expectedEndAt ? `, expected to finish ${localIso(session.expectedEndAt, tz)}` : ""}. Session id ${session.id}.`
      : "No active session.",
    "Scheduled items (use these ids to reschedule, edit, or cancel; do not schedule duplicates):",
    pendingText,
    `Actions this persona is allowed to take: ${allowed.join(", ")}.`,
    contacts.length
      ? `Verified trusted contacts the user may choose for escalation: ${contacts.map((c) => `${c.name} (id ${c.id})`).join(", ")}.`
      : "The user has no verified trusted contacts, so you cannot alert anyone. If they want that, they can add one in the web app.",
    triggerNote ? `\n# Discreet trigger\n${triggerNote}\nIt's already handled. Reply with at most a tiny natural acknowledgment (or a single emoji), never mention a trigger or plan, and don't schedule anything extra.` : "",
    "",
    "# Recent texts, calls, and notes (includes texts and calls you sent on a schedule, which may not appear in this chat)",
    renderEvents(recentEvents(p.id, 25), p.name),
  ].join("\n");
}

// ---------------- tools ----------------

const When = z.object({
  delay_seconds: z.number().int().min(0).max(7 * 24 * 3600).optional(),
  at_local: z.string().optional(),
});

function resolveWhen(w: z.infer<typeof When>, user: User, fallbackDelaySec = 0): number {
  if (w.at_local) {
    const at = zonedToUtc(w.at_local, user.timezone);
    if (at < now() - 60_000) throw new ToolError(`${w.at_local} is in the past for the user (${localIso(now(), user.timezone)} now).`);
    return at;
  }
  return now() + (w.delay_seconds ?? fallbackDelaySec) * 1000;
}

function requireAllowed(p: Persona, action: Persona["behavior"]["allowedActions"][number]) {
  if (!p.behavior.allowedActions.includes(action)) {
    throw new ToolError(`${p.name} isn't allowed to ${action === "checkin" ? "run check-ins" : action === "session" ? "start sessions" : action} (the user turned it off).`);
  }
}

function describeScheduled(user: User, list: { id: string; groupId: string; kind: string; runAt: number; body: string }[]) {
  return list.map((iv) => ({ id: iv.id, group: iv.groupId, kind: iv.kind, at_local: localIso(iv.runAt, user.timezone), in: humanDelta(iv.runAt - now()), body: iv.body }));
}

export const toolSchemas = {
  schedule_texts: When.extend({
    texts: z.array(z.string().min(1).max(600)).min(1).max(3),
    spacing_seconds: z.number().int().min(5).max(600).default(20),
    purpose: z.enum(["exit", "checkin", "companionship", "other"]).default("exit"),
  }),
  schedule_call: When.extend({
    reason: z.string().min(1).max(600),
    purpose: z.enum(["exit", "checkin", "companionship", "other"]).default("exit"),
  }),
  reschedule: z.object({
    target: z.string().min(1),
    delay_seconds: z.number().int().min(0).optional(),
    at_local: z.string().optional(),
    shift_minutes: z.number().optional(),
  }),
  edit_scheduled_text: z.object({ id: z.string().min(1), text: z.string().min(1).max(600) }),
  cancel: z.object({ target: z.string().min(1) }),
  start_session: z.object({
    kind: z.enum(["walk_home", "date", "rideshare", "meetup", "travel", "event", "other"]),
    description: z.string().min(1).max(300),
    expected_end_in_minutes: z.number().int().min(1).max(24 * 60).optional(),
    expected_end_local: z.string().optional(),
    call_in_seconds: z.number().int().min(0).max(24 * 3600).optional(),
    call_reason: z.string().max(600).optional(),
    arrival_text: z.string().max(600).optional(),
    follow_up_call_after_min: z.number().int().min(0).max(120).default(10),
    escalate_to_contact_id: z.string().optional(),
    escalate_after_min: z.number().int().min(5).max(240).default(20),
  }),
  confirm_arrival: z.object({}),
  close_session: z.object({ status: z.enum(["completed", "canceled"]).default("completed") }),
  remember: z.object({ key: z.string().min(1).max(60), value: z.string().min(1).max(500) }),
  forget: z.object({ key: z.string().min(1).max(60) }),
  alert_trusted_contact: z.object({ contact_id: z.string().min(1), message: z.string().min(1).max(500) }),
} as const;

export type ToolName = keyof typeof toolSchemas;

export async function runTool(name: ToolName, caller: Caller, rawInput: unknown) {
  const { persona: p, user } = resolvePersona(caller);
  const schema = toolSchemas[name];
  if (!schema) throw new ToolError(`Unknown tool ${name}`);
  const parsed = schema.safeParse(rawInput ?? {});
  if (!parsed.success) throw new ToolError(`Invalid input: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  const input = parsed.data as never;

  switch (name) {
    case "schedule_texts": {
      requireAllowed(p, "text");
      const i = input as z.infer<typeof toolSchemas.schedule_texts>;
      const start = resolveWhen(i, user);
      const g = scheduleGroup({
        userId: user.id, personaId: p.id, purpose: i.purpose,
        steps: i.texts.map((body, n) => ({ kind: "text" as const, body, runAt: start + n * i.spacing_seconds * 1000 })),
      });
      return { scheduled: describeScheduled(user, g.interventions), group: g.groupId, already_existed: g.deduplicated };
    }
    case "schedule_call": {
      requireAllowed(p, "call");
      const i = input as z.infer<typeof toolSchemas.schedule_call>;
      const g = scheduleGroup({
        userId: user.id, personaId: p.id, purpose: i.purpose,
        steps: [{ kind: "call", body: i.reason, runAt: resolveWhen(i, user) }],
      });
      return { scheduled: describeScheduled(user, g.interventions), group: g.groupId, already_existed: g.deduplicated };
    }
    case "reschedule": {
      const i = input as z.infer<typeof toolSchemas.reschedule>;
      const change =
        i.shift_minutes !== undefined
          ? { shiftMs: i.shift_minutes * 60_000 }
          : { newStartAt: resolveWhen({ delay_seconds: i.delay_seconds, at_local: i.at_local }, user) };
      return { updated: describeScheduled(user, reschedule(p.id, i.target, change)) };
    }
    case "edit_scheduled_text": {
      const i = input as z.infer<typeof toolSchemas.edit_scheduled_text>;
      return { updated: describeScheduled(user, [updateBody(p.id, i.id, i.text)]) };
    }
    case "cancel": {
      const i = input as z.infer<typeof toolSchemas.cancel>;
      const n = cancel(p.id, i.target === "all" ? "all" : i.target);
      if (i.target === "all") {
        const s = activeSessionForPersona(p.id);
        if (s) closeSession(s.id, "canceled", "user canceled everything");
      }
      return { canceled: n };
    }
    case "start_session": {
      requireAllowed(p, "session");
      const i = input as z.infer<typeof toolSchemas.start_session>;
      let expectedEnd: number | null = null;
      if (i.expected_end_local) expectedEnd = zonedToUtc(i.expected_end_local, user.timezone);
      else if (i.expected_end_in_minutes) expectedEnd = now() + i.expected_end_in_minutes * 60_000;
      if (i.call_in_seconds !== undefined) requireAllowed(p, "call");
      if (expectedEnd) requireAllowed(p, "checkin");
      let escalation: { contactId: string; afterMin: number } | undefined;
      if (i.escalate_to_contact_id) {
        const c = getContact(user.id, i.escalate_to_contact_id);
        if (!c?.verified) throw new ToolError("That trusted contact isn't verified, so they can't be alerted. Start the session without escalation or verify them in the web app.");
        escalation = { contactId: c.id, afterMin: i.escalate_after_min };
      }
      const { session } = createSession({
        userId: user.id, personaId: p.id, kind: i.kind, description: i.description, expectedEndAt: expectedEnd,
        plan: {
          callAt: i.call_in_seconds !== undefined ? now() + i.call_in_seconds * 1000 : undefined,
          callContext: i.call_reason ?? `Keeping the user company: ${i.description}`,
          arrivalText: i.arrival_text,
          followUpCallAfterMin: p.behavior.allowedActions.includes("call") ? i.follow_up_call_after_min : 0,
          escalation,
        },
      });
      return {
        session_id: session.id,
        expected_end_local: expectedEnd ? localIso(expectedEnd, user.timezone) : null,
        scheduled: describeScheduled(user, pendingForPersona(p.id).filter((iv) => iv.sessionId === session.id)),
        escalation: escalation ? `Will alert ${getContact(user.id, escalation.contactId)!.name} only if every check-in goes unanswered.` : "none",
      };
    }
    case "confirm_arrival":
    case "close_session": {
      const s = activeSessionForPersona(p.id);
      if (!s) return { closed: false, note: "No active session." };
      const status = name === "confirm_arrival" ? "completed" : (input as z.infer<typeof toolSchemas.close_session>).status;
      const res = closeSession(s.id, status, name === "confirm_arrival" ? "user confirmed arrival" : undefined);
      return { closed: true, status, canceled_pending: res.canceledSteps };
    }
    case "remember": {
      const i = input as z.infer<typeof toolSchemas.remember>;
      setMemory(p.id, i.key, i.value);
      return { saved: true };
    }
    case "forget": {
      deleteMemory(p.id, (input as z.infer<typeof toolSchemas.forget>).key);
      return { deleted: true };
    }
    case "alert_trusted_contact": {
      const i = input as z.infer<typeof toolSchemas.alert_trusted_contact>;
      const c = getContact(user.id, i.contact_id);
      if (!c?.verified) throw new ToolError("That contact isn't a verified trusted contact.");
      await sendSystemSms(c.phone, `Message from ${user.name || "your contact"} via their safety check-in app: ${i.message}\n(Automated service, not emergency services. If they're in danger, call 911.)`);
      recordEvent(p.id, "system", "out", `Alerted ${c.name} at the user's request.`);
      return { sent_to: c.name };
    }
  }
}

/** Record the persona's own chat replies so phone calls know what was said. */
export function recordReply(caller: Caller, text: string, dedupeKey?: string) {
  const { persona } = resolvePersona(caller);
  recordEvent(persona.id, "text", "out", text, dedupeKey);
}
