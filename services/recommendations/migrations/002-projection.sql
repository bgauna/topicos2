CREATE TABLE app.projection_generation (
  id uuid PRIMARY KEY,
  state text NOT NULL CHECK (state IN ('BUILDING','ACTIVE','RETIRED','ABANDONED')),
  journal_position bigint NOT NULL,
  gap bigint NOT NULL,
  capture_seq bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX projection_single_active ON app.projection_generation(state) WHERE state='ACTIVE';

CREATE TABLE app.projection_snapshot (
  generation uuid NOT NULL REFERENCES app.projection_generation(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('catalog','purchase')),
  snapshot_id uuid NOT NULL,
  cursor uuid,
  manifest jsonb NOT NULL,
  verified boolean NOT NULL DEFAULT false,
  PRIMARY KEY(generation,kind)
);

CREATE TABLE app.projection_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  active uuid REFERENCES app.projection_generation(id),
  epoch bigint NOT NULL DEFAULT 0,
  position bigint NOT NULL DEFAULT 0,
  stream_created text,
  stream_seq bigint NOT NULL DEFAULT 0,
  backlog_since timestamptz,
  gap bigint NOT NULL DEFAULT 0,
  checked_at timestamptz,
  last_promoted timestamptz,
  healthy boolean NOT NULL DEFAULT false,
  history_floor timestamptz NOT NULL DEFAULT '-infinity'
);
INSERT INTO app.projection_control(singleton) VALUES(true);

CREATE TABLE app.projection_inbox (
  event_id uuid PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX projection_inbox_age ON app.projection_inbox(applied_at);
CREATE TABLE app.projection_journal (
  position bigint PRIMARY KEY,
  kind text NOT NULL CHECK(kind IN ('catalog','purchase')),
  payload jsonb NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE app.projection_quarantine (
  stream_seq bigint PRIMARY KEY,
  reason text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE app.projected_catalog (
  generation uuid REFERENCES app.projection_generation(id),
  id uuid NOT NULL,
  revision bigint NOT NULL,
  state text NOT NULL,
  category text NOT NULL,
  title text,
  starts_at timestamptz,
  PRIMARY KEY(generation,id)
);
CREATE INDEX projection_category ON app.projected_catalog(generation,category) WHERE state='PUBLISHED';
CREATE TABLE app.projected_purchase (
  generation uuid REFERENCES app.projection_generation(id),
  purchase_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  event_id uuid NOT NULL,
  confirmed_at timestamptz NOT NULL,
  PRIMARY KEY(generation,purchase_id)
);
CREATE INDEX projection_purchase_age ON app.projected_purchase(confirmed_at);
GRANT SELECT,INSERT,UPDATE,DELETE ON
  app.projection_control,app.projection_generation,app.projection_snapshot,app.projection_inbox,app.projection_journal,
  app.projection_quarantine,app.projected_catalog,app.projected_purchase TO recommendations_runtime;
