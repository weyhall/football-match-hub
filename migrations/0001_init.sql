-- football-hub D1 schema
-- 用户账号 / TG 绑定 / 推送去重 迁移自 KV

CREATE TABLE IF NOT EXISTS users (
  username_lower TEXT PRIMARY KEY,
  username       TEXT NOT NULL,
  salt_hex       TEXT NOT NULL,
  hash_hex       TEXT NOT NULL,
  favorites      TEXT NOT NULL DEFAULT '[]',  -- JSON array
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tg_chats (
  chat_id    INTEGER PRIMARY KEY,
  user_key   TEXT NOT NULL,
  bound_at   INTEGER NOT NULL,
  muted      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_tg_chats_user ON tg_chats(user_key);

CREATE TABLE IF NOT EXISTS tg_bind_codes (
  token      TEXT PRIMARY KEY,
  user_key   TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- 推送去重：kind = 'pre' | 'post'
CREATE TABLE IF NOT EXISTS tg_pushed (
  match_id   TEXT NOT NULL,
  kind       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, kind)
);

CREATE TABLE IF NOT EXISTS kv_misc (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  expires_at INTEGER
);
