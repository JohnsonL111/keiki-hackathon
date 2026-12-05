import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { config, anthropicEnabled, keikiEnabled, twilioEnabled } from "./config.ts";
import { all, get, run } from "./db.ts";
import { CallerSchema, ToolError, TurnSchema, handleTurn, recordReply, runTool, toolSchemas, type ToolName } from "./agent-api.ts";
import { cancelForUser, getIntervention, listForUser, reschedule } from "./interventions.ts";
import {
  PersonaInputSchema, createPersona, deleteMemory, getPersona, listMemories, listPersonas, updatePersona,
} from "./personas.ts";
import { closeSession, listSessions } from "./sessions.ts";
import { TriggerInputSchema, generateExitTexts, listTriggers, replaceTriggers } from "./triggers.ts";
import { addContact, deleteContact, listContacts, verifyContact } from "./trusted.ts";
import { getOrCreateUser, updateUser } from "./users.ts";
import { personaVCard } from "./vcard.ts";
import { relayTwiml, verifyCallSig, verifyTwilioSignature } from "./delivery.ts";
import { callGreeting } from "./voice.ts";

const safeEq = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  const json = await c.req.json().catch(() => ({}));
  return schema.parse(json);
}

export function createApp() {
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof z.ZodError) return c.json({ error: "invalid_input", issues: err.issues }, 400);
    if (err instanceof ToolError) return c.json({ error: err.message }, 422);
    console.error(err);
    return c.json({ error: (err as Error).message ?? "internal error" }, 500);
  });

  app.get("/health", (c) =>
    c.json({ ok: true, integrations: { keiki: keikiEnabled(), twilio: twilioEnabled(), anthropic: anthropicEnabled() } }),
  );

  // ================= dashboard API =================
  const api = new Hono();
  api.use("*", cors({ origin: config.webOrigin, allowHeaders: ["authorization", "content-type"] }));
  api.use("*", async (c, next) => {
    if (c.req.method === "OPTIONS" || !config.adminToken) return next();
    const auth = c.req.header("authorization") ?? "";
    if (!safeEq(auth, `Bearer ${config.adminToken}`)) return c.json({ error: "unauthorized" }, 401);
    return next();
  });

  const user = () => getOrCreateUser();
  const ownPersona = (pid: string) => {
    const p = getPersona(pid);
    if (!p || p.userId !== user().id) throw new ToolError("Persona not found");
    return p;
  };

  api.get("/me", (c) =>
    c.json({ user: user(), integrations: { keiki: keikiEnabled(), twilio: twilioEnabled(), anthropic: anthropicEnabled() } }),
  );
  api.put("/me", async (c) => {
    const patch = await body(
      c,
      z.object({
        name: z.string().max(60).optional(),
        phone: z.string().regex(/^\+[1-9]\d{6,14}$/, "Use international format, e.g. +14155550123").or(z.literal("")).optional(),
        timezone: z.string().refine((tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }, "Unknown time zone").optional(),
        onboarded: z.boolean().optional(),
      }),
    );
    return c.json({ user: updateUser(user().id, patch) });
  });

  api.get("/personas", (c) => {
    const u = user();
    const sessions = listSessions(u.id).filter((s) => s.status === "active");
    return c.json({
      personas: listPersonas(u.id).map((p) => ({ ...p, activeSession: sessions.find((s) => s.personaId === p.id) ?? null })),
    });
  });
  api.post("/personas", async (c) => {
    const input = await body(c, PersonaInputSchema);
    return c.json({ persona: createPersona(user().id, input) }, 201);
  });
  api.get("/personas/:id", (c) => {
    const p = ownPersona(c.req.param("id"));
    return c.json({ persona: p, triggers: listTriggers(p.id), memories: listMemories(p.id) });
  });
  api.put("/personas/:id", async (c) => {
    ownPersona(c.req.param("id"));
    const input = await body(c, PersonaInputSchema);
    return c.json({ persona: updatePersona(c.req.param("id"), input) });
  });
  api.delete("/personas/:id", (c) => {
    ownPersona(c.req.param("id"));
    run("DELETE FROM personas WHERE id = ?", c.req.param("id")); // cascades to its history, memory, triggers
    return c.json({ deleted: true });
  });
  api.put("/personas/:id/triggers", async (c) => {
    const p = ownPersona(c.req.param("id"));
    const triggers = await body(c, z.array(TriggerInputSchema).max(20));
    return c.json({ triggers: replaceTriggers(p.id, triggers) });
  });
  api.delete("/personas/:id/memories/:key", (c) => {
    const p = ownPersona(c.req.param("id"));
    deleteMemory(p.id, c.req.param("key"));
    return c.json({ deleted: true });
  });
  api.delete("/personas/:id/history", (c) => {
    const p = ownPersona(c.req.param("id"));
    run("DELETE FROM events WHERE persona_id = ?", p.id);
    run("DELETE FROM calls WHERE persona_id = ?", p.id);
    run("DELETE FROM delivery_logs WHERE persona_id = ?", p.id);
    return c.json({ deleted: true });
  });
  api.get("/personas/:id/contact.vcf", (c) => {
    const p = ownPersona(c.req.param("id"));
    return new Response(personaVCard(p), {
      headers: {
        "content-type": "text/vcard; charset=utf-8",
        "content-disposition": `attachment; filename="${p.name.replace(/[^\w-]+/g, "_") || "contact"}.vcf"`,
      },
    });
  });
  /** Live preview: sample exit texts in this (unsaved) persona's voice. */
  api.post("/preview/exit-texts", async (c) => {
    const input = await body(c, PersonaInputSchema);
    const temp = { ...input, id: "preview", userId: user().id, createdAt: 0, updatedAt: 0 };
    return c.json({ texts: await generateExitTexts(temp, { urgent: input.behavior.urgency === "high" }) });
  });

  api.get("/timeline", (c) => {
    const u = user();
    const personas = Object.fromEntries(listPersonas(u.id).map((p) => [p.id, { name: p.name, avatar: p.avatar }]));
    return c.json({ interventions: listForUser(u.id), sessions: listSessions(u.id), personas });
  });
  api.post("/interventions/:id/cancel", (c) => c.json({ canceled: cancelForUser(user().id, c.req.param("id")) }));
  api.post("/interventions/:id/postpone", async (c) => {
    const { minutes } = await body(c, z.object({ minutes: z.number().min(1).max(24 * 60) }));
    const iv = getIntervention(c.req.param("id"));
    if (!iv || iv.userId !== user().id) throw new ToolError("Not found");
    return c.json({ updated: reschedule(iv.personaId, iv.groupId, { shiftMs: minutes * 60_000 }) });
  });
  api.post("/sessions/:id/close", async (c) => {
    const { status } = await body(c, z.object({ status: z.enum(["completed", "canceled"]).default("completed") }));
    const s = listSessions(user().id).find((x) => x.id === c.req.param("id"));
    if (!s) throw new ToolError("Not found");
    return c.json(closeSession(s.id, status, "closed from the dashboard"));
  });
  api.get("/deliveries", (c) =>
    c.json({ deliveries: all("SELECT * FROM delivery_logs ORDER BY created_at DESC LIMIT 50") }),
  );

  api.get("/contacts", (c) => c.json({ contacts: listContacts(user().id) }));
  api.post("/contacts", async (c) => {
    const i = await body(c, z.object({ name: z.string().min(1).max(60), phone: z.string().regex(/^\+[1-9]\d{6,14}$/) }));
    const u = user();
    return c.json({ contact: await addContact(u.id, u.name, i.name, i.phone) }, 201);
  });
  api.post("/contacts/:id/verify", async (c) => {
    const { code } = await body(c, z.object({ code: z.string().min(4).max(10) }));
    return c.json({ verified: verifyContact(user().id, c.req.param("id"), code) });
  });
  api.delete("/contacts/:id", (c) => {
    deleteContact(user().id, c.req.param("id"));
    return c.json({ deleted: true });
  });

  app.route("/api", api);

  // ================= eve agent → backend =================
  const internal = new Hono();
  internal.use("*", async (c, next) => {
    if (!safeEq(c.req.header("x-internal-token") ?? "", config.internalToken)) return c.json({ error: "unauthorized" }, 401);
    return next();
  });
  internal.post("/turn", async (c) => c.json(await handleTurn(await body(c, TurnSchema))));
  internal.post("/reply", async (c) => {
    const i = await body(c, CallerSchema.extend({ text: z.string().min(1), dedupeKey: z.string().optional() }));
    recordReply(i, i.text, i.dedupeKey);
    return c.json({ ok: true });
  });
  internal.post("/tools/:name", async (c) => {
    const name = c.req.param("name") as ToolName;
    if (!(name in toolSchemas)) return c.json({ error: `unknown tool ${name}` }, 404);
    const { caller, input } = await body(c, z.object({ caller: CallerSchema, input: z.unknown() }));
    try {
      return c.json({ ok: true, result: await runTool(name, caller, input) });
    } catch (err) {
      // Tool errors go back to the model as data it can explain to the user.
      if (err instanceof ToolError || err instanceof Error) return c.json({ ok: false, error: err.message });
      throw err;
    }
  });
  app.route("/internal", internal);

  // ================= Twilio callbacks =================
  /** Twilio fetches this when the user picks up: connect the call to the persona's voice bridge. */
  app.post("/twilio/voice", async (c) => {
    const form = Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)]));
    const url = `${config.publicUrl}${new URL(c.req.url).pathname}${new URL(c.req.url).search}`;
    if (!verifyTwilioSignature(url, form, c.req.header("x-twilio-signature") ?? "")) return c.text("bad signature", 403);
    const callId = c.req.query("callId") ?? "";
    if (!verifyCallSig(callId, c.req.query("sig") ?? "")) return c.text("bad call", 403);
    const call = get<{ persona_id: string; intervention_id: string | null }>("SELECT persona_id, intervention_id FROM calls WHERE id = ?", callId);
    const persona = call ? getPersona(call.persona_id) : undefined;
    if (!call || !persona) return c.text("unknown call", 404);
    const iv = call.intervention_id ? getIntervention(call.intervention_id) : undefined;
    const greeting = callGreeting(persona, iv ?? { kind: "call", purpose: "other" });
    return c.body(relayTwiml(callId, greeting, persona.voiceStyle.voice), 200, { "content-type": "text/xml" });
  });

  app.post("/twilio/status", async (c) => {
    const form = Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)]));
    const url = `${config.publicUrl}${new URL(c.req.url).pathname}${new URL(c.req.url).search}`;
    if (!verifyTwilioSignature(url, form, c.req.header("x-twilio-signature") ?? "")) return c.text("bad signature", 403);
    const callId = c.req.query("callId");
    if (callId) {
      const status = form.CallStatus ?? "completed";
      run("UPDATE calls SET status = ?, ended_at = COALESCE(ended_at, ?) WHERE id = ?", status, Date.now(), callId);
      // An unanswered call is recorded, never treated as proof of danger.
      const call = get<{ intervention_id: string | null }>("SELECT intervention_id FROM calls WHERE id = ?", callId);
      if (call?.intervention_id && ["no-answer", "busy", "failed"].includes(status)) {
        run("UPDATE interventions SET last_error = ? WHERE id = ?", `Call ${status}`, call.intervention_id);
      }
    }
    return c.text("ok");
  });

  return app;
}
