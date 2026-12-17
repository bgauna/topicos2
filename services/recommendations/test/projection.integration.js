import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { beforeAll, afterAll, expect, it } from 'vitest';
import supertest from 'supertest';
import { startPostgres } from '../../identity/test/support/postgres.js';
import { startJetStream } from '../../catalog/test/support/jetstream.js';
import { openCatalogDatabase } from '../../catalog/src/database.js';
import { openTicketingDatabase } from '../../ticketing/src/database.js';
import { migrateCatalog } from '../../catalog/src/migrations.js';
import { migrateTicketing } from '../../ticketing/src/migrations.js';
import { catalogSnapshotSource } from '../../catalog/src/snapshot-source.js';
import { ticketingSnapshotSource } from '../../ticketing/src/snapshot-source.js';
import { createApp as catalogApp } from '../../catalog/src/app.js';
import { createApp as ticketingApp } from '../../ticketing/src/app.js';
import { provisionSnapshot } from '@ticketera/owner-snapshot/provision';
import { snapshotBounds, snapshotStore } from '@ticketera/owner-snapshot';
import { catalogSubject } from '@ticketera/contracts/catalog';
import { purchaseConfirmedSubject } from '@ticketera/contracts/sales';
import { recommendationsPermissions } from '@ticketera/contracts/recommendations';
import { jetstream, jetstreamManager } from '@ticketera/messaging/jetstream';
import { openRecommendationsDatabase } from '../src/database.js';
import { provisionRecommendations } from '../src/provision.js';
import { migrateRecommendations } from '../src/migrations.js';
import { projectionStore } from '../src/projection-store.js';
import { openRankingPool, rankingAdmission } from '../src/ranking-admission.js';
import { rankingStore } from '../src/ranking-store.js';
import { createBudget } from '@ticketera/contracts/budget';
import {
  consumeProjectionMessage,
  ownerSnapshotClient,
  parseProjectionEvent,
  reconcileProjection,
  startProjection,
  reconciliationDue,
} from '../src/projection-worker.js';

const secret = () => randomBytes(32).toString('hex');
const sink = { write() {} };
const database = [];
const sockets = [];
const nc = [];
const authorized = { id: 'recommendations', token: secret() };
const other = { id: 'unrelated', token: secret() };
const roles = {
  catalog: recommendationsPermissions.catalogExport,
  ticketing: recommendationsPermissions.ticketingExport,
};
const key = randomUUID();
const path = '/internal/v1/recommendations/snapshots';
const now = () => new Date().toISOString();
const ownerId = randomUUID();
const oldPurchase = {
  purchase_id: randomUUID(),
  customer_id: randomUUID(),
  event_id: key,
  confirmed_at: new Date(Date.now() - 30 * 86_400_000).toISOString(),
};
let pgStack,
  brokerStack,
  catalog,
  ticketing,
  projections,
  snapshots,
  clients,
  catalogServer,
  rec,
  ticketingServer,
  rankPool;

const credentials = (request, actor = authorized) =>
  request
    .set('X-Identity-Service-Id', actor.id)
    .set('X-Identity-Service-Token', actor.token);
