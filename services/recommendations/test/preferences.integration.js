import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { URL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import process, { env } from 'node:process';
import { afterAll, beforeAll, expect, it } from 'vitest';
import supertest from 'supertest';
import pg from 'pg';
import { createClient } from '@redis/client';
import { createApp as createGateway } from '../../../apps/api-gateway/src/app.js';
import {
  expectOpenApiResponse,
  openApi,
} from '../../../apps/api-gateway/test/openapi-response.js';
import { createApp as createIdentity } from '../../identity/src/app.js';
import { createTokens } from '../../identity/src/tokens.js';
import { startPostgres } from '../../identity/test/support/postgres.js';
import { HttpError } from '@ticketera/contracts/http';
import { serviceCredentialHeaders } from '@ticketera/contracts/trust';
import {
  preferencesRead,
  preferencesWrite,
  preferencesDto,
  rankingRead,
  rankingDto,
} from '@ticketera/contracts/recommendations';
import { createApp } from '../src/app.js';
import { openRecommendationsDatabase } from '../src/database.js';
import { migrateRecommendations } from '../src/migrations.js';
import { openRankingPool, rankingAdmission } from '../src/ranking-admission.js';
import { createBudget } from '@ticketera/contracts/budget';
import { connectRankingCache, rankingCache } from '../src/ranking-cache.js';
import { startRedis } from './support/redis.js';
import { rankingStore } from '../src/ranking-store.js';
import { projectionStore } from '../src/projection-store.js';
import { preferencesStore } from '../src/preferences.js';
import { provisionRecommendations } from '../src/provision.js';

const secret = () => randomBytes(32).toString('base64url');
const credential = (id) => ({ id, token: secret() });
const gatewayCredential = credential('api-gateway');
const identityCredential = credential('recommendations');
const otherCredential = credential('other-service');
const permissions = [
  preferencesRead.permission,
  preferencesWrite.permission,
  rankingRead.permission,
];
const recommendationsPath = preferencesRead.path;
const subject = () => ({
  id: randomUUID(),
  role: 'CLIENT',
  auth_version: '1',
  enabled: true,
});
const a = subject();
const b = subject();
const users = new Map([a, b].map((user) => [user.id, user]));
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwt = {
  issuer: 'identity',
  audience: 'ticketera',
  keys: { current: keys.publicKey.export({ type: 'spki', format: 'pem' }) },
};
const tokens = createTokens({
  ...jwt,
  privateKey: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }),
  activeKid: 'current',
});
const token = async (user) =>
  (await tokens.issue({ id: user.id, authVersion: user.auth_version })).token;
const auth = (request, value) =>
  request.set('Authorization', 'Bearer ' + value);
const fromService = (request, value = gatewayCredential) =>
  request.set(serviceCredentialHeaders(value));
const fixtureCategories = new Set(['música', 'teatro']);
const sink = { write() {} };
const listeners = [];
const databases = [];
let stack,
  admin,
  migratorConfig,
  runtimeConfig,
  runtime,
  api,
  direct,
  withoutDirectory,
  withProjection,
  rankingApi,
  rankPool,
  rankSettings;
let first, second;

async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  listeners.push(server);
  await once(server, 'listening');
  return server;
}

const origin = (svr) => 'http://127.0.0.1:' + svr.address().port;
function connect(settings) {
  const db = openRecommendationsDatabase(settings);
  databases.push(db);
  return db;
}

beforeAll(async () => {
  // El modo nativo usa exclusivamente un clúster desechable de loopback.
  if (env.I020_EPHEMERAL_PG_PASSWORD) {
    admin = {
      host: '127.0.0.1',
      port: 54387,
      user: 'core_admin',
      password: env.I020_EPHEMERAL_PG_PASSWORD,
    };
  } else {
    stack = await startPostgres({ queryStats: true });
    admin = stack.admin;
  }
  const passwords = [secret(), secret(), secret()];
  await provisionRecommendations(admin, passwords);
  await provisionRecommendations(admin, passwords);
  migratorConfig = {
    ...admin,
    user: 'recommendations_migrator',
    password: passwords[0],
  };
  runtimeConfig = {
    ...admin,
    user: 'recommendations_runtime',
    password: passwords[1],
  };
  const migrator = connect(migratorConfig);
  first = await migrateRecommendations(migrator);
  second = await migrateRecommendations(migrator);
  runtime = connect(runtimeConfig);
  rankSettings = {
    ...admin,
    user: 'recommendations_rank',
    password: passwords[2],
  };
  rankPool = openRankingPool(rankSettings);

  const identity = await listen(
    createIdentity({
      destination: sink,
      clients: [
        { ...identityCredential, permissions: ['identity:authorization:read'] },
      ],
      operations: {
        privileges(id) {
          const user = users.get(id);
          if (!user) throw new HttpError('NOT_FOUND');
          return user;
        },
      },
    }),
  );
  const config = {
    jwt,
    identity: { origin: origin(identity), credential: identityCredential },
    clients: [
      { ...gatewayCredential, permissions },
      { ...otherCredential, permissions },
    ],
  };
  const preferences = preferencesStore(runtime);
  const service = await listen(
    createApp({
      config,
      preferences,
      ranking: rankingStore(rankingAdmission(rankPool)),
      destination: sink,
      categoryDirectory: {
        containsAll: (selected) =>
          selected.every((name) => fixtureCategories.has(name)),
      },
    }),
  );
  direct = supertest(service);
  const liveService = await listen(
    createApp({
      config,
      preferences,
      destination: sink,
      categoryDirectory: projectionStore(runtime),
      ranking: rankingStore(rankingAdmission(rankPool)),
    }),
  );
  withProjection = supertest(liveService);
  withoutDirectory = supertest(
    createApp({ config, preferences, destination: sink }),
  );
  const gatewayFor = (target) =>
    supertest(
      createGateway({
        config: {
          jwt,
          identityOrigin: origin(identity),
          credential: credential('api-gateway'),
          recommendations: {
            credential: gatewayCredential,
            origin: origin(target),
          },
        },
        destination: sink,
      }),
    );
  api = gatewayFor(service);
  rankingApi = gatewayFor(liveService);
}, 90_000);

