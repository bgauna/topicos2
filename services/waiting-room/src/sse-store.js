import { randomUUID } from 'node:crypto';
import { HttpError } from '@ticketera/contracts/http';
import { queueSnapshot, sseLimits } from '@ticketera/contracts/queue-sse';

const pairs = async (query, requests) => {
  if (!requests.length) return [];
  const rows = await query(
    `WITH requested AS (
    SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(connection_id uuid,entry_id uuid,event_id uuid,customer_id uuid,generation bigint,fence uuid)
  ), verified AS (
    UPDATE app.sse_lease l SET last_observed_at=clock_timestamp()
    FROM requested r WHERE l.connection_id=r.connection_id AND l.fence=r.fence AND l.lease_until>clock_timestamp()
    RETURNING l.connection_id
  ), entries AS (
    SELECT r.connection_id,e.*,q.revision FROM requested r JOIN verified v USING(connection_id) JOIN app.entry e
      ON e.id=r.entry_id AND e.customer_id=r.customer_id AND e.event_id=r.event_id AND e.generation=r.generation
      JOIN app.queue q ON q.event_id=e.event_id
  ), positions AS (
    SELECT id,row_number() OVER(PARTITION BY event_id,generation ORDER BY arrival_seq)::int AS position
    FROM app.entry WHERE terminal_at IS NULL AND state IN ('WAITING','OFFERING')
       AND (event_id,generation) IN (SELECT DISTINCT event_id,generation FROM entries)
  )
  SELECT e.connection_id,e.id,e.event_id,e.generation,e.state,e.turn_id,e.valid_until,e.revision,p.position,
      clock_timestamp() AS observed_at FROM entries e LEFT JOIN positions p USING(id)`,
    [JSON.stringify(requests)],
  );
  return rows.map((row) => ({
    connectionId: row.connection_id,
    snapshot: queueSnapshot.parse({
      entryId: row.id,
      eventId: row.event_id,
      generation: row.generation,
      state: row.state,
      revision: row.revision,
      observedAt: row.observed_at.toISOString(),
      ...(row.position !== null ? { position: row.position } : {}),
      ...(row.state === 'TURNED'
        ? { turnId: row.turn_id, validUntil: row.valid_until.toISOString() }
        : {}),
      ...(['ABANDONED', 'CANCELLED', 'EXPIRED', 'COMPLETED'].includes(row.state)
        ? { reason: 'ENTRY_TERMINATED' }
        : {}),
    }),
  }));
};

