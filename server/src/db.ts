import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { config } from "./config.ts";

export type Row = Record<string, unknown>;

let db: DatabaseSync;

export function openDb(path = config.dbPath): DatabaseSync {
  db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(db);
  return db;
}

export function getDb(): DatabaseSync {
  if (!db) openDb();
  return db;
}

export const id = () => randomUUID();
export const now = () => Date.now();

function migrate(d: DatabaseSync) {
  d.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    timezone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
    onboarded INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS personas (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    avatar TEXT NOT NULL DEFAULT '',
    relationship TEXT NOT NULL DEFAULT 'friend',
    description TEXT NOT NULL DEFAULT '',
    purpose TEXT NOT NULL DEFAULT '',
    personality TEXT NOT NULL DEFAULT '{}',
    texting_style TEXT NOT NULL DEFAULT '{}',
    voice_style TEXT NOT NULL DEFAULT '{}',
    behavior TEXT NOT NULL DEFAULT '{}',
    keiki_agent_id TEXT UNIQUE,
    sms_number TEXT NOT NULL DEFAULT '',
    call_number TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS triggers (
    id TEXT PRIMARY KEY,
    persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
    phrase TEXT NOT NULL,
    action TEXT NOT NULL,           -- call | exit_texts | urgent_text | close_session
    delay_seconds INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  -- Links a Keiki conversation to the user so proactive sends know where to go.
  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    keiki_conversation_id TEXT NOT NULL,
    last_user_activity_at INTEGER,
    UNIQUE (persona_id, keiki_conversation_id)
  );

  -- Short-lived shared context between texts and calls (F08 temporary memory).
  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
    channel TEXT NOT NULL,          -- text | voice | system
    direction TEXT NOT NULL,        -- in | out
    text TEXT NOT NULL,
    dedupe_key TEXT UNIQUE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );

  -- Durable, user-approved persona memory (F08).
  CREATE TABLE IF NOT EXISTS memories (
    id TEXT PRIMARY KEY,
    persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (persona_id, key)
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,             -- walk_home | date | rideshare | meetup | travel | event | other
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,           -- active | completed | canceled | expired
    expected_end_at INTEGER,
    escalation_contact_id TEXT,
    created_at INTEGER NOT NULL,
    closed_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS interventions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    group_id TEXT NOT NULL,         -- a sequence (e.g. 3 exit texts) shares a group
    kind TEXT NOT NULL,             -- text | call | checkin_text | checkin_call | trusted_notify
    purpose TEXT NOT NULL DEFAULT 'exit', -- exit | checkin | companionship | other
    body TEXT NOT NULL DEFAULT '',  -- message text, or call context for calls
    run_at INTEGER NOT NULL,
    status TEXT NOT NULL,           -- scheduled | running | done | failed | canceled | skipped
    -- 'no_user_activity': only fire if the user hasn't messaged since armed_at (F06)
    condition TEXT NOT NULL DEFAULT 'none',
    armed_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    dedupe_key TEXT UNIQUE,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    executed_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS interventions_due ON interventions(status, run_at);

  CREATE TABLE IF NOT EXISTS trusted_contacts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    verified INTEGER NOT NULL DEFAULT 0,
    verify_code TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS delivery_logs (
    id TEXT PRIMARY KEY,
    intervention_id TEXT,
    persona_id TEXT,
    channel TEXT NOT NULL,          -- keiki | twilio-call | twilio-sms | mock
    status TEXT NOT NULL,           -- sent | failed | mock
    detail TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS calls (
    id TEXT PRIMARY KEY,
    intervention_id TEXT,
    persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
    context TEXT NOT NULL DEFAULT '',
    twilio_sid TEXT,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    ended_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS processed_turns (
    turn_id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
  );
  `);
}

// ---------- small typed helpers ----------

export function all<T = Row>(sql: string, ...params: unknown[]): T[] {
  return getDb().prepare(sql).all(...(params as never[])) as T[];
}
export function get<T = Row>(sql: string, ...params: unknown[]): T | undefined {
  return getDb().prepare(sql).get(...(params as never[])) as T | undefined;
}
export function run(sql: string, ...params: unknown[]) {
  return getDb().prepare(sql).run(...(params as never[]));
}
export function tx<T>(fn: () => T): T {
  const d = getDb();
  d.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    d.exec("COMMIT");
    return out;
  } catch (err) {
    d.exec("ROLLBACK");
    throw err;
  }
}
