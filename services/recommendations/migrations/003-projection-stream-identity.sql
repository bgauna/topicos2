-- An empty identity preserves older quarantine rows whose provenance cannot be recovered.
ALTER TABLE app.projection_quarantine DROP CONSTRAINT projection_quarantine_pkey;
ALTER TABLE app.projection_quarantine ADD COLUMN stream_created text NOT NULL DEFAULT '';
ALTER TABLE app.projection_quarantine ALTER COLUMN stream_created DROP DEFAULT;
ALTER TABLE app.projection_quarantine ADD PRIMARY KEY (stream_created, stream_seq);

ALTER TABLE app.projection_generation ADD COLUMN stream_created text;
-- An in-progress capture made without storing its stream cannot be resumed safely.
UPDATE app.projection_generation SET state='ABANDONED', changed_at=clock_timestamp()
  WHERE state='BUILDING';
UPDATE app.projection_control SET healthy=false, gap=gap+1 WHERE singleton;
