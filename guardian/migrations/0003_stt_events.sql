-- Cloudflare D1 equivalent of Spring speech.domain.SttEvent.
-- Stores recognized text events only; no raw audio is retained.
CREATE TABLE IF NOT EXISTS stt_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES aac_users(id) ON DELETE CASCADE,
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  recognized_text TEXT CHECK (recognized_text IS NULL OR length(recognized_text) <= 2000),
  successful INTEGER NOT NULL CHECK (successful IN (0, 1)),
  confidence REAL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_stt_user_time ON stt_events(user_id, recorded_at);