function databaseAt(open, settings) {
  const db = open(settings);
  database.push(db);
  return db;
}
async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  sockets.push(server);
  return server;
}
const origin = (server) => 'http://127.0.0.1:' + server.address().port;
async function rows(db, sql, bind) {
  return (await db.query(sql, { bind }))[0];
}
function event(revision, category = 'música') {
  return {
    event_id: randomUUID(),
    type: 'CatalogEventRevised',
    version: 1,
    aggregate_id: key,
    revision,
    occurred_at: now(),
    correlation_id: randomUUID(),
    payload: {
      id: key,
      revision,
      action: 'UPDATED',
      title: 'Festival',
      category,
      state: 'PUBLISHED',
      venue: 'Auditorio',
      starts_at: '2027-01-01T00:00:00.000Z',
      display_tz: 'UTC',
    },
  };
}
function purchase(data) {
  return {
    event_id: randomUUID(),
    type: 'PurchaseConfirmed',
    version: 1,
    aggregate_id: data.purchase_id,
    occurred_at: data.confirmed_at,
    correlation_id: randomUUID(),
    payload: {
      purchase_id: data.purchase_id,
      event_id: data.event_id,
      customer_id: data.customer_id,
      purchase_lines: [randomUUID()],
    },
  };
}
async function snapshotPurchase(data) {
  const reservation = randomUUID(),
    attempt = randomUUID();
  await rows(
    ticketing,
    `INSERT INTO app.event_sale(event_id,owner_id)
    VALUES ($event,$owner) ON CONFLICT DO NOTHING`,
    { event: data.event_id, owner: ownerId },
  );
  await rows(
    ticketing,
    `INSERT INTO app.reservation(id,event_id,customer_id,state,created_at,expires_at)
    VALUES ($reservation,$event,$customer,'CONFIRMED',now()-interval '1 minute',now())`,
    { reservation, event: data.event_id, customer: data.customer_id },
  );
  await rows(
    ticketing,
    `INSERT INTO app.payment_attempt(id,reservation_id,outcome,attempt_ref,digest,contract_version,simulation_case,decided_at)
    VALUES ($attempt,$reservation,'APPROVED',$attempt,repeat('a',64),1,'APPROVAL_PATH',now())`,
    { attempt, reservation },
  );
  await rows(
    ticketing,
    `INSERT INTO app.purchase(id,reservation_id,approved_attempt_id,event_id,customer_id,total_minor,confirmed_at)
    VALUES ($id,$reservation,$attempt,$event,$customer,1,$confirmed)`,
    {
      id: data.purchase_id,
      reservation,
      attempt,
      event: data.event_id,
      customer: data.customer_id,
      confirmed: data.confirmed_at,
    },
  );
}

beforeAll(async () => {
  pgStack = await startPostgres();
  catalog = databaseAt(openCatalogDatabase, pgStack.catalogMigrator);
  ticketing = databaseAt(openTicketingDatabase, pgStack.ticketingMigrator);
  await migrateCatalog(catalog);
  await migrateTicketing(ticketing);
  const secrets = [secret(), secret(), secret()];
  await provisionRecommendations(pgStack.admin, secrets);
  await migrateRecommendations(
    databaseAt(openRecommendationsDatabase, {
      ...pgStack.admin,
      user: 'recommendations_migrator',
      password: secrets[0],
    }),
  );
  rec = databaseAt(openRecommendationsDatabase, {
    ...pgStack.admin,
    user: 'recommendations_runtime',
    password: secrets[1],
  });
  projections = projectionStore(rec);
  rankPool = openRankingPool({
    ...pgStack.admin,
    user: 'recommendations_rank',
    password: secrets[2],
  });
  const exportPasswords = { catalog: secret(), ticketing: secret() };
  for (const name of Object.keys(exportPasswords))
    await provisionSnapshot(pgStack.admin, name, exportPasswords[name]);
  snapshots = {
    catalog: snapshotStore(
      databaseAt(openCatalogDatabase, {
        ...pgStack.admin,
        user: 'catalog_snapshot',
        password: exportPasswords.catalog,
      }),
      catalogSnapshotSource,
    ),
    ticketing: snapshotStore(
      databaseAt(openTicketingDatabase, {
        ...pgStack.admin,
        user: 'ticketing_snapshot',
        password: exportPasswords.ticketing,
      }),
      ticketingSnapshotSource,
    ),
  };
  const { generateKeyPairSync } = await import('node:crypto');
  const pem = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  }).publicKey.export({ type: 'spki', format: 'pem' });
  const ownerSettings = (owner) => ({
    clients: [authorized, other].map((actor) => ({
      ...actor,
      permissions: [roles[owner]],
    })),
    identity: {
      origin: 'http://127.0.0.1:1',
      credential: { id: owner, token: secret() },
    },
    catalog: {
      origin: 'http://127.0.0.1:1',
      credential: { id: owner, token: secret() },
    },
    jwt: { issuer: 'core', audience: 'ticketera', keys: { test: pem } },
  });
  catalogServer = await listen(
    catalogApp({
      config: ownerSettings('catalog'),
      events: {},
      snapshot: snapshots.catalog,
      destination: sink,
    }),
  );
  ticketingServer = await listen(
    ticketingApp({
      config: ownerSettings('ticketing'),
      inventory: {},
      snapshot: snapshots.ticketing,
      destination: sink,
    }),
  );
  clients = {
    catalog: ownerSnapshotClient('catalog', {
      origin: origin(catalogServer),
      credential: authorized,
    }),
    ticketing: ownerSnapshotClient('ticketing', {
      origin: origin(ticketingServer),
      credential: authorized,
    }),
  };
  await rows(
    catalog,
    `INSERT INTO app.event(id,owner_id,title,description,category,organizer,venue,starts_at,display_tz,state,revision)
    SELECT $id,$owner,'Festival','Descripción privada','Música','Organizador','Auditorio','2027-01-01T00:00:00Z','UTC','PUBLISHED',2`,
    { id: key, owner: ownerId },
  );
  await rows(
    catalog,
    `INSERT INTO app.event(id,owner_id,title,description,category,organizer,venue,starts_at,display_tz)
    SELECT gen_random_uuid(),$owner,'No publicado','Descripción','Teatro','Organizador','Auditorio','2027-01-01T00:00:00Z','UTC'
    FROM generate_series(1,101)`,
    { owner: ownerId },
  );
}, 90_000);

