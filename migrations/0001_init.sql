-- EPmusic order database (Cloudflare D1, binding DB).
-- Timestamps are ISO-8601 UTC text. Money is integer cents.

CREATE TABLE orders (
  id                        TEXT PRIMARY KEY,
  stripe_session_id         TEXT NOT NULL UNIQUE,
  stripe_payment_intent_id  TEXT,
  stripe_invoice_id         TEXT,
  status                    TEXT NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending','paid','fulfilled','refunded','failed')),
  customer_email            TEXT NOT NULL,
  school_name               TEXT NOT NULL,
  performances              INTEGER NOT NULL CHECK (performances >= 1),
  performance_details       TEXT,
  items_json                TEXT NOT NULL,
  amount_total              INTEGER NOT NULL CHECK (amount_total >= 0),
  currency                  TEXT NOT NULL DEFAULT 'aud',
  licence_number            TEXT,
  created_at                TEXT NOT NULL,
  updated_at                TEXT NOT NULL
);
CREATE INDEX idx_orders_email ON orders (customer_email);
CREATE INDEX idx_orders_status ON orders (status);
CREATE INDEX idx_orders_payment_intent ON orders (stripe_payment_intent_id);
CREATE INDEX idx_orders_invoice ON orders (stripe_invoice_id);

CREATE TABLE licences (
  licence_number        TEXT PRIMARY KEY,
  order_id              TEXT NOT NULL REFERENCES orders (id),
  musical_slug          TEXT NOT NULL,
  school_name           TEXT NOT NULL,
  performances          INTEGER NOT NULL CHECK (performances >= 1),
  issued_at             TEXT NOT NULL,
  expires_at            TEXT NOT NULL,
  amends_licence_number TEXT REFERENCES licences (licence_number)
);
CREATE INDEX idx_licences_order ON licences (order_id);
CREATE INDEX idx_licences_amends ON licences (amends_licence_number);

-- Webhook idempotency: INSERT OR IGNORE on the Stripe event id.
CREATE TABLE processed_events (
  event_id      TEXT PRIMARY KEY,
  type          TEXT NOT NULL,
  processed_at  TEXT NOT NULL
);

-- A perusal purchase earns a one-use credit code (promotion code).
CREATE TABLE promo_credits (
  code               TEXT PRIMARY KEY,
  earned_order_id    TEXT NOT NULL REFERENCES orders (id),
  amount             INTEGER NOT NULL CHECK (amount > 0),
  redeemed_order_id  TEXT,
  created_at         TEXT NOT NULL,
  redeemed_at        TEXT,
  CHECK ((redeemed_order_id IS NULL) = (redeemed_at IS NULL))
);
CREATE INDEX idx_promo_earned ON promo_credits (earned_order_id);

-- Per-year licence number counter. nextLicenceNumber uses one atomic
-- upsert ... RETURNING so concurrent requests never get the same number.
CREATE TABLE licence_counters (
  year  INTEGER PRIMARY KEY,
  last  INTEGER NOT NULL DEFAULT 0
);
