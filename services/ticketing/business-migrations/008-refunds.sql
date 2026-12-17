ALTER TABLE app.ticket DROP CONSTRAINT ticket_state_check;
ALTER TABLE app.ticket ADD COLUMN invalidated_at timestamptz;
ALTER TABLE app.ticket ADD COLUMN legacy_refund_review boolean NOT NULL DEFAULT true;
ALTER TABLE app.ticket ALTER COLUMN legacy_refund_review SET DEFAULT false;
ALTER TABLE app.ticket ADD CONSTRAINT ticket_state_check CHECK (
  (state = 'ACTIVE' AND invalidated_at IS NULL)
  OR (state = 'INVALIDATED' AND invalidated_at IS NOT NULL AND invalidated_at >= issued_at)
);

ALTER TABLE app.event_sale
  ADD COLUMN refund_starts_at timestamptz(3),
  ADD COLUMN refund_date_revision bigint CHECK (refund_date_revision > 0),
  ADD COLUMN refund_date_operation uuid,
  ADD CONSTRAINT refund_date_pair CHECK (
    (refund_starts_at IS NULL) = (refund_date_revision IS NULL)
  );

CREATE TABLE app.refund_date_receipt (
  operation_id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES app.event_sale(event_id),
  old_revision bigint NOT NULL CHECK (old_revision > 0),
  new_revision bigint NOT NULL CHECK (new_revision = old_revision + 1),
  generation bigint NOT NULL CHECK (generation >= 0),
  old_starts_at timestamptz(3) NOT NULL,
  starts_at timestamptz(3) NOT NULL,
  state text NOT NULL DEFAULT 'FENCED' CHECK (state IN ('FENCED','APPLIED','ABORTED')),
  UNIQUE (event_id,operation_id)
);
ALTER TABLE app.event_sale ADD FOREIGN KEY (event_id,refund_date_operation)
  REFERENCES app.refund_date_receipt(event_id,operation_id);
CREATE UNIQUE INDEX refund_date_active_revision ON app.refund_date_receipt(event_id,old_revision,new_revision)
  WHERE state<>'ABORTED';

CREATE TABLE app.refund_request (
  id uuid PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES app.ticket(id),
  starts_at timestamptz(3) NOT NULL,
  event_revision bigint NOT NULL CHECK (event_revision > 0),
  requested_at timestamptz(3) NOT NULL,
  state text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING','APPROVED','REJECTED')),
  decided_at timestamptz(3),
  decided_by uuid,
  reason text CHECK (reason IN ('ELIGIBLE','NOT_ELIGIBLE','INCONSISTENT')),
  CHECK (requested_at <= starts_at - interval '24 hours'),
  CHECK (
    (state='PENDING' AND decided_at IS NULL AND decided_by IS NULL AND reason IS NULL)
    OR (state<>'PENDING' AND decided_at >= requested_at AND decided_at IS NOT NULL
        AND decided_by IS NOT NULL AND reason IS NOT NULL)
  ),
  UNIQUE (id,ticket_id)
);
CREATE UNIQUE INDEX refund_pending_ticket ON app.refund_request(ticket_id) WHERE state='PENDING';
CREATE INDEX refund_ticket_history ON app.refund_request(ticket_id, requested_at DESC, id);
CREATE INDEX refund_admin_history ON app.refund_request(state, requested_at, id);
CREATE INDEX refund_history ON app.refund_request(requested_at, id);
CREATE INDEX refund_reservation_lines_zone ON app.reservation_line(zone_id, id);
CREATE INDEX refund_legacy_tickets ON app.ticket(id) WHERE legacy_refund_review;

