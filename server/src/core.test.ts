import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

// Force mock mode for every integration.
delete process.env.KEIKI_API_KEY;
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.ANTHROPIC_API_KEY;

const { openDb, get, run } = await import("./db.ts");
const { getOrCreateUser, updateUser } = await import("./users.ts");
const { createPersona, PersonaInputSchema } = await import("./personas.ts");
const iv = await import("./interventions.ts");
const { tick } = await import("./scheduler.ts");
const { createSession, closeSession, activeSessionForPersona } = await import("./sessions.ts");
const { matchTrigger, replaceTriggers, listTriggers } = await import("./triggers.ts");
const { handleTurn, runTool } = await import("./agent-api.ts");
const { zonedToUtc } = await import("./time.ts");
const { touchConversation } = await import("./conversations.ts");

let userId: string;
let personaId: string;

beforeEach(() => {
  openDb(":memory:");
  const u = getOrCreateUser();
  updateUser(u.id, { phone: "+14155550100", timezone: "America/Los_Angeles" });
  userId = u.id;
  personaId = createPersona(userId, PersonaInputSchema.parse({ name: "Finn", relationship: "roommate" })).id;
});

const status = (id: string) => iv.getIntervention(id)!.status;
const makeDue = (id: string) => run("UPDATE interventions SET run_at = ? WHERE id = ?", Date.now() - 1, id);

test("scheduled texts are delivered once by the scheduler", async () => {
  const g = iv.scheduleGroup({ userId, personaId, purpose: "exit", steps: [{ kind: "text", body: "yo", runAt: Date.now() - 1 }] });
  await tick();
  await tick();
  assert.equal(status(g.interventions[0].id), "done");
  const logs = get<{ n: number }>("SELECT COUNT(*) AS n FROM delivery_logs WHERE intervention_id = ?", g.interventions[0].id)!;
  assert.equal(logs.n, 1);
});

test("an identical retried schedule call does not create a duplicate", () => {
  const at = Date.now() + 60_000;
  const a = iv.scheduleGroup({ userId, personaId, purpose: "exit", steps: [{ kind: "text", body: "Forgot my keys", runAt: at }] });
  const b = iv.scheduleGroup({ userId, personaId, purpose: "exit", steps: [{ kind: "text", body: "forgot my keys ", runAt: at + 2000 }] });
  assert.equal(b.deduplicated, true);
  assert.equal(b.interventions[0].id, a.interventions[0].id);
  assert.equal(iv.pendingForPersona(personaId).length, 1);
});

test("canceled items never execute, even if already due", async () => {
  const g = iv.scheduleGroup({ userId, personaId, purpose: "exit", steps: [{ kind: "text", body: "x", runAt: Date.now() + 1000 }] });
  makeDue(g.interventions[0].id);
  assert.equal(iv.cancel(personaId, g.groupId), 1);
  await tick();
  assert.equal(status(g.interventions[0].id), "canceled");
  assert.equal(iv.claim(g.interventions[0].id), false);
});

test("reschedule moves a whole sequence and keeps spacing", () => {
  const t = Date.now() + 60_000;
  const g = iv.scheduleGroup({
    userId, personaId, purpose: "exit",
    steps: [{ kind: "text", body: "a", runAt: t }, { kind: "text", body: "b", runAt: t + 30_000 }],
  });
  const moved = iv.reschedule(personaId, g.groupId, { shiftMs: 60 * 60_000 });
  assert.equal(moved[0].runAt, t + 60 * 60_000);
  assert.equal(moved[1].runAt - moved[0].runAt, 30_000);
  assert.equal(iv.pendingForPersona(personaId).length, 2);
});

test("a persona cannot touch another persona's interventions", () => {
  const other = createPersona(userId, PersonaInputSchema.parse({ name: "Rebecca", relationship: "best friend" })).id;
  const g = iv.scheduleGroup({ userId, personaId: other, purpose: "exit", steps: [{ kind: "text", body: "hi", runAt: Date.now() + 60_000 }] });
  assert.equal(iv.cancel(personaId, g.groupId), 0);
  assert.throws(() => iv.reschedule(personaId, g.groupId, { shiftMs: 1000 }));
});

test("rows left running by a crash are failed, not re-sent", () => {
  const g = iv.scheduleGroup({ userId, personaId, purpose: "exit", steps: [{ kind: "text", body: "x", runAt: Date.now() - 1 }] });
  assert.equal(iv.claim(g.interventions[0].id), true);
  assert.equal(iv.recoverStuck(0), 1);
  assert.equal(status(g.interventions[0].id), "failed");
});

