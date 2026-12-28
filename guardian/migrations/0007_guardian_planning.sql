CREATE TABLE IF NOT EXISTS guardian_communication_profiles (
 user_id INTEGER PRIMARY KEY REFERENCES aac_users(id) ON DELETE CASCADE,
 likes TEXT NOT NULL DEFAULT '', dislikes TEXT NOT NULL DEFAULT '',
 communication TEXT NOT NULL DEFAULT '', support TEXT NOT NULL DEFAULT '',
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS guardian_communication_goals (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES aac_users(id) ON DELETE CASCADE,
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 100),
 observation TEXT NOT NULL DEFAULT '' CHECK(length(observation)<=500),
 status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','REVIEWED')),
 created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_guardian_goals_user ON guardian_communication_goals(user_id,id DESC);
