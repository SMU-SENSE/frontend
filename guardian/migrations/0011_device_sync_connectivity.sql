-- 말모아 AAC 기기 실시간 동기화, 적용 확인(ACK), 오프라인 배치 멱등성 테이블
-- 기존 테이블과 API를 변경하지 않고 동기화 상태와 버전 추적을 추가한다.
-- 주의: 원격 운영 DB 적용 전 팀 검토 및 별도 승인 필요.

CREATE TABLE IF NOT EXISTS device_sync_revisions (
  user_id INTEGER PRIMARY KEY REFERENCES aac_users(id) ON DELETE CASCADE,
  sync_version INTEGER NOT NULL DEFAULT 1,
  board_version INTEGER NOT NULL DEFAULT 1,
  settings_version INTEGER NOT NULL DEFAULT 1,
  routines_version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- 기존 사용자 리비전 백필
INSERT OR IGNORE INTO device_sync_revisions(user_id, sync_version, board_version, settings_version, routines_version)
SELECT id, board_version, board_version, 1, 1 FROM aac_users;

CREATE TRIGGER IF NOT EXISTS trg_sync_rev_user_insert
AFTER INSERT ON aac_users
BEGIN
  INSERT OR IGNORE INTO device_sync_revisions(user_id, sync_version, board_version, settings_version, routines_version)
  VALUES(NEW.id, NEW.board_version, NEW.board_version, 1, 1);
END;

CREATE TRIGGER IF NOT EXISTS trg_sync_rev_board_update
AFTER UPDATE OF board_version ON aac_users
WHEN OLD.board_version IS NOT NEW.board_version
BEGIN
  INSERT INTO device_sync_revisions(user_id, sync_version, board_version, settings_version, routines_version, updated_at)
  VALUES(NEW.id, NEW.board_version, NEW.board_version, 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ON CONFLICT(user_id) DO UPDATE SET
    sync_version = device_sync_revisions.sync_version + 1,
    board_version = NEW.board_version,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now');
END;

CREATE TRIGGER IF NOT EXISTS trg_sync_rev_settings_update
AFTER UPDATE OF
  grid_size, voice_type, speech_rate, sentence_level,
  max_recommended_sentence_words, easy_words_preferred,
  abstract_expressions_restricted, complex_grammar_restricted,
  concise_direct_preferred, status
ON aac_users
WHEN (
  OLD.grid_size IS NOT NEW.grid_size OR
  OLD.voice_type IS NOT NEW.voice_type OR
  OLD.speech_rate IS NOT NEW.speech_rate OR
  OLD.sentence_level IS NOT NEW.sentence_level OR
  OLD.max_recommended_sentence_words IS NOT NEW.max_recommended_sentence_words OR
  OLD.easy_words_preferred IS NOT NEW.easy_words_preferred OR
  OLD.abstract_expressions_restricted IS NOT NEW.abstract_expressions_restricted OR
  OLD.complex_grammar_restricted IS NOT NEW.complex_grammar_restricted OR
  OLD.concise_direct_preferred IS NOT NEW.concise_direct_preferred OR
  OLD.status IS NOT NEW.status
)
BEGIN
  INSERT INTO device_sync_revisions(user_id, sync_version, board_version, settings_version, routines_version, updated_at)
  VALUES(NEW.id, MAX(NEW.board_version, 2), NEW.board_version, 2, 1, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ON CONFLICT(user_id) DO UPDATE SET
    sync_version = device_sync_revisions.sync_version + 1,
    settings_version = device_sync_revisions.settings_version + 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now');
END;

CREATE TRIGGER IF NOT EXISTS trg_sync_rev_routine_insert
AFTER INSERT ON routines
BEGIN
  INSERT INTO device_sync_revisions(user_id, sync_version, board_version, settings_version, routines_version, updated_at)
  VALUES(NEW.user_id, 2, (SELECT board_version FROM aac_users WHERE id=NEW.user_id), 1, 2, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ON CONFLICT(user_id) DO UPDATE SET
    sync_version = device_sync_revisions.sync_version + 1,
    routines_version = device_sync_revisions.routines_version + 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now');
END;

CREATE TRIGGER IF NOT EXISTS trg_sync_rev_routine_update
AFTER UPDATE OF title, message, time_of_day, days_of_week, timezone, enabled ON routines
WHEN (
  OLD.title IS NOT NEW.title OR
  OLD.message IS NOT NEW.message OR
  OLD.time_of_day IS NOT NEW.time_of_day OR
  OLD.days_of_week IS NOT NEW.days_of_week OR
  OLD.timezone IS NOT NEW.timezone OR
  OLD.enabled IS NOT NEW.enabled
)
BEGIN
  INSERT INTO device_sync_revisions(user_id, sync_version, board_version, settings_version, routines_version, updated_at)
  VALUES(NEW.user_id, 2, (SELECT board_version FROM aac_users WHERE id=NEW.user_id), 1, 2, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ON CONFLICT(user_id) DO UPDATE SET
    sync_version = device_sync_revisions.sync_version + 1,
    routines_version = device_sync_revisions.routines_version + 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now');
END;

CREATE TRIGGER IF NOT EXISTS trg_sync_rev_routine_delete
AFTER DELETE ON routines
WHEN EXISTS(SELECT 1 FROM aac_users WHERE id=OLD.user_id)
BEGIN
  INSERT INTO device_sync_revisions(user_id, sync_version, board_version, settings_version, routines_version, updated_at)
  VALUES(OLD.user_id, 2, (SELECT board_version FROM aac_users WHERE id=OLD.user_id), 1, 2, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ON CONFLICT(user_id) DO UPDATE SET
    sync_version = device_sync_revisions.sync_version + 1,
    routines_version = device_sync_revisions.routines_version + 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now');
END;

CREATE TRIGGER IF NOT EXISTS trg_sync_rev_routine_card_insert
AFTER INSERT ON guardian_routine_cards
BEGIN
  INSERT INTO device_sync_revisions(user_id, sync_version, board_version, settings_version, routines_version, updated_at)
  VALUES(NEW.user_id, 2, (SELECT board_version FROM aac_users WHERE id=NEW.user_id), 1, 2, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ON CONFLICT(user_id) DO UPDATE SET
    sync_version = device_sync_revisions.sync_version + 1,
    routines_version = device_sync_revisions.routines_version + 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now');
END;

CREATE TRIGGER IF NOT EXISTS trg_sync_rev_routine_card_update
AFTER UPDATE OF card_id, position ON guardian_routine_cards
WHEN OLD.card_id IS NOT NEW.card_id OR OLD.position IS NOT NEW.position
BEGIN
  INSERT INTO device_sync_revisions(user_id, sync_version, board_version, settings_version, routines_version, updated_at)
  VALUES(NEW.user_id, 2, (SELECT board_version FROM aac_users WHERE id=NEW.user_id), 1, 2, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ON CONFLICT(user_id) DO UPDATE SET
    sync_version = device_sync_revisions.sync_version + 1,
    routines_version = device_sync_revisions.routines_version + 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now');
END;

CREATE TRIGGER IF NOT EXISTS trg_sync_rev_routine_card_delete
AFTER DELETE ON guardian_routine_cards
WHEN EXISTS(SELECT 1 FROM aac_users WHERE id=OLD.user_id)
BEGIN
  INSERT INTO device_sync_revisions(user_id, sync_version, board_version, settings_version, routines_version, updated_at)
  VALUES(OLD.user_id, 2, (SELECT board_version FROM aac_users WHERE id=OLD.user_id), 1, 2, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ON CONFLICT(user_id) DO UPDATE SET
    sync_version = device_sync_revisions.sync_version + 1,
    routines_version = device_sync_revisions.routines_version + 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now');
END;

CREATE TABLE IF NOT EXISTS device_sync_states (
  device_row_id INTEGER PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES aac_users(id) ON DELETE CASCADE,
  served_sync_version INTEGER,
  served_at TEXT,
  applied_sync_version INTEGER,
  applied_board_version INTEGER,
  applied_settings_version INTEGER,
  applied_routines_version INTEGER,
  applied_at TEXT,
  sync_status TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK(sync_status IN ('UNKNOWN','APPLIED','PENDING','FAILED')),
  last_error_code TEXT,
  last_error_message TEXT,
  offline_queue_count INTEGER NOT NULL DEFAULT 0 CHECK(offline_queue_count >= 0),
  app_version TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_device_sync_states_user ON device_sync_states(user_id);

-- 재페어링 또는 사용자 전환 시 이전 토큰의 동기화 확인(ACK) 상태를 초기화한다.
CREATE TRIGGER IF NOT EXISTS trg_device_sync_state_reset
AFTER UPDATE OF access_token_hash, user_id ON devices
WHEN OLD.access_token_hash IS NOT NEW.access_token_hash OR OLD.user_id IS NOT NEW.user_id
BEGIN
  DELETE FROM device_sync_states WHERE device_row_id = NEW.id;
END;

CREATE TABLE IF NOT EXISTS device_usage_idempotency (
  device_row_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES aac_users(id) ON DELETE CASCADE,
  client_event_id TEXT NOT NULL CHECK(length(client_event_id) BETWEEN 1 AND 120),
  usage_log_id INTEGER REFERENCES usage_logs(id) ON DELETE SET NULL,
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(device_row_id, client_event_id)
);

CREATE INDEX IF NOT EXISTS idx_device_usage_idempotency_user ON device_usage_idempotency(user_id, created_at);