test("stale exit texts are skipped rather than sent late", async () => {
  const g = iv.scheduleGroup({ userId, personaId, purpose: "exit", steps: [{ kind: "text", body: "late", runAt: Date.now() + 1000 }] });
  run("UPDATE interventions SET run_at = ? WHERE id = ?", Date.now() - 30 * 60_000, g.interventions[0].id);
  await tick();
  assert.equal(status(g.interventions[0].id), "skipped");
});

test("conditional check-in is skipped when the user replied after it was armed", async () => {
  const { session } = createSession({
    userId, personaId, kind: "walk_home", description: "walking home", expectedEndAt: Date.now() + 60_000,
    plan: { followUpCallAfterMin: 10 },
  });
  const steps = iv.pendingForPersona(personaId).filter((x) => x.sessionId === session.id);
  assert.deepEqual(steps.map((s) => s.kind), ["checkin_text", "checkin_call"]);
  await new Promise((r) => setTimeout(r, 5));
  touchConversation(personaId, userId, "conv-1"); // user texted
  makeDue(steps[0].id);
  await tick();
  assert.equal(status(steps[0].id), "skipped");
});

test("closing a session cancels its pending check-ins (demo 2)", () => {
  const { session } = createSession({
    userId, personaId, kind: "walk_home", description: "walking home", expectedEndAt: Date.now() + 20 * 60_000,
    plan: { callAt: Date.now() + 5000, followUpCallAfterMin: 10 },
  });
  assert.equal(iv.pendingForPersona(personaId).length, 3);
  const res = closeSession(session.id, "completed");
  assert.equal(res.canceledSteps, 3);
  assert.equal(iv.pendingForPersona(personaId).length, 0);
  assert.equal(activeSessionForPersona(personaId), undefined);
});

test("escalation requires a verified trusted contact", async () => {
  run("INSERT INTO trusted_contacts (id, user_id, name, phone, verified, created_at) VALUES ('c1', ?, 'Sam', '+14155550199', 0, 0)", userId);
  const res = await runTool("start_session", { personaId }, {
    kind: "meetup", description: "buying a bike", expected_end_in_minutes: 30, escalate_to_contact_id: "c1",
  }).catch((e: Error) => e);
  assert.ok(res instanceof Error && /isn't verified/.test(res.message));
});

test("triggers match emoji anywhere and phrases on word boundaries", () => {
  replaceTriggers(personaId, [
    { phrase: "🍋", action: "call", delaySeconds: 30 },
    { phrase: "are you home", action: "exit_texts", delaySeconds: 0 },
    { phrase: "home", action: "close_session", delaySeconds: 0 },
  ]);
  const t = listTriggers(personaId);
  assert.equal(matchTrigger(t, "lol 🍋")?.action, "call");
  assert.equal(matchTrigger(t, "Are you home?")?.action, "exit_texts");
  assert.equal(matchTrigger(t, "made it home!")?.action, "close_session");
  assert.equal(matchTrigger(t, "homework is hard"), undefined);
});

test("a trigger fires once per turn even if the turn is replayed", async () => {
  replaceTriggers(personaId, [{ phrase: "🍋", action: "call", delaySeconds: 30 }]);
  const a = await handleTurn({ personaId, turnId: "t1", conversationId: "conv", text: "🍋" });
  const b = await handleTurn({ personaId, turnId: "t1", conversationId: "conv", text: "🍋" });
  assert.match(a.instructions, /Discreet trigger/);
  assert.match(b.instructions, /Discreet trigger/);
  assert.equal(iv.pendingForPersona(personaId).filter((x) => x.kind === "call").length, 1);
});

test("schedule_texts via tool honors allowed actions", async () => {
  run(`UPDATE personas SET behavior = '{"allowedActions":["call"]}' WHERE id = ?`, personaId);
  const res = await runTool("schedule_texts", { personaId }, { texts: ["hi"], delay_seconds: 10 }).catch((e: Error) => e);
  assert.ok(res instanceof Error && /isn't allowed/.test(res.message));
});

test("zonedToUtc handles time zones and DST", () => {
  assert.equal(new Date(zonedToUtc("2026-07-01T22:30", "America/Los_Angeles")).toISOString(), "2026-07-02T05:30:00.000Z");
  assert.equal(new Date(zonedToUtc("2026-12-05T22:30", "America/Los_Angeles")).toISOString(), "2026-12-06T06:30:00.000Z");
  assert.equal(new Date(zonedToUtc("2026-12-05T22:30", "Europe/London")).toISOString(), "2026-12-05T22:30:00.000Z");
});