afterAll(async () => {
  try {
    await Promise.all(
      listeners.map(
        (server) =>
          new Promise((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
          }),
      ),
    );
    await rankPool?.end();
    await Promise.all(databases.map((db) => db.close()));
  } finally {
    stack?.close();
  }
});

it('1.1 provisiona, migra una vez, aísla bases, restringe permisos y conserva datos al reconectar', async () => {
  expect(first).toEqual([
    { name: '001-preferences.sql', applied: true },
    { name: '002-projection.sql', applied: true },
    { name: '003-projection-stream-identity.sql', applied: true },
    { name: '004-ranking-admission.sql', applied: true },
    { name: '005-cache-invalidations.sql', applied: true },
  ]);
  expect(second).toEqual(first.map((entry) => ({ ...entry, applied: false })));
  for (const settings of [migratorConfig, runtimeConfig]) {
    for (const database of [
      'identity_db',
      'catalog_db',
      'ticketing_db',
      'postgres',
    ]) {
      const client = new pg.Client({ ...settings, database });
      await expect(client.connect()).rejects.toMatchObject({ code: '42501' });
      await client.end();
    }
  }
  const [rights] = await runtime.query(`SELECT
    has_database_privilege('identity_runtime',current_database(),'CONNECT') AS identity,
    has_database_privilege('catalog_runtime',current_database(),'CONNECT') AS catalog,
    has_database_privilege('ticketing_runtime',current_database(),'CONNECT') AS ticketing`);
  expect(rights).toEqual([
    { identity: false, catalog: false, ticketing: false },
  ]);
  await expect(
    runtime.query('CREATE TABLE app.forbidden(id int)'),
  ).rejects.toMatchObject({ parent: { code: '42501' } });
  await expect(
    runtime.query('SELECT * FROM migration."SequelizeMeta"'),
  ).rejects.toMatchObject({ parent: { code: '42501' } });
  await expect(
    runtime.query('DELETE FROM app.preferences'),
  ).rejects.toMatchObject({ parent: { code: '42501' } });
  const id = randomUUID();
  await runtime.query(
    "INSERT INTO app.preferences VALUES ($id, ARRAY['teatro'], 1)",
    { bind: { id } },
  );
  await expect(
    runtime.query(
      'UPDATE app.preferences SET subject_id = $next WHERE subject_id = $id',
      {
        bind: { id, next: randomUUID() },
      },
    ),
  ).rejects.toMatchObject({ parent: { code: '42501' } });
  const reconnected = openRecommendationsDatabase(runtimeConfig);
  try {
    await expect(preferencesStore(reconnected).read(id)).resolves.toEqual({
      categories: ['teatro'],
      revision: '1',
    });
  } finally {
    await reconnected.close();
  }
});

it('1.2 protege el salto, aplica autorización vigente y rechaza entradas y exportaciones fuera de su frontera', async () => {
  const actor = await token(a);
  expect((await auth(direct.get(recommendationsPath), actor)).status).toBe(401);
  const wrongCaller = await fromService(
    auth(direct.get(recommendationsPath), actor),
    otherCredential,
  );
  expect(wrongCaller.body.code).toBe('SERVICE_FORBIDDEN');
  expect((await fromService(direct.get(recommendationsPath))).status).toBe(401);
  expect((await api.get(recommendationsPath)).status).toBe(401);
  expect(
    (await auth(api.get(recommendationsPath + '?customer_id=' + b.id), actor))
      .status,
  ).toBe(400);
  expect(
    (await auth(api.get(recommendationsPath), actor).set('x-user-id', b.id))
      .status,
  ).toBe(400);
  expect(
    (
      await auth(api.put(recommendationsPath), actor).send({
        categories: [],
        subject_id: b.id,
      })
    ).status,
  ).toBe(400);
  await auth(api.get(rankingRead.path), actor).expect(503);
  expect(
    (await fromService(direct.get('/internal/v1/recommendations/snapshots')))
      .status,
  ).toBe(404);
  const previous = { ...a };
  try {
    a.role = 'EVENT_OWNER';
    a.auth_version = '2';
    const revoked = await auth(api.put(recommendationsPath), actor).send({
      categories: [],
    });
    expect(revoked.body.code).toBe('AUTH_VERSION_STALE');
    expect(
      (await auth(api.get(recommendationsPath), await token(a))).status,
    ).toBe(403);
    a.enabled = false;
    expect(
      (await auth(api.get(recommendationsPath), await token(a))).status,
    ).toBe(401);
  } finally {
    Object.assign(a, previous);
  }
  expect(
    (await auth(api.get(recommendationsPath), await token(b))).body,
  ).toEqual({ categories: [], revision: '0' });
});

