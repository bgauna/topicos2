import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { URL } from 'node:url';
import { publicSearch } from '@ticketera/contracts/sales';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import {
  catalogEventRevised,
  catalogPaths,
  eventListSchema,
  eventSchema,
} from '@ticketera/contracts/catalog';
import {
  httpErrorSchema,
  internalHttpErrorSchema,
} from '@ticketera/contracts/http-contract';
import { createApp as identityApp } from '../../identity/src/app.js';
import { openDatabase } from '../../identity/src/database.js';
import { migrateIdentity } from '../../identity/src/migrations.js';
import { createOperations, seedAdmin } from '../../identity/src/operations.js';
import { createTokens } from '../../identity/src/tokens.js';
import { createUsers } from '../../identity/src/users.js';
import { startPostgres } from '../../identity/test/support/postgres.js';
import { createApp as gatewayApp } from '../../../apps/api-gateway/src/app.js';
import {
  expectOpenApiResponse,
  openApi,
} from '../../../apps/api-gateway/test/openapi-response.js';
import { createApp as catalogApp } from '../src/app.js';
import { catalogEvents } from '../src/events.js';
import { openCatalogDatabase } from '../src/database.js';
import { migrateCatalog } from '../src/migrations.js';
import { searchStatement } from '../src/event-search.js';

const secret = () => randomBytes(32).toString('base64url');
const gatewayId = { id: 'api-gateway', token: secret() };
const gatewayCatalog = { id: 'api-gateway', token: secret() };
const catalogId = { id: 'catalog', token: secret() };
const denied = { id: 'untrusted-fixture', token: secret() };
const password = secret();
const admin = { email: 'g06-admin@example.invalid', password };
const baseData = {
  title: 'Recital de prueba',
  description: 'Detalles privados de producción',
  category: 'Música',
  organizer: 'Organización de prueba',
  venue: 'Sala Central',
  starts_at: '2027-01-10T15:00:00-03:00',
  display_tz: 'America/Argentina/Buenos_Aires',
  participants: [
    'Primera participante de prueba',
    'Segunda participante de prueba',
  ],
};
const permissions = [
  publicSearch.permission,
  'catalog:event:create',
  'catalog:event:edit',
  'catalog:event:list',
  'catalog:event:detail',
];
const servers = new Set();
const records = [];
const beforeHeaders = new Map();
const logTo = {
  write(line) {
    records.push(JSON.parse(line));
  },
};
let stack, identityMigration, identityRuntime, migration, runtime;
let catalog, gateway, identity, keyConfig, catalogConfig, adminJwt;
let firstOwner, otherOwner, client, rootId, otherId;

async function listen(app, dropStatus) {
  const server = createServer((request, response) => {
    const original = response.writeHead;
    response.writeHead = function (status, headers) {
      const id = headers['x-request-id'];
      beforeHeaders.set(
        id,
        records.filter((record) => record.requestId === id),
      );
      if (status === dropStatus) {
        request.socket.destroy();
        return response;
      }
      return original.call(this, status, headers);
    };
    app(request, response);
  });
  servers.add(server);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    api: supertest(server),
    server,
  };
}
async function close(listener) {
  if (!servers.delete(listener.server)) return;
  await new Promise((resolve) => listener.server.close(resolve));
}
function catalogAt(config = catalogConfig) {
  return listen(
    catalogApp({ config, events: catalogEvents(runtime), destination: logTo }),
  );
}
function gatewayAt(target) {
  return listen(
    gatewayApp({
      config: {
        jwt: keyConfig,
        identityOrigin: identity.origin,
        credential: gatewayId,
        catalog: { origin: target.origin, credential: gatewayCatalog },
      },
      destination: logTo,
    }),
  );
}
const auth = (req, jwt) => req.set('Authorization', 'Bearer ' + jwt);
const service = (req, credential = gatewayCatalog) =>
  req
    .set('X-Identity-Service-Id', credential.id)
    .set('X-Identity-Service-Token', credential.token);
const eventUrl = (id) => catalogPaths.detail.replace(':id', id);
const create = (jwt, input) =>
  auth(gateway.api.post(catalogPaths.events), jwt).send(input);
const edit = (jwt, id, input) =>
  auth(gateway.api.patch(eventUrl(id)), jwt).send(input);
const sql = async (statement, bind = []) =>
  (await migration.query(statement, { bind }))[0];

async function searchFixture({
  id = randomUUID(),
  category = 'Música Escala',
  organizer = 'Peña Ronda',
  names = ['Álvaro Más Invitados'],
  at = '2030-01-01T00:00:00Z',
  state = 'PUBLISHED',
} = {}) {
  await sql(
    `INSERT INTO app.event(id,owner_id,title,description,category,organizer,venue,starts_at,display_tz,state)
     VALUES($1,$2,'Escenario','Fixture de búsqueda',$3,$4,'Sala',$5,'UTC',$6)`,
    [id, rootId, category, organizer, at, state],
  );
  await sql(
    'INSERT INTO app.participant(event_id,position,name) SELECT $1,position,name FROM unnest($2::text[]) WITH ORDINALITY n(name,position)',
    [id, names],
  );
  return id;
}