afterAll(async () => {
  try {
    await Promise.all(nc.map((connection) => connection.close()));
    await Promise.all(
      sockets.map((server) => new Promise((resolve) => server.close(resolve))),
    );
    await rankPool?.end();
    await Promise.all(database.map((db) => db.close()));
  } finally {
    try {
      brokerStack?.close();
    } finally {
      pgStack?.close();
    }
  }
});

it('2.1 exporta con ACL, manifiesto, páginas limitadas, aislamiento y limpieza', async () => {
  const api = supertest(catalogServer);
  await api.post(path).expect(401);
  await credentials(api.post(path), other).expect(403);
  const started = globalThis.performance.now();
  const manifest = await clients.catalog.create();
  const elapsed = globalThis.performance.now() - started;
  expect(elapsed).toBeLessThan(17_000);
  expect(manifest.rows).toBe(102);
  await expect(clients.catalog.create()).rejects.toMatchObject({
    code: 'DEPENDENCY_UNAVAILABLE',
  });
  const first = await clients.catalog.page(manifest.id);
  expect(first.items).toHaveLength(100);
  expect(first.next_cursor).toBeTruthy();
  await expect(
    clients.catalog.page(manifest.id, first.next_cursor),
  ).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  await delay(530);
  await expect(
    clients.catalog.page(manifest.id, randomUUID()),
  ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  const last = await clients.catalog.page(manifest.id, first.next_cursor);
  expect(last.items).toHaveLength(2);
  expect(last.next_cursor).toBeNull();
  const all = [...first.items, ...last.items];
  expect(
    all
      .filter(({ state }) => state === 'DRAFT')
      .every((row) => !('title' in row)),
  ).toBe(true);
  const text = all.map((row) => JSON.stringify(row) + '\n').join('');
  expect(manifest.bytes).toBe(Buffer.byteLength(text));
  process.stdout.write(
    JSON.stringify({
      export: 'catalog',
      rows: manifest.rows,
      bytes: manifest.bytes,
      milliseconds: Math.round(elapsed),
    }) + '\n',
  );
  expect(manifest.digest).toBe(createHash('sha256').update(text).digest('hex'));
  await delay(530);
  expect(await clients.catalog.page(manifest.id)).toEqual(first);
  await clients.catalog.cancel(manifest.id);
  await expect(clients.catalog.page(manifest.id)).rejects.toMatchObject({
    code: 'NOT_FOUND',
  });
  await snapshots.catalog.prune();
  const adminCatalog = databaseAt(openCatalogDatabase, pgStack.admin);
  const expiring = await clients.catalog.create();
  await rows(
    adminCatalog,
    "UPDATE export_snapshot.manifest SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$id",
    { id: expiring.id },
  );
  await expect(clients.catalog.page(expiring.id)).rejects.toMatchObject({
    code: 'NOT_FOUND',
  });
  await snapshots.catalog.prune();
  const byteLimit = snapshotStore(adminCatalog, catalogSnapshotSource, {
    ...snapshotBounds,
    bytes: 200,
  });
  await expect(byteLimit.materialize()).rejects.toMatchObject({
    code: 'DEPENDENCY_UNAVAILABLE',
  });
  const timeLimit = snapshotStore(
    adminCatalog,
    async (query) => {
      await query('SELECT pg_sleep(0.5)');
      return [];
    },
    { ...snapshotBounds, materializeMs: 100 },
  );
  await expect(timeLimit.materialize()).rejects.toMatchObject({
    code: 'DEPENDENCY_UNAVAILABLE',
  });
  const rights = await rows(
    adminCatalog,
    `SELECT
    has_column_privilege('catalog_snapshot','app.event','title','SELECT') AS title,
    has_column_privilege('catalog_snapshot','app.event','description','SELECT') AS description,
    has_database_privilege('catalog_snapshot','ticketing_db','CONNECT') AS other_database,
    has_schema_privilege('catalog_runtime','export_snapshot','USAGE') AS runtime_stage`,
  );
  expect(rights).toEqual([
    {
      title: true,
      description: false,
      other_database: false,
      runtime_stage: false,
    },
  ]);
  const runtime = databaseAt(openCatalogDatabase, pgStack.catalogRuntime);
  let ready;
  const startedReading = new Promise((resolve) => {
    ready = resolve;
  });
  const slow = snapshotStore(
    adminCatalog,
    async (query) => {
      ready();
      await query('SELECT pg_sleep(0.4)');
      return catalogSnapshotSource(query, undefined, null);
    },
    { ...snapshotBounds, rows: 1 },
  );
  const interrupted = expect(slow.materialize()).rejects.toMatchObject({
    code: 'DEPENDENCY_UNAVAILABLE',
  });
  await startedReading;
  expect(
    await rows(runtime, 'SELECT count(*)::int AS n FROM app.event'),
  ).toEqual([{ n: 102 }]);
  await expect(clients.catalog.create()).rejects.toMatchObject({
    code: 'DEPENDENCY_UNAVAILABLE',
  });
  await interrupted;
  const [plan] = await rows(
    runtime,
    'EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT id FROM app.event ORDER BY id LIMIT 100',
  );
  const step = plan['QUERY PLAN'][0];
  expect(step.Plan['Actual Rows']).toBe(100);
  process.stdout.write(
    JSON.stringify({
      query: 'catalog_keyset',
      rows: step.Plan['Actual Rows'],
      sharedHits: step.Plan['Shared Hit Blocks'],
      sharedReads: step.Plan['Shared Read Blocks'],
      tempReads: step.Plan['Temp Read Blocks'],
      tempWrites: step.Plan['Temp Written Blocks'],
      milliseconds: step['Execution Time'],
    }) + '\n',
  );
  const limited = snapshotStore(adminCatalog, catalogSnapshotSource, {
    ...snapshotBounds,
    rows: 100,
  });
  await expect(limited.materialize()).rejects.toMatchObject({
    code: 'DEPENDENCY_UNAVAILABLE',
  });
  const count = await rows(
    adminCatalog,
    'SELECT count(*)::int AS n FROM export_snapshot.row',
  );
  expect(count).toEqual([{ n: 0 }]);
});

it('2.2 y 2.3 recuperan con JetStream real, reentrega, corte, revisión y proyección de categorías', async () => {
  brokerStack = await startJetStream({ recommendations: true });
  const admin = await brokerStack.connectAs('infra');
  nc.push(admin);
  const subscriber = await brokerStack.connectAs('recommendations');
  nc.push(subscriber);
  const manager = await jetstreamManager(admin);
  await manager.consumers.update('CORE_EVENTS', 'RECOMMENDATIONS', {
    ack_wait: 1_000_000_000,
  });
  const bus = jetstream(admin);
  let consumer = await jetstream(subscriber).consumers.get(
    'CORE_EVENTS',
    'RECOMMENDATIONS',
  );
  const broker = {
    async info() {
      const info = await manager.streams.info('CORE_EVENTS');
      return {
        created: info.created,
        first: Math.max(info.state.first_seq, 1),
        last: info.state.last_seq,
      };
    },
  };
  await projections.stream(await broker.info());
  await snapshotPurchase(oldPurchase);
  const updated = event('3', 'Teatro');
  await rows(
    catalog,
    "UPDATE app.event SET category='Teatro',revision=3 WHERE id=$id",
    { id: key },
  );
  await bus.publish(catalogSubject, Buffer.from(JSON.stringify(updated)), {
    msgID: updated.event_id,
  });
  const message = await consumer.next({ expires: 1500 });
  expect(message).toBeTruthy();
  const parsed = parseProjectionEvent(message);
  await projections.capture(message.seq, parsed);
  // El commit ya es durable, pero la conexión que recibió el mensaje desaparece sin ACK.
  await subscriber.close();
  const restarted = await brokerStack.connectAs('recommendations');
  nc.push(restarted);
  consumer = await jetstream(restarted).consumers.get(
    'CORE_EVENTS',
    'RECOMMENDATIONS',
  );
  const retry = await consumer.next({ expires: 2500 });
  expect(retry.info.deliveryCount).toBeGreaterThan(1);
  await consumeProjectionMessage(projections, retry);

  const republished = await bus.publish(
    catalogSubject,
    Buffer.from(JSON.stringify(updated)),
    { msgID: updated.event_id },
  );
  expect(republished.duplicate).toBe(false);
  await consumeProjectionMessage(
    projections,
    await consumer.next({ expires: 1500 }),
  );
  expect(
    await rows(rec, 'SELECT count(*)::int AS n FROM app.projection_inbox'),
  ).toEqual([{ n: 1 }]);

  const duringSnapshot = event('4', 'Teatro');
  let published = false;
  const concurrentClients = {
    ...clients,
    catalog: {
      ...clients.catalog,
      async page(...args) {
        const page = await clients.catalog.page(...args);
        if (!published) {
          published = true;
          await bus.publish(
            catalogSubject,
            Buffer.from(JSON.stringify(duringSnapshot)),
          );
          await consumeProjectionMessage(
            projections,
            await consumer.next({ expires: 1500 }),
          );
        }
        return page;
      },
    },
  };
  const generation = await reconcileProjection(
    projections,
    concurrentClients,
    broker,
  );
  expect(generation).toBeTruthy();
  expect(await projections.containsAll(['teatro'])).toBe(true);
  const stateAfterJetStream = await projections.control();
  expect(
    await rows(
      rec,
      "SELECT revision::text FROM app.cache_invalidation WHERE scope='global'",
    ),
  ).toEqual([{ revision: stateAfterJetStream.epoch }]);
  const fromProjection = await rankingStore(rankingAdmission(rankPool)).read(
    oldPurchase.customer_id,
    createBudget(),
  );
  expect(fromProjection.mode).toBe('PERSONALIZED');
  expect(fromProjection.items[0]).toMatchObject({
    id: oldPurchase.event_id,
    factors: { history: 10_000 },
  });

  expect(await projections.containsAll(['música'])).toBe(false);
  const snapshot = () =>
    rows(
      rec,
      'SELECT purchase_id FROM app.projected_purchase WHERE generation=$generation',
      { generation },
    );
  expect(await snapshot()).toEqual([{ purchase_id: oldPurchase.purchase_id }]);

  for (const [subject, fact] of [
    [catalogSubject, event('2')],
    [purchaseConfirmedSubject, purchase(oldPurchase)],
  ]) {
    await bus.publish(subject, Buffer.from(JSON.stringify(fact)));
    await consumeProjectionMessage(
      projections,
      await consumer.next({ expires: 1500 }),
    );
  }
  expect(await projections.containsAll(['teatro'])).toBe(true);
  expect(await snapshot()).toEqual([{ purchase_id: oldPurchase.purchase_id }]);

  const next = await projections.begin();
  await projections.load(next, 'catalog', [
    {
      id: key,
      revision: '4',
      state: 'PUBLISHED',
      category: 'teatro',
      title: 'Festival',
      starts_at: updated.payload.starts_at,
    },
  ]);
  const concurrent = event('5', 'DanZa');
  await bus.publish(catalogSubject, Buffer.from(JSON.stringify(concurrent)));
  await consumeProjectionMessage(
    projections,
    await consumer.next({ expires: 1500 }),
  );
  expect(
    await projections.promote(next, (await broker.info()).last, true),
  ).toBe(false);
  await projections.replay(next);
  expect(
    await projections.promote(next, (await broker.info()).last, true),
  ).toBe(true);
  expect(await projections.containsAll(['danza'])).toBe(true);
  expect(await projections.containsAll(['teatro'])).toBe(false);

  // Simula fallos antes de la transacción y pérdida de su respuesta después de confirmar.
  const badManifest = {
    ...clients,
    catalog: {
      ...clients.catalog,
      create: async () => ({
        ...(await clients.catalog.create()),
        digest: '0'.repeat(64),
      }),
    },
  };
  await expect(
    reconcileProjection(projections, badManifest, broker),
  ).rejects.toMatchObject({
    code: 'DEPENDENCY_UNAVAILABLE',
  });
  expect((await projections.control()).active).toBe(next);
  await rows(
    catalog,
    "UPDATE app.event SET category='Danza',revision=5 WHERE id=$id",
    { id: key },
  );
  const recAdmin = databaseAt(openRecommendationsDatabase, pgStack.admin);
  await rows(
    recAdmin,
    `CREATE FUNCTION app.abort_promotion() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.active IS DISTINCT FROM OLD.active THEN RAISE EXCEPTION 'fixture: abortar promoción'; END IF;
      RETURN NEW;
    END $$;
    CREATE CONSTRAINT TRIGGER abort_promotion AFTER UPDATE ON app.projection_control
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.abort_promotion()`,
  );
  try {
    await expect(
      reconcileProjection(projections, clients, broker),
    ).rejects.toThrow();
    expect((await projections.control()).active).toBe(next);
  } finally {
    await rows(
      recAdmin,
      'DROP TRIGGER abort_promotion ON app.projection_control; DROP FUNCTION app.abort_promotion()',
    );
  }
  const lostResponse = {
    ...projections,
    async promote(...args) {
      const applied = await projections.promote(...args);
      if (applied) throw new Error('fixture: respuesta no recibida');
      return applied;
    },
  };
  const recovered = await rec.transaction(
    { isolationLevel: 'REPEATABLE READ', readOnly: true },
    async (transaction) => {
      const current = () =>
        rec.query('SELECT active FROM app.projection_control', { transaction });
      expect((await current())[0][0].active).toBe(next);
      const promoted = await reconcileProjection(lostResponse, clients, broker);
      expect((await current())[0][0].active).toBe(next);
      return promoted;
    },
  );
  expect((await projections.control()).active).toBe(recovered);
  expect(await projections.containsAll(['danza'])).toBe(true);
  expect(
    await rows(
      rec,
      'SELECT count(*)::int AS n FROM app.projection_snapshot WHERE generation=$id AND verified',
      { id: recovered },
    ),
  ).toEqual([{ n: 2 }]);
  const preference = randomUUID();
  await rows(
    rec,
    "INSERT INTO app.preferences(subject_id,categories,revision) VALUES ($id,ARRAY['danza'],1)",
    { id: preference },
  );
  await rows(
    rec,
    "UPDATE app.projection_generation SET changed_at=clock_timestamp()-interval '2 hours' WHERE state IN ('RETIRED','ABANDONED')",
  );
  await rows(
    rec,
    "UPDATE app.projected_purchase SET confirmed_at=clock_timestamp()-interval '367 days'",
  );
  await rows(
    rec,
    "UPDATE app.projection_inbox SET applied_at=clock_timestamp()-interval '9 days'",
  );
  await rows(
    rec,
    "UPDATE app.projection_journal SET captured_at=clock_timestamp()-interval '25 hours'",
  );
  await projections.prune();
  expect(
    await rows(rec, 'SELECT state FROM app.projection_generation'),
  ).toEqual([{ state: 'ACTIVE' }]);
  expect(
    await rows(rec, 'SELECT purchase_id FROM app.projected_purchase'),
  ).toEqual([]);
  expect(await rows(rec, 'SELECT event_id FROM app.projection_inbox')).toEqual(
    [],
  );
  expect(
    await rows(rec, 'SELECT position FROM app.projection_journal'),
  ).toEqual([]);
  expect(
    await rows(
      rec,
      'SELECT categories FROM app.preferences WHERE subject_id=$id',
      { id: preference },
    ),
  ).toEqual([{ categories: ['danza'] }]);
  const expired = {
    ...oldPurchase,
    purchase_id: randomUUID(),
    confirmed_at: '2023-01-01T00:00:00Z',
  };
  await bus.publish(
    purchaseConfirmedSubject,
    Buffer.from(JSON.stringify(purchase(expired))),
  );
  await consumeProjectionMessage(
    projections,
    await consumer.next({ expires: 1500 }),
  );
  expect(
    await rows(
      rec,
      'SELECT purchase_id FROM app.projected_purchase WHERE purchase_id=$id',
      { id: expired.purchase_id },
    ),
  ).toEqual([]);
  await bus.publish(catalogSubject, Buffer.from('{}'));
  await consumeProjectionMessage(
    projections,
    await consumer.next({ expires: 1500 }),
  );
  await expect(projections.containsAll(['danza'])).rejects.toMatchObject({
    code: 'DEPENDENCY_UNAVAILABLE',
  });
  expect(
    await rows(rec, 'SELECT reason FROM app.projection_quarantine'),
  ).toEqual([{ reason: 'INVALID_EVENT' }]);

  const observed = [];
  const stop = await startProjection(
    projections,
    {
      broker: brokerStack.settings('recommendations'),
      owners: {
        catalog: { origin: origin(catalogServer), credential: authorized },
        ticketing: { origin: origin(ticketingServer), credential: authorized },
      },
    },
    (event) => observed.push(event),
  );
  try {
    await expect
      .poll(async () => (await projections.control()).healthy, {
        timeout: 12_000,
      })
      .toBe(true);
    expect(observed).toContain('reconciled');
    expect(await projections.containsAll(['danza'])).toBe(true);
  } finally {
    await stop();
  }
}, 60_000);

it('REV-II-007 recupera el durable y distingue una misma secuencia entre streams recreados', async () => {
  const admin = await brokerStack.connectAs('infra');
  nc.push(admin);
  const manager = await jetstreamManager(admin);
  const bus = jetstream(admin);
  const readInfo = async () => {
    const info = await manager.streams.info('CORE_EVENTS');
    return {
      created: info.created,
      first: Math.max(info.state.first_seq, 1),
      last: info.state.last_seq,
    };
  };
  const previous = await readInfo();
  const streamConfig = (await manager.streams.info('CORE_EVENTS')).config;
  const consumerConfig = (
    await manager.consumers.info('CORE_EVENTS', 'RECOMMENDATIONS')
  ).config;
  const [priorFault] = await rows(
    rec,
    'SELECT stream_created,stream_seq FROM app.projection_quarantine',
  );
  expect(priorFault.stream_created).toBe(previous.created);
  const prior = await projections.control();
  let abandoned;
  let recreated = false;
  const controlled = {
    ...projections,
    async begin(identity) {
      abandoned = await projections.begin(identity);
      return abandoned;
    },
  };
  const sources = {
    ...clients,
    catalog: {
      ...clients.catalog,
      async page(...args) {
        const result = await clients.catalog.page(...args);
        if (recreated) return result;
        recreated = true;
        await manager.streams.delete('CORE_EVENTS');
        await manager.streams.add(streamConfig);
        for (let seq = 1; seq <= Number(priorFault.stream_seq); seq++) {
          const data =
            seq === Number(priorFault.stream_seq) ? {} : event('5', 'Danza');
          const ack = await bus.publish(
            catalogSubject,
            Buffer.from(JSON.stringify(data)),
          );
          expect(ack.seq).toBe(seq);
        }
        return result;
      },
    },
  };
  await expect(
    reconcileProjection(controlled, sources, { info: readInfo }),
  ).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  const replacement = await readInfo();
  expect(replacement.created).not.toBe(previous.created);
  expect(await projections.stream(previous)).toBe(false);
  expect(
    await rows(
      rec,
      'SELECT state FROM app.projection_generation WHERE id=$id',
      { id: abandoned },
    ),
  ).toEqual([{ state: 'ABANDONED' }]);
  const interrupted = await projections.control();
  expect(interrupted.active).toBe(prior.active);
  expect(interrupted.healthy).toBe(false);
  await expect(
    projections.capture(1, undefined, previous.created),
  ).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });

  const stop = await startProjection(projections, {
    broker: brokerStack.settings('recommendations'),
    owners: {
      catalog: { origin: origin(catalogServer), credential: authorized },
      ticketing: { origin: origin(ticketingServer), credential: authorized },
    },
  });
  try {
    await manager.consumers.add('CORE_EVENTS', consumerConfig);
    await expect
      .poll(async () => (await projections.control()).healthy, {
        timeout: 45_000,
      })
      .toBe(true);
    const state = await projections.control();
    expect(state.active).not.toBe(prior.active);
    expect(state.stream_created).toBe(replacement.created);
    expect(
      await rows(
        rec,
        'SELECT stream_created FROM app.projection_quarantine WHERE stream_seq=$seq ORDER BY stream_created',
        { seq: priorFault.stream_seq },
      ),
    ).toEqual([
      { stream_created: previous.created },
      { stream_created: replacement.created },
    ]);
    expect(
      await rows(
        rec,
        'SELECT purchase_id FROM app.projected_purchase WHERE generation=$id',
        { id: state.active },
      ),
    ).toEqual([{ purchase_id: oldPurchase.purchase_id }]);
    expect(await projections.containsAll(['danza'])).toBe(true);
  } finally {
    await stop();
  }
}, 55_000);

