import { randomBytes, createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { mkdir, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it } from 'vitest';
import pg from 'pg';
import { startPostgres } from '../../identity/test/support/postgres.js';
import { openCatalogDatabase } from '../../catalog/src/database.js';
import { openTicketingDatabase } from '../../ticketing/src/database.js';
import { migrateCatalog } from '../../catalog/src/migrations.js';
import { migrateTicketing } from '../../ticketing/src/migrations.js';
import { catalogSnapshotSource } from '../../catalog/src/snapshot-source.js';
import { ticketingSnapshotSource } from '../../ticketing/src/snapshot-source.js';
import { provisionSnapshot } from '@ticketera/owner-snapshot/provision';
import { snapshotBounds, snapshotStore } from '@ticketera/owner-snapshot';

const catalogSeedId = 'a0000000-0000-4000-8000-000000000001';
const ticketSeedId = 'd0000000-0000-4000-8000-000000000001';
const snapshotTitle = '界'.repeat(120);
const maxBytes = snapshotBounds.bytes;
const standardRow = {
  id: catalogSeedId,
  revision: '1',
  category: '',
  state: 'PUBLISHED',
  title: snapshotTitle,
  starts_at: '2027-05-01T10:00:00.000Z',
};
const categoryLength = Math.floor(
  (maxBytes / 50_000 - Buffer.byteLength(JSON.stringify(standardRow) + '\n')) /
    3,
);
const catalogNormal = '界'.repeat(categoryLength - 1);
const ioSql = `SELECT COALESCE(sum(calls),0)::int AS statements,
  COALESCE(sum(shared_blks_hit),0)::int AS buffer_hits,
  COALESCE(sum(shared_blks_read),0)::int AS buffer_reads,
  COALESCE(sum(temp_blks_read),0)::int AS temporary_blocks_read,
  COALESCE(sum(temp_blks_written),0)::int AS temporary_blocks_written
  FROM public.pg_stat_statements WHERE userid=(SELECT oid FROM pg_roles WHERE rolname=$1)
  AND dbid=(SELECT oid FROM pg_database WHERE datname=current_database())`;

async function seedCatalog(db) {
  await db.query(
    `INSERT INTO app.event(id,owner_id,title,description,category,organizer,venue,starts_at,display_tz,state)
    SELECT ('a0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
      'f0000000-0000-4000-8000-000000000001',$title,'Evento de prueba',$category,'Organización','Lugar',
      '2027-05-01T10:00:00Z','UTC','PUBLISHED' FROM generate_series(1,50000) n`,
    { bind: { title: snapshotTitle, category: catalogNormal } },
  );
}
async function seedTicketing(settings) {
  const db = new pg.Client({ ...settings, database: 'ticketing_db' });
  await db.connect();
  try {
    await db.query(`INSERT INTO app.event_sale(event_id,owner_id)
      VALUES ('e0000000-0000-4000-8000-000000000001','f0000000-0000-4000-8000-000000000002');
      CREATE TEMP TABLE seed AS
      SELECT ('b0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid AS reservation,
        ('c0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid AS attempt,
        ('d0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid AS purchase,
        ('f0000000-0000-4000-8000-'||lpad((n%100+1)::text,12,'0'))::uuid AS customer_id,
        'e0000000-0000-4000-8000-000000000001'::uuid AS event_id,n
      FROM generate_series(1,50001) n;
      INSERT INTO app.reservation(id,event_id,customer_id,state,created_at,expires_at)
      SELECT reservation,event_id,customer_id,'CONFIRMED',now()-interval '1 day',now() FROM seed;
      INSERT INTO app.payment_attempt(id,reservation_id,outcome,attempt_ref,digest,contract_version,simulation_case,decided_at)
      SELECT attempt,reservation,'APPROVED',attempt,repeat('a',64),1,'APPROVAL_PATH',now()-interval '1 day' FROM seed;
      INSERT INTO app.purchase(id,reservation_id,approved_attempt_id,event_id,customer_id,total_minor,confirmed_at)
      SELECT purchase,reservation,attempt,event_id,customer_id,1,
        CASE WHEN n=50001 THEN now()+interval '1 day' ELSE now()-interval '1 day' END FROM seed`);
  } finally {
    await db.end();
  }
}
function duration(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  const at = (p) =>
    Number(
      (sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? 0).toFixed(2),
    );
  return { samples: sorted.length, p50_ms: at(0.5), p95_ms: at(0.95) };
}
async function probe(db, statement, owner) {
  const values = [];
  let errors = 0;
  return {
    signals() {
      return { owner, ...duration(values), errors };
    },
    async sample() {
      const start = performance.now();
      try {
        const [records] = await db.query(statement);
        if (records.length !== 1)
          throw new Error(
            'La lectura propietaria no devolvió la fila sembrada.',
          );
        values.push(performance.now() - start);
      } catch {
        errors++;
      }
    },
  };
}
async function observe(read, task, interval = 30) {
  const stop = new globalThis.AbortController();
  const sampling = (async () => {
    while (!stop.signal.aborted) {
      await read.sample();
      await delay(interval, undefined, { signal: stop.signal }).catch(() => {});
    }
  })();
  try {
    return await task();
  } finally {
    stop.abort();
    await sampling;
  }
}
async function paginated(store, manifest) {
  let cursor,
    rows = 0,
    bytes = 0,
    pages = 0,
    max_page_bytes = 0;
  const digest = createHash('sha256');
  const start = performance.now();
  const timings = [];
  do {
    if (cursor) await delay(510);
    const phase = performance.now();
    const page = await store.page(manifest.id, cursor);
    timings.push(performance.now() - phase);
    max_page_bytes = Math.max(
      max_page_bytes,
      Buffer.byteLength(JSON.stringify(page)),
    );
    pages++;
    for (const item of page.items) {
      const line = JSON.stringify(item) + '\n';
      digest.update(line);
      bytes += Buffer.byteLength(line);
      rows++;
    }
    expect(page.items.length).toBeLessThanOrEqual(snapshotBounds.pageRows);
    cursor = page.next_cursor;
  } while (cursor);
  expect(max_page_bytes).toBeLessThanOrEqual(snapshotBounds.pageBytes);
  expect({ rows, bytes, digest: digest.digest('hex') }).toEqual({
    rows: manifest.rows,
    bytes: manifest.bytes,
    digest: manifest.digest,
  });
  return {
    pages,
    max_page_bytes,
    ms: Math.round(performance.now() - start),
    ...duration(timings),
  };
}
async function measure({ owner, db, monitor, runtime, op, store, excess }) {
  const [before] = await monitor.query(ioSql.replace('$1', '$role'), {
    bind: { role: owner + '_snapshot' },
  });
  const filesSql =
    'SELECT temp_files::int,temp_bytes::bigint FROM pg_stat_database WHERE datname=current_database()';
  const [[filesBefore]] = await monitor.query(filesSql);
  const baseline = await probe(runtime, op, owner);
  for (let i = 0; i < 35; i++) {
    await baseline.sample();
    await delay(9);
  }
  const during = await probe(runtime, op, owner);
  const started = performance.now();
  const manifest = await observe(during, () => store.materialize(), 14);
  const materialization_ms = Number((performance.now() - started).toFixed(2));
  expect(manifest.rows).toBe(snapshotBounds.rows);
  if (owner === 'catalog')
    expect(manifest.bytes).toBeGreaterThan(maxBytes * 0.98);
  const report = {
    owner,
    rows: manifest.rows,
    bytes: manifest.bytes,
    materialization_ms,
    operation: {
      baseline: baseline.signals(),
      during_materialization: during.signals(),
    },
  };
  process.stdout.write(JSON.stringify(report) + '\n');
  const pageProbe = await probe(runtime, op, owner);
  report.pagination = await observe(
    pageProbe,
    () => paginated(store, manifest),
    250,
  );
  report.operation.during_pagination = pageProbe.signals();
  await delay(1100);
  const [[after]] = await monitor.query(ioSql.replace('$1', '$role'), {
    bind: { role: owner + '_snapshot' },
  });
  const [[filesAfter]] = await monitor.query(filesSql);
  report.io = {
    ...Object.fromEntries(
      Object.keys(after).map((key) => [key, after[key] - before[0][key]]),
    ),
    database_temp_files: filesAfter.temp_files - filesBefore.temp_files,
    database_temp_bytes:
      Number(filesAfter.temp_bytes) - Number(filesBefore.temp_bytes),
  };
  await store.cancel(manifest.id);
  await db.query(excess);
  await expect(store.materialize()).rejects.toMatchObject({
    code: 'DEPENDENCY_UNAVAILABLE',
  });
  const [[unpublished]] = await monitor.query(
    'SELECT count(*)::int AS n FROM export_snapshot.manifest WHERE expires_at > clock_timestamp()',
  );
  expect(unpublished.n).toBe(0);
  report.excess_rejected = owner === 'catalog' ? 'bytes' : 'rows';
  report.rejected_fixture_bytes =
    owner === 'ticketing'
      ? (manifest.bytes / manifest.rows) * (snapshotBounds.rows + 1)
      : Buffer.byteLength(
          JSON.stringify({ ...standardRow, category: '界'.repeat(80) }) + '\n',
        ) * snapshotBounds.rows;
  return report;
}

it('REV-II-008 mide ambos exportadores con 50.000 filas y paginación completa', async () => {
  const cluster = await startPostgres({ queryStats: true });
  const connections = [];
  const open = (factory, settings) => {
    const db = factory(settings);
    connections.push(db);
    return db;
  };
  try {
    const fixtures = [
      {
        owner: 'catalog',
        factory: openCatalogDatabase,
        migrate: migrateCatalog,
        source: catalogSnapshotSource,
        seed: seedCatalog,
        op: `SELECT title,category FROM app.event WHERE id='${catalogSeedId}'`,
        excess: "UPDATE app.event SET category=repeat('界',80)",
      },
      {
        owner: 'ticketing',
        factory: openTicketingDatabase,
        migrate: migrateTicketing,
        source: ticketingSnapshotSource,
        seed: () => seedTicketing(cluster.admin),
        op: `SELECT id,total_minor FROM app.purchase WHERE id='${ticketSeedId}'`,
        excess:
          "UPDATE app.purchase SET confirmed_at=now()-interval '1 minute' WHERE confirmed_at>now()",
      },
    ];
    const results = await Promise.allSettled(
      fixtures.map(
        async ({ owner, factory, migrate, source, seed, op, excess }) => {
          const db = open(factory, cluster[owner + 'Migrator']);
          await migrate(db);
          await seed(db);
          const monitor = open(factory, cluster.admin);
          await monitor.query(
            'CREATE EXTENSION IF NOT EXISTS pg_stat_statements',
          );
          const password = randomBytes(32).toString('hex');
          await provisionSnapshot(cluster.admin, owner, password);
          const exporter = open(factory, {
            ...cluster.admin,
            user: owner + '_snapshot',
            password,
          });
          const runtime = open(factory, cluster[owner + 'Runtime']);
          return measure({
            owner,
            db,
            monitor,
            runtime,
            op,
            store: snapshotStore(exporter, source),
            excess,
          });
        },
      ),
    );
    const report = results.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    await mkdir('reports/recommendations', { recursive: true });
    await writeFile(
      'reports/recommendations/capacity.json',
      JSON.stringify(report, null, 2) + '\n',
    );
    process.stdout.write(JSON.stringify({ capacity: report }) + '\n');
  } finally {
    await Promise.allSettled(connections.map((db) => db.close()));
    cluster.close();
  }
}, 590_000);
