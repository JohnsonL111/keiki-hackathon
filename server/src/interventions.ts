import { createHash } from "node:crypto";
import { all, get, id, now, run, tx, type Row } from "./db.ts";

export type InterventionKind = "text" | "call" | "checkin_text" | "checkin_call" | "trusted_notify";
export type Purpose = "exit" | "checkin" | "companionship" | "other";
export type Condition = "none" | "no_user_activity";

export type Intervention = {
  id: string;
  userId: string;
  personaId: string;
  sessionId: string | null;
  groupId: string;
  kind: InterventionKind;
  purpose: Purpose;
  body: string;
  runAt: number;
  status: "scheduled" | "running" | "done" | "failed" | "canceled" | "skipped";
  condition: Condition;
  armedAt: number;
  attempts: number;
  lastError: string | null;
  executedAt: number | null;
};

export const rowToIntervention = (r: Row): Intervention => ({
  id: r.id as string,
  userId: r.user_id as string,
  personaId: r.persona_id as string,
  sessionId: (r.session_id as string | null) ?? null,
  groupId: r.group_id as string,
  kind: r.kind as InterventionKind,
  purpose: r.purpose as Purpose,
  body: r.body as string,
  runAt: r.run_at as number,
  status: r.status as Intervention["status"],
  condition: r.condition as Condition,
  armedAt: r.armed_at as number,
  attempts: r.attempts as number,
  lastError: (r.last_error as string | null) ?? null,
  executedAt: (r.executed_at as number | null) ?? null,
});

export type NewStep = {
  kind: InterventionKind;
  body: string;
  runAt: number;
  condition?: Condition;
};

/**
 * Insert a group of steps atomically. A dedupe key (persona, kind, body, run time
 * rounded to 30 s) makes a retried tool call return the existing group instead of
 * scheduling the same message twice.
 */
export function scheduleGroup(opts: {
  userId: string;
  personaId: string;
  sessionId?: string | null;
  purpose: Purpose;
  steps: NewStep[];
}): { groupId: string; interventions: Intervention[]; deduplicated: boolean } {
  if (!opts.steps.length) throw new Error("Nothing to schedule.");
  const t = now();
  return tx(() => {
    const groupId = id();
    const ids: string[] = [];
    let deduped = 0;
    for (const s of opts.steps) {
      const dedupeKey = createHash("sha256")
        .update([opts.personaId, s.kind, s.body.trim().toLowerCase(), Math.round(s.runAt / 30_000)].join("|"))
        .digest("hex");
      const existing = get<{ id: string }>(
        "SELECT id FROM interventions WHERE dedupe_key = ? AND status IN ('scheduled','running','done')",
        dedupeKey,
      );
      if (existing) {
        deduped++;
        ids.push(existing.id);
        continue;
      }
      // A canceled/failed row may still hold the key; free it.
      run("UPDATE interventions SET dedupe_key = NULL WHERE dedupe_key = ?", dedupeKey);
      const iid = id();
      run(
        `INSERT INTO interventions (id, user_id, persona_id, session_id, group_id, kind, purpose, body, run_at,
           status, condition, armed_at, dedupe_key, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?, 'scheduled', ?,?,?,?,?)`,
        iid, opts.userId, opts.personaId, opts.sessionId ?? null, groupId, s.kind, opts.purpose, s.body,
        Math.max(s.runAt, t), s.condition ?? "none", t, dedupeKey, t, t,
      );
      ids.push(iid);
    }
    const list = ids.map((i) => getIntervention(i)!);
    return { groupId: deduped === opts.steps.length ? list[0].groupId : groupId, interventions: list, deduplicated: deduped === opts.steps.length };
  });
}

export function getIntervention(iid: string): Intervention | undefined {
  const r = get("SELECT * FROM interventions WHERE id = ?", iid);
  return r ? rowToIntervention(r) : undefined;
}

export function pendingForPersona(personaId: string): Intervention[] {
  return all("SELECT * FROM interventions WHERE persona_id = ? AND status = 'scheduled' ORDER BY run_at", personaId).map(
    rowToIntervention,
  );
}

export function listForUser(userId: string, opts: { sinceMs?: number } = {}): Intervention[] {
  return all(
    `SELECT * FROM interventions WHERE user_id = ? AND (status = 'scheduled' OR run_at >= ?) ORDER BY run_at`,
    userId, opts.sinceMs ?? now() - 6 * 60 * 60_000,
  ).map(rowToIntervention);
}

