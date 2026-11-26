-- C-13: site reports sent through POST /api/report (design, wording, order, broken).
-- screenshot_key is the private R2 key (reports/<id>/<file>); it is never sent to GitHub or shown to the visitor.
-- issue_url is empty when GitHub was not configured or failed (the report is still emailed).
CREATE TABLE reports (
  id              TEXT PRIMARY KEY,
  type            TEXT NOT NULL,
  message         TEXT NOT NULL,
  page            TEXT NOT NULL,
  viewport        TEXT,
  name            TEXT,
  screenshot_key  TEXT,
  issue_url       TEXT,
  created_at      TEXT NOT NULL
);
