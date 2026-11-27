-- C-16: client administration (/api/manage/*). Additive only: new tables, nothing existing changes.

-- Audit trail of sign-ins and every file or order action, with the admin's email. Never holds a
-- code, a token, a secret or a buyer's email.
CREATE TABLE admin_audit (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      TEXT NOT NULL,
  email   TEXT NOT NULL,
  action  TEXT NOT NULL,
  detail  TEXT
);
CREATE INDEX idx_admin_audit_at ON admin_audit (at);

-- One live sign-in code per address. Only an HMAC of the code is stored (key: ADMIN_SESSION_SECRET).
-- A new request replaces the old code. attempts counts every check; at 5 the code is dead. used_at
-- makes it single use.
CREATE TABLE admin_login_codes (
  email       TEXT PRIMARY KEY,
  code_hash   TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  used_at     TEXT
);

-- Sessions behind the signed cookie, so sign-out ends a session on the server too.
-- sid is random (128 bits) and is only valid together with the cookie's signature.
CREATE TABLE admin_sessions (
  sid         TEXT PRIMARY KEY,
  email       TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT
);

-- Multipart uploads in progress (R2 upload id, target, who started it) and their parts, so the
-- Worker can enforce the size cap, the replace rule and the part layout without trusting the page.
CREATE TABLE admin_uploads (
  upload_id     TEXT PRIMARY KEY,
  bucket        TEXT NOT NULL CHECK (bucket IN ('deliverables','samples')),
  object_key    TEXT NOT NULL,
  content_type  TEXT NOT NULL,
  replace       INTEGER NOT NULL DEFAULT 0,
  email         TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  completed_at  TEXT,
  aborted_at    TEXT
);
CREATE INDEX idx_admin_uploads_open ON admin_uploads (completed_at, aborted_at, created_at);

CREATE TABLE admin_upload_parts (
  upload_id    TEXT NOT NULL REFERENCES admin_uploads (upload_id),
  part_number  INTEGER NOT NULL,
  size         INTEGER NOT NULL,
  etag         TEXT NOT NULL,
  PRIMARY KEY (upload_id, part_number)
);