CREATE TABLE app.refund_legacy_review (
  ticket_id uuid PRIMARY KEY REFERENCES app.ticket(id),
  outcome text NOT NULL CHECK (outcome IN ('MATCHED','INCONSISTENT')),
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE app.refund_request_key (
  actor_id uuid NOT NULL,
  key text NOT NULL CHECK (key ~ '^[!-~]{1,128}$'),
  ticket_id uuid NOT NULL REFERENCES app.ticket(id),
  refund_id uuid,
  retain_until timestamptz NOT NULL,
  PRIMARY KEY (actor_id,key),
  FOREIGN KEY (refund_id,ticket_id) REFERENCES app.refund_request(id,ticket_id)
);
CREATE INDEX refund_key_retention ON app.refund_request_key(retain_until);

CREATE TABLE app.refund_reimbursement (
  refund_id uuid PRIMARY KEY,
  ticket_id uuid NOT NULL UNIQUE,
  unit_minor bigint NOT NULL CHECK (unit_minor > 0),
  currency text NOT NULL CHECK (currency='ARS'),
  scale smallint NOT NULL CHECK (scale=2),
  confirmed_at timestamptz(3) NOT NULL,
  FOREIGN KEY (refund_id,ticket_id) REFERENCES app.refund_request(id,ticket_id)
);

CREATE TABLE app.refund_outbox (
  event_id uuid PRIMARY KEY,
  type text NOT NULL CHECK (type='RefundConfirmed'),
  version integer NOT NULL CHECK (version=1),
  aggregate_id uuid NOT NULL UNIQUE REFERENCES app.refund_reimbursement(refund_id),
  revision bigint NOT NULL CHECK (revision=1),
  occurred_at timestamptz NOT NULL,
  correlation_id uuid NOT NULL,
  causation_id uuid,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  state text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING','CLAIMED','SENT')),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
  claim_token uuid,
  lease_until timestamptz,
  sent_at timestamptz,
  CHECK (event_id <> aggregate_id),
  CHECK ((state='PENDING' AND claim_token IS NULL AND lease_until IS NULL AND sent_at IS NULL)
    OR (state='CLAIMED' AND claim_token IS NOT NULL AND lease_until IS NOT NULL AND sent_at IS NULL)
    OR (state='SENT' AND claim_token IS NULL AND lease_until IS NULL AND sent_at IS NOT NULL))
);
CREATE INDEX refund_outbox_pending ON app.refund_outbox(next_attempt_at,event_id) WHERE state='PENDING';
CREATE INDEX refund_outbox_lease ON app.refund_outbox(lease_until,event_id) WHERE state='CLAIMED';

GRANT UPDATE (state,invalidated_at) ON app.ticket TO ticketing_runtime;
GRANT SELECT, INSERT ON app.refund_legacy_review TO ticketing_runtime;
GRANT UPDATE (refund_starts_at,refund_date_revision,refund_date_operation) ON app.event_sale TO ticketing_runtime;
GRANT SELECT, INSERT ON app.refund_date_receipt, app.refund_request, app.refund_reimbursement, app.refund_outbox TO ticketing_runtime;
GRANT UPDATE (state) ON app.refund_date_receipt TO ticketing_runtime;
GRANT UPDATE (state,decided_at,decided_by,reason) ON app.refund_request TO ticketing_runtime;
GRANT SELECT, INSERT, DELETE ON app.refund_request_key TO ticketing_runtime;
GRANT UPDATE (refund_id,retain_until) ON app.refund_request_key TO ticketing_runtime;

-- The worker can transition delivery metadata without editing the stored fact.
CREATE FUNCTION app.claim_refund_outbox(batch_size integer)
RETURNS SETOF app.refund_outbox
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $claim$
  WITH tick AS MATERIALIZED (SELECT clock_timestamp() AS at),
  candidate AS MATERIALIZED (
    SELECT o.event_id
    FROM app.refund_outbox AS o, tick
    WHERE (o.state = 'PENDING' AND o.next_attempt_at <= tick.at)
       OR (o.state = 'CLAIMED' AND o.lease_until <= tick.at)
    ORDER BY CASE WHEN o.state = 'CLAIMED' THEN o.lease_until
                  ELSE o.next_attempt_at END, o.event_id
    LIMIT LEAST(GREATEST(batch_size, 0), 8)
    FOR UPDATE OF o SKIP LOCKED
  )
  UPDATE app.refund_outbox AS o
  SET state = 'CLAIMED', claim_token = gen_random_uuid(),
      lease_until = tick.at + interval '30 seconds',
      attempts = LEAST(o.attempts::bigint + 1, 2147483647)::integer
  FROM candidate, tick
  WHERE o.event_id = candidate.event_id
  RETURNING o.*;
$claim$;

CREATE FUNCTION app.settle_refund_outbox(fact_id uuid, token uuid, retry_ms integer)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
SET lock_timeout = '250ms'
AS $settle$
BEGIN
  PERFORM 1 FROM app.refund_outbox AS o
    WHERE o.event_id = fact_id AND o.claim_token = token AND o.state = 'CLAIMED'
    FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

    UPDATE app.refund_outbox AS o
    SET state = CASE WHEN retry_ms IS NULL THEN 'SENT' ELSE 'PENDING' END,
        sent_at = CASE WHEN retry_ms IS NULL THEN clock_timestamp() END,
        next_attempt_at = CASE WHEN retry_ms IS NULL THEN o.next_attempt_at
                               ELSE clock_timestamp() + LEAST(GREATEST(retry_ms, 1), 60000)
                                    * interval '1 millisecond' END,
        claim_token = NULL, lease_until = NULL
    WHERE o.event_id = fact_id AND o.lease_until > clock_timestamp();
  RETURN FOUND;
END;
$settle$;

REVOKE ALL ON FUNCTION app.claim_refund_outbox(integer), app.settle_refund_outbox(uuid, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.claim_refund_outbox(integer), app.settle_refund_outbox(uuid, uuid, integer) TO ticketing_runtime;