it('1.3 normaliza, reemplaza, persiste la revisión, aísla Clientes y vacía la selección', async () => {
  const actor = await token(a);
  const other = await token(b);
  const write = (categories, authorization = actor) =>
    auth(api.put(recommendationsPath), authorization).send({ categories });
  const read = (authorization = actor) =>
    auth(api.get(recommendationsPath), authorization);
  expect((await write([' música ', 'MÚSICA'])).status).toBe(400);
  expect((await write(['desconocida'])).status).toBe(400);
  expect((await write(Object.keys(Array.from({ length: 21 })))).status).toBe(
    400,
  );
  expect((await write(['x'.repeat(81)])).status).toBe(400);
  const saved = await write(['Teatro', '  MU\u0301SICA  ']);
  expectOpenApiResponse(
    openApi('gateway'),
    {
      path: recommendationsPath,
      method: 'PUT',
      security: [{ UserJwt: [] }],
      status: 200,
      schema: preferencesDto,
    },
    saved,
  );
  expect(saved.status).toBe(200);
  expect(saved.headers['cache-control']).toBe('private, no-store');
  expect(saved.body).toEqual({
    categories: ['música', 'teatro'],
    revision: '1',
  });
  expect((await read()).body).toEqual(saved.body);
  expect((await write(['música', 'teatro'])).body).toEqual(saved.body);
  expect((await write(['teatro'], other)).body).toEqual({
    categories: ['teatro'],
    revision: '1',
  });
  expect((await read()).body).toEqual(saved.body);
  expect((await write(['música'])).body).toEqual({
    categories: ['música'],
    revision: '2',
  });
  const [equalLeft, equalRight] = await Promise.all([
    write(['teatro']),
    write(['teatro']),
  ]);
  expect(equalLeft.body).toEqual({ categories: ['teatro'], revision: '3' });
  expect(equalRight.body).toEqual(equalLeft.body);
  expect((await write([])).body).toEqual({ categories: [], revision: '4' });
  expect((await write([])).body).toEqual({ categories: [], revision: '4' });
  expect((await read()).body).toEqual({ categories: [], revision: '4' });
  expect((await read(other)).body).toEqual({
    categories: ['teatro'],
    revision: '1',
  });

  const absent = await fromService(
    auth(withoutDirectory.put(recommendationsPath), actor),
  ).send({ categories: ['música'] });
  expect(absent.status).toBe(503);
  expect(absent.headers['retry-after']).toBe('1');
  expect(absent.headers['cache-control']).toBe('private, no-store');
  expect((await read()).body).toEqual({ categories: [], revision: '4' });
});

it('2.3 las preferencias consultan el catálogo proyectado y rechazan una generación incierta', async () => {
  const user = subject();
  users.set(user.id, user);
  const jwt = await token(user);
  const save = (categories) =>
    auth(fromService(withProjection.put(recommendationsPath)), jwt).send({
      categories,
    });
  await save(['música']).expect(503);
  const store = projectionStore(runtime);
  const generation = await store.begin();
  const id = randomUUID();
  await store.load(generation, 'catalog', [
    {
      id,
      revision: '1',
      state: 'PUBLISHED',
      category: 'música',
      title: 'Festival',
      starts_at: '2027-01-01T00:00:00Z',
    },
  ]);
  expect(await store.promote(generation, 0, true)).toBe(true);
  await save(['música']).expect(200);
  await save(['teatro']).expect(400);
  await store.capture(1, {
    id: randomUUID(),
    kind: 'catalog',
    data: { id, revision: '2', state: 'CANCELLED', category: 'música' },
  });
  await save(['música']).expect(400);
  await store.health(false);
  await save(['música']).expect(503);
  const stored = await auth(
    fromService(withProjection.get(recommendationsPath)),
    jwt,
  ).expect(200);
  expect(stored.body.categories).toEqual(['música']);
});