it('III filtra, puntúa y pagina búsquedas normalizadas en Catalog y Gateway', async () => {
  const [a, b, c] = Array.from({ length: 3 }, () => randomUUID()).sort();
  await searchFixture({
    id: b,
    names: ['Álvaro Más Invitados', 'Álvaro Más Ensamble'],
  });
  await searchFixture({ id: a });
  await searchFixture({ id: c, at: '2030-01-01T00:00:01Z' });
  const lower = await searchFixture({
    organizer: 'Peña Ronda Norte',
    names: ['Álvaro Más', 'Álvaro Más Invitados'],
  });
  const onlyCategory = await searchFixture({
    organizer: 'Otro',
    names: ['Otra persona'],
  });
  const draft = await searchFixture({ state: 'DRAFT' });
  const literal = await searchFixture({
    category: 'A%_\\B Sala',
    organizer: 'Literal',
    names: ['C_\\%D'],
  });
  const decoy = await searchFixture({
    category: 'AXYZB Sala',
    organizer: 'Literal',
    names: ['CZXD'],
  });
  const publicGet = (query) => gateway.api.get(publicSearch.path).query(query);
  const directGet = (query) =>
    service(catalog.api.get(publicSearch.path).query(query));
  const filters = {
    category: '  MU\u0301SICA\u00a0   ESCALA  ',
    organizer: 'PENA RONDA',
    participant: 'A\u0301lvaro más',
  };
  const first = await publicGet({ ...filters, limit: '2' }).expect(200);
  expect(first.body.items.map(({ id, score }) => [id, score])).toEqual([
    [a, 16],
    [b, 16],
  ]);
  expect(first.body.next_cursor).toEqual(expect.any(String));
  expect(first.body.items[0]).toMatchObject({
    category: 'Música Escala',
    organizer: 'Peña Ronda',
    state: 'PUBLISHED',
  });
  expectOpenApiResponse(
    openApi('gateway'),
    {
      path: publicSearch.path,
      method: 'GET',
      security: [],
      status: 200,
      schema: publicSearch.output,
    },
    first,
  );
  const same = await directGet({ ...filters, limit: '2' }).expect(200);
  expectOpenApiResponse(
    openApi('catalog'),
    {
      path: publicSearch.path,
      method: 'GET',
      security: [{ ServiceId: [], ServiceToken: [] }],
      status: 200,
      schema: publicSearch.output,
    },
    same,
  );
  expect(same.body).toEqual(first.body);
  const second = await publicGet({
    category: 'musica escala',
    organizer: 'Peña Ronda',
    participant: 'álvaro más',
    cursor: first.body.next_cursor,
    limit: '2',
  }).expect(200);
  expect(second.body.items.map(({ id, score }) => [id, score])).toEqual([
    [c, 16],
    [lower, 15],
  ]);
  expect(second.body.next_cursor).toBeNull();
  const all = [...first.body.items, ...second.body.items].map(({ id }) => id);
  expect(new Set(all).size).toBe(4);
  expect(all).not.toContain(draft);
  expect(all).not.toContain(onlyCategory);

  const ids = async (query) =>
    (await publicGet(query).expect(200)).body.items.map(({ id }) => id);
  expect(await ids({ category: 'MÚSICA ESCALA' })).toContain(onlyCategory);
  expect(await ids({ category: ' '.repeat(520) + 'MÚSICA ESCALA' })).toContain(
    onlyCategory,
  );
  expect(await ids({ organizer: 'peña ronda' })).toContain(lower);
  expect(await ids({ participant: 'ÁLVARO MÁS' })).toContain(b);
  expect(await ids({ category: 'a%_\\b' })).toEqual([literal]);
  expect(await ids({ participant: 'c_\\%d' })).toEqual([literal]);
  expect(await ids({ organizer: 'literal' })).toContain(decoy);
  expect(
    await ids({
      from: '2029-12-31T21:00:00-03:00',
      to: '2030-01-01T00:00:01Z',
      ...filters,
    }),
  ).toEqual([a, b, lower]);
  const empty = await publicGet({ category: "x' OR '1'='1" }).expect(200);
  expect(empty.body).toEqual({ items: [], next_cursor: null });

  const cursor = first.body.next_cursor;
  const damaged = (cursor[0] === 'A' ? 'B' : 'A') + cursor.slice(1);
  for (const invalid of [
    {},
    { limit: 20 },
    { category: '  \u00a0  ' },
    { participant: 'x'.repeat(81) },
    { category: 'abc', limit: 0 },
    { category: 'abc', limit: 51 },
    { category: 'abc', unknown: 'extra' },
    { from: '2030-01-01T00:00:00' },
    { from: '2030-01-01T00:00:00Z', to: '2030-01-01T00:00:00Z' },
    { from: '2030-01-01T00:00:00Z', to: '2032-01-01T00:00:00Z' },
    { ...filters, cursor: damaged },
    { ...filters, organizer: 'otra', cursor },
  ])
    await publicGet(invalid).expect(400);
  await catalog.api.get(publicSearch.path).query(filters).expect(401);
  await service(
    catalog.api.get(publicSearch.path).query(filters),
    denied,
  ).expect(403);
  const restarted = await catalogAt();
  try {
    const recovered = await service(
      restarted.api
        .get(publicSearch.path)
        .query({ ...filters, cursor, limit: '2' }),
    ).expect(200);
    expect(recovered.body).toEqual(second.body);
  } finally {
    await close(restarted);
  }
}, 40_000);

