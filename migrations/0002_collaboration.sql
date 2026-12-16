CREATE TABLE IF NOT EXISTS scenario_editors (
  scenario_id TEXT NOT NULL REFERENCES scenarios(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY (scenario_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_editors_user ON scenario_editors (user_id, scenario_id);
CREATE INDEX IF NOT EXISTS idx_rooms_stats ON rooms (scenario_id, test);
