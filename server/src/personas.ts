import { z } from "zod";
import { all, get, id, now, run, type Row } from "./db.ts";

export const PersonalitySchema = z.object({
  traits: z.array(z.enum(["caring", "humorous", "calm", "professional", "energetic", "forgetful", "direct"])).default([]),
  attentiveness: z.number().min(1).max(5).default(3),
  familiarity: z.number().min(1).max(5).default(4),
  directness: z.number().min(1).max(5).default(3),
  customInstructions: z.string().max(2000).default(""),
});

export const TextingStyleSchema = z.object({
  capitalization: z.enum(["lowercase", "normal"]).default("normal"),
  emoji: z.enum(["none", "some", "lots"]).default("some"),
  slang: z.enum(["none", "some", "lots"]).default("some"),
  length: z.enum(["short", "medium"]).default("short"),
  punctuation: z.enum(["minimal", "normal"]).default("normal"),
  doubleTexting: z.boolean().default(false),
  expressions: z.array(z.string().max(40)).max(12).default([]),
});

export const VoiceStyleSchema = z.object({
  voice: z.string().default("en-US-Journey-F"),
  pace: z.enum(["slow", "normal", "fast"]).default("normal"),
  energy: z.enum(["low", "medium", "high"]).default("medium"),
  delivery: z.enum(["calm", "urgent"]).default("calm"),
});

export const BehaviorSchema = z.object({
  defaultIntervention: z.enum(["text", "texts", "call"]).default("texts"),
  urgency: z.enum(["low", "medium", "high"]).default("medium"),
  excuseCategories: z.array(z.string().max(60)).max(10).default([]),
  checkInMinutes: z.number().min(5).max(240).default(20),
  allowedActions: z
    .array(z.enum(["text", "call", "checkin", "session"]))
    .default(["text", "call", "checkin", "session"]),
  avoid: z.string().max(1000).default(""),
});

export const PersonaInputSchema = z.object({
  name: z.string().min(1).max(40),
  avatar: z.string().max(200_000).default(""), // emoji or data URL
  relationship: z.string().min(1).max(40),
  description: z.string().max(1000).default(""),
  purpose: z.string().max(300).default(""),
  personality: PersonalitySchema.default(PersonalitySchema.parse({})),
  textingStyle: TextingStyleSchema.default(TextingStyleSchema.parse({})),
  voiceStyle: VoiceStyleSchema.default(VoiceStyleSchema.parse({})),
  behavior: BehaviorSchema.default(BehaviorSchema.parse({})),
  keikiAgentId: z.string().max(200).nullable().default(null),
  smsNumber: z.string().max(30).default(""),
  callNumber: z.string().max(30).default(""),
});

export type PersonaInput = z.infer<typeof PersonaInputSchema>;
export type Persona = PersonaInput & { id: string; userId: string; createdAt: number; updatedAt: number };

export function rowToPersona(r: Row): Persona {
  return {
    id: r.id as string,
    userId: r.user_id as string,
    name: r.name as string,
    avatar: r.avatar as string,
    relationship: r.relationship as string,
    description: r.description as string,
    purpose: r.purpose as string,
    personality: PersonalitySchema.parse(JSON.parse(r.personality as string)),
    textingStyle: TextingStyleSchema.parse(JSON.parse(r.texting_style as string)),
    voiceStyle: VoiceStyleSchema.parse(JSON.parse(r.voice_style as string)),
    behavior: BehaviorSchema.parse(JSON.parse(r.behavior as string)),
    keikiAgentId: (r.keiki_agent_id as string | null) ?? null,
    smsNumber: r.sms_number as string,
    callNumber: r.call_number as string,
    createdAt: r.created_at as number,
    updatedAt: r.updated_at as number,
  };
}

export function listPersonas(userId: string): Persona[] {
  return all("SELECT * FROM personas WHERE user_id = ? ORDER BY created_at", userId).map(rowToPersona);
}

export function getPersona(personaId: string): Persona | undefined {
  const r = get("SELECT * FROM personas WHERE id = ?", personaId);
  return r ? rowToPersona(r) : undefined;
}

export function getPersonaByKeikiAgent(agentId: string): Persona | undefined {
  const r = get("SELECT * FROM personas WHERE keiki_agent_id = ?", agentId);
  return r ? rowToPersona(r) : undefined;
}