it('III mide planes de búsqueda selectiva y amplia con SQL y buffers reales', async () => {
  await sql(
    `WITH seeded AS (
      INSERT INTO app.event(id,owner_id,title,description,category,organizer,venue,starts_at,display_tz,state)
      SELECT gen_random_uuid(),$1,'Escenario','Plan',
        CASE WHEN i%4000=0 THEN 'Plan Raro' ELSE 'Plan Común' END,
        CASE WHEN i%3000=0 THEN 'Peña Pocas' ELSE 'Peña General' END,
        'Sala','2040-01-01T00:00:00Z'::timestamptz+i*interval '1 minute','UTC',
        CASE WHEN i%4=3 THEN 'DRAFT' ELSE 'PUBLISHED' END
      FROM generate_series(1,24000) AS i
      RETURNING id,category
    )
    INSERT INTO app.participant(event_id,position,name)
    SELECT id,1,CASE WHEN category='Plan Raro' THEN 'Rara Artista' ELSE 'Artista Común' END FROM seeded`,
    [rootId],
  );
  await sql('ANALYZE app.event; ANALYZE app.participant');
  const defaults = { category: null, organizer: null, participant: null };
  const plans = [
    [
      'categoría selectiva',
      { category: 'plan rar' },
      6,
      'catalog_search_category',
    ],
    [
      'organizador selectivo',
      { organizer: 'pena poc' },
      8,
      'catalog_search_organizer',
    ],
    [
      'participante selectivo',
      { participant: 'rara artis' },
      6,
      'catalog_search_participant',
    ],
    ['categoría amplia', { category: 'plan comun' }, 21, null],
  ];
  for (const [label, projected, rows, index] of plans) {
    const { sql: search, bind } = searchStatement(
      { ...defaults, ...projected },
      null,
      21,
    );
    const [
      {
        'QUERY PLAN': [result],
      },
    ] = await sql('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + search, bind);
    const flatten = (node) => [node, ...(node.Plans ?? []).flatMap(flatten)];
    const nodes = flatten(result.Plan);
    expect(result.Plan['Actual Rows']).toBe(rows);
    expect(
      nodes.some((node) =>
        node['Sort Key']?.some((key) => key.includes('DESC')),
      ),
    ).toBe(true);
    const indexes = nodes.map((node) => node['Index Name']).filter(Boolean);
    if (index) expect(indexes).toContain(index);
    expect(
      result.Plan['Shared Hit Blocks'] + result.Plan['Shared Read Blocks'],
    ).toBeGreaterThan(0);
    process.stdout.write(
      JSON.stringify({
        searchPlan: label,
        indexes,
        nodes: nodes.map((node) => node['Node Type']),
        rows,
        planningMs: result['Planning Time'],
        executionMs: result['Execution Time'],
        hits: result.Plan['Shared Hit Blocks'],
        reads: result.Plan['Shared Read Blocks'],
        tempReads: result.Plan['Temp Read Blocks'],
        tempWrites: result.Plan['Temp Written Blocks'],
      }) + '\n',
    );
  }
  const page = await gateway.api
    .get(publicSearch.path)
    .query({ category: 'Plan Común' })
    .expect(200);
  expect(page.body.items).toHaveLength(20);
  expect(page.body.next_cursor).toEqual(expect.any(String));
  const max = await gateway.api
    .get(publicSearch.path)
    .query({ category: 'Plan Común', limit: 50 })
    .expect(200);
  expect(max.body.items).toHaveLength(50);
}, 45_000);

async function register(label, owner) {
  const details = { email: label + '@example.invalid', password };
  const {
    body: { id },
  } = await gateway.api.post('/api/v1/auth/register').send(details).expect(201);
  const old = (
    await gateway.api.post('/api/v1/auth/login').send(details).expect(200)
  ).body.token;
  if (owner)
    await auth(
      gateway.api.patch('/api/v1/admin/users/' + id + '/role'),
      adminJwt,
    )
      .send({ role: 'EVENT_OWNER' })
      .expect(200);
  const jwt = owner
    ? (await gateway.api.post('/api/v1/auth/login').send(details).expect(200))
        .body.token
    : old;
  return { id, jwt, old };
}

async function snapshot(id) {
  return {
    event: await sql('SELECT * FROM app.event WHERE id=$1', [id]),
    participants: await sql(
      'SELECT position,name FROM app.participant WHERE event_id=$1 ORDER BY position',
      [id],
    ),
    outbox: await sql(
      'SELECT * FROM app.outbox WHERE aggregate_id=$1 ORDER BY revision',
      [id],
    ),
  };
}

function fact(row) {
  return catalogEventRevised.parse({
    event_id: row.event_id,
    aggregate_id: row.aggregate_id,
    type: row.type,
    version: row.version,
    revision: row.revision,
    occurred_at: row.occurred_at.toISOString(),
    correlation_id: row.correlation_id,
    causation_id: row.causation_id,
    payload: row.payload,
  });
}

function trace(reply, services, sensitive = []) {
  const flow = records.filter(
    ({ correlationId }) => correlationId === reply.headers['x-correlation-id'],
  );
  expect(flow.map(({ service: name }) => name)).toEqual(services);
  expect(new Set(flow.map(({ requestId }) => requestId)).size).toBe(
    flow.length,
  );
  for (const entry of flow) {
    expect(entry.durationMs).toBeGreaterThanOrEqual(0);
    expect(beforeHeaders.get(entry.requestId)).toEqual([entry]);
  }
  for (const value of [
    password,
    gatewayId.token,
    gatewayCatalog.token,
    catalogId.token,
    ...sensitive,
  ]) {
    expect(JSON.stringify(flow)).not.toContain(value);
    if (reply.status >= 400) expect(reply.text).not.toContain(value);
  }
}

beforeAll(async () => {
  stack = await startPostgres();
  migration = openCatalogDatabase(stack.catalogMigrator);
  runtime = openCatalogDatabase(stack.catalogRuntime);
  identityMigration = openDatabase(stack.migrator);
  identityRuntime = openDatabase(stack.runtime);
  await migrateIdentity(identityMigration);
  await migrateCatalog(migration);
  const users = createUsers(identityRuntime);
  await seedAdmin(users, admin);
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  keyConfig = {
    issuer: 'g06-test',
    audience: 'core',
    keys: { one: publicKey.export({ format: 'pem', type: 'spki' }) },
  };
  const tokens = createTokens({
    ...keyConfig,
    activeKid: 'one',
    privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }),
  });
  identity = await listen(
    identityApp({
      operations: await createOperations(users, tokens),
      clients: [
        {
          ...gatewayId,
          permissions: [
            'identity:register',
            'identity:login',
            'identity:promote',
          ],
        },
        { ...catalogId, permissions: ['identity:authorization:read'] },
      ],
      destination: logTo,
    }),
  );
  catalogConfig = {
    jwt: keyConfig,
    identity: { origin: identity.origin, credential: catalogId },
    clients: [
      { ...gatewayCatalog, permissions },
      { ...denied, permissions: [] },
    ],
  };
  catalog = await catalogAt();
  gateway = await gatewayAt(catalog);
  adminJwt = (
    await gateway.api.post('/api/v1/auth/login').send(admin).expect(200)
  ).body.token;
  firstOwner = await register('g06-first', true);
  otherOwner = await register('g06-other', true);
  client = await register('g06-client', false);
  rootId = (await create(firstOwner.jwt, baseData).expect(201)).body.id;
  otherId = (
    await create(otherOwner.jwt, {
      ...baseData,
      title: 'Evento de otro propietario',
    }).expect(201)
  ).body.id;
}, 140_000);

