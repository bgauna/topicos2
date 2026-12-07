ALTER TABLE app.payment_attempt ADD CONSTRAINT ticketing_attempt_digest CHECK (digest ~ '^[0-9a-f]{64}$');
ALTER TABLE app.payment_attempt ADD CONSTRAINT ticketing_attempt_case CHECK (contract_version=1 AND simulation_case IN ('APPROVAL_PATH','DECLINE_PATH'));
CREATE INDEX ticketing_purchase_customer_idx ON app.purchase (customer_id, confirmed_at, id);
CREATE INDEX ticketing_purchase_event_idx ON app.purchase (event_id, confirmed_at, id);
CREATE INDEX ticketing_purchase_line_parent_idx ON app.purchase_line (purchase_id, id);

CREATE TABLE app.ticket (
  id uuid PRIMARY KEY,
  purchase_line_id uuid NOT NULL REFERENCES app.purchase_line(id),
  unit_ordinal integer NOT NULL CHECK (unit_ordinal > 0),
  state text NOT NULL DEFAULT 'ACTIVE' CHECK (state = 'ACTIVE'),
  issued_at timestamptz(3) NOT NULL,
  UNIQUE (purchase_line_id, unit_ordinal)
);

CREATE TABLE app.idempotency (
  actor_id uuid NOT NULL,
  operation text NOT NULL,
  key text NOT NULL CHECK (key ~ '^[!-~]{1,128}$'),
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  retain_until timestamptz,
  state text NOT NULL DEFAULT 'CLAIMED' CHECK (state IN ('CLAIMED','COMPLETED')),
  result_code integer,
  result_ref uuid REFERENCES app.purchase(id),
  PRIMARY KEY (actor_id, operation, key),
  CHECK ((state='CLAIMED' AND completed_at IS NULL AND retain_until IS NULL AND result_code IS NULL AND result_ref IS NULL)
    OR (state='COMPLETED' AND completed_at IS NOT NULL AND completed_at >= created_at AND retain_until IS NOT NULL AND retain_until > completed_at
      AND result_code IS NOT NULL AND ((result_code=201 AND result_ref IS NOT NULL) OR (result_code=422 AND result_ref IS NULL))))
);
CREATE INDEX ticketing_idempotency_retention_idx ON app.idempotency (retain_until, actor_id, operation, key) WHERE state='COMPLETED';

CREATE TABLE app.outbox (
  event_id uuid PRIMARY KEY,
  type text NOT NULL CHECK (type='PurchaseConfirmed'),
  version integer NOT NULL CHECK (version=1),
  aggregate_id uuid NOT NULL REFERENCES app.purchase(id),
  revision bigint CHECK (revision > 0),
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
  UNIQUE (aggregate_id, type, version),
  CHECK (event_id <> aggregate_id),
  CHECK ((state='PENDING' AND claim_token IS NULL AND lease_until IS NULL AND sent_at IS NULL)
    OR (state='CLAIMED' AND claim_token IS NOT NULL AND lease_until IS NOT NULL AND sent_at IS NULL)
    OR (state='SENT' AND claim_token IS NULL AND lease_until IS NULL AND sent_at IS NOT NULL))
);
CREATE INDEX ticketing_outbox_pending_idx ON app.outbox (state, next_attempt_at, event_id) WHERE state='PENDING';

REVOKE ALL ON app.ticket, app.idempotency, app.outbox FROM ticketing_runtime;
GRANT SELECT, INSERT ON app.payment_attempt, app.purchase, app.purchase_line, app.ticket, app.outbox TO ticketing_runtime;
GRANT SELECT, INSERT, DELETE ON app.idempotency TO ticketing_runtime;
GRANT UPDATE (completed_at, retain_until, state, result_code, result_ref) ON app.idempotency TO ticketing_runtime;
GRANT UPDATE (purchase_line_id) ON app.seat_occupancy TO ticketing_runtime;
GRANT UPDATE (sold_count) ON app.zone TO ticketing_runtime;
