CREATE TABLE app.sse_lease (
  connection_id uuid PRIMARY KEY,
  instance_id uuid NOT NULL,
  gateway_id uuid NOT NULL,
  fence uuid NOT NULL,
  customer_id uuid NOT NULL,
  event_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  generation bigint NOT NULL CHECK(generation>0),
  lease_until timestamptz NOT NULL,
  deadline timestamptz NOT NULL,
  last_observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(lease_until<=deadline)
);
CREATE INDEX sse_expiry ON app.sse_lease(lease_until);
CREATE INDEX sse_owner_event ON app.sse_lease(customer_id,event_id);
CREATE TABLE app.sse_rate (
  kind text PRIMARY KEY,
  maximum integer NOT NULL CHECK(maximum BETWEEN 1 AND 80),
  admitted_at timestamptz[] NOT NULL DEFAULT '{}',
  CHECK(cardinality(admitted_at)<=maximum)
);
INSERT INTO app.sse_rate(kind,maximum) VALUES
  ('open',20),('snapshot',20),('position',20),('renew',8),
  ('identity_open',20),('identity_periodic',40),('identity_emit',20);
CREATE TABLE app.sse_sweep (
  singleton boolean PRIMARY KEY CHECK(singleton),
  next_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO app.sse_sweep(singleton) VALUES(true);
REVOKE ALL ON app.sse_lease,app.sse_rate,app.sse_sweep FROM PUBLIC,waiting_room_runtime;
GRANT SELECT,INSERT,DELETE ON app.sse_lease TO waiting_room_runtime;
GRANT UPDATE(lease_until,last_observed_at) ON app.sse_lease TO waiting_room_runtime;
GRANT SELECT ON app.sse_rate,app.sse_sweep TO waiting_room_runtime;
GRANT UPDATE(admitted_at) ON app.sse_rate TO waiting_room_runtime;
GRANT UPDATE(next_at) ON app.sse_sweep TO waiting_room_runtime;
CREATE FUNCTION app.notify_queue_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('queue_revision',json_build_object('eventId',NEW.event_id,'revision',NEW.revision::text)::text);
  RETURN NEW;
END;
$$;
CREATE TRIGGER queue_revision_notice AFTER UPDATE OF revision ON app.queue
FOR EACH ROW WHEN (OLD.revision IS DISTINCT FROM NEW.revision)
EXECUTE FUNCTION app.notify_queue_revision();