export function sseStore(connection) {
  const unit = async (work) => {
    try {
      return await connection.transaction(async (transaction) => {
        await connection.query(
          "SELECT set_config('statement_timeout','150',true),set_config('lock_timeout','150',true)",
          { transaction },
        );
        const query = async (sql, bind = []) =>
          (await connection.query(sql, { bind, transaction }))[0];
        return work(query);
      });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError('DEPENDENCY_UNAVAILABLE');
    }
  };
  async function take(kind) {
    return unit(async (query) => {
      // El reloj de admisión se toma después de adquirir la guarda de la cuota.
      await query('SELECT kind FROM app.sse_rate WHERE kind=$1 FOR UPDATE', [
        kind,
      ]);
      return (
        (
          await query(
            `WITH now AS MATERIALIZED(SELECT clock_timestamp() AS at)
        UPDATE app.sse_rate q SET admitted_at=ARRAY(SELECT s FROM unnest(q.admitted_at)s WHERE s>now.at-interval '1 second')||now.at
        FROM now WHERE kind=$1 AND (SELECT count(*) FROM unnest(q.admitted_at)s WHERE s>now.at-interval '1 second')<q.maximum RETURNING kind`,
            [kind],
          )
        ).length === 1
      );
    });
  }
  return {
    take,
    async admit({ actor, eventId, instance, gateway, exp, connectionId }) {
      if (!(await take('open')) || !(await take('snapshot')))
        throw new HttpError('SSE_LIMIT');
      return unit(async (query) => {
        await query('SELECT pg_advisory_xact_lock(710037001)');
        const [row] = await query(
          'SELECT id,generation FROM app.entry WHERE event_id=$1 AND customer_id=$2 ORDER BY generation DESC,arrival_seq DESC LIMIT 1',
          [eventId, actor],
        );
        if (!row) throw new HttpError('NOT_FOUND');
        const [count] = await query(
          `SELECT count(*)::int AS total,
          count(*) FILTER(WHERE last_observed_at<=clock_timestamp()-interval '5 seconds')::int AS stale,
          count(*) FILTER(WHERE instance_id=$1)::int AS instance,
          count(*) FILTER(WHERE gateway_id=$2)::int AS gateway,
          count(*) FILTER(WHERE event_id=$3)::int AS event,
          count(*) FILTER(WHERE customer_id=$4)::int AS customer,
          count(*) FILTER(WHERE customer_id=$4 AND event_id=$3)::int AS customer_event
          FROM app.sse_lease WHERE lease_until>clock_timestamp()`,
          [instance, gateway, eventId, actor],
        );
        if (count.stale) throw new HttpError('DEPENDENCY_UNAVAILABLE');
        if (
          count.total >= sseLimits.global ||
          count.instance >= sseLimits.instance ||
          count.gateway >= sseLimits.instance ||
          count.event >= sseLimits.event ||
          count.customer >= sseLimits.customer ||
          count.customer_event >= sseLimits.customerEvent
        )
          throw new HttpError('SSE_LIMIT');
        const fence = randomUUID();
        const [lease] = await query(
          `WITH instant AS MATERIALIZED(SELECT clock_timestamp() at)
          INSERT INTO app.sse_lease(connection_id,instance_id,gateway_id,fence,customer_id,event_id,entry_id,generation,lease_until,deadline)
          SELECT $1,$2,$3,$4,$5,$6,$7,$8,least(at+interval '30 seconds',$9::timestamptz),least(at+interval '5 minutes',$9::timestamptz)
          FROM instant WHERE at<$9::timestamptz RETURNING *,clock_timestamp() observed_at`,
          [
            connectionId,
            instance,
            gateway,
            fence,
            actor,
            eventId,
            row.id,
            row.generation,
            new Date(exp * 1000),
          ],
        );
        if (!lease) throw new HttpError('UNAUTHENTICATED');
        const [result] = await pairs(query, [lease]);
        if (!result) throw new HttpError('NOT_FOUND');
        return { lease, snapshot: result.snapshot };
      });
    },
    async snapshots(leases, kind = 'position') {
      if (!(await take(kind))) return null;
      return unit((query) => pairs(query, leases.slice(0, 32)));
    },
    async renew(leases) {
      if (!(await take('renew'))) return null;
      return unit((query) =>
        query(
          `WITH requests AS (
        SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(connection_id uuid,fence uuid)
      ), instant AS MATERIALIZED(SELECT clock_timestamp() at)
      UPDATE app.sse_lease l SET lease_until=least(l.deadline,instant.at+interval '30 seconds')
      FROM requests r,instant WHERE l.connection_id=r.connection_id AND l.fence=r.fence AND l.lease_until>instant.at
      RETURNING l.connection_id,l.lease_until,instant.at AS observed_at`,
          [JSON.stringify(leases.slice(0, 32))],
        ),
      );
    },
    release(lease) {
      return unit(
        async (query) =>
          (
            await query(
              'DELETE FROM app.sse_lease WHERE connection_id=$1 AND fence=$2 RETURNING connection_id',
              [lease.connection_id, lease.fence],
            )
          ).length === 1,
      );
    },
    sweep() {
      return unit(async (query) => {
        const claim = await query(
          "UPDATE app.sse_sweep SET next_at=clock_timestamp()+interval '1 second' WHERE singleton AND next_at<=clock_timestamp() RETURNING singleton",
        );
        if (!claim.length) return 0;
        return (
          await query(
            'DELETE FROM app.sse_lease WHERE lease_until<=clock_timestamp() RETURNING connection_id',
          )
        ).length;
      });
    },
  };
}
