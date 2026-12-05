import { get, id, now, run } from "./db.ts";

/** Remember which Keiki conversation belongs to a persona, and note that the user just spoke. */
export function touchConversation(personaId: string, userId: string, keikiConversationId: string, activity = true) {
  run(
    `INSERT INTO conversations (id, persona_id, user_id, keiki_conversation_id, last_user_activity_at)
     VALUES (?,?,?,?,?)
     ON CONFLICT (persona_id, keiki_conversation_id) DO UPDATE SET
       last_user_activity_at = COALESCE(excluded.last_user_activity_at, conversations.last_user_activity_at)`,
    id(), personaId, userId, keikiConversationId, activity ? now() : null,
  );
}

/** Latest time the user messaged or talked to this persona (any conversation). */
export function lastUserActivity(personaId: string): number | null {
  const r = get<{ t: number | null }>(
    "SELECT MAX(last_user_activity_at) AS t FROM conversations WHERE persona_id = ?",
    personaId,
  );
  return r?.t ?? null;
}

/** The Keiki conversation the user most recently texted this persona in. */
export function keikiConversationFor(personaId: string): string | null {
  const r = get<{ keiki_conversation_id: string }>(
    `SELECT keiki_conversation_id FROM conversations
     WHERE persona_id = ? AND keiki_conversation_id != '__direct__'
     ORDER BY last_user_activity_at DESC LIMIT 1`,
    personaId,
  );
  return r?.keiki_conversation_id ?? null;
}

export function markUserActivity(personaId: string, userId: string) {
  // Voice calls and dashboard actions count as activity too.
  touchConversation(personaId, userId, "__direct__", true);
}
