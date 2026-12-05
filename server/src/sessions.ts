import { all, get, id, now, run, type Row } from "./db.ts";
import { cancelSessionInterventions, scheduleGroup, type NewStep } from "./interventions.ts";
import { recordEvent } from "./events.ts";

export type SessionKind = "walk_home" | "date" | "rideshare" | "meetup" | "travel" | "event" | "other";

export type Session = {
  id: string;
  userId: string;
  personaId: string;
  kind: SessionKind;
  description: string;
  status: "active" | "completed" | "canceled" | "expired";
  expectedEndAt: number | null;
  escalationContactId: string | null;
  createdAt: number;
  closedAt: number | null;
};

const toSession = (r: Row): Session => ({
  id: r.id as string,
  userId: r.user_id as string,
  personaId: r.persona_id as string,
  kind: r.kind as SessionKind,
  description: r.description as string,
  status: r.status as Session["status"],
  expectedEndAt: (r.expected_end_at as number | null) ?? null,
  escalationContactId: (r.escalation_contact_id as string | null) ?? null,
  createdAt: r.created_at as number,
  closedAt: (r.closed_at as number | null) ?? null,
});

export function getSession(sid: string) {
  const r = get("SELECT * FROM sessions WHERE id = ?", sid);
  return r ? toSession(r) : undefined;
}

export function activeSessionForPersona(personaId: string) {
  const r = get("SELECT * FROM sessions WHERE persona_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1", personaId);
  return r ? toSession(r) : undefined;
}

export function listSessions(userId: string) {
  return all("SELECT * FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 50", userId).map(toSession);
}

export type CheckInPlan = {
  /** Companion call, e.g. "call me when I start walking". */
  callAt?: number;
  callContext?: string;
  /** When to ask whether they arrived. Defaults to the expected end. */
  arrivalCheckAt?: number;
  arrivalText?: string;
  /** If the arrival text gets no reply, call this many minutes later (0 = don't). */
  followUpCallAfterMin?: number;
  /** Pre-authorized: alert this verified trusted contact if still no reply. */
  escalation?: { contactId: string; afterMin: number };
};

/**
 * Start a safety/companionship session (F05). Only one active session per persona:
 * starting a new one closes the old one and cancels its pending steps.
 */
export function createSession(opts: {
  userId: string;
  personaId: string;
  kind: SessionKind;
  description: string;
  expectedEndAt: number | null;
  plan: CheckInPlan;
}) {
  const prev = activeSessionForPersona(opts.personaId);
  if (prev) closeSession(prev.id, "canceled", "replaced by a new session");

  const sid = id();
  run(
    `INSERT INTO sessions (id, user_id, persona_id, kind, description, status, expected_end_at, escalation_contact_id, created_at)
     VALUES (?,?,?,?,?,'active',?,?,?)`,
    sid, opts.userId, opts.personaId, opts.kind, opts.description, opts.expectedEndAt,
    opts.plan.escalation?.contactId ?? null, now(),
  );

  const groups: string[] = [];
  const p = opts.plan;
  if (p.callAt !== undefined) {
    groups.push(
      scheduleGroup({
        userId: opts.userId, personaId: opts.personaId, sessionId: sid, purpose: "companionship",
        steps: [{ kind: "call", body: p.callContext ?? opts.description, runAt: p.callAt }],
      }).groupId,
    );
  }
  const checkAt = p.arrivalCheckAt ?? opts.expectedEndAt ?? undefined;
  if (checkAt !== undefined) {
    // Each follow-up only fires if the user has stayed silent since the session began.
    const steps: NewStep[] = [
      { kind: "checkin_text", body: p.arrivalText ?? "hey did you make it? text me when you're in", runAt: checkAt, condition: "no_user_activity" },
    ];
    if (p.followUpCallAfterMin && p.followUpCallAfterMin > 0) {
      steps.push({
        kind: "checkin_call",
        body: `Checking in because the user hasn't confirmed they arrived (${opts.description}). Be warm, not alarming.`,
        runAt: checkAt + p.followUpCallAfterMin * 60_000,
        condition: "no_user_activity",
      });
    }
    if (p.escalation) {
      steps.push({
        kind: "trusted_notify",
        body: opts.description,
        runAt: checkAt + p.escalation.afterMin * 60_000,
        condition: "no_user_activity",
      });
    }
    groups.push(scheduleGroup({ userId: opts.userId, personaId: opts.personaId, sessionId: sid, purpose: "checkin", steps }).groupId);
  }
  recordEvent(opts.personaId, "system", "out", `Started a ${opts.kind.replace("_", " ")} session: ${opts.description}`);
  return { session: getSession(sid)!, groupIds: groups };
}

export function closeSession(sid: string, status: "completed" | "canceled" | "expired", note?: string) {
  const s = getSession(sid);
  if (!s || s.status !== "active") return { session: s, canceledSteps: 0 };
  run("UPDATE sessions SET status = ?, closed_at = ? WHERE id = ? AND status = 'active'", status, now(), sid);
  const canceledSteps = cancelSessionInterventions(sid);
  recordEvent(s.personaId, "system", "out", `Session ${status}${note ? ` (${note})` : ""}.`);
  return { session: getSession(sid)!, canceledSteps };
}

/** Sessions whose expected end passed long ago close themselves. */
export function expireStaleSessions(graceMs = 6 * 60 * 60_000) {
  const rows = all<{ id: string }>(
    "SELECT id FROM sessions WHERE status='active' AND expected_end_at IS NOT NULL AND expected_end_at < ?",
    now() - graceMs,
  );
  for (const r of rows) closeSession(r.id, "expired");
  return rows.length;
}
