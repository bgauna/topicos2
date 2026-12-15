import { randomUUID, createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { setInterval, clearInterval } from 'node:timers';
import { HttpError } from '@ticketera/contracts/http';

export const snapshotBounds = Object.freeze({
  rows: 50_000,
  bytes: 32 * 1024 * 1024,
  rowBytes: 8 * 1024,
  pageRows: 100,
  pageBytes: 256 * 1024,
  ttlMinutes: 30,
  materializeMs: 15_000,
  pageMs: 1_000,
});
const unavailable = () => new HttpError('DEPENDENCY_UNAVAILABLE');
const envelope = (id, items, cursor) => ({
  snapshot_id: id,
  items,
  next_cursor: cursor,
});

export function snapshotStore(connection, source, bounds = snapshotBounds) {
  const run = async (mode, task) => {
    try {
      return await connection.transaction(
        {
          isolationLevel:
            mode === 'materialize' ? 'REPEATABLE READ' : 'READ COMMITTED',
        },
        async (transaction) => {
          const query = async (sql, bind) =>
            (await connection.query(sql, { bind, transaction }))[0];
          const timeout =
            mode === 'materialize' ? bounds.materializeMs : bounds.pageMs;
          await query(`SET LOCAL transaction_timeout = '${timeout}ms';
            SET LOCAL statement_timeout = '${timeout}ms';
            SET LOCAL lock_timeout = '100ms';
            SET LOCAL work_mem = '4MB';
            SET LOCAL max_parallel_workers_per_gather = 0`);
          const [lock] = await query(
            'SELECT pg_try_advisory_xact_lock(720021001) AS acquired',
          );
          if (!lock.acquired && mode !== 'health') throw unavailable();
          return task(query);
        },
      );
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw unavailable();
    }
  };

  return {
    materialize() {
      return run('materialize', async (query) => {
        const [time] = await query(
          `SELECT transaction_timestamp() AS taken_at`,
        );
        const takenAt = time.taken_at.toISOString();
        const expiresAt = new Date(
          time.taken_at.getTime() + bounds.ttlMinutes * 60_000,
        ).toISOString();
        const id = randomUUID();
        if (
          (
            await query(
              'SELECT id FROM export_snapshot.manifest WHERE expires_at > clock_timestamp() LIMIT 1',
            )
          ).length
        )
          throw unavailable();
        await query(
          `INSERT INTO export_snapshot.manifest(id,taken_at,expires_at,rows,bytes,digest)
          VALUES ($id,$takenAt,$expiresAt,0,0,'')`,
          { id, takenAt, expiresAt },
        );

        let rows = 0;
        let bytes = 0;
        let after = null;
        const digest = createHash('sha256');
        for (;;) {
          const batch = await source(query, takenAt, after);
          if (!batch.length) break;
          const stage = [];
          for (const { key, record } of batch) {
            const payload = JSON.stringify(record);
            const size = Buffer.byteLength(payload);
            after = key;
            rows++;
            bytes += size + 1;
            if (
              size > bounds.rowBytes ||
              rows > bounds.rows ||
              bytes > bounds.bytes
            )
              throw unavailable();
            digest.update(payload).update('\n');
            stage.push({ ordinal: rows, cursor: randomUUID(), payload });
          }
          await query(
            `INSERT INTO export_snapshot.row(snapshot_id,ordinal,cursor,payload)
            SELECT $id, ordinal, cursor, payload
            FROM jsonb_to_recordset($stage::jsonb) AS r(ordinal integer, cursor uuid, payload text)`,
            {
              id,
              stage: JSON.stringify(stage),
            },
          );
        }
        const hash = digest.digest('hex');
        await query(
          'UPDATE export_snapshot.manifest SET rows=$rows, bytes=$bytes, digest=$hash WHERE id=$id',
          { id, rows, bytes, hash },
        );
        return {
          id,
          taken_at: takenAt,
          expires_at: expiresAt,
          rows,
          bytes,
          digest: hash,
        };
      });
    },
    page(id, cursor) {
      return run('page', async (query) => {
        const [current] = await query(
          `SELECT (SELECT next_page_at <= clock_timestamp() FROM export_snapshot.rate WHERE export_snapshot.rate.id=1) AS allowed
          FROM export_snapshot.manifest WHERE id=$id AND expires_at > clock_timestamp()`,
          { id },
        );
        if (!current) throw new HttpError('NOT_FOUND');
        let after = 0;
        if (cursor) {
          const [previous] = await query(
            'SELECT ordinal FROM export_snapshot.row WHERE snapshot_id=$id AND cursor=$cursor',
            { id, cursor },
          );
          if (!previous) throw new HttpError('INVALID_INPUT');
          after = previous.ordinal;
        }
        if (!current.allowed) throw unavailable();
        const rows = await query(
          `SELECT payload,cursor FROM export_snapshot.row
          WHERE snapshot_id=$id AND ordinal>$after ORDER BY ordinal LIMIT $limit`,
          { id, after, limit: bounds.pageRows + 1 },
        );
        const items = [];
        let next = null;
        for (const row of rows.slice(0, bounds.pageRows)) {
          const record = JSON.parse(row.payload);
          if (
            Buffer.byteLength(
              JSON.stringify(envelope(id, [...items, record], row.cursor)),
            ) > bounds.pageBytes
          )
            break;
          items.push(record);
          next = row.cursor;
        }
        if (rows.length && !items.length) throw unavailable();
        await query(
          `UPDATE export_snapshot.rate SET next_page_at=clock_timestamp()+interval '500 milliseconds' WHERE id=1`,
        );
        return envelope(id, items, items.length < rows.length ? next : null);
      });
    },
    cancel(id) {
      return run('cancel', async (query) => {
        await query(
          'UPDATE export_snapshot.manifest SET expires_at=LEAST(expires_at,clock_timestamp()) WHERE id=$id',
          { id },
        );
        return { status: 'ok' };
      });
    },
    health() {
      return run('health', async (query) => {
        const [row] = await query(`SELECT clock_timestamp() AS checked,
          floor(extract(epoch FROM (clock_timestamp() -
            (SELECT occurred_at FROM app.outbox WHERE sent_at IS NULL ORDER BY occurred_at LIMIT 1)
          )))::integer AS age`);
        return {
          checked_at: row.checked.toISOString(),
          oldest_pending_seconds:
            row.age === null ? null : Math.max(0, row.age),
        };
      });
    },
    prune() {
      return run('cleanup', async (query) => {
        await query(`WITH batch AS (
            SELECT r.snapshot_id,r.ordinal FROM export_snapshot.row r
            JOIN export_snapshot.manifest m ON r.snapshot_id=m.id
            WHERE m.expires_at <= clock_timestamp() LIMIT 500
          ) DELETE FROM export_snapshot.row r USING batch b
          WHERE r.snapshot_id=b.snapshot_id AND r.ordinal=b.ordinal`);
        await query(`DELETE FROM export_snapshot.manifest m WHERE expires_at <= clock_timestamp()
          AND NOT EXISTS (SELECT FROM export_snapshot.row r WHERE r.snapshot_id=m.id)`);
      });
    },
  };
}

export function configureSnapshot(owner, config, openDatabase, source) {
  if (!config.exportPassword) return undefined;
  const connection = openDatabase({
    ...config.database,
    user: owner + '_snapshot',
    password: config.exportPassword,
  });
  const store = snapshotStore(connection, source);
  let active;
  const timer = setInterval(() => {
    if (active) return;
    active = store
      .prune()
      .catch(() => {})
      .finally(() => {
        active = undefined;
      });
  }, 2000).unref();
  let stopping;
  return {
    store,
    stop() {
      stopping ??= (async () => {
        clearInterval(timer);
        await active;
        await connection.close();
      })();
      return stopping;
    },
  };
}
