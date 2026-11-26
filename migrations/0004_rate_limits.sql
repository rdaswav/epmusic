-- C-09: generic abuse counter, used by /api/contact. One row per accepted request per scope.
-- key_hash is a SHA-256 hex of the email or IP: counted only, never read back as contact details.
CREATE TABLE rate_limits (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  scope       TEXT NOT NULL,
  key_hash    TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_rate_limits_key ON rate_limits (scope, key_hash, created_at);
