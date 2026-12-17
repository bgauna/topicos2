CREATE TABLE app.refund_date_change (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES app.event(id),
  owner_id uuid NOT NULL,
  actor jsonb NOT NULL CHECK (jsonb_typeof(actor)='object'),
  trace jsonb NOT NULL CHECK (jsonb_typeof(trace)='object'),
  change jsonb NOT NULL CHECK (jsonb_typeof(change)='object'),
  old_revision bigint NOT NULL CHECK (old_revision>0),
  old_starts_at timestamptz(3) NOT NULL,
  generation bigint NOT NULL CHECK (generation>=0),
  phase text NOT NULL DEFAULT 'FENCE' CHECK (phase IN ('FENCE','APPLY','ABORT','DONE')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  result jsonb,
  CHECK ((phase IN ('FENCE','ABORT') AND result IS NULL) OR (phase='APPLY' AND result IS NOT NULL) OR phase='DONE')
);
CREATE UNIQUE INDEX refund_date_active ON app.refund_date_change(event_id) WHERE phase<>'DONE';
CREATE INDEX refund_date_retry ON app.refund_date_change(next_attempt_at,id) WHERE phase<>'DONE';

CREATE FUNCTION app.guard_refund_date_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM app.refund_date_change d WHERE d.event_id=OLD.id AND d.phase<>'DONE'
     AND NOT (d.phase='APPLY' AND OLD.revision=d.old_revision AND NEW.revision=d.old_revision+1
       AND NEW.starts_at=(d.change->>'starts_at')::timestamptz AND NEW.state=OLD.state)
  ) THEN
    RAISE EXCEPTION 'refund date transition pending' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$guard$;
CREATE TRIGGER guard_refund_date_change BEFORE UPDATE ON app.event
FOR EACH ROW EXECUTE FUNCTION app.guard_refund_date_change();

CREATE FUNCTION app.guard_refund_date_intent() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $guard$
BEGIN
  PERFORM 1 FROM app.event WHERE id=NEW.event_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM app.refund_date_change d WHERE d.event_id=NEW.event_id AND d.phase<>'DONE') THEN
    RAISE EXCEPTION 'refund date transition pending' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$guard$;
CREATE TRIGGER guard_refund_date_intent BEFORE INSERT ON app.event_intent
FOR EACH ROW EXECUTE FUNCTION app.guard_refund_date_intent();

GRANT SELECT, INSERT ON app.refund_date_change TO catalog_runtime;
GRANT UPDATE (phase,result,next_attempt_at) ON app.refund_date_change TO catalog_runtime;
