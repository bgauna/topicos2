CREATE TABLE app.ranking_admission_clock (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  last_granted_at timestamptz NOT NULL DEFAULT '-infinity',
  primary_started_at timestamptz
);
INSERT INTO app.ranking_admission_clock DEFAULT VALUES;

CREATE TABLE app.ranking_admission (
  receipt uuid PRIMARY KEY,
  admitted_at timestamptz NOT NULL,
  slot integer NOT NULL CHECK (slot BETWEEN 0 AND 7),
  backend_pid integer NOT NULL
);
CREATE INDEX ranking_admission_time ON app.ranking_admission (admitted_at);

CREATE FUNCTION app.admit_ranking(request_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, app
AS $$
DECLARE
  marker app.ranking_admission_clock%ROWTYPE;
  sample_at timestamptz;
  started_at timestamptz := pg_postmaster_start_time();
  lane_record record;
  chosen_slot integer;
BEGIN
  SELECT * INTO marker FROM app.ranking_admission_clock WHERE singleton FOR UPDATE;
  sample_at := clock_timestamp();
  IF pg_is_in_recovery() OR sample_at < marker.last_granted_at OR
      (marker.primary_started_at IS NOT NULL AND marker.primary_started_at <> started_at)
    OR EXISTS (SELECT FROM app.ranking_admission WHERE receipt=request_id)
    OR EXISTS (
      SELECT FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory'
        AND classid=710024004 AND objsubid=2 AND granted
    )
    OR (
      SELECT count(*) FROM app.ranking_admission
      WHERE admitted_at > sample_at - interval '1 second'
    ) >= 40 THEN
    RETURN NULL;
  END IF;

  FOR lane_record IN
    SELECT lane, count(a.receipt) AS used
    FROM generate_series(0,3) AS lane
    LEFT JOIN app.ranking_admission a
      ON a.slot/2=lane AND a.admitted_at > sample_at - interval '1 second'
    GROUP BY lane HAVING count(a.receipt) < 10 ORDER BY used,lane
  LOOP
    FOR chosen_slot IN lane_record.lane*2 .. lane_record.lane*2+1 LOOP
      IF pg_try_advisory_lock(710024004,chosen_slot) THEN
        INSERT INTO app.ranking_admission VALUES (request_id,sample_at,chosen_slot,pg_backend_pid());
        UPDATE app.ranking_admission_clock
          SET last_granted_at=sample_at, primary_started_at=started_at WHERE singleton;
        RETURN chosen_slot;
      END IF;
    END LOOP;
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app.admit_ranking(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admit_ranking(uuid) TO recommendations_rank;
GRANT SELECT ON app.projection_control, app.preferences, app.projected_catalog, app.projected_purchase TO recommendations_rank;
GRANT SELECT, DELETE ON app.ranking_admission TO recommendations_runtime;
