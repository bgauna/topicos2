CREATE TABLE app.event_sale (
  event_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  generation bigint NOT NULL DEFAULT 0 CHECK (generation >= 0),
  gate text NOT NULL DEFAULT 'CLOSED' CHECK (gate IN ('CLOSED', 'OPEN')),
  config_revision bigint NOT NULL DEFAULT 0 CHECK (config_revision >= 0),
  prepared_revision bigint CHECK (prepared_revision > 0),
  authorized_revision bigint CHECK (authorized_revision > 0),
  open_evidence jsonb,
  CHECK (gate = 'CLOSED' OR (
    generation > 0 AND prepared_revision IS NOT NULL AND
    authorized_revision IS NOT NULL AND prepared_revision = authorized_revision AND
    open_evidence IS NOT NULL AND jsonb_typeof(open_evidence) = 'object'
  ))
);

CREATE TABLE app.zone (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES app.event_sale(event_id),
  zone_code text NOT NULL CHECK (length(zone_code) BETWEEN 1 AND 64 AND zone_code = btrim(zone_code)),
  mode text NOT NULL CHECK (mode IN ('NUMBERED', 'GENERAL')),
  price_minor bigint NOT NULL CHECK (price_minor > 0),
  currency text NOT NULL DEFAULT 'ARS' CHECK (currency = 'ARS'),
  scale smallint NOT NULL DEFAULT 2 CHECK (scale = 2),
  price_revision bigint NOT NULL DEFAULT 1 CHECK (price_revision > 0),
  capacity integer,
  reserved_count integer,
  sold_count integer,
  UNIQUE (event_id, zone_code),
  UNIQUE (event_id, id, mode),
  CHECK (
    (mode = 'NUMBERED' AND capacity IS NULL AND reserved_count IS NULL AND sold_count IS NULL) OR
    (mode = 'GENERAL' AND capacity IS NOT NULL AND reserved_count IS NOT NULL AND
      sold_count IS NOT NULL AND capacity >= 0 AND reserved_count >= 0 AND sold_count >= 0 AND
      reserved_count::bigint + sold_count::bigint <= capacity)
  )
);

CREATE TABLE app.seat (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL,
  zone_id uuid NOT NULL,
  mode text NOT NULL DEFAULT 'NUMBERED' CHECK (mode = 'NUMBERED'),
  seat_code text NOT NULL CHECK (length(seat_code) BETWEEN 1 AND 64 AND seat_code = btrim(seat_code)),
  enabled boolean NOT NULL,
  UNIQUE (zone_id, seat_code),
  UNIQUE (event_id, zone_id, id),
  FOREIGN KEY (event_id, zone_id, mode) REFERENCES app.zone(event_id, id, mode)
);

CREATE TABLE app.reservation (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES app.event_sale(event_id),
  customer_id uuid NOT NULL,
  state text NOT NULL CHECK (state IN ('HELD', 'CONFIRMED', 'EXPIRED')),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  transitioned_at timestamptz,
  UNIQUE (id, event_id),
  UNIQUE (id, event_id, customer_id),
  CHECK (expires_at > created_at)
);

CREATE INDEX ticketing_reservation_held_idx
  ON app.reservation(expires_at, id) WHERE state = 'HELD';

CREATE TABLE app.reservation_line (
  id uuid PRIMARY KEY,
  reservation_id uuid NOT NULL,
  event_id uuid NOT NULL,
  zone_id uuid NOT NULL,
  mode text NOT NULL CHECK (mode IN ('NUMBERED', 'GENERAL')),
  quantity integer NOT NULL CHECK (quantity > 0),
  price_revision bigint NOT NULL CHECK (price_revision > 0),
  unit_minor bigint NOT NULL CHECK (unit_minor > 0),
  currency text NOT NULL DEFAULT 'ARS' CHECK (currency = 'ARS'),
  scale smallint NOT NULL DEFAULT 2 CHECK (scale = 2),
  seat_id uuid,
  UNIQUE (id, seat_id),
  UNIQUE (reservation_id, id),
  FOREIGN KEY (reservation_id, event_id) REFERENCES app.reservation(id, event_id),
  FOREIGN KEY (event_id, zone_id, mode) REFERENCES app.zone(event_id, id, mode),
  FOREIGN KEY (event_id, zone_id, seat_id) REFERENCES app.seat(event_id, zone_id, id),
  CHECK (
    (mode = 'NUMBERED' AND seat_id IS NOT NULL AND quantity = 1) OR
    (mode = 'GENERAL' AND seat_id IS NULL)
  )
);

