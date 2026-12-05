\set ON_ERROR_STOP on
\getenv identity_migration IDENTITY_MIGRATION_PASSWORD
\getenv identity_runtime IDENTITY_RUNTIME_PASSWORD
\getenv catalog_migration CATALOG_MIGRATION_PASSWORD
\getenv catalog_runtime CATALOG_RUNTIME_PASSWORD
\getenv ticketing_migration TICKETING_MIGRATION_PASSWORD
\getenv ticketing_runtime TICKETING_RUNTIME_PASSWORD

SELECT pg_advisory_lock(710024001);

SELECT format(
  'CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
  role_name, password
)
FROM (VALUES
  ('identity_migrator', :'identity_migration'),
  ('identity_runtime', :'identity_runtime'),
  ('catalog_migrator', :'catalog_migration'),
  ('catalog_runtime', :'catalog_runtime'),
  ('ticketing_migrator', :'ticketing_migration'),
  ('ticketing_runtime', :'ticketing_runtime')
) AS configured(role_name, password)
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = configured.role_name)
\gexec

SELECT format('CREATE DATABASE %I ALLOW_CONNECTIONS false', db)
FROM (VALUES ('identity_db'), ('catalog_db'), ('ticketing_db')) AS wanted(db)
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = wanted.db)
\gexec

REVOKE CONNECT, TEMPORARY ON DATABASE postgres, template1 FROM PUBLIC;
REVOKE ALL ON DATABASE identity_db, catalog_db, ticketing_db FROM PUBLIC;
GRANT CONNECT ON DATABASE identity_db TO identity_migrator, identity_runtime;
GRANT CONNECT ON DATABASE catalog_db TO catalog_migrator, catalog_runtime;
GRANT CONNECT ON DATABASE ticketing_db TO ticketing_migrator, ticketing_runtime;

ALTER DATABASE identity_db ALLOW_CONNECTIONS true;
ALTER DATABASE catalog_db ALLOW_CONNECTIONS true;
ALTER DATABASE ticketing_db ALLOW_CONNECTIONS true;
SELECT pg_advisory_unlock(710024001);
