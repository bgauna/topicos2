CREATE TABLE app.mass_cursor (
  event_id uuid NOT NULL REFERENCES app.mass_mode(event_id),
  generation bigint NOT NULL CHECK (generation>0),
  phase text NOT NULL CHECK (phase IN ('RESERVATION','CONFIRMATION')),
  next_seq bigint NOT NULL DEFAULT 1 CHECK (next_seq>0),
  last_received bigint NOT NULL DEFAULT 0 CHECK (last_received>=0),
  next_check_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  debt_since timestamptz,
  fence uuid,
  lease_until timestamptz,
  lease_kind text CHECK (lease_kind IN ('WORK','REPAIR')),
  CHECK ((fence IS NULL)=(lease_until IS NULL) AND (fence IS NULL)=(lease_kind IS NULL)),
  PRIMARY KEY(event_id,generation,phase)
);
CREATE INDEX mass_cursor_due ON app.mass_cursor(next_check_at,event_id,generation,phase);
CREATE TABLE app.mass_work (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL,
  generation bigint NOT NULL,
  phase text NOT NULL,
  seq bigint NOT NULL CHECK(seq>0),
  turn_id uuid NOT NULL REFERENCES app.mass_permit(turn_id),
  actor_id uuid NOT NULL,
  auth_version bigint NOT NULL CHECK(auth_version>0),
  auth_until timestamptz NOT NULL,
  reservation_id uuid REFERENCES app.reservation(id),
  attempt_ref uuid,
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL,
  deadline timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  correlation_id uuid NOT NULL,
  request_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','RUNNING','SUCCEEDED','REJECTED','EXPIRED','CANCELLED')),
  first_started_at timestamptz,
  terminal_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
  confirmed_aborts integer NOT NULL DEFAULT 0 CHECK(confirmed_aborts BETWEEN 0 AND 3),
  result jsonb,
  error_code text,
  message_id uuid NOT NULL UNIQUE,
  FOREIGN KEY(event_id,generation,phase) REFERENCES app.mass_cursor(event_id,generation,phase),
  UNIQUE(event_id,generation,phase,seq),
  CHECK ((phase='CONFIRMATION' AND reservation_id IS NOT NULL AND attempt_ref IS NOT NULL)
    OR (phase='RESERVATION' AND reservation_id IS NULL AND attempt_ref IS NULL)),
  CHECK ((state IN ('PENDING','RUNNING'))=(terminal_at IS NULL)),
  CHECK ((state='SUCCEEDED')=(result IS NOT NULL)),
  CHECK ((state IN ('REJECTED','EXPIRED','CANCELLED'))=(error_code IS NOT NULL)),
  CHECK (deadline<=auth_until)
);
CREATE UNIQUE INDEX mass_work_attempt ON app.mass_work(reservation_id,attempt_ref) WHERE phase='CONFIRMATION';
CREATE INDEX mass_work_pending ON app.mass_work(event_id,generation,phase,seq) WHERE terminal_at IS NULL;
CREATE INDEX mass_work_receipt_count ON app.mass_work(event_id,generation);
CREATE TABLE app.mass_work_key (
  actor_id uuid NOT NULL,
  phase text NOT NULL CHECK(phase IN ('RESERVATION','CONFIRMATION')),
  key_digest text NOT NULL CHECK(key_digest ~ '^[a-f0-9]{64}$'),
  work_id uuid NOT NULL REFERENCES app.mass_work(id),
  PRIMARY KEY(actor_id,phase,key_digest)
);
CREATE TABLE app.mass_work_journal (
  event_id uuid NOT NULL,
  generation bigint NOT NULL,
  phase text NOT NULL,
  seq bigint NOT NULL CHECK(seq>0),
  work_id uuid UNIQUE REFERENCES app.mass_work(id),
  turn_id uuid,
  customer_id uuid NOT NULL,
  outcome text NOT NULL CHECK(outcome IN ('SUCCEEDED','REJECTED','EXPIRED','CANCELLED')),
  reason text,
  started_at timestamptz NOT NULL,
  resolved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  fence uuid NOT NULL,
  FOREIGN KEY(event_id,generation,phase) REFERENCES app.mass_cursor(event_id,generation,phase),
  PRIMARY KEY(event_id,generation,phase,seq)
);
CREATE TABLE app.mass_work_outbox (
  message_id uuid PRIMARY KEY REFERENCES app.mass_work(message_id),
  payload jsonb NOT NULL,
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lease_until timestamptz,
  claim_token uuid,
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
  sent_at timestamptz,
  CHECK ((lease_until IS NULL)=(claim_token IS NULL)),
  CHECK (sent_at IS NULL OR claim_token IS NULL)
);
CREATE INDEX mass_work_outbox_due ON app.mass_work_outbox(next_attempt_at,message_id) WHERE sent_at IS NULL;
CREATE TABLE app.mass_repair_quota (
  singleton boolean PRIMARY KEY CHECK(singleton),
  admitted_at timestamptz[] NOT NULL DEFAULT '{}' CHECK(cardinality(admitted_at)<=20)
);
INSERT INTO app.mass_repair_quota(singleton) VALUES(true);
INSERT INTO app.mass_cursor(event_id,generation,phase)
  SELECT event_id,generation,phase FROM app.mass_mode CROSS JOIN (VALUES ('RESERVATION'),('CONFIRMATION')) AS phases(phase) WHERE mode='MASS';
REVOKE ALL ON app.mass_cursor,app.mass_work,app.mass_work_key,app.mass_work_journal,app.mass_work_outbox,app.mass_repair_quota FROM ticketing_runtime;
GRANT SELECT,INSERT ON app.mass_cursor,app.mass_work,app.mass_work_key,app.mass_work_journal,app.mass_work_outbox TO ticketing_runtime;
GRANT UPDATE(next_seq,last_received,next_check_at,debt_since,fence,lease_until,lease_kind) ON app.mass_cursor TO ticketing_runtime;
GRANT UPDATE(state,first_started_at,terminal_at,attempts,confirmed_aborts,result,error_code) ON app.mass_work TO ticketing_runtime;
GRANT UPDATE(next_attempt_at,lease_until,claim_token,attempts,sent_at) ON app.mass_work_outbox TO ticketing_runtime;
GRANT SELECT ON app.mass_repair_quota TO ticketing_runtime;
GRANT UPDATE(admitted_at) ON app.mass_repair_quota TO ticketing_runtime;
CREATE OR REPLACE FUNCTION app.prune_mass_coordination() RETURNS integer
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
      AND p.generation<m.retired_before AND NOT EXISTS (SELECT 1 FROM app.mass_work w WHERE w.turn_id=p.turn_id)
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