afterAll(async () => {
  try {
    await Promise.all([...servers].map((server) => close({ server })));
    await Promise.all([
      migration?.close(),
      runtime?.close(),
      identityMigration?.close(),
      identityRuntime?.close(),
    ]);
  } finally {
    stack?.close();
  }
});

describe('6.2 API, titularidad, revisiones y rollback', () => {
  it('persiste el alta y edita lo propio sin alterar el evento ajeno, incluso con acceso directo', async () => {
    const first = await snapshot(rootId);
    const foreign = await snapshot(otherId);
    expect(first.event[0]).toMatchObject({
      owner_id: firstOwner.id,
      state: 'DRAFT',
      revision: '1',
    });
    expect(first.participants.map(({ name }) => name)).toEqual(
      baseData.participants,
    );
    expect(fact(first.outbox[0]).payload).toMatchObject({
      action: 'CREATED',
      starts_at: '2027-01-10T18:00:00.000Z',
    });
    const change = {
      expected_revision: '1',
      title: 'Título revisado',
      participants: ['Nuevo segundo', 'Nuevo primero'],
    };
    const updated = await edit(firstOwner.jwt, rootId, change).expect(200);
    trace(
      updated,
      ['identity', 'catalog', 'api-gateway'],
      [firstOwner.jwt, baseData.description, ...baseData.participants],
    );
    expect(updated.body).toMatchObject({
      title: change.title,
      participants: change.participants,
      revision: '2',
    });
    const own = await snapshot(rootId);
    expect(own.event[0]).toMatchObject({
      owner_id: firstOwner.id,
      title: change.title,
      revision: '2',
    });
    expect(own.participants.map(({ name }) => name)).toEqual(
      change.participants,
    );
    expect(own.outbox[0]).toEqual(first.outbox[0]);
    expect(fact(own.outbox[1]).payload).toMatchObject({
      action: 'UPDATED',
      revision: '2',
      title: change.title,
    });
    expect(own.outbox[1].correlation_id).toBe(
      updated.headers['x-correlation-id'],
    );
    for (const request of [
      edit(firstOwner.jwt, otherId, change).set('X-User-Id', otherOwner.id),
      auth(gateway.api.get(eventUrl(otherId)), firstOwner.jwt),
      service(auth(catalog.api.patch(eventUrl(otherId)), firstOwner.jwt)).send(
        change,
      ),
    ])
      await request
        .expect(404)
        .expect(({ body }) => expect(body.code).toBe('NOT_FOUND'));
    await auth(catalog.api.patch(eventUrl(otherId)), otherOwner.jwt)
      .send(change)
      .expect(401);
    const insufficient = await service(
      auth(catalog.api.patch(eventUrl(otherId)), otherOwner.jwt),
      denied,
    )
      .send(change)
      .expect(403);
    expect(insufficient.body.code).toBe('SERVICE_FORBIDDEN');
    expect(await snapshot(otherId)).toEqual(foreign);
    const equivalent = {
      title: '  ' + change.title + '  ',
      participants: change.participants.map((name) => ' ' + name + ' '),
      starts_at: '2027-01-10T19:00:00+01:00',
    };
    const noChange = await edit(firstOwner.jwt, rootId, {
      ...equivalent,
      expected_revision: '2',
    }).expect(200);
    expect(noChange.body).toEqual(updated.body);
    expect(await snapshot(rootId)).toEqual(own);
    await edit(firstOwner.jwt, rootId, {
      ...equivalent,
      expected_revision: '1',
    })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('CONFLICT'));
    expect(await snapshot(rootId)).toEqual(own);
  });

  it('acota facultades administrativas, roles, versión, estado de cuenta y entrada privilegiada', async () => {
    expect(() =>
      catalogApp({
        config: {
          ...catalogConfig,
          identity: {
            ...catalogConfig.identity,
            credential: { ...catalogId, token: gatewayCatalog.token },
          },
        },
        events: catalogEvents(runtime),
      }),
    ).toThrow('Catalog requiere credenciales distintas por destino.');
    await create(client.jwt, baseData).expect(403);
    await create(adminJwt, baseData).expect(403);
    await create(firstOwner.old, baseData)
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('AUTH_VERSION_STALE'));
    await create('alterado', baseData).expect(401);
    const before = await snapshot(otherId);
    await auth(gateway.api.get(eventUrl(otherId)), adminJwt).expect(200);
    const changed = await edit(adminJwt, otherId, {
      expected_revision: before.event[0].revision,
      venue: 'Sala aprobada',
    }).expect(200);
    expect(changed.body.owner_id).toBe(otherOwner.id);
    for (const invalid of [
      { ...baseData, organizer: undefined },
      { ...baseData, owner_id: otherOwner.id },
      { ...baseData, revision: '9' },
      { ...baseData, state: 'PUBLISHED' },
    ])
      await create(firstOwner.jwt, invalid).expect(400);
    await edit(firstOwner.jwt, rootId, { title: 'Sin revisión' }).expect(400);
    const published = (
      await create(firstOwner.jwt, {
        ...baseData,
        title: 'Estado fuera de edición local',
      }).expect(201)
    ).body;
    await migration.query(
      "UPDATE app.event SET state='PUBLISHED' WHERE id=$1",
      { bind: [published.id] },
    );
    const beforePublished = await snapshot(published.id);
    await edit(firstOwner.jwt, published.id, {
      title: 'Rechazada',
      expected_revision: '1',
    }).expect(409);
    expect(await snapshot(published.id)).toEqual(beforePublished);
    await identityMigration.query(
      'UPDATE app.users SET enabled=false, auth_version=auth_version+1 WHERE id=$1',
      { bind: [otherOwner.id] },
    );
    try {
      await auth(gateway.api.get(eventUrl(otherId)), otherOwner.jwt).expect(
        401,
      );
    } finally {
      await identityMigration.query(
        'UPDATE app.users SET enabled=true, auth_version=auth_version+1 WHERE id=$1',
        { bind: [otherOwner.id] },
      );
    }
  });

  it('pagina por fecha e ID, rechaza cursores de otra identidad y conserva el filtro en PostgreSQL', async () => {
    const { body: second } = await create(firstOwner.jwt, {
      ...baseData,
      title: 'Otro propio',
      starts_at: '2027-03-01T13:10:00+00:00',
    }).expect(201);
    const paths = [];
    let cursor;
    do {
      const page = await auth(
        gateway.api.get(catalogPaths.events),
        firstOwner.jwt,
      )
        .query({ limit: '1', cursor })
        .expect(200);
      expect(page.body.items).toHaveLength(1);
      expect(page.body.items[0].owner_id).toBe(firstOwner.id);
      paths.push(page.body.items[0].id);
      cursor = page.body.next_cursor;
      if (cursor) {
        await auth(gateway.api.get(catalogPaths.events), adminJwt)
          .query({ cursor })
          .expect(400);
      }
    } while (cursor && paths.length < 10);
    const [rows] = await migration.query(
      'SELECT id FROM app.event WHERE owner_id=$1 ORDER BY starts_at,id',
      { bind: [firstOwner.id] },
    );
    expect(paths).toEqual(rows.map(({ id }) => id));
    expect(paths).toContain(second.id);
    expect(paths).not.toContain(otherId);
    for (const query of [
      { limit: '0' },
      { limit: '101' },
      { cursor: 'invalid' },
    ]) {
      await auth(gateway.api.get(catalogPaths.events), firstOwner.jwt)
        .query(query)
        .expect(400);
    }
  });

  it('serializa dos ediciones de la misma revisión con guardas PostgreSQL observables', async () => {
    const { body: event } = await create(firstOwner.jwt, {
      ...baseData,
      title: 'Evento concurrente',
    }).expect(201);
    const guard = await migration.transaction();
    await migration.query('SELECT id FROM app.event WHERE id=$1 FOR UPDATE', {
      transaction: guard,
      bind: [event.id],
    });
    const attempts = ['Cambio concurrente A', 'Cambio concurrente B'].map(
      (title) =>
        edit(firstOwner.jwt, event.id, { title, expected_revision: '1' }).then(
          (reply) => reply,
        ),
    );
    let waiters = 0;
    try {
      for (let step = 0; step < 30 && waiters < 2; step++) {
        const [[result]] = await runtime.query(
          "SELECT count(*)::int AS total FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE 'SELECT id, owner_id,%FOR UPDATE'",
        );
        waiters = result.total;
        if (waiters < 2) await sleep(5);
      }
    } finally {
      await guard.rollback();
    }
    const replies = await Promise.all(attempts);
    expect(waiters).toBe(2);
    expect(replies.map(({ status }) => status).sort()).toEqual([200, 409]);
    const stored = await snapshot(event.id);
    expect(stored.event[0].revision).toBe('2');
    expect(stored.outbox).toHaveLength(2);
    expect(stored.outbox[1].payload.title).toBe(
      replies.find(({ status }) => status === 200).body.title,
    );
  });

  it.each([
    [
      'participantes',
      'participant',
      'BEFORE INSERT',
      "RAISE EXCEPTION 'fallo antes del outbox';",
    ],
    [
      'outbox',
      'outbox',
      'BEFORE INSERT',
      "RAISE EXCEPTION 'fallo de inserción outbox';",
    ],
    ['commit', 'outbox', 'AFTER INSERT', "RAISE EXCEPTION 'rechazo diferido';"],
    ['contrato', 'event', 'BEFORE INSERT', 'NEW.revision := 2; RETURN NEW;'],
  ])(
    'revierte el agregado y el outbox ante fallo de %s',
    async (label, table, timing, body) => {
      const title = 'Rollback ' + label;
      const before = await snapshot(rootId);
      const [counts] = await sql(
        'SELECT (SELECT count(*) FROM app.event) AS events, (SELECT count(*) FROM app.outbox) AS facts',
      );
      await migration.query(
        'CREATE FUNCTION app.g06_fixture_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ' +
          body +
          ' END $$',
      );
      const deferred = label === 'commit';
      try {
        await migration.query(
          'CREATE ' +
            (deferred ? 'CONSTRAINT ' : '') +
            'TRIGGER g06_fixture_failure ' +
            timing +
            ' ON app.' +
            table +
            (deferred ? ' DEFERRABLE INITIALLY DEFERRED' : '') +
            ' FOR EACH ROW EXECUTE FUNCTION app.g06_fixture_failure()',
        );
        const reply = await create(firstOwner.jwt, {
          ...baseData,
          title,
        }).expect(500);
        expect(reply.body.code).toBe('INTERNAL_ERROR');
        trace(
          reply,
          ['identity', 'catalog', 'api-gateway'],
          [firstOwner.jwt, title],
        );
        if (label !== 'contrato') {
          await edit(firstOwner.jwt, rootId, {
            expected_revision: before.event[0].revision,
            title,
            participants: ['Nueva prueba'],
          }).expect(500);
        }
      } finally {
        await migration.query(
          'DROP TRIGGER IF EXISTS g06_fixture_failure ON app.' + table,
        );
        await migration.query('DROP FUNCTION app.g06_fixture_failure()');
      }
      expect(await snapshot(rootId)).toEqual(before);
      expect(
        await sql('SELECT id FROM app.event WHERE title=$1', [title]),
      ).toEqual([]);
      expect(
        (
          await sql(
            'SELECT (SELECT count(*) FROM app.event) AS events, (SELECT count(*) FROM app.outbox) AS facts',
          )
        )[0],
      ).toEqual(counts);
    },
  );

  it('falla antes de iniciar efectos si Identity está inaccesible', async () => {
    const unused = await listen(catalogApp());
    await close(unused);
    const stopped = await catalogAt({
      ...catalogConfig,
      identity: { ...catalogConfig.identity, origin: unused.origin },
    });
    const isolated = await gatewayAt(stopped);
    const input = { ...baseData, title: 'No se persiste sin Identity' };
    const reply = await auth(
      isolated.api.post(catalogPaths.events),
      firstOwner.jwt,
    )
      .send(input)
      .expect(503);
    trace(reply, ['catalog', 'api-gateway'], [firstOwner.jwt]);
    expect(reply.body.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(
      await sql('SELECT id FROM app.event WHERE title=$1', [input.title]),
    ).toEqual([]);
  });
});

