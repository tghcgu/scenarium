-- 謎卓のデータベース（Cloudflare D1）

CREATE TABLE IF NOT EXISTS scenarios (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  owner_name TEXT,
  visibility TEXT NOT NULL DEFAULT 'private',
  summary TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scenarios_owner ON scenarios (owner_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_scenarios_visibility ON scenarios (visibility, updated_at);

CREATE TABLE IF NOT EXISTS scenario_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scenario_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  label TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_history ON scenario_history (scenario_id, ts);

CREATE TABLE IF NOT EXISTS rooms (
  code TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  data TEXT NOT NULL,
  owner_id TEXT,
  scenario_id TEXT,
  title TEXT,
  status TEXT,
  test INTEGER NOT NULL DEFAULT 0,
  guild_id TEXT,
  channel_id TEXT,
  text_channel_id TEXT,
  next_tick INTEGER,
  fx_seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rooms_channel ON rooms (guild_id, channel_id);
CREATE INDEX IF NOT EXISTS idx_rooms_updated ON rooms (updated_at);

CREATE TABLE IF NOT EXISTS room_members (
  code TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT,
  joined_at INTEGER,
  last_seen INTEGER,
  PRIMARY KEY (code, user_id)
);
CREATE INDEX IF NOT EXISTS idx_members_user ON room_members (user_id, joined_at);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
