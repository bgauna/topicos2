CREATE TABLE app.queue (
  event_id uuid PRIMARY KEY,
  generation bigint NOT NULL DEFAULT 0 CHECK (generation>=0),
  retired_before bigint NOT NULL DEFAULT 0 CHECK (retired_before BETWEEN 0 AND generation),
  mode text NOT NULL DEFAULT 'CONVENTIONAL'
    CHECK (mode IN ('CONVENTIONAL','PREPARING','MASS','DRAINING')),
  capacity integer NOT NULL DEFAULT 500 CHECK (capacity BETWEEN 1 AND 800),
  occupied integer NOT NULL DEFAULT 0 CHECK (occupied BETWEEN 0 AND capacity),
  arrival_seq bigint NOT NULL DEFAULT 0 CHECK (arrival_seq BETWEEN 0 AND 50000),
  revision bigint NOT NULL DEFAULT 0 CHECK (revision>=0),
  operation_id uuid,
  next_check_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lease_until timestamptz,
  fence uuid,
  CHECK ((lease_until IS NULL)=(fence IS NULL))
);
CREATE INDEX waiting_due_event ON app.queue(next_check_at,event_id) WHERE mode<>'CONVENTIONAL';

CREATE TABLE app.entry (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES app.queue(event_id),
  customer_id uuid NOT NULL,
  generation bigint NOT NULL CHECK (generation>0),
  arrival_seq bigint NOT NULL CHECK (arrival_seq BETWEEN 1 AND 50000),
  state text NOT NULL DEFAULT 'WAITING'
    CHECK (state IN ('WAITING','OFFERING','TURNED','ABANDONED','EXPIRED','CANCELLED','COMPLETED')),
  turn_id uuid UNIQUE,
  offered_at timestamptz,
  owner_revision bigint NOT NULL DEFAULT 0 CHECK (owner_revision>=0),
  valid_until timestamptz,
  leave_requested boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  terminal_at timestamptz,
  CHECK ((state IN ('WAITING','OFFERING','TURNED'))=(terminal_at IS NULL)),
  CHECK (state<>'WAITING' OR turn_id IS NULL),
  CHECK (state NOT IN ('OFFERING','TURNED') OR turn_id IS NOT NULL),
  CHECK ((turn_id IS NULL)=(offered_at IS NULL)),
  CHECK (state<>'TURNED' OR valid_until IS NOT NULL),
  UNIQUE(event_id,generation,arrival_seq)
);
CREATE UNIQUE INDEX waiting_entry_active_owner ON app.entry(event_id,customer_id) WHERE terminal_at IS NULL;
CREATE UNIQUE INDEX waiting_one_unacknowledged ON app.entry(event_id) WHERE state='OFFERING';
CREATE INDEX waiting_fifo ON app.entry(event_id,generation,arrival_seq) WHERE terminal_at IS NULL;
CREATE INDEX waiting_entry_owner_history ON app.entry(event_id,customer_id,generation DESC,arrival_seq DESC);
CREATE TABLE app.mode_operation (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES app.queue(event_id),
  actor uuid,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  expected_generation bigint NOT NULL,
  generation bigint NOT NULL,
  phase text NOT NULL CHECK (phase IN ('PREPARE','OPEN','DRAIN','STOP','COMPLETED','REJECTED')),
  result jsonb,
  terminal_at timestamptz,
  CHECK ((phase IN ('COMPLETED','REJECTED'))=(terminal_at IS NOT NULL)),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX waiting_mode_pending ON app.mode_operation(event_id) WHERE phase NOT IN ('COMPLETED','REJECTED');
CREATE TABLE app.coordination_quota (
  singleton boolean PRIMARY KEY CHECK(singleton),
  admitted_at timestamptz[] NOT NULL DEFAULT '{}' CHECK(cardinality(admitted_at)<=20)
);
INSERT INTO app.coordination_quota(singleton) VALUES(true);
REVOKE ALL ON app.queue,app.entry,app.mode_operation,app.coordination_quota FROM waiting_room_runtime;
GRANT SELECT,INSERT ON app.queue,app.entry,app.mode_operation TO waiting_room_runtime;
GRANT SELECT ON app.coordination_quota TO waiting_room_runtime;
GRANT UPDATE(generation,retired_before,mode,capacity,occupied,arrival_seq,revision,operation_id,next_check_at,lease_until,fence) ON app.queue TO waiting_room_runtime;
GRANT UPDATE(state,turn_id,offered_at,owner_revision,valid_until,leave_requested,terminal_at) ON app.entry TO waiting_room_runtime;
GRANT UPDATE(phase,result,terminal_at) ON app.mode_operation TO waiting_room_runtime;
GRANT UPDATE(admitted_at) ON app.coordination_quota TO waiting_room_runtime;

CREATE INDEX waiting_entry_cleanup ON app.entry(terminal_at,id) WHERE terminal_at IS NOT NULL;
CREATE INDEX waiting_operation_cleanup ON app.mode_operation(terminal_at,id) WHERE terminal_at IS NOT NULL;
CREATE TABLE app.coordination_cleanup (
  singleton boolean PRIMARY KEY CHECK(singleton),
  next_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO app.coordination_cleanup(singleton) VALUES(true);
REVOKE ALL ON app.coordination_cleanup FROM waiting_room_runtime;
CREATE FUNCTION app.prune_waiting_coordination() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE removed integer;
DECLARE receipts integer;
BEGIN
  UPDATE app.coordination_cleanup SET next_at=clock_timestamp()+interval '1 second'
  WHERE singleton AND next_at<=clock_timestamp();
  IF NOT FOUND THEN RETURN 0; END IF;
  WITH candidates AS (
    SELECT e.id FROM app.entry e JOIN app.queue q USING(event_id)
    WHERE e.terminal_at<clock_timestamp()-interval '30 days' AND e.generation<q.retired_before
    ORDER BY e.terminal_at,e.id LIMIT 100 FOR UPDATE OF e SKIP LOCKED
  )
  DELETE FROM app.entry e USING candidates c WHERE e.id=c.id;
  GET DIAGNOSTICS removed = ROW_COUNT;
  WITH candidates AS (
    SELECT o.id FROM app.mode_operation o JOIN app.queue q USING(event_id)
    WHERE o.terminal_at<clock_timestamp()-interval '30 days' AND o.generation<q.retired_before
    ORDER BY o.terminal_at,o.id LIMIT (100-removed) FOR UPDATE OF o SKIP LOCKED
  )
  DELETE FROM app.mode_operation o USING candidates c WHERE o.id=c.id;
  GET DIAGNOSTICS receipts = ROW_COUNT;
  RETURN removed+receipts;
END;
$$;
REVOKE ALL ON FUNCTION app.prune_waiting_coordination() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.prune_waiting_coordination() TO waiting_room_runtime;
