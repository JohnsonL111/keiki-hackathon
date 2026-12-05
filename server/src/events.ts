import { config } from "./config.ts";
import { all, id, now, run } from "./db.ts";

/** Record a short-lived snippet of conversation so texts and calls share context. */
export function recordEvent(
  personaId: string,
  channel: "text" | "voice" | "system",
  direction: "in" | "out",
  text: string,
  dedupeKey?: string,
) {
  const t = now();
  run(
    `INSERT INTO events (id, persona_id, channel, direction, text, dedupe_key, created_at, expires_at)
     VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (dedupe_key) DO NOTHING`,
    id(), personaId, channel, direction, text.slice(0, 2000), dedupeKey ?? null, t, t + config.eventRetentionMs,
  );
}

export function recentEvents(personaId: string, limit = 30) {
  return all<{ channel: string; direction: string; text: string; created_at: number }>(
    `SELECT channel, direction, text, created_at FROM events
     WHERE persona_id = ? AND expires_at > ? ORDER BY created_at DESC LIMIT ?`,
    personaId, now(), limit,
  ).reverse();
}

export function purgeExpiredEvents() {
  run("DELETE FROM events WHERE expires_at <= ?", now());
}

export function renderEvents(events: ReturnType<typeof recentEvents>, personaName: string): string {
  if (!events.length) return "(nothing recent)";
  return events
    .map((e) => {
      const who = e.direction === "in" ? "User" : personaName;
      const via = e.channel === "voice" ? " (on the phone)" : e.channel === "system" ? " (note)" : "";
      const ago = Math.round((now() - e.created_at) / 60_000);
      return `[${ago} min ago] ${who}${via}: ${e.text}`;
    })
    .join("\n");
}
