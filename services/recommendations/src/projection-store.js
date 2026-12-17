import { randomUUID } from 'node:crypto';
import { HttpError } from '@ticketera/contracts/http';

const unavailable = () => new HttpError('DEPENDENCY_UNAVAILABLE');
const controlSql = 'SELECT * FROM app.projection_control WHERE singleton';
const BATCH = 500;
function sortableTimestamp(stamp) {
  const [seconds, fraction = ''] = stamp.slice(0, -1).split('.');
  return seconds + '.' + fraction.padEnd(9, '0');
}

async function apply(query, generation, kind, data) {
  if (!generation) return false;
  const bind = { generation, ...data };
  const statement =
    kind === 'catalog'
      ? `INSERT INTO app.projected_catalog AS previous
         (generation,id,revision,state,category,title,starts_at)
       VALUES ($generation,$id,$revision,$state,$category,$title,$starts_at)
       ON CONFLICT(generation,id) DO UPDATE SET revision=EXCLUDED.revision,state=EXCLUDED.state,
         category=EXCLUDED.category,title=EXCLUDED.title,starts_at=EXCLUDED.starts_at
       WHERE EXCLUDED.revision > previous.revision RETURNING id`
      : `INSERT INTO app.projected_purchase(generation,purchase_id,customer_id,event_id,confirmed_at)
       SELECT $generation,$purchase_id,$customer_id,$event_id,$confirmed_at::timestamptz
       FROM app.projection_control WHERE singleton AND $confirmed_at::timestamptz > GREATEST(
         history_floor, clock_timestamp()-interval '366 days')
       ON CONFLICT(generation,purchase_id) DO NOTHING RETURNING purchase_id`;
  if (kind === 'catalog') {
    bind.title = data.title ?? null;
    bind.starts_at = data.starts_at ?? null;
  }
  return (await query(statement, bind)).length > 0;
}