it('REV-II-009 conserva el plazo tras reiniciar el worker, excluye una ejecución concurrente y preserva preferencias', async () => {
  const state = await projections.control();
  const preferences = await rows(
    rec,
    'SELECT * FROM app.preferences ORDER BY subject_id',
  );
  const due = state.last_promoted.getTime() + 86_400_000;
  expect(reconciliationDue(state, due - 1)).toBe(false);
  expect(reconciliationDue(state, due)).toBe(true);
  expect(reconciliationDue(state, due + 1)).toBe(true);
  const restarted = projectionStore(rec);
  expect(reconciliationDue(await restarted.control(), due - 1)).toBe(false);
  expect(reconciliationDue(await restarted.control(), due)).toBe(true);
  await projections.exclusively(async () => {
    expect(
      await restarted.exclusively(() => {
        throw new Error('guarda concurrente abierta');
      }),
    ).toBeUndefined();
  });
  const recAdmin = databaseAt(openRecommendationsDatabase, pgStack.admin);
  await rows(
    recAdmin,
    "UPDATE app.projection_control SET last_promoted=clock_timestamp()-interval '24 hours'",
  );
  const stop = await startProjection(restarted, {
    broker: brokerStack.settings('recommendations'),
    owners: {
      catalog: { origin: origin(catalogServer), credential: authorized },
      ticketing: { origin: origin(ticketingServer), credential: authorized },
    },
  });
  try {
    await expect
      .poll(async () => (await restarted.control()).active, { timeout: 18_000 })
      .not.toBe(state.active);
    expect(
      await rows(rec, 'SELECT * FROM app.preferences ORDER BY subject_id'),
    ).toEqual(preferences);
  } finally {
    await stop();
  }
}, 25_000);
