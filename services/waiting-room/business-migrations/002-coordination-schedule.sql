ALTER TABLE app.queue
  ADD COLUMN dispatch_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ADD COLUMN inspect_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ADD COLUMN authority_ready boolean NOT NULL DEFAULT false;
ALTER TABLE app.entry ADD COLUMN leave_requested_at timestamptz;
UPDATE app.entry SET leave_requested_at=clock_timestamp() WHERE leave_requested;
CREATE INDEX waiting_due_dispatch ON app.queue(dispatch_at,event_id) WHERE mode<>'CONVENTIONAL';

CREATE VIEW app.coordination_demand AS
SELECT q.event_id,q.dispatch_at,q.fence,q.lease_until,
  LEAST(q.next_check_at,
    CASE WHEN slots.turned>0 THEN q.inspect_at END,
    slots.leaving_at,slots.offering_at) AS repair_at,
  CASE WHEN q.mode='MASS' AND q.authority_ready AND slots.turned<24 AND slots.waiting>0
    AND slots.offering_at IS NULL THEN q.dispatch_at END AS offer_at
FROM app.queue q
CROSS JOIN LATERAL (
  SELECT count(*) FILTER (WHERE state='WAITING') AS waiting,
    count(*) FILTER (WHERE state='TURNED') AS turned,
    min(leave_requested_at) FILTER (WHERE leave_requested) AS leaving_at,
    min(offered_at) FILTER (WHERE state='OFFERING') AS offering_at
  FROM app.entry e WHERE e.event_id=q.event_id AND e.terminal_at IS NULL
) slots
WHERE q.mode<>'CONVENTIONAL';

GRANT UPDATE(dispatch_at,inspect_at,authority_ready) ON app.queue TO waiting_room_runtime;
GRANT UPDATE(leave_requested_at) ON app.entry TO waiting_room_runtime;
GRANT SELECT ON app.coordination_demand TO waiting_room_runtime;