export function projectionStore(connection) {
  const query = async (sql, bind, transaction) =>
    (await connection.query(sql, { bind, transaction }))[0];
  const unit = (work) =>
    connection.transaction((transaction) =>
      work((sql, bind) => query(sql, bind, transaction)),
    );
  const guarded = (work) =>
    unit(async (read) => {
      const [control] = await read(controlSql + ' FOR UPDATE');
      return work(read, control);
    });
  return {
    async control() {
      const [state] = await query(controlSql);
      return state;
    },
    stream({ created, first, last }) {
      return guarded(async (read, state) => {
        if (state.stream_created === null) {
          await read(
            `UPDATE app.projection_control SET stream_created=$created, stream_seq=$seq WHERE singleton`,
            { created, seq: first - 1 },
          );
        } else if (state.stream_created !== created) {
          if (
            sortableTimestamp(created) <=
            sortableTimestamp(state.stream_created)
          )
            return false;
          await read(`UPDATE app.projection_generation SET state='ABANDONED', changed_at=clock_timestamp()
            WHERE state='BUILDING'`);
          await read(
            `UPDATE app.projection_control SET stream_created=$created, stream_seq=$seq,backlog_since=NULL,
               gap=gap+1, healthy=false WHERE singleton`,
            { created, seq: first - 1 },
          );
        } else if (BigInt(first) > BigInt(state.stream_seq) + 1n) {
          await read(
            `UPDATE app.projection_control SET gap=gap+1, healthy=false, stream_seq=$seq WHERE singleton`,
            { seq: first - 1 },
          );
        }
        await read(
          `UPDATE app.projection_control SET backlog_since=CASE
            WHEN stream_seq >= $last THEN NULL
            ELSE COALESCE(backlog_since,clock_timestamp()) END,
            healthy=healthy AND (stream_seq >= $last OR backlog_since IS NULL
              OR backlog_since > clock_timestamp()-interval '120 seconds')
          WHERE singleton`,
          { last },
        );
        return true;
      });
    },
    capture(seq, event, streamCreated) {
      return guarded(async (read, state) => {
        if (
          streamCreated !== undefined &&
          streamCreated !== state.stream_created
        )
          throw unavailable();
        if (BigInt(seq) <= BigInt(state.stream_seq)) return;
        const missed = BigInt(seq) !== BigInt(state.stream_seq) + 1n;
        await read(
          `UPDATE app.projection_control SET stream_seq=$seq,
          gap=gap+CASE WHEN $fault::boolean THEN 1 ELSE 0 END, healthy=healthy AND NOT $fault::boolean WHERE singleton`,
          { seq, fault: missed || !event },
        );
        if (!event) {
          await read(
            `INSERT INTO app.projection_quarantine(stream_created,stream_seq,reason)
            VALUES ($stream,$seq,'INVALID_EVENT') ON CONFLICT DO NOTHING`,
            { seq, stream: state.stream_created ?? '' },
          );
          return;
        }
        const inserted = await read(
          `INSERT INTO app.projection_inbox(event_id)
          VALUES ($id) ON CONFLICT DO NOTHING RETURNING event_id`,
          { id: event.id },
        );
        if (!inserted.length) return;
        const position = (BigInt(state.position) + 1n).toString();
        await read(
          `INSERT INTO app.projection_journal(position,kind,payload) VALUES ($position,$kind,$data::jsonb)`,
          { position, kind: event.kind, data: JSON.stringify(event.data) },
        );
        const changed = await apply(read, state.active, event.kind, event.data);
        await read(
          `UPDATE app.projection_control SET position=$position, epoch=epoch+CASE WHEN $changed::boolean THEN 1 ELSE 0 END WHERE singleton`,
          { position, changed },
        );
      });
    },
    begin(expectedStream) {
      return guarded(async (read, state) => {
        if (
          expectedStream !== undefined &&
          expectedStream !== state.stream_created
        )
          throw unavailable();
        const id = randomUUID();
        await read(`UPDATE app.projection_generation SET state='ABANDONED',changed_at=clock_timestamp()
          WHERE state='BUILDING'`);
        await read(
          `INSERT INTO app.projection_generation(id,state,journal_position,gap,capture_seq,stream_created)
          VALUES ($id,'BUILDING',$position,$gap,$capture,$stream)`,
          {
            id,
            position: state.position,
            gap: state.gap,
            capture: state.stream_seq,
            stream: state.stream_created,
          },
        );
        return id;
      });
    },
    async snapshot(id, kind, manifest) {
      await query(
        `INSERT INTO app.projection_snapshot(generation,kind,snapshot_id,manifest)
          VALUES ($id,$kind,$snapshot,$manifest::jsonb)`,
        { id, kind, snapshot: manifest.id, manifest: JSON.stringify(manifest) },
      );
    },
    async verifySnapshot(id, kind) {
      await query(
        'UPDATE app.projection_snapshot SET verified=true WHERE generation=$id AND kind=$kind AND cursor IS NULL',
        { id, kind },
      );
    },
    load(id, kind, rows, progress) {
      return unit(async (read) => {
        const [generation] = await read(
          `SELECT id FROM app.projection_generation
          WHERE id=$id AND state='BUILDING' FOR UPDATE`,
          { id },
        );
        if (!generation) throw unavailable();
        for (const row of rows) await apply(read, id, kind, row);
        if (progress) {
          await read(
            'UPDATE app.projection_snapshot SET cursor=$cursor WHERE generation=$id AND kind=$kind',
            { id, kind, cursor: progress.cursor },
          );
        }
        await read(
          'UPDATE app.projection_generation SET changed_at=clock_timestamp() WHERE id=$id',
          { id },
        );
      });
    },
    replay(id) {
      return unit(async (read) => {
        const [gen] = await read(
          `SELECT journal_position FROM app.projection_generation
          WHERE id=$id AND state='BUILDING' FOR UPDATE`,
          { id },
        );
        if (!gen) throw unavailable();
        const entries = await read(
          `SELECT position,kind,payload FROM app.projection_journal
          WHERE position>$position ORDER BY position LIMIT 100`,
          { position: gen.journal_position },
        );
        let position = BigInt(gen.journal_position);
        for (const event of entries) {
          if (BigInt(event.position) !== position + 1n) throw unavailable();
          await apply(read, id, event.kind, event.payload);
          position++;
        }
        await read(
          `UPDATE app.projection_generation SET journal_position=$position,changed_at=clock_timestamp() WHERE id=$id`,
          { id, position: position.toString() },
        );
        return entries.length;
      });
    },
    promote(id, cutoff, sourcesHealthy, verifyManifests = false) {
      return guarded(async (read, state) => {
        if (state.active === id) return state.healthy;
        const [candidate] = await read(
          `SELECT * FROM app.projection_generation
          WHERE id=$id AND state='BUILDING' FOR UPDATE`,
          { id },
        );
        if (
          !candidate ||
          candidate.gap !== state.gap ||
          candidate.stream_created !== state.stream_created ||
          !sourcesHealthy
        )
          throw unavailable();
        if (
          candidate.journal_position !== state.position ||
          BigInt(state.stream_seq) < BigInt(cutoff)
        )
          return false;
        if (verifyManifests) {
          const [{ count }] = await read(
            'SELECT count(*)::int AS count FROM app.projection_snapshot WHERE generation=$id AND verified',
            { id },
          );
          if (count !== 2) throw unavailable();
        }
        await read(`UPDATE app.projection_generation SET state='RETIRED',changed_at=clock_timestamp()
          WHERE state='ACTIVE'`);
        await read(
          `UPDATE app.projection_generation SET state='ACTIVE',changed_at=clock_timestamp() WHERE id=$id`,
          { id },
        );
        await read(
          `UPDATE app.projection_control SET active=$id,epoch=epoch+1,healthy=true,
          checked_at=clock_timestamp(), last_promoted=clock_timestamp() WHERE singleton`,
          { id },
        );
        return true;
      });
    },
    abandon(id) {
      return query(
        `UPDATE app.projection_generation SET state='ABANDONED',changed_at=clock_timestamp()
        WHERE id=$id AND state='BUILDING'`,
        { id },
      );
    },
    health(available) {
      return query(
        `UPDATE app.projection_control
        SET healthy=healthy AND $available::boolean,checked_at=clock_timestamp() WHERE singleton`,
        { available },
      );
    },
    async containsAll(categories) {
      const [result] = await query(
        `
        SELECT active IS NOT NULL AND healthy AND checked_at > clock_timestamp()-interval '120 seconds' AS ready,
          NOT EXISTS(SELECT FROM unnest($categories::text[]) wanted(name)
            WHERE NOT EXISTS(SELECT FROM app.projected_catalog c
              WHERE c.generation=active AND c.state='PUBLISHED' AND c.category=wanted.name)) AS known
        FROM app.projection_control WHERE singleton`,
        { categories },
      );
      if (!result?.ready) throw unavailable();
      return result.known;
    },
    prune() {
      return guarded(async (read) => {
        await read(
          `UPDATE app.projection_control SET history_floor=GREATEST(history_floor,clock_timestamp()-interval '366 days') WHERE singleton`,
        );
        await read(`UPDATE app.projection_generation SET state='ABANDONED',changed_at=clock_timestamp()
          WHERE state='BUILDING' AND (changed_at < clock_timestamp()-interval '30 minutes'
            OR created_at < clock_timestamp()-interval '2 hours')`);
        await read(`DELETE FROM app.ranking_admission WHERE receipt IN (
          SELECT receipt FROM app.ranking_admission WHERE admitted_at < clock_timestamp()-interval '2 minutes' LIMIT ${BATCH})`);
        await read(`DELETE FROM app.cache_invalidation
          WHERE applied_space IS NOT NULL AND changed_at < clock_timestamp()-interval '10 minutes' AND scope IN (
          SELECT scope FROM app.cache_invalidation WHERE applied_space IS NOT NULL
            AND changed_at < clock_timestamp()-interval '10 minutes' LIMIT ${BATCH})`);
        for (const table of ['projected_catalog', 'projected_purchase']) {
          const expired =
            table === 'projected_purchase'
              ? 'OR t.confirmed_at <= c.history_floor'
              : '';
          await read(`DELETE FROM app.${table} WHERE ctid IN (SELECT t.ctid FROM app.${table} t
            JOIN app.projection_generation g ON g.id=t.generation CROSS JOIN app.projection_control c
            WHERE (g.state IN ('RETIRED','ABANDONED') AND g.changed_at < clock_timestamp()-interval '1 minute') ${expired} LIMIT ${BATCH})`);
        }
        await read(`DELETE FROM app.projection_generation g WHERE g.state IN ('RETIRED','ABANDONED')
          AND g.changed_at < clock_timestamp()-interval '1 minute'
          AND NOT EXISTS(SELECT FROM app.projected_catalog c WHERE c.generation=g.id)
          AND NOT EXISTS(SELECT FROM app.projected_purchase p WHERE p.generation=g.id)`);
        await read(`DELETE FROM app.projection_journal WHERE position IN (
          SELECT position FROM app.projection_journal j WHERE captured_at < clock_timestamp()-interval '24 hours'
          AND NOT EXISTS(SELECT FROM app.projection_generation g WHERE g.state='BUILDING' AND j.position>g.journal_position)
          LIMIT ${BATCH})`);
        await read(`DELETE FROM app.projection_inbox WHERE event_id IN (
          SELECT event_id FROM app.projection_inbox WHERE applied_at < clock_timestamp()-interval '8 days' LIMIT ${BATCH})`);
        await read(`DELETE FROM app.projection_quarantine WHERE (stream_created,stream_seq) IN (
          SELECT stream_created,stream_seq FROM app.projection_quarantine WHERE observed_at < clock_timestamp()-interval '8 days' LIMIT ${BATCH})`);
      });
    },
    async exclusively(work) {
      const session = await connection.connectionManager.getConnection({
        type: 'write',
      });
      let acquired = false;
      try {
        const result = await session.query(
          'SELECT pg_try_advisory_lock(720021020) AS acquired',
        );
        acquired = result.rows[0].acquired;
        return acquired ? await work() : undefined;
      } finally {
        try {
          if (acquired)
            await session.query('SELECT pg_advisory_unlock(720021020)');
        } finally {
          await connection.connectionManager.releaseConnection(session);
        }
      }
    },
  };
}
