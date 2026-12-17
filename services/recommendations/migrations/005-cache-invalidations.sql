CREATE TABLE app.cache_invalidation (
  scope text PRIMARY KEY,
  revision bigint NOT NULL,
  applied_space uuid,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
GRANT SELECT,DELETE ON app.cache_invalidation TO recommendations_runtime;
GRANT UPDATE (applied_space) ON app.cache_invalidation TO recommendations_runtime;

CREATE FUNCTION app.capture_cache_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app AS $$
DECLARE
  affected text;
  version bigint;
BEGIN
  IF TG_TABLE_NAME='preferences' THEN
    affected := NEW.subject_id::text;
    version := NEW.revision;
  ELSE
    affected := 'global';
    version := NEW.epoch;
  END IF;
  INSERT INTO app.cache_invalidation(scope,revision) VALUES(affected,version)
    ON CONFLICT(scope) DO UPDATE SET revision=EXCLUDED.revision,applied_space=NULL,changed_at=clock_timestamp()
    WHERE app.cache_invalidation.revision < EXCLUDED.revision;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app.capture_cache_revision() FROM PUBLIC;
CREATE TRIGGER cache_profile AFTER INSERT OR UPDATE OF revision ON app.preferences
FOR EACH ROW EXECUTE FUNCTION app.capture_cache_revision();
CREATE TRIGGER cache_projection AFTER UPDATE OF epoch ON app.projection_control
FOR EACH ROW WHEN (OLD.epoch IS DISTINCT FROM NEW.epoch)
EXECUTE FUNCTION app.capture_cache_revision();