/** Resolve a target (an intervention id or a group id) to scheduled rows owned by the persona. */
function resolveTarget(personaId: string, target: string): Intervention[] {
  return all(
    "SELECT * FROM interventions WHERE persona_id = ? AND status = 'scheduled' AND (id = ? OR group_id = ?) ORDER BY run_at",
    personaId, target, target,
  ).map(rowToIntervention);
}

/**
 * Move existing interventions instead of creating new ones (F07). Steps in a group
 * keep their spacing. Returns the updated rows.
 */
export function reschedule(personaId: string, target: string, change: { newStartAt?: number; shiftMs?: number }) {
  const rows = resolveTarget(personaId, target);
  if (!rows.length) throw new Error("No scheduled item matches that id; it may have already happened or been canceled.");
  const first = rows[0].runAt;
  const delta = change.newStartAt !== undefined ? change.newStartAt - first : (change.shiftMs ?? 0);
  const t = now();
  tx(() => {
    for (const r of rows) {
      // Only moves rows still scheduled, so a step already claimed by the scheduler is never re-run.
      run(
        "UPDATE interventions SET run_at = ?, updated_at = ? WHERE id = ? AND status = 'scheduled'",
        Math.max(r.runAt + delta, t), t, r.id,
      );
    }
  });
  return rows.map((r) => getIntervention(r.id)!);
}

export function updateBody(personaId: string, interventionId: string, body: string) {
  const res = run(
    "UPDATE interventions SET body = ?, updated_at = ? WHERE id = ? AND persona_id = ? AND status = 'scheduled'",
    body, now(), interventionId, personaId,
  );
  if (!res.changes) throw new Error("That item is no longer scheduled.");
  return getIntervention(interventionId)!;
}

/** Cancel by id/group, every pending item for a persona ("all"), or everything in a session. */
export function cancel(personaId: string, target: string | "all"): number {
  const t = now();
  const res =
    target === "all"
      ? run("UPDATE interventions SET status='canceled', updated_at=? WHERE persona_id=? AND status='scheduled'", t, personaId)
      : run(
          "UPDATE interventions SET status='canceled', updated_at=? WHERE persona_id=? AND status='scheduled' AND (id=? OR group_id=?)",
          t, personaId, target, target,
        );
  return Number(res.changes);
}

export function cancelForUser(userId: string, interventionId: string): number {
  return Number(
    run(
      "UPDATE interventions SET status='canceled', updated_at=? WHERE user_id=? AND status='scheduled' AND (id=? OR group_id=?)",
      now(), userId, interventionId, interventionId,
    ).changes,
  );
}

export function cancelSessionInterventions(sessionId: string): number {
  return Number(
    run("UPDATE interventions SET status='canceled', updated_at=? WHERE session_id=? AND status='scheduled'", now(), sessionId)
      .changes,
  );
}

// ------------- scheduler-side state transitions -------------

export function dueInterventions(limit = 20): Intervention[] {
  return all("SELECT * FROM interventions WHERE status='scheduled' AND run_at <= ? ORDER BY run_at LIMIT ?", now(), limit).map(
    rowToIntervention,
  );
}

/** Atomically claim a due row. Returns false if it was canceled or claimed meanwhile. */
export function claim(iid: string): boolean {
  const t = now();
  return (
    Number(
      run(
        "UPDATE interventions SET status='running', attempts=attempts+1, updated_at=? WHERE id=? AND status='scheduled' AND run_at <= ?",
        t, iid, t,
      ).changes,
    ) === 1
  );
}

export function finish(iid: string, status: "done" | "failed" | "skipped" | "canceled", error?: string) {
  run(
    "UPDATE interventions SET status=?, last_error=?, executed_at=?, updated_at=? WHERE id=?",
    status, error ?? null, now(), now(), iid,
  );
}

export function retryLater(iid: string, delayMs: number, error: string) {
  run(
    "UPDATE interventions SET status='scheduled', run_at=?, last_error=?, updated_at=? WHERE id=? AND status='running'",
    now() + delayMs, error, now(), iid,
  );
}

/**
 * After a crash a row can be left 'running' with no way to know if it was
 * delivered. Marking it failed (rather than re-running it) avoids a duplicate
 * text or call; the failure is shown on the timeline.
 */
export function recoverStuck(olderThanMs = 2 * 60_000): number {
  return Number(
    run(
      "UPDATE interventions SET status='failed', last_error='Interrupted by a server restart; delivery unknown.', updated_at=? WHERE status='running' AND updated_at <= ?",
      now(), now() - olderThanMs,
    ).changes,
  );
}
