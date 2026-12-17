CREATE SCHEMA IF NOT EXISTS export_snapshot;
REVOKE ALL ON SCHEMA export_snapshot FROM PUBLIC;
GRANT USAGE ON SCHEMA export_snapshot TO :"exporter";
CREATE TABLE IF NOT EXISTS export_snapshot.manifest (
  id uuid PRIMARY KEY,
  taken_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  rows integer NOT NULL,
  bytes integer NOT NULL,
  digest text NOT NULL
);
CREATE TABLE IF NOT EXISTS export_snapshot.rate (
  id integer PRIMARY KEY CHECK(id=1), next_page_at timestamptz NOT NULL
);
INSERT INTO export_snapshot.rate VALUES(1,'-infinity') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS export_snapshot.row (
  snapshot_id uuid NOT NULL REFERENCES export_snapshot.manifest(id),
  ordinal integer NOT NULL,
  cursor uuid NOT NULL UNIQUE,
  payload text NOT NULL,
  PRIMARY KEY (snapshot_id,ordinal)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON export_snapshot.manifest, export_snapshot.row TO :"exporter";
GRANT SELECT, UPDATE ON export_snapshot.rate TO :"exporter";
REVOKE ALL ON SCHEMA export_snapshot FROM :"runtime";
CREATE INDEX IF NOT EXISTS snapshot_pending_outbox ON app.outbox(occurred_at) WHERE sent_at IS NULL;
GRANT SELECT (occurred_at, sent_at) ON app.outbox TO :"exporter";
