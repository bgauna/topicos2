\set ON_ERROR_STOP on
\getenv waiting_migration WAITING_ROOM_MIGRATION_PASSWORD
\getenv waiting_runtime WAITING_ROOM_RUNTIME_PASSWORD
SELECT pg_advisory_lock(710024001);
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT %s PASSWORD %L', role_name, connection_limit, password)
  FROM (VALUES ('waiting_room_migrator',2,:'waiting_migration'),('waiting_room_runtime',12,:'waiting_runtime')) AS configured(role_name,connection_limit,password)
  WHERE NOT EXISTS(SELECT FROM pg_roles WHERE rolname=configured.role_name)
\gexec
ALTER ROLE waiting_room_runtime CONNECTION LIMIT 12;
SELECT 'CREATE DATABASE waiting_room_db ALLOW_CONNECTIONS false'
  WHERE NOT EXISTS(SELECT FROM pg_database WHERE datname='waiting_room_db')
\gexec
REVOKE ALL ON DATABASE waiting_room_db FROM PUBLIC;
GRANT CONNECT ON DATABASE waiting_room_db TO waiting_room_migrator, waiting_room_runtime;
ALTER DATABASE waiting_room_db ALLOW_CONNECTIONS true;
SELECT pg_advisory_unlock(710024001);
