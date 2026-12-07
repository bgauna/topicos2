CREATE INDEX outbox_expired_claim_idx ON app.outbox (lease_until, event_id)
  WHERE state = 'CLAIMED';

-- The worker can transition delivery metadata without editing the stored fact.
CREATE FUNCTION app.claim_outbox(batch_size integer)
RETURNS SETOF app.outbox
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $claim$
  WITH tick AS MATERIALIZED (SELECT clock_timestamp() AS at),
  candidate AS MATERIALIZED (
    SELECT o.event_id
    FROM app.outbox AS o, tick
    WHERE (o.state = 'PENDING' AND o.next_attempt_at <= tick.at)
       OR (o.state = 'CLAIMED' AND o.lease_until <= tick.at)
    ORDER BY CASE WHEN o.state = 'CLAIMED' THEN o.lease_until
                  ELSE o.next_attempt_at END, o.event_id
    LIMIT LEAST(GREATEST(batch_size, 0), 8)
    FOR UPDATE OF o SKIP LOCKED
  )
  UPDATE app.outbox AS o
  SET state = 'CLAIMED', claim_token = gen_random_uuid(),
      lease_until = tick.at + interval '30 seconds',
      attempts = LEAST(o.attempts::bigint + 1, 2147483647)::integer
  FROM candidate, tick
  WHERE o.event_id = candidate.event_id
  RETURNING o.*;
$claim$;

CREATE FUNCTION app.settle_outbox(fact_id uuid, token uuid, retry_ms integer)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
SET lock_timeout = '250ms'
AS $settle$
BEGIN
  PERFORM 1 FROM app.outbox AS o
    WHERE o.event_id = fact_id AND o.claim_token = token AND o.state = 'CLAIMED'
    FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

    UPDATE app.outbox AS o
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

REVOKE ALL ON FUNCTION app.claim_outbox(integer), app.settle_outbox(uuid, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.claim_outbox(integer), app.settle_outbox(uuid, uuid, integer) TO ticketing_runtime;
