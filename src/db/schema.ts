import type { Database } from './database.js';

// Ordered, append-only list. The index + 1 of the last applied entry is stored
// in `PRAGMA user_version`; never edit an entry that has shipped, add a new one.
// Timestamps are ISO-8601 UTC text.
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE people (
    id INTEGER PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('resident', 'guest')),
    full_name TEXT NOT NULL,
    preferred_name TEXT NOT NULL,
    phone_e164 TEXT UNIQUE,
    timezone TEXT NOT NULL,
    default_call_time TEXT NOT NULL,
    verification_hash TEXT,
    photo TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT
  );

  CREATE TABLE memory (
    person_id INTEGER PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
    profile_json TEXT NOT NULL,
    rolling_summary TEXT NOT NULL,
    open_items_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE scheduled_calls (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    due_at TEXT NOT NULL,
    reason TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('default', 'agent', 'judge', 'manual')),
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'placed', 'done', 'cancelled', 'failed')),
    created_at TEXT NOT NULL
  );
  CREATE INDEX scheduled_calls_due ON scheduled_calls(status, due_at);

  CREATE TABLE calls (
    id INTEGER PRIMARY KEY,
    twilio_sid TEXT UNIQUE,
    person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
    direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound', 'browser', 'text')),
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    duration_s INTEGER,
    outcome TEXT,
    summary TEXT,
    checkin_json TEXT
  );
  CREATE INDEX calls_person ON calls(person_id, started_at);

  CREATE TABLE turns (
    id INTEGER PRIMARY KEY,
    call_id INTEGER NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    text TEXT NOT NULL,
    spoken_text TEXT,
    interrupted INTEGER NOT NULL DEFAULT 0 CHECK (interrupted IN (0, 1)),
    provider TEXT,
    model TEXT,
    ttft_ms INTEGER,
    total_ms INTEGER,
    input_tokens INTEGER,
    output_tokens INTEGER,
    hedged INTEGER NOT NULL DEFAULT 0 CHECK (hedged IN (0, 1)),
    fallback INTEGER NOT NULL DEFAULT 0 CHECK (fallback IN (0, 1)),
    created_at TEXT NOT NULL
  );
  CREATE INDEX turns_call ON turns(call_id, idx);

  CREATE TABLE tool_events (
    id INTEGER PRIMARY KEY,
    call_id INTEGER NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    input_json TEXT NOT NULL,
    output_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE notes (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    call_id INTEGER REFERENCES calls(id) ON DELETE SET NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE alerts (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    call_id INTEGER REFERENCES calls(id) ON DELETE SET NULL,
    level TEXT NOT NULL CHECK (level IN ('attention', 'urgent')),
    reason TEXT NOT NULL,
    quote TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
    created_at TEXT NOT NULL
  );
  CREATE INDEX alerts_status ON alerts(status, created_at);

  CREATE TABLE llm_usage (
    id INTEGER PRIMARY KEY,
    call_id INTEGER REFERENCES calls(id) ON DELETE SET NULL,
    task_class TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    ttft_ms INTEGER,
    total_ms INTEGER NOT NULL,
    input_tokens INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL,
    cost_usd REAL NOT NULL,
    hedged INTEGER NOT NULL CHECK (hedged IN (0, 1)),
    fallback INTEGER NOT NULL CHECK (fallback IN (0, 1)),
    error TEXT,
    created_at TEXT NOT NULL
  );
  `,
  // Phase 3: outbound dialing state on scheduled calls, the link from a call to
  // the scheduled call that produced it, and guest lookup by expiry.
  `
  ALTER TABLE scheduled_calls ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE scheduled_calls ADD COLUMN twilio_sid TEXT;
  ALTER TABLE scheduled_calls ADD COLUMN last_status TEXT;
  ALTER TABLE calls ADD COLUMN scheduled_call_id INTEGER REFERENCES scheduled_calls(id) ON DELETE SET NULL;
  CREATE INDEX people_guest_expiry ON people(type, expires_at);
  `,
  // Phase 4: post-call jobs (retried on failure) and the ok/attention/urgent
  // status each processed call gets.
  `
  CREATE TABLE jobs (
    id INTEGER PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('postcall')),
    call_id INTEGER REFERENCES calls(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'running', 'done', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    run_after TEXT NOT NULL,
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX jobs_due ON jobs(status, run_after);
  CREATE UNIQUE INDEX jobs_one_per_call ON jobs(type, call_id);
  -- Text sessions (fake relay, scenarios) must never reach the paid provider after the call either.
  ALTER TABLE calls ADD COLUMN channel TEXT NOT NULL DEFAULT 'voice' CHECK (channel IN ('voice', 'text'));
  ALTER TABLE calls ADD COLUMN wellbeing_status TEXT
    CHECK (wellbeing_status IS NULL OR wellbeing_status IN ('ok', 'attention', 'urgent'));
  `,
  // Phase 5: the coordinator who took an alert, and the unguessable key that lets
  // a browser guest read their own call.
  `
  ALTER TABLE alerts ADD COLUMN owner TEXT;
  ALTER TABLE calls ADD COLUMN view_key TEXT;
  CREATE UNIQUE INDEX calls_view_key ON calls(view_key) WHERE view_key IS NOT NULL;
  `,
  // Warm handoff: where the transfer to a coordinator stands, why it was asked for
  // (read aloud to the coordinator before the caller is bridged), and callback tasks
  // that share the alerts table with concerns.
  `
  ALTER TABLE calls ADD COLUMN handoff_status TEXT
    CHECK (handoff_status IS NULL OR handoff_status IN ('requested', 'ringing', 'connected', 'unanswered'));
  ALTER TABLE calls ADD COLUMN handoff_reason_code TEXT;
  ALTER TABLE calls ADD COLUMN handoff_reason TEXT;
  ALTER TABLE calls ADD COLUMN handoff_summary TEXT;
  ALTER TABLE alerts ADD COLUMN kind TEXT NOT NULL DEFAULT 'concern' CHECK (kind IN ('concern', 'callback'));
  `,
];

/** Applies every migration newer than the database's `user_version`. Idempotent. */
export function migrate(db: Database): void {
  const current = Number(db.pragma('user_version', { simple: true }));
  if (current > MIGRATIONS.length) {
    throw new Error(
      `Database schema version ${current} is newer than this build (${MIGRATIONS.length}).`,
    );
  }
  for (let version = current; version < MIGRATIONS.length; version += 1) {
    const sql = MIGRATIONS[version] as string;
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${version + 1}`);
    })();
  }
}
