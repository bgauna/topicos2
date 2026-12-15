import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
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
} from '@ticketera/contracts/recommendations';
import { createApp } from '../src/app.js';
import { openRecommendationsDatabase } from '../src/database.js';
import { migrateRecommendations } from '../src/migrations.js';
import { projectionStore } from '../src/projection-store.js';
import { preferencesStore } from '../src/preferences.js';
import { provisionRecommendations } from '../src/provision.js';

const secret = () => randomBytes(32).toString('base64url');
const credential = (id) => ({ id, token: secret() });
const gatewayCredential = credential('api-gateway');
const identityCredential = credential('recommendations');
const otherCredential = credential('other-service');
const permissions = [preferencesRead.permission, preferencesWrite.permission];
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
  withProjection;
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
      destination: sink,
      categoryDirectory: {
        containsAll: (selected) =>
          selected.every((name) => fixtureCategories.has(name)),
      },
    }),
  );
  direct = supertest(service);
  withProjection = supertest(
    createApp({
      config,
      preferences,
      destination: sink,
      categoryDirectory: projectionStore(runtime),
    }),
  );
  withoutDirectory = supertest(
    createApp({ config, preferences, destination: sink }),
  );
  api = supertest(
    createGateway({
      config: {
        jwt,
        identityOrigin: origin(identity),
        credential: credential('api-gateway'),
        recommendations: {
          credential: gatewayCredential,
          origin: origin(service),
        },
      },
      destination: sink,
    }),
  );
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

it('1.2 protege el salto, aplica autorización vigente y rechaza entradas y rutas reservadas', async () => {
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
  expect((await auth(api.get('/api/v1/recommendations'), actor)).status).toBe(
    404,
  );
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
