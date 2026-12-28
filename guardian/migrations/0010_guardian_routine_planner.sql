-- Optional routine/card associations and voluntary guardian observations.
-- Composite foreign keys prevent linking cards belonging to another AAC user.
CREATE UNIQUE INDEX IF NOT EXISTS idx_routine_id_user ON routines(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_board_card_id_user ON board_cards(id,user_id);
CREATE TABLE IF NOT EXISTS guardian_routine_cards (
  routine_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES aac_users(id) ON DELETE CASCADE,
  card_id INTEGER NOT NULL,
  position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 11),
  PRIMARY KEY(routine_id,card_id),
  UNIQUE(routine_id,position),
  FOREIGN KEY(routine_id,user_id) REFERENCES routines(id,user_id) ON DELETE CASCADE,
  FOREIGN KEY(card_id,user_id) REFERENCES board_cards(id,user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_guardian_routine_cards_user ON guardian_routine_cards(user_id,routine_id,position);
CREATE TABLE IF NOT EXISTS guardian_routine_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES aac_users(id) ON DELETE CASCADE,
  routine_id INTEGER REFERENCES routines(id) ON DELETE SET NULL,
  activity_date TEXT NOT NULL CHECK(length(activity_date)=10),
  title TEXT NOT NULL,
  time_of_day TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('TRIED','CHANGED','RESTED')),
  note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=500),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(routine_id,activity_date)
);
CREATE INDEX IF NOT EXISTS idx_guardian_routine_records_day ON guardian_routine_records(user_id,activity_date);
CREATE INDEX IF NOT EXISTS idx_usage_logs_user_time ON usage_logs(user_id,occurred_at);

-- Defense in depth for records, including application bugs: only the owner
-- of the routine may initially write an observation. Null is allowed after
-- the referenced routine was removed so historical observations survive.
CREATE TRIGGER IF NOT EXISTS trg_guardian_routine_record_insert
BEFORE INSERT ON guardian_routine_records
WHEN NEW.routine_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM routines WHERE id=NEW.routine_id AND user_id=NEW.user_id
)
BEGIN SELECT RAISE(ABORT,'routine record user mismatch'); END;
CREATE TRIGGER IF NOT EXISTS trg_guardian_routine_record_update
BEFORE UPDATE OF user_id,routine_id ON guardian_routine_records
WHEN NEW.routine_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM routines WHERE id=NEW.routine_id AND user_id=NEW.user_id
)
BEGIN SELECT RAISE(ABORT,'routine record user mismatch'); END;
