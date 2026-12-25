CREATE TABLE IF NOT EXISTS oura_oauth_states (
  state_hash TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verifier TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE(session_id)
);

CREATE TABLE IF NOT EXISTS oura_connections (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  generation TEXT NOT NULL,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  history_cursor TEXT,
  next_sync_at INTEGER NOT NULL,
  last_synced_at INTEGER,
  lease TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  sync_state TEXT NOT NULL DEFAULT 'pending'
);

CREATE INDEX IF NOT EXISTS oura_connections_due
  ON oura_connections(next_sync_at) WHERE sync_state <> 'reconnect';

CREATE TABLE IF NOT EXISTS oura_daily (
  user_id TEXT NOT NULL REFERENCES oura_connections(user_id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  sleep_score REAL,
  readiness_score REAL,
  activity_score REAL,
  sleep_minutes REAL,
  deep_minutes REAL,
  rem_minutes REAL,
  hrv REAL,
  lowest_pulse REAL,
  temperature_delta REAL,
  steps REAL,
  PRIMARY KEY(user_id, day)
);

CREATE TABLE IF NOT EXISTS account_invites (
  token_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS auth_attempts_time ON auth_attempts(occurred_at);

CREATE TABLE IF NOT EXISTS oura_resilience (
  user_id TEXT NOT NULL REFERENCES oura_connections(user_id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  level TEXT,
  stress REAL,
  daytime_recovery REAL,
  sleep_recovery REAL,
  PRIMARY KEY(user_id, day)
);

CREATE TABLE IF NOT EXISTS oura_cardiovascular (
  user_id TEXT NOT NULL REFERENCES oura_connections(user_id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  pulse_wave_velocity REAL,
  vascular_age REAL,
  vo2_max REAL,
  PRIMARY KEY(user_id, day)
);
CREATE TABLE IF NOT EXISTS oura_cardio_cursors (
  user_id TEXT NOT NULL REFERENCES oura_connections(user_id) ON DELETE CASCADE,
  collection TEXT NOT NULL,
  cursor TEXT NOT NULL,
  PRIMARY KEY(user_id, collection)
);
CREATE TABLE IF NOT EXISTS blood_pressure (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  measured_at TEXT NOT NULL,
  systolic INTEGER NOT NULL,
  diastolic INTEGER NOT NULL,
  pulse INTEGER,
  PRIMARY KEY(user_id, measured_at)
);
CREATE TABLE IF NOT EXISTS oura_extra_daily (
  user_id TEXT NOT NULL REFERENCES oura_connections(user_id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  source TEXT NOT NULL,
  metrics TEXT NOT NULL,
  PRIMARY KEY(user_id, day, source)
);

CREATE TABLE IF NOT EXISTS mcp_consent (
  nonce_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL, state TEXT NOT NULL, challenge TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mcp_codes (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mcp_grants (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  access_hash TEXT NOT NULL UNIQUE, refresh_hash TEXT NOT NULL UNIQUE,
  access_expires INTEGER NOT NULL, refresh_expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_native_consent (
  nonce_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL, state TEXT NOT NULL, challenge TEXT NOT NULL, expires_at INTEGER NOT NULL,
  redirect_uri TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mcp_native_codes (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge TEXT NOT NULL, expires_at INTEGER NOT NULL, redirect_uri TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mcp_native_grants (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  access_hash TEXT NOT NULL UNIQUE, refresh_hash TEXT NOT NULL UNIQUE,
  access_expires INTEGER NOT NULL, refresh_expires INTEGER NOT NULL
);
