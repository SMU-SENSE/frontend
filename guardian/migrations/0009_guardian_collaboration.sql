CREATE TABLE IF NOT EXISTS guardian_board_shares (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES aac_users(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE,
 role TEXT NOT NULL CHECK(role IN ('VIEWER','EDITOR')),
 state TEXT NOT NULL DEFAULT 'INVITED' CHECK(state IN ('INVITED','PENDING','ACTIVE','REVOKED')),
 claimant_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_board_shares_owner ON guardian_board_shares(user_id,state);

CREATE INDEX IF NOT EXISTS idx_board_shares_claimant ON guardian_board_shares(claimant_id,state);

CREATE TABLE IF NOT EXISTS guardian_ai_daily (
 day TEXT NOT NULL, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 requests INTEGER NOT NULL DEFAULT 0 CHECK(requests>=0),
 PRIMARY KEY(day,account_id)
);
