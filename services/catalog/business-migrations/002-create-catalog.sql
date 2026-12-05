CREATE TABLE app.event (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  title text NOT NULL CHECK (btrim(title) <> '' AND char_length(title) <= 120),
  description text NOT NULL CHECK (btrim(description) <> '' AND char_length(description) <= 1000),
  category text NOT NULL CHECK (btrim(category) <> '' AND char_length(category) <= 80),
  organizer text NOT NULL CHECK (btrim(organizer) <> '' AND char_length(organizer) <= 120),
  venue text NOT NULL CHECK (btrim(venue) <> '' AND char_length(venue) <= 120),
  starts_at timestamptz(3) NOT NULL CHECK (isfinite(starts_at)),
  display_tz text NOT NULL CHECK (btrim(display_tz) <> '' AND char_length(display_tz) <= 80),
  state text NOT NULL DEFAULT 'DRAFT' CHECK (state IN ('DRAFT','PUBLISHED','CANCELLED','FINISHED')),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  coordination_sequence bigint NOT NULL DEFAULT 0 CHECK (coordination_sequence >= 0)
);
CREATE INDEX catalog_event_owner_id_idx ON app.event (owner_id, id);
CREATE INDEX catalog_event_state_start_idx ON app.event (state, starts_at, id);
CREATE INDEX catalog_event_owner_start_idx ON app.event (owner_id, starts_at, id);
CREATE INDEX catalog_event_start_idx ON app.event (starts_at, id);

CREATE TABLE app.participant (
  event_id uuid NOT NULL REFERENCES app.event (id),
  position smallint NOT NULL CHECK (position BETWEEN 1 AND 10),
  name text NOT NULL CHECK (btrim(name) <> '' AND char_length(name) <= 80),
  PRIMARY KEY (event_id, position)
);

CREATE TABLE app.event_intent (
  operation_id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES app.event (id),
  generation bigint NOT NULL CHECK (generation > 0),
  expected_revision bigint NOT NULL CHECK (expected_revision > 0),
  operation text NOT NULL CHECK (operation IN ('PUBLISH','TEMPORARY_CLOSE','FINISH','CANCEL','CRITICAL_INVENTORY_CHANGE','REOPEN')),
  requester_id uuid NOT NULL,
  requester_role text NOT NULL CHECK (requester_role IN ('EVENT_OWNER','ADMIN')),
  auth_version bigint NOT NULL CHECK (auth_version > 0),
  authorized_at timestamptz NOT NULL CHECK (isfinite(authorized_at)),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  phase text NOT NULL CHECK (phase IN ('ACTIVE','COMPLETED','REJECTED')),
  next_attempt_at timestamptz,
  last_error text,
  command_ids jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(command_ids) = 'object'),
  results jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(results) = 'object'),
  UNIQUE (event_id, generation)
);
CREATE UNIQUE INDEX catalog_intent_active_idx ON app.event_intent (event_id) WHERE phase = 'ACTIVE';
CREATE INDEX catalog_intent_retry_idx ON app.event_intent (phase, next_attempt_at);

CREATE TABLE app.outbox (
  event_id uuid PRIMARY KEY,
  type text NOT NULL CHECK (type = 'CatalogEventRevised'),
  version integer NOT NULL CHECK (version > 0),
  aggregate_id uuid NOT NULL REFERENCES app.event (id),
  revision bigint NOT NULL CHECK (revision > 0),
  occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
  correlation_id uuid NOT NULL,
  causation_id uuid,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  state text NOT NULL DEFAULT 'PENDING',
  next_attempt_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  claim_token uuid,
  lease_until timestamptz,
  sent_at timestamptz,
  CHECK (event_id <> aggregate_id),
  CHECK (
    (state = 'PENDING' AND claim_token IS NULL AND lease_until IS NULL AND sent_at IS NULL) OR
    (state = 'CLAIMED' AND claim_token IS NOT NULL AND lease_until IS NOT NULL AND sent_at IS NULL) OR
    (state = 'SENT' AND claim_token IS NULL AND lease_until IS NULL AND sent_at IS NOT NULL)
  ),
  UNIQUE (aggregate_id, revision)
);
CREATE INDEX catalog_outbox_pending_idx ON app.outbox (state, next_attempt_at, event_id) WHERE state = 'PENDING';
REVOKE INSERT, UPDATE, DELETE ON app.event_intent FROM catalog_runtime;
REVOKE UPDATE, DELETE ON app.outbox FROM catalog_runtime;
REVOKE UPDATE, DELETE ON app.event FROM catalog_runtime;
GRANT UPDATE (title, description, category, organizer, venue, starts_at, display_tz, revision)
  ON app.event TO catalog_runtime;
