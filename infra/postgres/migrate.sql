\set ON_ERROR_STOP on
BEGIN;
SELECT pg_advisory_xact_lock(710024003);

CREATE TABLE IF NOT EXISTS migration."SequelizeMeta" (
  name varchar(255) PRIMARY KEY
);
SELECT NOT EXISTS (
  SELECT 1 FROM migration."SequelizeMeta" WHERE name = :'migration_name'
) AS pending
\gset
\if :pending
\i :migration_file
INSERT INTO migration."SequelizeMeta" (name) VALUES (:'migration_name');
\endif
COMMIT;
