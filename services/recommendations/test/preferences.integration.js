import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { env } from 'node:process';
import { afterAll, beforeAll, expect, it } from 'vitest';
import supertest from 'supertest';
import pg from 'pg';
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
  rankingApi;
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
    stack = await startPostgres();
    admin = stack.admin;
  }
  const passwords = [secret(), secret()];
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
      ranking: rankingStore(runtime),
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
      ranking: rankingStore(runtime),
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