it('3.1 y 3.2 sirven ranking propio desde PostgreSQL con ventanas, reclasificación y guardas HTTP', async () => {
  const first = subject();
  const second = subject();
  const cold = subject();
  for (const user of [first, second, cold]) users.set(user.id, user);
  const firstToken = await token(first);
  const secondToken = await token(second);
  const coldToken = await token(cold);
  const path = rankingRead.path;
  const read = (jwt) => auth(rankingApi.get(path), jwt);
  const store = projectionStore(runtime);
  const discarded = await store.control();
  const readDenied = await read(coldToken).expect(503);
  expect(readDenied.body.code).toBe('DEPENDENCY_UNAVAILABLE');
  expect(readDenied.headers['cache-control']).toBe('private, no-store');
  expect(readDenied.headers['retry-after']).toBe('1');
  await rankingApi.get(path).expect(401);
  await read('invalid').expect(401);
  await read(firstToken).query({ subject_id: second.id }).expect(400);
  await read(firstToken).set('X-Customer-Id', second.id).expect(400);
  await auth(withProjection.get(path), firstToken).expect(401);
  await fromService(
    auth(withProjection.get(path), firstToken),
    otherCredential,
  ).expect(403);

  async function evaluationMinute() {
    const [[clock]] = await runtime.query(`SELECT statement_timestamp() AS now,
      date_trunc('minute',statement_timestamp(),'UTC') AS t`);
    return clock;
  }
  let clock = await evaluationMinute();
  const remaining = 60_000 - (clock.now - clock.t);
  if (remaining < 6000) {
    await delay(remaining + 100);
    clock = await evaluationMinute();
  }
  const t = clock.t.getTime();
  const day = 86_400_000;
  const music = randomUUID(),
    stage = randomUUID(),
    archive = randomUUID(),
    unknown = randomUUID();
  const row = (id, category, days, revision = '1', state = 'PUBLISHED') => ({
    id,
    category,
    revision,
    state,
    title: category,
    starts_at: new Date(t + days * day).toISOString(),
  });
  const generation = await store.begin();
  await store.load(generation, 'catalog', [
    row(music, 'música', 6),
    row(stage, 'teatro', 3),
    row(archive, 'teatro', 1, '1', 'FINISHED'),
    row(randomUUID(), 'teatro', 0),
    row(randomUUID(), 'música', -1),
  ]);
  const purchase = (customer_id, event_id, milliseconds) => ({
    customer_id,
    event_id,
    purchase_id: randomUUID(),
    confirmed_at: new Date(t + milliseconds).toISOString(),
  });
  await store.load(generation, 'purchase', [
    purchase(first.id, music, -30 * day),
    purchase(first.id, stage, -30 * day + 1),
    purchase(first.id, music, -365 * day),
    purchase(first.id, music, -365 * day + 1),
    purchase(first.id, stage, 0),
    purchase(first.id, music, 1),
    purchase(first.id, unknown, -day),
    purchase(second.id, archive, -9 * day),
  ]);
  expect(await store.promote(generation, discarded.stream_seq, true)).toBe(
    true,
  );
  const reply = await read(firstToken).expect(200);
  expectOpenApiResponse(
    openApi('gateway'),
    {
      path,
      method: 'GET',
      security: [{ UserJwt: [] }],
      status: 200,
      schema: rankingDto,
    },
    reply,
  );
  expect(reply.headers['cache-control']).toBe('private, no-store');
  expect(reply.body.evaluatedAt).toBe(new Date(t).toISOString());
  expect(reply.body.policyVersion).toBe('v1');
  expect(reply.body.items.map(({ id }) => id)).toEqual([stage, music]);
  const musicItem = reply.body.items.find(({ id }) => id === music);
  expect(musicItem.factors).toEqual({
    history: 5000,
    popularity: 0,
    proximity: 8000,
  });
  expect(reply.body.items[0].factors).toEqual({
    history: 5000,
    popularity: 1000,
    proximity: 9000,
  });
  const internal = await fromService(
    auth(withProjection.get(path), firstToken),
  ).expect(200);
  expectOpenApiResponse(
    openApi('recommendations'),
    {
      path,
      method: 'GET',
      security: [{ UserJwt: [], ServiceId: [], ServiceToken: [] }],
      status: 200,
      schema: rankingDto,
    },
    internal,
  );
  expect(internal.body).toEqual(reply.body);
  const onlyCold = await read(coldToken).expect(200);
  expect(onlyCold.body.mode).toBe('COLD_START');
  expect(onlyCold.body.items[0].factors).not.toHaveProperty('history');
  const differentCustomer = await read(secondToken).expect(200);
  expect(differentCustomer.body.items[0].factors.history).toBe(10_000);
  expect(JSON.stringify(reply.body)).not.toContain(second.id);

  await auth(rankingApi.put(recommendationsPath), firstToken)
    .send({ categories: [' MÚSICA '] })
    .expect(200);
  const preferred = await read(firstToken).expect(200);
  expect(preferred.body.items[0].id).toBe(music);
  expect(preferred.body.items[0].factors.preference).toBe(10_000);
  const state = await store.control();
  const next = BigInt(state.stream_seq) + 1n;
  await store.capture(next, {
    id: randomUUID(),
    kind: 'purchase',
    data: purchase(first.id, music, -1),
  });
  const enriched = await read(firstToken).expect(200);
  expect(enriched.body.items[0].factors.history).toBe(6000);
  expect(enriched.body.items[0].factors.popularity).toBe(500);

  await store.capture(next + 1n, {
    id: randomUUID(),
    kind: 'catalog',
    data: row(music, 'teatro', 6, '2'),
  });
  const reclassified = await read(firstToken).expect(200);
  expect(
    reclassified.body.items.every(({ factors }) => factors.history === 10_000),
  ).toBe(true);
  expect(
    reclassified.body.items.every(({ factors }) => factors.preference === 0),
  ).toBe(true);

  first.role = 'EVENT_OWNER';
  first.auth_version = '2';
  const stale = await read(firstToken).expect(401);
  expect(stale.body.code).toBe('AUTH_VERSION_STALE');
  await read(await token(first)).expect(403);
  first.enabled = false;
  await read(await token(first)).expect(401);

  const empty = await store.begin();
  expect(await store.promote(empty, next + 1n, true)).toBe(true);
  expect((await read(coldToken).expect(200)).body.items).toEqual([]);
  await store.health(false);
  await read(coldToken).expect(503);
}, 15_000);

