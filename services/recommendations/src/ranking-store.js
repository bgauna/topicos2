import { performance } from 'node:perf_hooks';
import { HttpError } from '@ticketera/contracts/http';
import { minuteMs, policyVersion, rankCandidates } from './ranking.js';

const unavailable = () => new HttpError('DEPENDENCY_UNAVAILABLE');
const clockMarginMs = 50;
export const sampleSql = `
  SELECT active, epoch::text, checked_at,
    healthy AND active IS NOT NULL AND NOT pg_is_in_recovery()
      AND checked_at > statement_timestamp() - interval '120 seconds' AS ready,
    statement_timestamp() AS sampled_at,
    date_trunc('minute',statement_timestamp(),'UTC') AS evaluated_at,
    pg_postmaster_start_time() AS primary_started_at,
    COALESCE(p.revision,0)::text AS preference_revision,
    COALESCE(p.categories,ARRAY[]::text[]) AS categories
  FROM app.projection_control c
  LEFT JOIN app.preferences p ON p.subject_id=$1
  WHERE c.singleton`;

export const rankingSql = `
  WITH sample AS MATERIALIZED (${sampleSql}),
  history AS (
    SELECT c.category, count(*)::text AS purchases
    FROM sample s JOIN app.projected_purchase p ON p.generation=s.active
    JOIN app.projected_catalog c ON c.generation=s.active AND c.id=p.event_id
    WHERE s.ready AND p.customer_id=$1
      AND p.confirmed_at > s.evaluated_at - interval '8760 hours'
      AND p.confirmed_at <= s.evaluated_at
    GROUP BY c.category
  ),
  popular AS (
    SELECT p.event_id, (date_trunc('minute',p.confirmed_at,'UTC') +
      CASE WHEN p.confirmed_at=date_trunc('minute',p.confirmed_at,'UTC')
      THEN interval '0 minutes' ELSE interval '1 minute' END) AS minute,
      count(*)::int AS purchases
    FROM sample s JOIN app.projected_purchase p ON p.generation=s.active
    WHERE s.ready AND $3::boolean AND p.confirmed_at > $4::timestamptz - interval '720 hours'
      AND p.confirmed_at <= $4::timestamptz + interval '5 minutes'
    GROUP BY p.event_id, minute
  ),
  candidates AS (
    SELECT c.id,c.title,c.category,c.starts_at,c.state
    FROM sample s JOIN app.projected_catalog c ON c.generation=s.active
    WHERE s.ready AND $2::boolean AND c.state='PUBLISHED'
  )
  SELECT sample.*,
    COALESCE((SELECT jsonb_agg(history) FROM history),'[]'::jsonb) AS history,
    COALESCE((SELECT jsonb_agg(candidates) FROM candidates),'[]'::jsonb) AS candidates,
    COALESCE((SELECT jsonb_agg(popular) FROM popular),'[]'::jsonb) AS popularity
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

const minuteWindow = 5 * minuteMs;
const thirtyDays = 30 * 1440 * minuteMs;
export function countCurrentPopularity(buckets, minute) {
  const counts = new Map();
  for (const { minute: endsAt, event_id, purchases } of buckets) {
    const end = Date.parse(endsAt);
    if (end > minute - thirtyDays && end <= minute)
      counts.set(event_id, (counts.get(event_id) ?? 0) + purchases);
  }
  return counts;
}

export function rankingStore(
  admit,
  cache,
  ttls = { ranking: 60, candidates: 120, popularity: 300 },
  observe = () => {},
) {
  const inProgress = new Map();
  return {
    async read(subject, budget) {
      try {
        const evaluation = await admit(budget, async (read) => {
          const guard = await read('guard', sampleSql, [subject]);
          const first = guard.row;
          if (!first?.ready) throw unavailable();
          const t = first.evaluated_at.getTime();
          const coverage = Math.floor(t / minuteWindow) * minuteWindow;
          const revisions = {
            subject,
            epoch: first.epoch,
            revision: first.preference_revision,
          };
          const scope = cache?.pin(revisions) ?? revisions;
          const rankingKey = [
            policyVersion,
            'rank',
            first.active,
            subject,
            scope.epoch,
            scope.revision,
            t,
          ].join(':');
          const candidatesKey = [
            policyVersion,
            'candidates',
            first.active,
            scope.epoch,
          ].join(':');
          const popularityKey = [
            policyVersion,
            'popularity',
            first.active,
            scope.epoch,
            coverage,
          ].join(':');
          const upper = () =>
            first.sampled_at.getTime() +
            performance.now() -
            guard.sent +
            clockMarginMs;
          const cached = await cache?.read(scope, 'ranking', rankingKey, upper);
          if (cached) return { guard, snapshot: guard, entry: cached };
          const flightKey = (scope.space ?? '') + ':' + rankingKey;
          const running = inProgress.get(flightKey);
          if (running) {
            observe('rank_shared_requests_total', { resultado: 'shared' });
            const sharedEntry = await running;
            return { guard, snapshot: guard, entry: sharedEntry.entry };
          }
          const compose = async () => {
            const start = performance.now();
            let resultado = 'error';
            try {
              const [savedCandidates, savedPopularity] = await Promise.all([
                cache?.read(scope, 'candidates', candidatesKey, upper),
                cache?.read(scope, 'popularity', popularityKey, upper),
              ]);
              const snapshot = await read('data', rankingSql, [
                subject,
                !savedCandidates,
                !savedPopularity,
                new Date(coverage),
              ]);
              if (
                !snapshot.row?.ready ||
                snapshot.row.evaluated_at.getTime() !== t ||
                snapshot.row.epoch !== first.epoch ||
                snapshot.row.active !== first.active ||
                snapshot.row.preference_revision !== first.preference_revision
              )
                throw unavailable();
              const sampleAt = snapshot.row.sampled_at.getTime();
              const candidates = savedCandidates ?? {
                payload: snapshot.row.candidates,
                expiresAt: sampleAt + ttls.candidates * 1000,
              };
              const popularity = savedPopularity ?? {
                payload: snapshot.row.popularity,
                expiresAt: sampleAt + ttls.popularity * 1000,
              };
              const counts = countCurrentPopularity(popularity.payload, t);
              const result = rankCandidates({
                ...snapshot.row,
                evaluatedAt: first.evaluated_at.toISOString(),
                candidates: candidates.payload.map((event) => ({
                  ...event,
                  popularity: counts.get(event.id) ?? 0,
                })),
              });
              const expiresAt = Math.min(
                sampleAt + ttls.ranking * 1000,
                t + minuteMs,
                candidates.expiresAt,
                popularity.expiresAt,
                ...result.items.map(({ starts_at }) => Date.parse(starts_at)),
              );
              if (
                !stillCurrent(guard, snapshot, result, performance.now()) ||
                upper() >= expiresAt
              )
                throw unavailable();
              const entry = { payload: result, expiresAt };
              await Promise.all([
                !savedCandidates &&
                  cache?.fill(scope, candidatesKey, candidates, upper),
                !savedPopularity &&
                  cache?.fill(scope, popularityKey, popularity, upper),
                cache?.fill(scope, rankingKey, entry, upper),
              ]);
              resultado = 'success';
              return { guard, snapshot, entry };
            } finally {
              observe(
                'rank_recompositions_total',
                { motivo: 'cache_unavailable_or_miss', resultado },
                performance.now() - start,
              );
            }
          };
          const pending = compose();
          inProgress.set(flightKey, pending);
          try {
            return await pending;
          } finally {
            inProgress.delete(flightKey);
          }
        });
        budget.require();
        const { guard, snapshot, entry } = evaluation;
        const now = performance.now();
        const upper =
          snapshot.row.sampled_at.getTime() +
          now -
          snapshot.sent +
          clockMarginMs;
        if (
          !stillCurrent(guard, snapshot, entry.payload, now) ||
          upper >= entry.expiresAt
        )
          throw unavailable();
        return entry.payload;
      } catch {
        throw unavailable();
      }
    },
  };
}
