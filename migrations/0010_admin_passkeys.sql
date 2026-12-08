-- Passkey sign-in for the client administration (/api/manage/passkey/*). Additive only: new tables, nothing existing changes.

-- One row per passkey (a fingerprint, face or device-PIN sign-in on one device or password manager).
-- credential_id is the browser's id for it (base64url). public_key is the COSE public key (base64url);
-- the private key never leaves her device. counter is the authenticator's signature counter (0 for
-- synced passkeys). rp_id is the site name the passkey belongs to: a passkey only works on that name.
-- Removing a passkey sets revoked_at.
CREATE TABLE admin_passkeys (
  credential_id  TEXT PRIMARY KEY,
  email          TEXT NOT NULL,
  rp_id          TEXT NOT NULL,
  public_key     TEXT NOT NULL,
  counter        INTEGER NOT NULL DEFAULT 0,
  transports     TEXT,
  device_type    TEXT,
  backed_up      INTEGER NOT NULL DEFAULT 0,
  name           TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  last_used_at   TEXT,
  revoked_at     TEXT
);
CREATE INDEX idx_admin_passkeys_email ON admin_passkeys (email, revoked_at);

-- One-time challenges the browser must sign (5 minutes, single use). email is set for a registration
-- (the signed-in address) and empty for a sign-in (the passkey itself says who is signing in).
CREATE TABLE admin_passkey_challenges (
  challenge   TEXT PRIMARY KEY,
  purpose     TEXT NOT NULL CHECK (purpose IN ('register', 'login')),
  email       TEXT,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  used_at     TEXT
);
CREATE INDEX idx_admin_passkey_challenges_expiry ON admin_passkey_challenges (expires_at);
