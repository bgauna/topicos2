import { performance } from 'node:perf_hooks';
import { HttpError } from '@ticketera/contracts/http';
import { minuteMs, rankCandidates } from './ranking.js';

const unavailable = () => new HttpError('DEPENDENCY_UNAVAILABLE');
const clockMarginMs = 50;
const sampleSql = `
  SELECT active, epoch::text, checked_at,
    healthy AND active IS NOT NULL AND NOT pg_is_in_recovery()
      AND checked_at > statement_timestamp() - interval '120 seconds' AS ready,
    statement_timestamp() AS sampled_at,
    date_trunc('minute',statement_timestamp(),'UTC') AS evaluated_at,
    pg_postmaster_start_time() AS primary_started_at,
    COALESCE(p.revision,0)::text AS preference_revision,
    COALESCE(p.categories,ARRAY[]::text[]) AS categories
  FROM app.projection_control c
  LEFT JOIN app.preferences p ON p.subject_id=$subject
  WHERE c.singleton`;

const rankingSql = `
  WITH sample AS MATERIALIZED (${sampleSql}),
  history AS (
    SELECT c.category, count(*)::text AS purchases
    FROM sample s JOIN app.projected_purchase p ON p.generation=s.active
    JOIN app.projected_catalog c ON c.generation=s.active AND c.id=p.event_id
    WHERE s.ready AND p.customer_id=$subject
      AND p.confirmed_at > s.evaluated_at - interval '8760 hours'
      AND p.confirmed_at <= s.evaluated_at
    GROUP BY c.category
  ),
  popular AS (
    SELECT p.event_id, LEAST(count(*),20)::int AS popularity
    FROM sample s JOIN app.projected_purchase p ON p.generation=s.active
    WHERE s.ready AND p.confirmed_at > s.evaluated_at - interval '720 hours'
      AND p.confirmed_at <= s.evaluated_at
    GROUP BY p.event_id
  ),
  candidates AS (
    SELECT c.id, c.title, c.category, c.starts_at, c.state,
      COALESCE(p.popularity,0) AS popularity
    FROM sample s JOIN app.projected_catalog c ON c.generation=s.active
    LEFT JOIN popular p ON p.event_id=c.id
    WHERE s.ready AND c.state='PUBLISHED' AND c.starts_at > s.evaluated_at
  )
  SELECT sample.*,
    COALESCE((SELECT jsonb_agg(history) FROM history),'[]'::jsonb) AS history,
    COALESCE((SELECT jsonb_agg(candidates) FROM candidates),'[]'::jsonb) AS candidates
  FROM sample`;

export function stillCurrent(snapshot, guard, result, now) {
  const first = snapshot.row;
  const current = guard.row;
  if (
    !current?.ready ||
    first.active !== current.active ||
    first.epoch !== current.epoch ||
    first.preference_revision !== current.preference_revision ||
    first.primary_started_at.getTime() !== current.primary_started_at.getTime()
  )
    return false;
  const elapsed = current.sampled_at - first.sampled_at;
  if (
    elapsed < Math.max(0, guard.sent - snapshot.received - clockMarginMs) ||
    elapsed > guard.received - snapshot.sent + clockMarginMs
  )
    return false;
  const expires = Math.min(
    first.sampled_at.getTime() + minuteMs,
    first.evaluated_at.getTime() + minuteMs,
    current.checked_at.getTime() + 120_000,
    ...result.items.map(({ starts_at }) => Date.parse(starts_at)),
  );
  const upperClock =
    current.sampled_at.getTime() + now - guard.sent + clockMarginMs;
  return upperClock < expires;
}

export function rankingStore(connection) {
  const read = async (sql, subject, budget) => {
    budget.require();
    const sent = performance.now();
    const [[row]] = await connection.query(sql, { bind: { subject } });
    return { row, sent, received: performance.now() };
  };
  return {
    async read(subject, budget) {
      try {
        const snapshot = await read(rankingSql, subject, budget);
        if (!snapshot.row?.ready) throw unavailable();
        const result = rankCandidates({
          ...snapshot.row,
          evaluatedAt: snapshot.row.evaluated_at.toISOString(),
        });
        const guard = await read(sampleSql, subject, budget);
        budget.require();
        if (!stillCurrent(snapshot, guard, result, performance.now()))
          throw unavailable();
        return result;
      } catch {
        throw unavailable();
      }
    },
  };
}
