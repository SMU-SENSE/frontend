CREATE TABLE IF NOT EXISTS guardian_card_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES aac_users(id) ON DELETE CASCADE,
 card_id INTEGER NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('CREATE','UPDATE','DELETE')),
 before_json TEXT, after_json TEXT,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 restored_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_guardian_card_history_user ON guardian_card_history(user_id,id DESC);

CREATE TRIGGER IF NOT EXISTS guardian_history_create AFTER INSERT ON board_cards BEGIN
 INSERT INTO guardian_card_history(user_id,card_id,action,after_json) VALUES(NEW.user_id,NEW.id,'CREATE',json_object('category_id',NEW.category_id,'text',NEW.text,'image_url',NEW.image_url,'tts_text',NEW.tts_text,'emergency',NEW.emergency,'favorite',NEW.favorite,'display_order',NEW.display_order));
END;

CREATE TRIGGER IF NOT EXISTS guardian_history_update AFTER UPDATE ON board_cards
 WHEN json_object('category_id',OLD.category_id,'text',OLD.text,'image_url',OLD.image_url,'tts_text',OLD.tts_text,'emergency',OLD.emergency,'favorite',OLD.favorite,'display_order',OLD.display_order) IS NOT json_object('category_id',NEW.category_id,'text',NEW.text,'image_url',NEW.image_url,'tts_text',NEW.tts_text,'emergency',NEW.emergency,'favorite',NEW.favorite,'display_order',NEW.display_order)
 BEGIN INSERT INTO guardian_card_history(user_id,card_id,action,before_json,after_json) VALUES(NEW.user_id,NEW.id,'UPDATE',json_object('category_id',OLD.category_id,'text',OLD.text,'image_url',OLD.image_url,'tts_text',OLD.tts_text,'emergency',OLD.emergency,'favorite',OLD.favorite,'display_order',OLD.display_order),json_object('category_id',NEW.category_id,'text',NEW.text,'image_url',NEW.image_url,'tts_text',NEW.tts_text,'emergency',NEW.emergency,'favorite',NEW.favorite,'display_order',NEW.display_order)); END;

CREATE TRIGGER IF NOT EXISTS guardian_history_delete AFTER DELETE ON board_cards
 WHEN EXISTS(SELECT 1 FROM aac_users WHERE id=OLD.user_id)
 BEGIN INSERT INTO guardian_card_history(user_id,card_id,action,before_json) VALUES(OLD.user_id,OLD.id,'DELETE',json_object('category_id',OLD.category_id,'text',OLD.text,'image_url',OLD.image_url,'tts_text',OLD.tts_text,'emergency',OLD.emergency,'favorite',OLD.favorite,'display_order',OLD.display_order)); END;

CREATE TRIGGER IF NOT EXISTS guardian_history_limit AFTER INSERT ON guardian_card_history BEGIN
 DELETE FROM guardian_card_history WHERE user_id=NEW.user_id AND id NOT IN (SELECT id FROM guardian_card_history WHERE user_id=NEW.user_id ORDER BY id DESC LIMIT 300);
END;

CREATE TABLE IF NOT EXISTS guardian_device_board_reads (
 device_row_id INTEGER PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES aac_users(id) ON DELETE CASCADE,
 version INTEGER NOT NULL, read_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS guardian_device_read_reset AFTER UPDATE OF access_token_hash,user_id ON devices
 WHEN OLD.access_token_hash IS NOT NEW.access_token_hash OR OLD.user_id IS NOT NEW.user_id
 BEGIN DELETE FROM guardian_device_board_reads WHERE device_row_id=NEW.id; END;