-- Relational prerequisites of SOLD. G07 has no production writer for these rows.
CREATE TABLE app.payment_attempt (
  id uuid PRIMARY KEY,
  reservation_id uuid NOT NULL REFERENCES app.reservation(id),
  attempt_ref uuid NOT NULL,
  digest text NOT NULL,
  contract_version integer NOT NULL CHECK (contract_version > 0),
  simulation_case text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('APPROVED', 'REJECTED')),
  decided_at timestamptz NOT NULL,
  UNIQUE (reservation_id, attempt_ref),
  UNIQUE (reservation_id, id)
);

CREATE TABLE app.purchase (
  id uuid PRIMARY KEY,
  reservation_id uuid NOT NULL UNIQUE,
  approved_attempt_id uuid NOT NULL UNIQUE,
  event_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  total_minor bigint NOT NULL CHECK (total_minor > 0),
  currency text NOT NULL DEFAULT 'ARS' CHECK (currency = 'ARS'),
  scale smallint NOT NULL DEFAULT 2 CHECK (scale = 2),
  confirmed_at timestamptz NOT NULL,
  UNIQUE (id, reservation_id),
  FOREIGN KEY (reservation_id, event_id, customer_id)
    REFERENCES app.reservation(id, event_id, customer_id),
  FOREIGN KEY (reservation_id, approved_attempt_id)
    REFERENCES app.payment_attempt(reservation_id, id)
);

CREATE TABLE app.purchase_line (
  id uuid PRIMARY KEY,
  purchase_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  reservation_line_id uuid NOT NULL UNIQUE,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_minor bigint NOT NULL CHECK (unit_minor > 0),
  line_minor bigint NOT NULL CHECK (line_minor > 0 AND line_minor = quantity::numeric * unit_minor),
  currency text NOT NULL DEFAULT 'ARS' CHECK (currency = 'ARS'),
  scale smallint NOT NULL DEFAULT 2 CHECK (scale = 2),
  description text NOT NULL,
  UNIQUE (id, reservation_line_id),
  FOREIGN KEY (purchase_id, reservation_id) REFERENCES app.purchase(id, reservation_id),
  FOREIGN KEY (reservation_id, reservation_line_id)
    REFERENCES app.reservation_line(reservation_id, id)
);

CREATE TABLE app.seat_occupancy (
  seat_id uuid PRIMARY KEY REFERENCES app.seat(id),
  reservation_line_id uuid NOT NULL UNIQUE,
  state text NOT NULL CHECK (state IN ('HELD', 'SOLD')),
  purchase_line_id uuid UNIQUE,
  FOREIGN KEY (reservation_line_id, seat_id) REFERENCES app.reservation_line(id, seat_id),
  FOREIGN KEY (purchase_line_id, reservation_line_id) REFERENCES app.purchase_line(id, reservation_line_id),
  CHECK (
    (state = 'HELD' AND purchase_line_id IS NULL) OR
    (state = 'SOLD' AND purchase_line_id IS NOT NULL)
  )
);

CREATE FUNCTION app.initialize_zone_counts() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_user = 'ticketing_runtime' AND NEW.mode = 'GENERAL' THEN
    NEW.reserved_count := 0;
    NEW.sold_count := 0;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER initialize_zone_counts BEFORE INSERT ON app.zone
  FOR EACH ROW EXECUTE FUNCTION app.initialize_zone_counts();


-- Provisioning grants default DML on tables. Restrict this migration to G07.
REVOKE ALL ON app.event_sale, app.zone, app.seat, app.reservation, app.reservation_line,
  app.payment_attempt, app.purchase, app.purchase_line, app.seat_occupancy FROM ticketing_runtime;
GRANT SELECT ON app.event_sale, app.zone, app.seat, app.seat_occupancy,
  app.reservation_line TO ticketing_runtime;
GRANT INSERT (event_id, owner_id), UPDATE (config_revision) ON app.event_sale TO ticketing_runtime;
GRANT INSERT (id, event_id, zone_code, mode, price_minor, capacity),
  UPDATE (price_minor, price_revision, capacity),
  DELETE ON app.zone TO ticketing_runtime;
GRANT INSERT (id, event_id, zone_id, seat_code, enabled),
  UPDATE (enabled), DELETE ON app.seat TO ticketing_runtime;
