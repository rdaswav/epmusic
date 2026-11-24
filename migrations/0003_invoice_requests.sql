-- C-08: abuse guard for /api/invoice-request. One row per accepted request
-- (after Turnstile and validation). Email and IP are stored as SHA-256 hex,
-- only to be counted: at most N requests per email or IP per hour.
CREATE TABLE invoice_requests (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  email_hash  TEXT NOT NULL,
  ip_hash     TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_invoice_requests_email ON invoice_requests (email_hash, created_at);
CREATE INDEX idx_invoice_requests_ip ON invoice_requests (ip_hash, created_at);
