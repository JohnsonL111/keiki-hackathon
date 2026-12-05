import { config } from "./config.ts";
import { id, now, run } from "./db.ts";
import { DeliveryError, placeCall, sendKeikiText, sendSystemSms } from "./delivery.ts";
import { recordEvent, purgeExpiredEvents } from "./events.ts";
import { keikiConversationFor, lastUserActivity } from "./conversations.ts";
import {
  claim, dueInterventions, finish, recoverStuck, retryLater, type Intervention,
} from "./interventions.ts";
import { getPersona } from "./personas.ts";
import { expireStaleSessions, getSession } from "./sessions.ts";
import { escalationText, getContact } from "./trusted.ts";
import { getUser } from "./users.ts";
import { formatLocal } from "./time.ts";
import { callGreeting } from "./voice.ts";

/** Execute one claimed intervention. Throws DeliveryError for retry decisions. */
export async function execute(iv: Intervention): Promise<"done" | "skipped" | "canceled"> {
  const persona = getPersona(iv.personaId);
  const user = getUser(iv.userId);
  if (!persona || !user) return "canceled";

  if (iv.sessionId) {
    const s = getSession(iv.sessionId);
    if (!s || s.status !== "active") return "canceled";
  }

  // Conditional check-ins (F06): any reply since the plan was armed means the user is fine.
  if (iv.condition === "no_user_activity") {
    const last = lastUserActivity(iv.personaId);
    if (last !== null && last > iv.armedAt) return "skipped";
  }

  // A social exit delivered long after it was needed would be confusing, not helpful.
  if (iv.purpose === "exit" && now() - iv.runAt > config.scheduler.staleExitAfterMs) return "skipped";

  switch (iv.kind) {
    case "text":
    case "checkin_text": {
      await sendKeikiText({
        keikiAgentId: persona.keikiAgentId, conversationId: keikiConversationFor(persona.id),
        text: iv.body, idempotencyKey: `iv:${iv.id}`, interventionId: iv.id, personaId: persona.id,
      });
      recordEvent(persona.id, "text", "out", iv.body, `iv:${iv.id}`);
      return "done";
    }
    case "call":
    case "checkin_call": {
      const callId = id();
      run(
        "INSERT INTO calls (id, intervention_id, persona_id, context, status, created_at) VALUES (?,?,?,?,?,?)",
        callId, iv.id, persona.id, iv.body, "dialing", now(),
      );
      const res = await placeCall({
        to: user.phone,
        from: persona.callNumber,
        callId,
        greeting: callGreeting(persona, iv),
        voice: persona.voiceStyle.voice,
        interventionId: iv.id,
        personaId: persona.id,
      });
      run("UPDATE calls SET twilio_sid = ?, status = ? WHERE id = ?", res.sid, res.mock ? "mock" : "ringing", callId);
      recordEvent(persona.id, "system", "out", `${persona.name} called the user. Reason: ${iv.body}`, `iv:${iv.id}`);
      return "done";
    }
    case "trusted_notify": {
      // Enforced here, not by the model: verified contact, chosen by the user for this active session.
      const session = iv.sessionId ? getSession(iv.sessionId) : undefined;
      if (!session || session.status !== "active" || !session.escalationContactId) return "canceled";
      const contact = getContact(user.id, session.escalationContactId);
      if (!contact?.verified) throw new DeliveryError("Trusted contact is not verified; alert not sent.", false);
      const expected = session.expectedEndAt ? formatLocal(session.expectedEndAt, user.timezone) : "their planned time";
      await sendSystemSms(contact.phone, escalationText(user.name, session.description, expected), iv.id);
      recordEvent(persona.id, "system", "out", `Alerted trusted contact ${contact.name} after missed check-ins.`, `iv:${iv.id}`);
      // Tell the user too, so it's never a surprise.
      await sendKeikiText({
        keikiAgentId: persona.keikiAgentId, conversationId: keikiConversationFor(persona.id), personaId: persona.id,
        idempotencyKey: `iv:${iv.id}:tell-user`,
        text: `I didn't hear back so I let ${contact.name} know like we planned. Text me when you can.`,
      }).catch(() => undefined);
      return "done";
    }
  }
}

let running = false;

export async function tick() {
  if (running) return; // never overlap ticks
  running = true;
  try {
    for (const iv of dueInterventions()) {
      if (!claim(iv.id)) continue; // canceled or rescheduled after we read it
      const fresh = { ...iv, attempts: iv.attempts + 1 };
      try {
        const outcome = await execute(fresh);
        finish(iv.id, outcome, outcome === "skipped" ? "Condition not met or too late; not sent." : undefined);
      } catch (err) {
        const e = err instanceof DeliveryError ? err : new DeliveryError(String((err as Error)?.message ?? err), true);
        console.error(`[scheduler] ${iv.kind} ${iv.id} failed:`, e.message);
        if (e.retryable && fresh.attempts < config.scheduler.maxAttempts) retryLater(iv.id, config.scheduler.retryDelayMs, e.message);
        else finish(iv.id, "failed", e.message);
      }
    }
  } finally {
    running = false;
  }
}

let timer: NodeJS.Timeout | undefined;
let housekeeping: NodeJS.Timeout | undefined;

export function startScheduler() {
  const stuck = recoverStuck(0);
  if (stuck) console.warn(`[scheduler] marked ${stuck} interrupted item(s) as failed`);
  timer = setInterval(() => void tick(), config.scheduler.tickMs);
  housekeeping = setInterval(() => {
    purgeExpiredEvents();
    expireStaleSessions();
  }, 60_000);
}

export function stopScheduler() {
  clearInterval(timer);
  clearInterval(housekeeping);
}