export function createPersona(userId: string, input: PersonaInput): Persona {
  const pid = id();
  const t = now();
  run(
    `INSERT INTO personas (id, user_id, name, avatar, relationship, description, purpose, personality,
       texting_style, voice_style, behavior, keiki_agent_id, sms_number, call_number, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    pid, userId, input.name, input.avatar, input.relationship, input.description, input.purpose,
    JSON.stringify(input.personality), JSON.stringify(input.textingStyle), JSON.stringify(input.voiceStyle),
    JSON.stringify(input.behavior), input.keikiAgentId || null, input.smsNumber, input.callNumber, t, t,
  );
  return getPersona(pid)!;
}

export function updatePersona(personaId: string, input: PersonaInput): Persona {
  run(
    `UPDATE personas SET name=?, avatar=?, relationship=?, description=?, purpose=?, personality=?,
       texting_style=?, voice_style=?, behavior=?, keiki_agent_id=?, sms_number=?, call_number=?, updated_at=?
     WHERE id=?`,
    input.name, input.avatar, input.relationship, input.description, input.purpose,
    JSON.stringify(input.personality), JSON.stringify(input.textingStyle), JSON.stringify(input.voiceStyle),
    JSON.stringify(input.behavior), input.keikiAgentId || null, input.smsNumber, input.callNumber, now(), personaId,
  );
  return getPersona(personaId)!;
}

// ---------- memories (durable, user-approved) ----------

export function listMemories(personaId: string) {
  return all<{ key: string; value: string; updated_at: number }>(
    "SELECT key, value, updated_at FROM memories WHERE persona_id = ? ORDER BY key", personaId,
  );
}

export function setMemory(personaId: string, key: string, value: string) {
  run(
    `INSERT INTO memories (id, persona_id, key, value, updated_at) VALUES (?,?,?,?,?)
     ON CONFLICT (persona_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    id(), personaId, key, value, now(),
  );
}

export function deleteMemory(personaId: string, key: string) {
  run("DELETE FROM memories WHERE persona_id = ? AND key = ?", personaId, key);
}

// ---------- prompt building, shared by text (eve) and voice (call bridge) ----------

const level = (n: number, words: [string, string, string]) => (n <= 2 ? words[0] : n >= 4 ? words[2] : words[1]);

export function describeTextingStyle(s: Persona["textingStyle"]): string {
  const lines = [
    s.capitalization === "lowercase" ? "Write in all lowercase." : "Use normal capitalization.",
    s.emoji === "none" ? "Never use emoji." : s.emoji === "lots" ? "Use emoji often." : "Use an occasional emoji.",
    s.slang === "none" ? "Avoid slang." : s.slang === "lots" ? "Use plenty of casual slang." : "Some casual slang is fine.",
    s.length === "short" ? "Keep each text very short, like a real text (usually under 15 words)." : "Texts can be a sentence or two.",
    s.punctuation === "minimal" ? "Use minimal punctuation; skip periods at the end of texts." : "Use normal punctuation.",
    s.doubleTexting
      ? "You often send 2-3 short texts in a row instead of one long one. Separate them with a blank line."
      : "Usually send a single text.",
  ];
  if (s.expressions.length) lines.push(`Expressions you naturally use: ${s.expressions.map((e) => `"${e}"`).join(", ")}.`);
  return lines.join(" ");
}

export function describeVoiceStyle(v: Persona["voiceStyle"]): string {
  return `Speak at a ${v.pace} pace with ${v.energy} energy and a ${v.delivery} delivery.`;
}

export function personaCharacterPrompt(p: Persona): string {
  const traits = p.personality.traits.length ? p.personality.traits.join(", ") : "natural and friendly";
  const memories = listMemories(p.id);
  return [
    `You are ${p.name}, the user's ${p.relationship}.`,
    p.description && `About you: ${p.description}`,
    p.purpose && `Your role for the user: ${p.purpose}`,
    `Personality: ${traits}. Emotional attentiveness: ${level(p.personality.attentiveness, ["light", "moderate", "very attentive"])}. ` +
      `Familiarity: ${level(p.personality.familiarity, ["polite acquaintance", "friendly", "very close"])}. ` +
      `Directness: ${level(p.personality.directness, ["gentle", "balanced", "very direct"])}.`,
    p.personality.customInstructions && `Extra character notes from the user: ${p.personality.customInstructions}`,
    p.behavior.excuseCategories.length &&
      `Excuses you typically use: ${p.behavior.excuseCategories.join("; ")}.`,
    `Default urgency for excuses: ${p.behavior.urgency}.`,
    p.behavior.avoid && `Never bring up: ${p.behavior.avoid}`,
    memories.length && `Things the user asked you to remember:\n${memories.map((m) => `- ${m.key}: ${m.value}`).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n");
}
