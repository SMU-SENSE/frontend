-- 보호자가 AAC 사용자별로 기록하는 소통 일지. 기존 데이터는 변경하지 않습니다.
CREATE TABLE IF NOT EXISTS guardian_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES aac_users(id) ON DELETE CASCADE,
  author_account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_guardian_notes_user_time ON guardian_notes(user_id, created_at DESC, id DESC);
