ALTER TABLE app.event_intent
  ADD CONSTRAINT catalog_publish_intent_progress CHECK (
    operation <> 'PUBLISH' OR NOT (results ? 'step') OR (
      (phase = 'ACTIVE' AND results->>'step' IN ('PREPARING','PREPARED','PUBLISHED')) OR
      (phase = 'COMPLETED' AND results->>'step' = 'COMPLETED') OR
      (phase = 'REJECTED' AND results->>'step' = 'REJECTED')
    ) IS TRUE
  );
GRANT UPDATE (state, coordination_sequence) ON app.event TO catalog_runtime;
GRANT INSERT ON app.event_intent TO catalog_runtime;
GRANT UPDATE (phase, next_attempt_at, last_error, results)
  ON app.event_intent TO catalog_runtime;
