-- C-03: webhook claims, fulfilment lock and step records.

-- An event is claimed as 'processing' before any work and set to 'done' on
-- success; a failed handler deletes its claim so Stripe's retry can run it.
-- A 'processing' claim older than the lease (a Worker killed mid-handler) may
-- be taken over by a later delivery. Rows written before this migration, and
-- by markEventProcessed, are 'done'.
ALTER TABLE processed_events ADD COLUMN state TEXT NOT NULL DEFAULT 'done'
  CHECK (state IN ('processing','done'));

-- Licence number the buyer supplied for an additional licence, as typed
-- (normalised). Kept even when it is not in `licences` (e.g. a Wix-era number),
-- so the amended licence (C-07) can still quote it.
ALTER TABLE orders ADD COLUMN existing_licence_number TEXT;

-- Per-order fulfilment lease (ISO-8601 UTC expiry): two deliveries for the same
-- order never run the fulfilment steps at the same time.
ALTER TABLE orders ADD COLUMN fulfil_lock_until TEXT;

-- Steps with external side effects (email, Stripe calls) are recorded once they
-- succeed and skipped when fulfilment is re-run after a later step failed.
CREATE TABLE fulfilment_steps (
  order_id      TEXT NOT NULL REFERENCES orders (id),
  step          TEXT NOT NULL,
  completed_at  TEXT NOT NULL,
  PRIMARY KEY (order_id, step)
);