describe('6.3 contratos reales y persistencia con broker caído', () => {
  it('preserva 504 y un único efecto cuando se pierde la respuesta de creación confirmada', async () => {
    const dropped = await listen(
      catalogApp({
        config: catalogConfig,
        events: catalogEvents(runtime),
        destination: logTo,
      }),
      201,
    );
    const forward = await gatewayAt(dropped);
    const title = 'Commit confirmado con respuesta perdida';
    const reply = await auth(
      forward.api.post(catalogPaths.events),
      firstOwner.jwt,
    )
      .send({ ...baseData, title })
      .expect(504);
    expect(reply.body.code).toBe('RESULT_UNKNOWN');
    trace(reply, ['identity', 'catalog', 'api-gateway']);
    const [event] = await sql('SELECT id FROM app.event WHERE title=$1', [
      title,
    ]);
    const stored = await snapshot(event.id);
    expect(stored.event).toHaveLength(1);
    expect(stored.outbox).toHaveLength(1);
    expect(fact(stored.outbox[0]).payload.action).toBe('CREATED');
  });

  it('coteja ruta, método, autenticación, códigos, headers, cuerpos y mutaciones de OpenAPI', async () => {
    const publicContract = openApi('gateway');
    const internalContract = openApi('catalog');
    const publicSecurity = [{ UserJwt: [] }];
    const internalSecurity = [{ UserJwt: [], ServiceId: [], ServiceToken: [] }];
    const verify = (contract, reply, operation) =>
      expectOpenApiResponse(contract, operation, reply);
    const input = { ...baseData, title: 'Contratos de Catalog' };
    const creation = await create(firstOwner.jwt, input).expect(201);
    const createOp = {
      path: catalogPaths.events,
      method: 'post',
      security: publicSecurity,
      status: 201,
      schema: eventSchema,
    };
    verify(publicContract, creation, createOp);
    verify(
      publicContract,
      await auth(gateway.api.get(catalogPaths.events), firstOwner.jwt).expect(
        200,
      ),
      {
        ...createOp,
        method: 'get',
        status: 200,
        schema: eventListSchema,
      },
    );
    const detailOp = {
      ...createOp,
      path: catalogPaths.detail.replace(':id', '{id}'),
      method: 'get',
      status: 200,
    };
    const target = creation.body.id;
    const detail = await service(
      auth(catalog.api.get(eventUrl(target)), firstOwner.jwt),
    ).expect(200);
    verify(internalContract, detail, {
      ...detailOp,
      security: internalSecurity,
    });
    verify(
      publicContract,
      await auth(gateway.api.get(eventUrl(target)), firstOwner.jwt).expect(200),
      detailOp,
    );
    const revision = await edit(firstOwner.jwt, target, {
      expected_revision: '1',
      title: 'Revisión contractual',
    }).expect(200);
    verify(publicContract, revision, { ...detailOp, method: 'patch' });
    const incomplete = await create(firstOwner.jwt, {
      ...input,
      title: undefined,
    }).expect(400);
    verify(publicContract, incomplete, {
      ...createOp,
      status: 400,
      code: 'INVALID_INPUT',
      schema: httpErrorSchema,
    });
    const absent = await auth(
      gateway.api.get(eventUrl(randomUUID())),
      firstOwner.jwt,
    ).expect(404);
    verify(publicContract, absent, {
      ...detailOp,
      status: 404,
      code: 'NOT_FOUND',
      schema: httpErrorSchema,
    });
    const deniedReply = await service(
      auth(catalog.api.get(eventUrl(target)), firstOwner.jwt),
      denied,
    ).expect(403);
    verify(internalContract, deniedReply, {
      ...detailOp,
      status: 403,
      security: internalSecurity,
      code: 'SERVICE_FORBIDDEN',
      schema: internalHttpErrorSchema,
    });

    const absentStatus = JSON.parse(JSON.stringify(publicContract.document));
    delete absentStatus.paths[catalogPaths.events].post.responses['201'];
    expect(() =>
      verify({ ...publicContract, document: absentStatus }, creation, createOp),
    ).toThrow('OpenAPI status 201');
    const wrongSchema = JSON.parse(JSON.stringify(internalContract.document));
    wrongSchema.paths[detailOp.path].get.responses['200'].content[
      'application/json'
    ].schema = {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'integer' } },
    };
    expect(() =>
      verify({ ...internalContract, document: wrongSchema }, detail, {
        ...detailOp,
        security: internalSecurity,
      }),
    ).toThrow('esquema OpenAPI');
  });

  it('confirma la mutación con NATS detenido y recupera exactamente el pendiente tras reiniciar Catalog', async () => {
    const compose = await readFile(
      new URL('../../../infra/compose.yaml', import.meta.url),
      'utf8',
    );
    const image = /image: (nats:[^\s]+)/.exec(compose)?.[1];
    expect(image).toBeDefined();
    const name = 'ticketera-g06-nats-' + randomUUID().slice(0, 12);
    const docker = (...args) => {
      const result = spawnSync('docker', args, {
        encoding: 'utf8',
        timeout: 60_000,
      });
      if (result.status !== 0)
        throw new Error('Docker de Catalog falló: ' + args[0]);
      return result.stdout.trim();
    };
    docker('run', '-d', '--name', name, image, '-js', '-m', '8222');
    let inspection;
    try {
      let ready = false;
      for (let attempt = 0; attempt < 20 && !ready; attempt++) {
        try {
          docker(
            'exec',
            name,
            'wget',
            '-q',
            '-O',
            '/dev/null',
            'http://127.0.0.1:8222/healthz?js-enabled-only=true',
          );
          ready = true;
        } catch {
          await sleep(200);
        }
      }
      expect(ready).toBe(true);
      docker('stop', name);
      expect(docker('inspect', '--format', '{{.State.Running}}', name)).toBe(
        'false',
      );
      const result = await create(firstOwner.jwt, {
        ...baseData,
        title: 'Confirmado sin broker',
      }).expect(201);
      const stored = await snapshot(result.body.id);
      expect(stored.event[0]).toMatchObject({ state: 'DRAFT', revision: '1' });
      expect(stored.participants.map(({ name }) => name)).toEqual(
        baseData.participants,
      );
      expect(stored.outbox).toHaveLength(1);
      const [pending] = stored.outbox;
      expect(pending).toMatchObject({
        state: 'PENDING',
        claim_token: null,
        lease_until: null,
        sent_at: null,
        attempts: 0,
      });
      await close(catalog);
      inspection = openCatalogDatabase(stack.catalogRuntime);
      const fresh = await listen(
        catalogApp({
          config: catalogConfig,
          events: catalogEvents(inspection),
          destination: logTo,
        }),
      );
      const reconnected = await gatewayAt(fresh);
      const reloaded = await auth(
        reconnected.api.get(eventUrl(result.body.id)),
        firstOwner.jwt,
      ).expect(200);
      expect(reloaded.body).toEqual(result.body);
      const [[recovered]] = await inspection.query(
        "SELECT * FROM app.outbox WHERE aggregate_id=$1 AND state='PENDING' AND next_attempt_at<=clock_timestamp()",
        { bind: [result.body.id] },
      );
      expect(recovered).toEqual(pending);
      expect(fact(recovered)).toEqual(fact(pending));
      await close(reconnected);
      await close(fresh);
    } finally {
      try {
        await inspection?.close();
      } finally {
        docker('rm', '-f', '-v', name);
      }
    }
  }, 140_000);
});
