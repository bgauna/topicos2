CREATE TABLE app.mass_mode (
  event_id uuid PRIMARY KEY REFERENCES app.event_sale(event_id),
  generation bigint NOT NULL CHECK (generation>0),
  retired_before bigint NOT NULL DEFAULT 0 CHECK (retired_before BETWEEN 0 AND generation),
  mode text NOT NULL CHECK (mode IN ('CONVENTIONAL','PREPARING','MASS','DRAINING'))
);
CREATE TABLE app.mass_mode_receipt (
  operation_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('PREPARE','OPEN','DRAIN','STOP')),
  event_id uuid NOT NULL REFERENCES app.mass_mode(event_id),
  generation bigint NOT NULL CHECK (generation>0),
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(operation_id,kind)
);
CREATE TABLE app.mass_permit (
  turn_id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES app.mass_mode(event_id),
  customer_id uuid NOT NULL,
  generation bigint NOT NULL CHECK (generation>0),
  arrival_seq bigint NOT NULL CHECK (arrival_seq BETWEEN 1 AND 50000),
  state text NOT NULL CHECK (state IN ('INSTALLED','BOUND','REVOKED','EXPIRED','CONSUMED')),
  valid_until timestamptz(3),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision>0),
  reservation_id uuid UNIQUE REFERENCES app.reservation(id),
  reservation_digest text CHECK (reservation_digest ~ '^[0-9a-f]{64}$'),
  terminal_at timestamptz,
  CHECK ((state IN ('INSTALLED','BOUND') AND terminal_at IS NULL AND valid_until IS NOT NULL)
     OR (state IN ('REVOKED','EXPIRED','CONSUMED') AND terminal_at IS NOT NULL)),
  CHECK ((reservation_id IS NULL)=(reservation_digest IS NULL)),
  CHECK (state NOT IN ('BOUND','CONSUMED') OR reservation_id IS NOT NULL),
  UNIQUE(event_id,generation,arrival_seq)
);
CREATE INDEX mass_permit_live ON app.mass_permit(event_id,generation,valid_until)
  WHERE state IN ('INSTALLED','BOUND');
REVOKE ALL ON app.mass_mode,app.mass_mode_receipt,app.mass_permit FROM ticketing_runtime;
GRANT SELECT,INSERT ON app.mass_mode,app.mass_mode_receipt,app.mass_permit TO ticketing_runtime;
GRANT UPDATE (generation,retired_before,mode) ON app.mass_mode TO ticketing_runtime;
GRANT UPDATE (state,revision,terminal_at,reservation_id,reservation_digest) ON app.mass_permit TO ticketing_runtime;

CREATE INDEX mass_permit_cleanup ON app.mass_permit(terminal_at,turn_id)
  WHERE terminal_at IS NOT NULL AND reservation_id IS NULL;
CREATE INDEX mass_receipt_cleanup ON app.mass_mode_receipt(created_at,operation_id,kind);
CREATE TABLE app.mass_coordination_cleanup (
  singleton boolean PRIMARY KEY CHECK(singleton),
  next_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO app.mass_coordination_cleanup(singleton) VALUES(true);
REVOKE ALL ON app.mass_coordination_cleanup FROM ticketing_runtime;
CREATE FUNCTION app.prune_mass_coordination() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE removed integer;
DECLARE receipts integer;
BEGIN
  UPDATE app.mass_coordination_cleanup SET next_at=clock_timestamp()+interval '1 second'
  WHERE singleton AND next_at<=clock_timestamp();
  IF NOT FOUND THEN RETURN 0; END IF;
  WITH candidates AS (
    SELECT p.turn_id FROM app.mass_permit p JOIN app.mass_mode m USING(event_id)
    WHERE p.reservation_id IS NULL AND p.terminal_at<clock_timestamp()-interval '30 days'
      AND p.generation<m.retired_before
    ORDER BY p.terminal_at,p.turn_id LIMIT 100 FOR UPDATE OF p SKIP LOCKED
  )
  DELETE FROM app.mass_permit p USING candidates c WHERE p.turn_id=c.turn_id;
  GET DIAGNOSTICS removed = ROW_COUNT;
  WITH candidates AS (
    SELECT r.operation_id,r.kind FROM app.mass_mode_receipt r JOIN app.mass_mode m USING(event_id)
    WHERE r.created_at<clock_timestamp()-interval '30 days' AND r.generation<m.retired_before
    ORDER BY r.created_at,r.operation_id,r.kind LIMIT (100-removed) FOR UPDATE OF r SKIP LOCKED
  )
  DELETE FROM app.mass_mode_receipt r USING candidates c WHERE r.operation_id=c.operation_id AND r.kind=c.kind;
  GET DIAGNOSTICS receipts = ROW_COUNT;
  RETURN removed+receipts;
END;
$$;
REVOKE ALL ON FUNCTION app.prune_mass_coordination() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.prune_mass_coordination() TO ticketing_runtime;