it('4.1 y 4.2 contrastan aciertos, TTL, barreras, cambios de perfil y reconexión con Redis real', async () => {
  const redis = await startRedis();
  const counters = [];
  let measurement;
  const observe = (metric, labels, duration) => {
    counters.push([metric, labels]);
    measurement?.push({ metric, labels, duration });
  };
  const statistics = connect(admin);
  await statistics.query('CREATE EXTENSION IF NOT EXISTS pg_stat_statements');
  async function observedSql() {
    const [rows] = await statistics.query(`SELECT CASE
      WHEN regexp_replace(query,'^[[:space:]]+','') LIKE 'WITH sample AS MATERIALIZED%' THEN 'data'
      WHEN regexp_replace(query,'^[[:space:]]+','') LIKE 'SELECT active, epoch%' THEN 'guard'
      ELSE 'control' END AS class,sum(calls)::int AS n
      FROM public.pg_stat_statements WHERE userid=(SELECT oid FROM pg_roles WHERE rolname='recommendations_rank')
      AND dbid=(SELECT oid FROM pg_database WHERE datname=current_database()) GROUP BY class`);
    return Object.fromEntries(rows.map(({ class: clase, n }) => [clase, n]));
  }
  const previousSql = await observedSql();

  const cache = connectRankingCache(redis, runtime, observe);
  const rank = rankingStore(
    rankingAdmission(rankPool, observe),
    cache,
    undefined,
    observe,
  );
  const store = projectionStore(runtime);
  const subject = randomUUID(),
    distinct = randomUUID(),
    eventId = randomUUID();
  const generation = await store.begin();
  await store.load(generation, 'catalog', [
    {
      id: eventId,
      revision: '1',
      category: 'teatro',
      state: 'PUBLISHED',
      title: 'Teatro',
      starts_at: new Date(Date.now() + 86_400_000).toISOString(),
    },
  ]);
  expect(
    await store.promote(generation, (await store.control()).stream_seq, true),
  ).toBe(true);
  const preferences = preferencesStore(runtime);
  await preferences.replace(subject, ['teatro'], createBudget());
  const state = await store.control();
  const scope = { subject, epoch: state.epoch, revision: '1' };
  const expiry = () => Date.now() + 60_000;
  const usable = async () =>
    cache.fill(
      cache.pin(scope),
      'probe',
      { expiresAt: expiry(), payload: 'ready' },
      Date.now,
    );
  const readFresh = async (user) => rank.read(user, createBudget());
  async function scenario(read) {
    const before = await observedSql();
    const samples = [];
    const data = [];
    measurement = [];
    for (let i = 0; i < 8; i++) {
      const started = performance.now();
      data.push(await read());
      samples.push(performance.now() - started);
    }
    const observed = measurement;
    measurement = undefined;
    const after = await observedSql();
    const counts = {};
    let controlMs = 0;
    for (const { metric, labels, duration } of observed) {
      const key = [metric, ...Object.values(labels)].join('/');
      counts[key] = (counts[key] ?? 0) + 1;
      if (
        metric === 'projection_sql_statements_total' &&
        labels.clase === 'control'
      )
        controlMs += duration;
    }
    samples.sort((a, b) => a - b);
    return {
      data,
      report: {
        requests: data.length,
        p50_ms: samples[3],
        p95_ms: samples[7],
        control_ms_total: controlMs,
        counts,
        sql: Object.fromEntries(
          ['data', 'guard', 'control'].map((type) => [
            type,
            (after[type] ?? 0) - (before[type] ?? 0),
          ]),
        ),
      },
    };
  }
  try {
    expect(redis.cli('GET', 'outside')).toMatch(/NOPERM/);
    expect(redis.cli('CONFIG', 'GET', 'maxmemory')).toMatch(/NOPERM/);
    await expect.poll(usable, { timeout: 8000 }).toBe(true);
    const space = redis.cli('GET', 'rc:space');
    expect(
      await cache.fill(
        cache.pin(scope),
        'short',
        { expiresAt: Date.now() + 30, payload: 1 },
        Date.now,
      ),
    ).toBe(true);
    await delay(60);
    expect(
      await cache.read(cache.pin(scope), 'ranking', 'short', Date.now),
    ).toBeNull();
    const result = await readFresh(subject);
    expect(result.mode).toBe('PERSONALIZED');
    expect(await readFresh(subject)).toEqual(result);
    expect((await readFresh(distinct)).mode).toBe('COLD_START');
    expect(counters).toContainEqual([
      'redis_lookups_total',
      { tipo: 'ranking', resultado: 'hit' },
    ]);
    expect(counters).toContainEqual([
      'redis_lookups_total',
      { tipo: 'candidates', resultado: 'hit' },
    ]);
    expect(counters).toContainEqual([
      'redis_lookups_total',
      { tipo: 'popularity', resultado: 'hit' },
    ]);
    const minuteRemaining = 60_000 - (Date.now() % 60_000);
    if (minuteRemaining < 4_000) await delay(minuteRemaining + 100);
    await readFresh(subject);
    const withoutCache = rankingStore(
      rankingAdmission(rankPool, observe),
      undefined,
      undefined,
      observe,
    );
    const redisWarm = await scenario(() => readFresh(subject));
    const noRedis = await scenario(() =>
      withoutCache.read(subject, createBudget()),
    );
    expect(redisWarm.data).toEqual(noRedis.data);
    expect(redisWarm.report.sql).toEqual({ data: 0, guard: 8, control: 32 });
    expect(noRedis.report.sql).toEqual({ data: 8, guard: 8, control: 48 });
    const comparison = {
      redis_warm: redisWarm.report,
      redis_disabled: noRedis.report,
    };
    await mkdir('reports/recommendations', { recursive: true });
    await writeFile(
      'reports/recommendations/cache-comparison.json',
      JSON.stringify(comparison, null, 2) + '\n',
    );
    const revision = await preferences.replace(subject, [], createBudget());
    expect(revision.revision).toBe('2');
    expect((await readFresh(subject)).mode).toBe('COLD_START');
    await expect
      .poll(
        async () => {
          await cache.tick();
          return cache.fill(
            cache.pin(scope),
            'old-flight',
            { expiresAt: expiry(), payload: 1 },
            Date.now,
          );
        },
        { timeout: 4000 },
      )
      .toBe(false);
    const next = { ...scope, revision: '2' };
    const fixture = connect(migratorConfig);
    await fixture.query(
      'UPDATE app.cache_invalidation SET revision=1,applied_space=NULL WHERE scope=$subject',
      { bind: { subject } },
    );
    await cache.tick();
    expect(
      await cache.fill(
        cache.pin(scope),
        'old-flight',
        { expiresAt: expiry(), payload: 1 },
        Date.now,
      ),
    ).toBe(false);
    expect(
      await cache.fill(
        cache.pin(next),
        'new-flight',
        { expiresAt: expiry(), payload: 2 },
        Date.now,
      ),
    ).toBe(true);
    const changed = await store.control();
    const firstSequence = BigInt(changed.stream_seq) + 1n;
    await store.capture(firstSequence, {
      id: randomUUID(),
      kind: 'catalog',
      data: {
        id: eventId,
        revision: '2',
        category: 'música',
        state: 'PUBLISHED',
        title: 'Nuevo título',
        starts_at: new Date(Date.now() + 86_400_000).toISOString(),
      },
    });
    await store.capture(firstSequence + 1n, {
      id: randomUUID(),
      kind: 'purchase',
      data: {
        purchase_id: randomUUID(),
        customer_id: subject,
        event_id: eventId,
        confirmed_at: new Date(Date.now() - 60_000).toISOString(),
      },
    });
    expect((await readFresh(subject)).items[0]).toMatchObject({
      title: 'Nuevo título',
      factors: { history: 10000, popularity: 500 },
    });
    await expect
      .poll(
        async () => {
          await cache.tick();
          return cache.fill(
            cache.pin(next),
            'before-events',
            { expiresAt: expiry(), payload: 1 },
            Date.now,
          );
        },
        { timeout: 4000 },
      )
      .toBe(false);
    const newGeneration = await store.begin();
    await store.load(newGeneration, 'catalog', [
      {
        id: eventId,
        revision: '2',
        category: 'música',
        state: 'PUBLISHED',
        title: 'Desde la nueva generación',
        starts_at: new Date(Date.now() + 86_400_000).toISOString(),
      },
    ]);
    expect(await store.promote(newGeneration, firstSequence + 1n, true)).toBe(
      true,
    );
    expect((await readFresh(subject)).items[0].title).toBe(
      'Desde la nueva generación',
    );
    const afterPromotion = { ...next, epoch: (await store.control()).epoch };
    redis.stop();
    expect((await readFresh(subject)).items[0].id).toBe(eventId);
    redis.restart();
    await expect
      .poll(
        async () => {
          await cache.tick();
          const selected = redis.cli('GET', 'rc:space');
          return (
            !!selected &&
            selected !== space &&
            (await cache.fill(
              cache.pin(afterPromotion),
              'restored',
              { expiresAt: expiry(), payload: 3 },
              Date.now,
            ))
          );
        },
        { timeout: 12_000 },
      )
      .toBe(true);
    const actual = await observedSql();
    const expected = Object.fromEntries(
      ['control', 'guard', 'data'].map((clase) => [
        clase,
        counters.filter(
          ([name, labels]) =>
            name === 'projection_sql_statements_total' &&
            labels.clase === clase,
        ).length,
      ]),
    );
    for (const clase of Object.keys(expected))
      expect((actual[clase] ?? 0) - (previousSql[clase] ?? 0)).toBe(
        expected[clase],
      );
    expect(expected.guard).toBeGreaterThan(expected.data);
    process.stdout.write(
      JSON.stringify({
        cacheHits: counters.filter(
          ([key, labels]) =>
            key === 'redis_lookups_total' && labels.resultado === 'hit',
        ).length,
        recompositions: counters.filter(
          ([key]) => key === 'rank_recompositions_total',
        ).length,
        sql: expected,
      }) + '\n',
    );
    const [[clock]] = await runtime.query('SELECT clock_timestamp() AS now');
    const timeUntilMinute = 60_000 - (clock.now.getTime() % 60_000);
    if (timeUntilMinute < 2600) await delay(timeUntilMinute + 50);
    const nearest = await store.begin();
    const startsAt = new Date(Date.now() + 1400).toISOString();
    await store.load(nearest, 'catalog', [
      {
        id: eventId,
        revision: '3',
        category: 'música',
        state: 'PUBLISHED',
        title: 'Por comenzar',
        starts_at: startsAt,
      },
    ]);
    expect(await store.promote(nearest, firstSequence + 1n, true)).toBe(true);
    expect((await readFresh(subject)).items[0].starts_at).toBe(startsAt);
    await delay(Math.max(0, Date.parse(startsAt) - Date.now() + 30));
    await expect(readFresh(subject)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
  } finally {
    await cache.stop();
    redis.close();
  }
}, 40_000);

it('4.3 concilia cuotas móviles y permisos físicos con dos pools reales y recibos sin reintento', async () => {
  await delay(1100);
  await rankPool.end();
  rankPool = openRankingPool(rankSettings);
  const second = openRankingPool(rankSettings);
  const clients = [];
  const open = (pool) =>
    pool.connect().then((client) => {
      clients.push(client);
      return client;
    });
  const receipt = randomUUID();
  const admit = async (client, id = randomUUID()) =>
    (await client.query('SELECT app.admit_ranking($1) AS slot', [id])).rows[0]
      .slot;
  const release = (client, slot) =>
    client.query('SELECT pg_advisory_unlock(710024004,$1)', [slot]);
  try {
    const primary = await open(rankPool),
      replacement = await open(second);
    const slot = await admit(primary, receipt);
    expect(slot).toBeTypeOf('number');
    expect(await admit(replacement, receipt)).toBeNull();
    const overlaps = await Promise.all(
      Array.from(Array(6).keys(), (n) => open(n % 2 ? rankPool : second)),
    );
    const held = [
      slot,
      ...(await Promise.all(
        [replacement, ...overlaps].map((client) => admit(client)),
      )),
    ];
    expect(new Set(held).size).toBe(8);
    await expect(second.connect()).rejects.toThrow();
    primary.release(true);
    clients.shift();
    const standby = await open(second);
    let reused = await admit(standby);
    if (reused === null) {
      await delay(100);
      reused = await admit(standby);
    }
    expect(reused).toBe(slot);
    for (const [index, client] of [
      replacement,
      ...overlaps,
      standby,
    ].entries()) {
      await release(client, index < 7 ? held[index + 1] : reused);
    }
    for (const client of clients.splice(0)) client.release();

    await delay(1100);
    const contenders = [await open(rankPool), await open(second)];
    const grants = [];
    for (let index = 0; index < 41; index++) {
      const client = contenders[index % 2];
      const granted = await admit(client);
      grants.push(granted);
      if (granted !== null) await release(client, granted);
    }
    expect(grants.slice(0, 40).every((value) => value !== null)).toBe(true);
    expect(grants[40]).toBeNull();
    const fixture = connect(migratorConfig);
    const [lanes] =
      await fixture.query(`SELECT slot/2 AS lane,count(*)::int AS count
      FROM app.ranking_admission WHERE admitted_at > (SELECT max(admitted_at)-interval '1 second' FROM app.ranking_admission)
      GROUP BY lane ORDER BY lane`);
    expect(lanes.map(({ count }) => count)).toEqual([10, 10, 10, 10]);
    process.stdout.write(
      JSON.stringify({
        rankingAdmitted: 40,
        rankingDenied: 1,
        lanes: lanes.map(({ count }) => count),
        permits: held.length,
      }) + '\n',
    );
    await delay(1100);
    await expect(
      rankingAdmission(rankPool)(createBudget(), async (read) => {
        await read('guard', 'SELECT pg_sleep(.18)');
        await read('data', 'SELECT pg_sleep(.16)');
      }),
    ).rejects.toThrow();
  } finally {
    for (const client of clients) client.release(true);
    await second.end();
  }
}, 20_000);

it('REV-II-010 converge de dos reconexiones y mantiene la admisión y las barreras', async () => {
  const redis = await startRedis();
  const observations = [];
  const replicas = Array.from(Array(2).keys(), () => {
    const client = createClient({
      url: redis.url,
      username: 'recommendations',
      password: redis.password,
      disableOfflineQueue: true,
      socket: { connectTimeout: 150, reconnectStrategy: false },
    });
    const cache = rankingCache(client, runtime, (metric, labels) =>
      observations.push([metric, labels]),
    );
    return { client, cache };
  });
  const [first, second] = replicas;
  const subject = randomUUID();
  const preferences = preferencesStore(runtime);
  await preferences.replace(subject, ['teatro'], createBudget());
  const epoch = (await projectionStore(runtime).control()).epoch;
  const initialScope = { subject, epoch, revision: '1' };
  const readSpace = () => redis.cli('GET', 'rc:space');
  const value = { payload: 'fixture', expiresAt: Date.now() + 30_000 };
  const secondPool = openRankingPool(rankSettings);
  let release;
  const barrier = new Promise((resolve) => {
    release = resolve;
  });
  let held;
  const rotated = () =>
    observations.filter(
      ([event, labels]) =>
        event === 'redis_cache_spaces_total' && labels.resultado === 'rotated',
    ).length;
  const common = async (scope, previous) => {
    await Promise.all(replicas.map(({ cache }) => cache.tick()));
    const selected = readSpace();
    return (
      selected &&
      selected !== previous &&
      replicas.every(({ cache }) => cache.pin(scope).space === selected)
    );
  };
  try {
    await first.cache.tick();
    const initial = readSpace();
    expect(initial).toMatch(/^[0-9a-f-]{36}$/);
    await second.cache.tick();
    expect(readSpace()).toBe(initial);
    expect(rotated()).toBe(1);
    const stalePin = first.cache.pin(initialScope);
    expect(
      await first.cache.fill(stalePin, 'warm-before', value, Date.now),
    ).toBe(true);
    expect(
      await second.cache.read(
        second.cache.pin(initialScope),
        'ranking',
        'warm-before',
        Date.now,
      ),
    ).toEqual(value);

    // Simultaneous transport disconnects leave the previous Redis keyspace present.
    await Promise.all(
      replicas.map(({ client }) => Promise.resolve(client.destroy())),
    );
    await expect
      .poll(() => common(initialScope, initial), { timeout: 9000 })
      .toBe(true);
    expect(rotated()).toBe(2);
    expect(
      await first.cache.fill(stalePin, 'previous-flight', value, Date.now),
    ).toBe(false);
    expect(
      await second.cache.read(
        second.cache.pin(initialScope),
        'ranking',
        'warm-before',
        Date.now,
      ),
    ).toBeNull();

    const newPrevious = readSpace();
    redis.stop();
    await preferences.replace(subject, [], createBudget());
    const updatedScope = { ...initialScope, revision: '2' };
    const entered = [];
    held = Promise.allSettled(
      Array.from(Array(8).keys(), (index) =>
        rankingAdmission(index % 2 ? rankPool : secondPool)(
          createBudget(),
          () => {
            entered.push(index);
            return barrier;
          },
        ),
      ),
    );
    await expect.poll(() => entered.length, { timeout: 2000 }).toBe(8);
    await expect(
      rankingAdmission(secondPool)(createBudget(), () => {}),
    ).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    redis.restart();
    await expect
      .poll(() => common(updatedScope, newPrevious), { timeout: 12000 })
      .toBe(true);
    expect(rotated()).toBe(3);
    await expect(
      rankingAdmission(rankPool)(createBudget(), () => {}),
    ).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    expect(
      await first.cache.fill(
        first.cache.pin(initialScope),
        'old-revision',
        value,
        Date.now,
      ),
    ).toBe(false);
    expect(
      await first.cache.fill(
        first.cache.pin(updatedScope),
        'after-restart',
        value,
        Date.now,
      ),
    ).toBe(true);
    expect(
      await second.cache.read(
        second.cache.pin(updatedScope),
        'ranking',
        'after-restart',
        Date.now,
      ),
    ).toEqual(value);
    release();
    expect((await held).every((result) => result.status === 'fulfilled')).toBe(
      true,
    );
  } finally {
    release();
    await held;
    await Promise.all(replicas.map(({ cache }) => cache.stop()));
    await secondPool.end();
    redis.close();
  }
}, 40_000);

it('REV-II-011 conserva recibos y suspende admisiones tras un reinicio real de PostgreSQL', async () => {
  const owned = await startPostgres({ restartable: true });
  const passwords = [secret(), secret(), secret()];
  const settings = (user, password) => ({
    ...owned.admin,
    database: 'recommendations_db',
    user,
    password,
  });
  let operator, rank, migration;
  const receipt = randomUUID();
  const admit = async (id) =>
    (await rank.query('SELECT app.admit_ranking($1) AS slot', [id])).rows[0]
      .slot;
  const connectOperator = async () => {
    operator = new pg.Client(
      settings('recommendations_migrator', passwords[0]),
    );
    await operator.connect();
  };
  const connectRank = async () => {
    rank = new pg.Client(settings('recommendations_rank', passwords[2]));
    await rank.connect();
  };
  try {
    await provisionRecommendations(owned.admin, passwords);
    migration = openRecommendationsDatabase(
      settings('recommendations_migrator', passwords[0]),
    );
    await migrateRecommendations(migration);
    await migration.close();
    migration = undefined;
    await connectOperator();
    await connectRank();
    const priorSlot = await admit(receipt);
    expect(priorSlot).toBeTypeOf('number');
    const initial = (
      await operator.query(
        'SELECT primary_started_at::text,last_granted_at::text FROM app.ranking_admission_clock',
      )
    ).rows[0];
    const original = (
      await operator.query(
        'SELECT * FROM app.ranking_admission WHERE receipt=$1',
        [receipt],
      )
    ).rows[0];
    await rank.end();
    await operator.end();
    rank = undefined;
    operator = undefined;

    await owned.restart();
    await connectOperator();
    await connectRank();
    const proof = (
      await operator.query(
        'SELECT pg_postmaster_start_time()::text AS started, pg_is_in_recovery() AS standby',
      )
    ).rows[0];
    expect(Date.parse(proof.started)).toBeGreaterThan(
      Date.parse(initial.primary_started_at),
    );
    expect(proof.standby).toBe(false);
    expect(await admit(randomUUID())).toBeNull();
    expect(
      (
        await operator.query(
          'SELECT primary_started_at::text,last_granted_at::text FROM app.ranking_admission_clock',
        )
      ).rows[0],
    ).toEqual(initial);
    expect(
      (
        await operator.query(
          'SELECT * FROM app.ranking_admission WHERE receipt=$1',
          [receipt],
        )
      ).rows[0],
    ).toEqual(original);
    await expect(
      rank.query(
        'UPDATE app.ranking_admission_clock SET primary_started_at=clock_timestamp()',
      ),
    ).rejects.toMatchObject({ code: '42501' });

    const handbook = await readFile(
      new URL('../README.md', import.meta.url),
      'utf8',
    );
    const fence = String.fromCharCode(96).repeat(3);
    const recovery = handbook.split(fence + 'sql')[1].split(fence)[0];
    await expect
      .poll(
        async () => {
          const {
            rows: [sample],
          } =
            await operator.query(`SELECT clock_timestamp() >= last_granted_at + interval '1 second' AS ready
        FROM app.ranking_admission_clock WHERE singleton`);
          return sample.ready;
        },
        { timeout: 3000 },
      )
      .toBe(true);
    await operator.query('BEGIN');
    try {
      const rejected = await operator.query(recovery, [
        initial.primary_started_at,
        initial.primary_started_at,
      ]);
      expect(rejected.rowCount).toBe(0);
      const accepted = await operator.query(recovery, [
        initial.primary_started_at,
        proof.started,
      ]);
      expect(
        accepted.rows.map((row) =>
          Object.fromEntries(
            Object.entries(row).map(([key, value]) => [key, value.getTime()]),
          ),
        ),
      ).toEqual([
        {
          primary_started_at: Date.parse(proof.started),
          last_granted_at: Date.parse(initial.last_granted_at),
        },
      ]);
      await operator.query('COMMIT');
    } catch (error) {
      await operator.query('ROLLBACK');
      throw error;
    }
    expect(await admit(receipt)).toBeNull();
    expect(await admit(randomUUID())).toBeTypeOf('number');
  } finally {
    await Promise.allSettled([
      operator?.end(),
      rank?.end(),
      migration?.close(),
    ]);
    owned.close();
  }
}, 90_000);
