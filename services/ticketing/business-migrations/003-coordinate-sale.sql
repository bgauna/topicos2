CREATE TABLE app.sale_command (
  command_id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES app.event_sale(event_id),
  operation_id uuid NOT NULL,
  generation bigint NOT NULL CHECK (generation > 0),
  phase text NOT NULL CHECK (phase IN ('PREPARE','OPEN')),
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
  applied_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (event_id, generation, phase)
);
REVOKE ALL ON app.sale_command FROM ticketing_runtime;
GRANT SELECT, INSERT ON app.sale_command TO ticketing_runtime;
GRANT UPDATE (generation, gate, prepared_revision, authorized_revision, open_evidence)
  ON app.event_sale TO ticketing_runtime;
GRANT SELECT (id, state) ON app.reservation TO ticketing_runtime;
