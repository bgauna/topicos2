import { createInternalClient } from '@ticketera/contracts/transport';
import { createBudget } from '@ticketera/contracts/budget';
import {
  adminEvents,
  adminOperations,
  adminSales,
  adminUsers,
} from '@ticketera/contracts/admin';
import {
  commandAuthorization,
  commandGet,
  commandPut,
  publicationPut,
  publicationResponse,
  routePath,
  saleCommandDigest,
} from '@ticketera/contracts/publication';
import {
  publicationStore,
  commandFor,
} from '../../catalog/src/publication-store.js';
import { publicationWorkflow } from '../../catalog/src/publication-workflow.js';
import { saleCommands } from '../src/sale-commands.js';
import { inventoryReads } from '../src/inventory-reads.js';
import { reservations } from '../src/reservations.js';
import { purchases } from '../src/purchases.js';
import { salesHistory } from '../src/sales-history.js';
import { expiration } from '../src/expiration.js';
import { interruptCommit } from './commit-link.js';
import { ticketingOutbox } from '../src/outbox.js';
import { ticketingRefundOutbox } from '../src/outbox.js';
import { refundOperations } from '../src/refunds.js';
import { massAdmission } from '../src/mass-admission.js';
import { massWorkStore } from '../src/mass-work-store.js';
import { massWorkWorker } from '../src/mass-work-worker.js';
import {
  massWorkPublisher,
  massWorkConsumer,
} from '../src/mass-work-broker.js';
import {
  massWorkRoutes,
  massReserve,
  massPurchase,
  massWorkRead,
  waitingPositions,
  workSubject,
  workStream,
  workConsumer,
} from '@ticketera/contracts/mass-work';
import { createFreshAuthorization } from '@ticketera/contracts/authorization';
import { decodeJwt, SignJWT } from 'jose';
import {
  massRead,
  massWrite,
  modeWrite,
  modeRead,
  modeResult,
  queueJoin,
  queueRead,
  queueLeave,
  permitWrite,
  permitRead,
  permitDigest,
  ticketingMassRoutes,
  waitingRoomPublic,
} from '@ticketera/contracts/mass-sale';
import { openWaitingDatabase } from '../../waiting-room/src/database.js';
import { migrateWaitingRoom } from '../../waiting-room/src/migrations.js';
import { waitingRoomApp } from '../../waiting-room/src/app.js';
import { waitingRoomSettings } from '../../waiting-room/src/config.js';
import { queueStore } from '../../waiting-room/src/queue-store.js';
import { waitingReconciler } from '../../waiting-room/src/reconciler.js';
import { sseChannels } from '../../waiting-room/src/sse-channels.js';
import { sseStore } from '../../waiting-room/src/sse-store.js';
import { queueStream, queueSnapshot } from '@ticketera/contracts/queue-sse';
import { ticketingRefundDates } from '../src/refund-date.js';
import { catalogRefundDates } from '../../catalog/src/refund-date.js';
import {
  refundConfirmed,
  refundDateFence,
  refundDateGate,
  refundDateRead,
  refundHistory,
  refundRequest,
  refundRoutes,
} from '@ticketera/contracts/refunds';
import { jetstream } from '@ticketera/messaging/jetstream';
import { jetstreamManager } from '@ticketera/messaging/jetstream';
import { natsPublisher } from '@ticketera/messaging';
import { startRedis } from '../../recommendations/test/support/redis.js';
import { startJetStream } from '../../catalog/test/support/jetstream.js';
import { provisionRecommendations } from '../../recommendations/src/provision.js';
import { openRecommendationsDatabase } from '../../recommendations/src/database.js';
import { migrateRecommendations } from '../../recommendations/src/migrations.js';
import { projectionStore } from '../../recommendations/src/projection-store.js';
import { rankCandidates } from '../../recommendations/src/ranking.js';
import { ticketingSnapshotSource } from '../src/snapshot-source.js';
import { catalogSnapshotSource } from '../../catalog/src/snapshot-source.js';
import {
  consumeProjectionMessage,
  parseProjectionEvent,
} from '../../recommendations/src/projection-worker.js';
import {
  availability,
  catalogSale,
  confirmPurchase,
  customerSales,
  publicList,
  purchaseConfirmed,
  reserve,
} from '@ticketera/contracts/sales';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { env, execPath, stdout } from 'node:process';
import { URL } from 'node:url';
import { Buffer } from 'node:buffer';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { createServer, request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import {
  inventoryAuthorityOperation,
  inventoryOperation,
  inventoryOutput,
} from '@ticketera/contracts/inventory';
import {
  httpErrorSchema,
  internalHttpErrorSchema,
} from '@ticketera/contracts/http-contract';
import { createApp as gatewayApp } from '../../../apps/api-gateway/src/app.js';
import {
  expectOpenApiResponse,
  openApi,
} from '../../../apps/api-gateway/test/openapi-response.js';
import { createApp as catalogApp } from '../../catalog/src/app.js';
import { openCatalogDatabase } from '../../catalog/src/database.js';
import { catalogEvents } from '../../catalog/src/events.js';
import { migrateCatalog } from '../../catalog/src/migrations.js';
import { createApp as identityApp } from '../../identity/src/app.js';
import { openDatabase } from '../../identity/src/database.js';
import { migrateIdentity } from '../../identity/src/migrations.js';
import { createOperations, seedAdmin } from '../../identity/src/operations.js';
import { createTokens } from '../../identity/src/tokens.js';
import { createUsers } from '../../identity/src/users.js';
import { startPostgres } from '../../identity/test/support/postgres.js';
import { createApp as ticketingApp } from '../src/app.js';
import { openTicketingDatabase } from '../src/database.js';
import { migrateTicketing } from '../src/migrations.js';
import { ticketingInventory } from '../src/inventory.js';

const credential = (id) => ({
  id,
  token: randomBytes(32).toString('base64url'),
});
const gi = credential('api-gateway'),
  gc = credential('api-gateway'),
  gt = credential('api-gateway');
const ci = credential('catalog'),
  ti = credential('ticketing'),
  tc = credential('ticketing'),
  ct = credential('catalog');
const gw = credential('api-gateway'),
  wi = credential('waiting-room'),
  wt = credential('waiting-room'),
  tw = credential('ticketing');
const denied = credential('unused'),
  password = randomBytes(24).toString('hex');
const bootstrap = { email: 'g07-admin@example.invalid', password };
const clone = (data) => JSON.parse(JSON.stringify(data));
const handles = new Set(),
  databases = [];
const recommendationPasswords = Array.from({ length: 3 }, () =>
  randomBytes(32).toString('hex'),
);
const records = [],
  beforeSend = new Map();
const destination = { write: (line) => records.push(JSON.parse(line)) };
const auth = (request, jwt) => request.set('Authorization', 'Bearer ' + jwt);
const internal = (request, client) =>
  request
    .set('X-Identity-Service-Id', client.id)
    .set('X-Identity-Service-Token', client.token);
const path = (id) => inventoryOperation.path.replace(':id', id);
const zone = (zone_code, capacity, price = '1.00') => ({
  zone_code,
  mode: 'GENERAL',
  capacity,
  price,
});
const numbered = (zone_code, prices = '1.00') => ({
  zone_code,
  mode: 'NUMBERED',
  price: prices,
  seats: [
    { seat_code: '01', enabled: true },
    { seat_code: '02', enabled: true },
  ],
});
const input = (expected_revision, ...zones) => ({ expected_revision, zones });
const eventInput = {
  title: 'Función de prueba',
  description: 'Producción privada',
  category: 'Música',
  organizer: 'Organización',
  venue: 'Sala',
  starts_at: '2027-01-10T15:00:00-03:00',
  display_tz: 'America/Argentina/Buenos_Aires',
  participants: ['Participante'],
};
let signingKey;
let stack,
  identity,
  catalog,
  ticketing,
  gateway,
  jwt,
  admin,
  owner,
  other,
  client,
  db,
  fixture,
  ticketConfig,
  identityDb,
  catalogMigrator,
  catalogRuntime,
  publication;

async function listen(app, drop = false) {
  const server = createServer((req, res) => {
    const write = res.writeHead;
    res.writeHead = function (status, headers) {
      const id = headers?.['x-request-id'];
      if (!id) return write.call(res, status, headers);
      beforeSend.set(
        id,
        records.filter((record) => record.requestId === id),
      );
      if (drop === status || (drop === true && status === 200)) {
        req.socket.destroy();
      }
      return write.call(res, status, headers);
    };
    app(req, res);
  });
  handles.add(server);
  await new Promise((resolve, reject) =>
    server.listen(0, '127.0.0.1', resolve).once('error', reject),
  );
  return {
    api: supertest(server),
    origin: 'http://127.0.0.1:' + server.address().port,
    server,
  };
}
function open(make, settings) {
  const value = make(settings);
  databases.push(value);
  return value;
}
const read = async (statement, bind = [], transaction) =>
  (
    await fixture.query(statement, {
      ...(bind.length ? { bind } : {}),
      transaction,
    })
  )[0];
const send = (id, data, token = owner.jwt, via = gateway) =>
  auth(via.api.put(path(id)), token).send(data);
const ticketAt = (
  config = ticketConfig,
  drop = false,
  connection = db,
  effectiveTime,
) =>
  listen(
    ticketingApp({
      config,
      inventory: ticketingInventory(connection),
      commands: saleCommands(connection),
      reads: inventoryReads(connection),
      refunds: refundOperations(connection, { effectiveTime }),
      refundDates: ticketingRefundDates(connection),
      massAdmission: massAdmission(connection),
      massWork: massWorkStore(connection, config),
      sales: {
        reservations: reservations(connection, config),
        purchases: purchases(connection),
        history: salesHistory(connection),
      },
      destination,
    }),
    drop,
  );
const gatewayAt = (
  target,
  cred = gt,
  catalogOrigin = catalog.origin,
  now,
  waitingOrigin,
) =>
  listen(
    gatewayApp({
      config: {
        jwt,
        identityOrigin: identity.origin,
        credential: gi,
        catalog: { origin: catalogOrigin, credential: gc },
        ticketing: { origin: target.origin, credential: cred },
        ...(waitingOrigin
          ? { waitingRoom: { origin: waitingOrigin, credential: gw } }
          : {}),
      },
      destination,
      now,
    }),
  );
async function register(label, promote) {
  const data = { email: 'g07-' + label + '@example.invalid', password };
  const id = (
    await gateway.api.post('/api/v1/auth/register').send(data).expect(201)
  ).body.id;
  const login = async () =>
    (await gateway.api.post('/api/v1/auth/login').send(data).expect(200)).body
      .token;
  const old = await login();
  if (promote)
    await auth(gateway.api.patch('/api/v1/admin/users/' + id + '/role'), admin)
      .send({ role: 'EVENT_OWNER' })
      .expect(200);
  return { id, old, jwt: promote ? await login() : old };
}
async function createEvent(user = owner) {
  return (
    await auth(gateway.api.post('/api/v1/owner/events'), user.jwt)
      .send(eventInput)
      .expect(201)
  ).body.id;
}
const snapshot = async (id) => ({
  gate: await read('SELECT * FROM app.event_sale WHERE event_id=$1', [id]),
  zones: await read('SELECT * FROM app.zone WHERE event_id=$1 ORDER BY id', [
    id,
  ]),
  seats: await read('SELECT * FROM app.seat WHERE event_id=$1 ORDER BY id', [
    id,
  ]),
  occupations: await read(
    'SELECT o.* FROM app.seat_occupancy o JOIN app.seat s ON s.id=o.seat_id WHERE s.event_id=$1 ORDER BY o.seat_id',
    [id],
  ),
  reserved: await read(
    'SELECT * FROM app.reservation_line WHERE event_id=$1 ORDER BY id',
    [id],
  ),
  sold: await read(
    'SELECT l.* FROM app.purchase_line l JOIN app.purchase p ON p.id=l.purchase_id WHERE p.event_id=$1 ORDER BY l.id',
    [id],
  ),
});

beforeAll(async () => {
  stack = await startPostgres({ waitingRoom: true });
  identityDb = open(openDatabase, stack.migrator);
  const ids = open(openDatabase, stack.runtime);
  catalogMigrator = open(openCatalogDatabase, stack.catalogMigrator);
  catalogRuntime = open(openCatalogDatabase, stack.catalogRuntime);
  fixture = open(openTicketingDatabase, stack.ticketingMigrator);
  db = open(openTicketingDatabase, stack.ticketingRuntime);
  await migrateIdentity(identityDb);
  await migrateCatalog(catalogMigrator);
  await migrateTicketing(fixture);
  const users = createUsers(ids);
  await seedAdmin(users, bootstrap);
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  signingKey = privateKey;
  jwt = {
    issuer: 'g07',
    audience: 'core',
    keys: { one: publicKey.export({ format: 'pem', type: 'spki' }) },
  };
  const tokens = createTokens({
    ...jwt,
    activeKid: 'one',
    privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }),
  });
  identity = await listen(
    identityApp({
      operations: await createOperations(users, tokens),
      clients: [
        {
          ...gi,
          permissions: [
            'identity:register',
            'identity:login',
            'identity:promote',
            'identity:admin:users',
            'identity:admin:user',
            'identity:admin:diagnostics',
          ],
        },
        ...[ci, ti, wi].map((item) => ({
          ...item,
          permissions: ['identity:authorization:read'],
        })),
      ],
      destination,
    }),
  );
  publication = publicationWorkflow(
    publicationStore(catalogRuntime),
    (...args) =>
      createInternalClient({ origin: ticketing.origin, credential: ct })(
        ...args,
      ),
  );
  const events = catalogEvents(catalogRuntime);
  catalog = await listen(
    catalogApp({
      config: {
        jwt,
        identity: { origin: identity.origin, credential: ci },
        clients: [
          {
            ...gc,
            permissions: [
              'catalog:event:create',
              'catalog:event:edit',
              'catalog:event:list',
              'catalog:event:detail',
              'catalog:public:list',
              'catalog:public:detail',
              'catalog:public:search',
              'catalog:sale:read',
              'catalog:publication:write',
              'catalog:publication:read',
              'catalog:admin:events',
              'catalog:admin:diagnostics',
            ],
          },
          {
            ...tc,
            permissions: [
              'catalog:inventory:authority',
              'catalog:command:authorize',
              catalogSale.permission,
              refundDateRead.permission,
            ],
          },
        ],
      },
      events,
      refundDates: catalogRefundDates(catalogRuntime, events, (...args) =>
        createInternalClient({ origin: ticketing.origin, credential: ct })(
          ...args,
        ),
      ),
      publication,
      destination,
    }),
  );
  ticketConfig = {
    jwt,
    identity: { origin: identity.origin, credential: ti },
    catalog: { origin: catalog.origin, credential: tc },
    clients: [
      {
        ...gt,
        permissions: [
          inventoryOperation.permission,
          ...customerSales.map(({ permission }) => permission),
          ...massWorkRoutes.map(({ permission }) => permission),
          ...refundRoutes.map(({ permission }) => permission),
          'ticketing:inventory:read',
          'ticketing:inventory:public',
          'ticketing:admin:sales',
          'ticketing:admin:diagnostics',
        ],
      },
      {
        ...ct,
        permissions: [
          'ticketing:command:write',
          'ticketing:command:read',
          'ticketing:sale:read',
          refundDateFence.permission,
          refundDateGate.permission,
        ],
      },
      { ...denied, permissions: [] },
      {
        ...wt,
        permissions: ticketingMassRoutes.map(({ permission }) => permission),
      },
    ],
  };
  ticketing = await ticketAt();
  gateway = await gatewayAt(ticketing);
  admin = (
    await gateway.api.post('/api/v1/auth/login').send(bootstrap).expect(200)
  ).body.token;
  owner = await register('owner', true);
  other = await register('other', true);
  client = await register('client', false);
}, 140_000);

afterAll(async () => {
  try {
    await Promise.all(
      [...handles].map(
        (server) => new Promise((resolve) => server.close(resolve)),
      ),
    );
    await Promise.all(databases.map((database) => database.close()));
    const requests = records.filter(({ route }) =>
      ['ticketing.inventory.put', 'catalog.inventory.authority'].includes(
        route,
      ),
    );
    expect(
      requests
        .filter(({ service }) => service === 'ticketing')
        .map(({ status }) => status),
    ).toEqual(expect.arrayContaining([200, 400, 401, 403, 404, 409, 503]));
    for (const record of requests) {
      expect(beforeSend.get(record.requestId)).toEqual([record]);
      expect(record.durationMs).toBeGreaterThanOrEqual(0);
      expect(record.correlationId).toMatch(/^[0-9a-f-]{36}$/i);
      const line = JSON.stringify(record);
      for (const value of [
        gt.token,
        tc.token,
        ti.token,
        gc.token,
        ci.token,
        password,
        owner.jwt,
      ])
        expect(line).not.toContain(value);
    }
  } finally {
    stack?.close();
  }
});

it('acredita configuración mixta, rangos monetarios, autorización, contratos y trazabilidad reales', async () => {
  const id = await createEvent();
  const sample = input(
    '0',
    numbered('A', '92233720368547758.07'),
    zone('B', 20, '0.01'),
  );
  const published = openApi('gateway');
  const gateContract = {
    path: inventoryOperation.path.replace(':id', '{id}'),
    method: 'put',
    security: [{ UserJwt: [] }],
  };
  const compare = (reply, status, code) =>
    expectOpenApiResponse(
      published,
      {
        ...gateContract,
        status,
        code,
        schema: code ? httpErrorSchema : inventoryOutput,
      },
      reply,
    );
  compare(await send(id, sample, other.jwt).expect(404), 404, 'NOT_FOUND');
  compare(await send(id, sample, client.jwt).expect(403), 403, 'FORBIDDEN');
  compare(
    await send(id, sample, owner.old).expect(401),
    401,
    'AUTH_VERSION_STALE',
  );
  await send(id, { ...sample, gate: 'OPEN' }).expect(400);
  await send(id, input('0', zone('B', 20, '92233720368547758.08'))).expect(400);
  await send(id, sample, 'invalid.jwt.test').expect(401);
  await send(id, input('0', zone('B', 20, '0.00'))).expect(400);
  await send(id, input('0', zone('B', 20, '-1.00'))).expect(400);
  await send(id, input('0', zone('B', 20, '1.001'))).expect(400);
  await send(id, input('0', zone('B', 20, 1.5))).expect(400);
  expect((await snapshot(id)).gate).toEqual([]);
  const stored = await send(id, sample).expect(200);
  compare(stored, 200);
  const flow = records.filter(
    (item) => item.correlationId === stored.headers['x-correlation-id'],
  );
  expect(flow.map((item) => item.service).sort()).toEqual([
    'api-gateway',
    'catalog',
    'identity',
    'identity',
    'ticketing',
  ]);
  expect(new Set(flow.map(({ requestId }) => requestId)).size).toBe(5);
  for (const line of flow) {
    expect(beforeSend.get(line.requestId)).toEqual([line]);
    for (const value of [
      gi.token,
      gt.token,
      tc.token,
      ci.token,
      ti.token,
      owner.jwt,
      password,
      'Producción privada',
    ])
      expect(JSON.stringify(line)).not.toContain(value);
  }
  const rows = await snapshot(id);
  expect(rows.gate[0]).toMatchObject({
    gate: 'CLOSED',
    owner_id: owner.id,
    generation: '0',
    config_revision: '1',
  });
  expect(rows.zones.map(({ price_minor }) => price_minor).sort()).toEqual([
    '1',
    '9223372036854775807',
  ]);
  expect(stored.body.zones.map(({ price }) => price)).toEqual([
    '92233720368547758.07',
    '0.01',
  ]);
  expect(stored.body.zones[0].seats).toHaveLength(2);
  const stale = await send(id, sample).expect(409);
  compare(stale, 409, 'CONFLICT');
  expect(await snapshot(id)).toEqual(rows);
  await auth(ticketing.api.put(path(id)), owner.jwt)
    .send(sample)
    .expect(401);
  await internal(auth(ticketing.api.put(path(id)), owner.jwt), gt)
    .send(input('1', zone('B', 20, '0.00')))
    .expect(400);
  const direct = await internal(
    auth(ticketing.api.put(path(id)), owner.jwt),
    denied,
  )
    .send(sample)
    .expect(403);
  expectOpenApiResponse(
    openApi('ticketing'),
    {
      ...gateContract,
      security: [{ UserJwt: [], ServiceId: [], ServiceToken: [] }],
      status: 403,
      code: 'SERVICE_FORBIDDEN',
      schema: internalHttpErrorSchema,
    },
    direct,
  );
  const updated = await send(
    id,
    input('1', { zone_code: 'B', price: '90071992547409.93' }),
    admin,
  ).expect(200);
  expect(updated.body.zones[0]).toMatchObject({
    price: '90071992547409.93',
    price_revision: '2',
  });
  expect((await snapshot(id)).gate[0].owner_id).toBe(owner.id);
  const mutation = clone(published.document);
  delete mutation.paths[gateContract.path].put.responses[200];
  expect(() =>
    expectOpenApiResponse(
      { ...published, document: mutation },
      { ...gateContract, status: 200, schema: inventoryOutput },
      stored,
    ),
  ).toThrow();
  mutation.paths[gateContract.path].put.responses[200] = clone(
    published.document.paths[gateContract.path].put.responses[200],
  );
  mutation.components.schemas.InventoryOutput.properties.revision = {
    type: 'integer',
  };
  expect(() =>
    expectOpenApiResponse(
      { ...published, document: mutation },
      { ...gateContract, status: 200, schema: inventoryOutput },
      stored,
    ),
  ).toThrow();
}, 20_000);

it('falla de forma segura con cuenta deshabilitada, ACL y dependencias caídas', async () => {
  const id = await createEvent();
  const data = input('0', zone('A', 2));
  await identityDb.query(
    'UPDATE app.users SET enabled=false,auth_version=auth_version+1 WHERE id=$1',
    { bind: [other.id] },
  );
  try {
    await send(id, data, other.jwt).expect(401);
  } finally {
    await identityDb.query(
      'UPDATE app.users SET enabled=true,auth_version=auth_version-1 WHERE id=$1',
      { bind: [other.id] },
    );
  }
  const wrong = await gatewayAt(ticketing, credential('api-gateway'));
  await send(id, data, owner.jwt, wrong).expect(503);
  const unavailable = await listen((req, res) =>
    req.socket.destroy(res.errored ?? undefined),
  );
  for (const name of ['identity', 'catalog']) {
    const alternate = await ticketAt({
      ...ticketConfig,
      [name]: { ...ticketConfig[name], origin: unavailable.origin },
    });
    await send(id, data, owner.jwt, await gatewayAt(alternate)).expect(503);
  }
  expect((await snapshot(id)).gate).toEqual([]);
});

it('dos altas y dos ediciones con revisión compartida tienen un único efecto', async () => {
  const id = await createEvent();
  for (const revision of ['0', '1']) {
    const results = await Promise.all([
      send(id, input(revision, zone('A', 2, '0.01'))),
      send(id, input(revision, zone('A', 3, '0.02'))),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect((await snapshot(id)).zones).toHaveLength(1);
  }
  expect((await snapshot(id)).gate).toMatchObject([
    { config_revision: '2', gate: 'CLOSED' },
  ]);
});

it('conserva un efecto durable y devuelve 504 al perder la respuesta, sin repetir PUT', async () => {
  const id = await createEvent();
  const dropping = await gatewayAt(await ticketAt(ticketConfig, true));
  const reply = await send(
    id,
    input('0', zone('A', 2)),
    owner.jwt,
    dropping,
  ).expect(504);
  expect(reply.body.code).toBe('RESULT_UNKNOWN');
  const found = await snapshot(id);
  expect(found.gate).toMatchObject([{ config_revision: '1' }]);
  expect(found.zones).toHaveLength(1);
  expect(
    records.filter(
      ({ correlationId, service }) =>
        correlationId === reply.headers['x-correlation-id'] &&
        service === 'ticketing',
    ),
  ).toHaveLength(1);
});

async function addCompromises(id, image) {
  const numberedZone = image.zones.find((item) => item.mode === 'NUMBERED');
  const general = image.zones.find((item) => item.mode === 'GENERAL');
  await fixture.transaction(async (transaction) => {
    const run = (statement, bind) => read(statement, bind, transaction);
    const held = randomUUID(),
      sold = randomUUID(),
      heldLine = randomUUID(),
      soldLine = randomUUID();
    const customer = client.id;
    const reservation =
      "INSERT INTO app.reservation(id,event_id,customer_id,state,created_at,expires_at,transitioned_at) VALUES($1,$2,$3,$4,now(),now()+interval '10 minutes',$5)";
    await run(reservation, [held, id, customer, 'HELD', null]);
    await run(reservation, [sold, id, customer, 'CONFIRMED', new Date()]);
    const line =
      'INSERT INTO app.reservation_line(id,reservation_id,event_id,zone_id,mode,quantity,seat_id,price_revision,unit_minor) VALUES($1,$2,$3,$4,$5,$6,$7,1,100)';
    await run(line, [
      heldLine,
      held,
      id,
      numberedZone.id,
      'NUMBERED',
      1,
      image.seats[0].id,
    ]);
    await run(line, [
      soldLine,
      sold,
      id,
      numberedZone.id,
      'NUMBERED',
      1,
      image.seats[1].id,
    ]);
    const soldGeneral = randomUUID();
    await run(line, [randomUUID(), held, id, general.id, 'GENERAL', 2, null]);
    await run(line, [soldGeneral, sold, id, general.id, 'GENERAL', 1, null]);
    await run('UPDATE app.zone SET reserved_count=2,sold_count=1 WHERE id=$1', [
      general.id,
    ]);
    const attempt = randomUUID(),
      purchase = randomUUID(),
      soldItem = randomUUID();
    await run(
      "INSERT INTO app.payment_attempt VALUES($1,$2,$3,repeat('0',64),1,'APPROVAL_PATH','APPROVED',now())",
      [attempt, sold, randomUUID()],
    );
    await run(
      'INSERT INTO app.purchase(id,reservation_id,approved_attempt_id,event_id,customer_id,total_minor,confirmed_at) VALUES($1,$2,$3,$4,$5,200,now())',
      [purchase, sold, attempt, id, customer],
    );
    const item =
      "INSERT INTO app.purchase_line(id,purchase_id,reservation_id,reservation_line_id,quantity,unit_minor,line_minor,description) VALUES($1,$2,$3,$4,1,100,100,'fixture')";
    await run(item, [soldItem, purchase, sold, soldLine]);
    await run(item, [randomUUID(), purchase, sold, soldGeneral]);
    await run("INSERT INTO app.seat_occupancy VALUES($1,$2,'HELD',null)", [
      image.seats[0].id,
      heldLine,
    ]);
    await run("INSERT INTO app.seat_occupancy VALUES($1,$2,'SOLD',$3)", [
      image.seats[1].id,
      soldLine,
      soldItem,
    ]);
  });
}

it('protege HELD, SOLD, capacidad e instantáneas y revierte tras una modificación parcial', async () => {
  const id = await createEvent();
  await send(id, input('0', numbered('A'), zone('B', 10))).expect(200);
  await addCompromises(id, await snapshot(id));
  const before = await snapshot(id);
  const byCode = before.seats.map(({ seat_code, enabled }) => ({
    seat_code,
    enabled,
  }));
  for (const invalid of [
    zone('B', 2),
    { ...numbered('A'), seats: byCode.slice(1) },
    { ...numbered('A'), seats: byCode.slice(0, 1) },
    {
      ...numbered('A'),
      seats: byCode.map((seat) => ({ ...seat, enabled: false })),
    },
    {
      ...numbered('A'),
      seats: byCode.map((seat) => ({
        ...seat,
        seat_code: seat.seat_code + 'x',
      })),
    },
    zone('A', 5),
    { ...numbered('B'), seats: byCode },
    { ...numbered('A'), seats: [] },
  ]) {
    const reply = await send(id, input('1', invalid)).expect(409);
    expect(reply.body.code).toBe('CONFLICT');
    expect(await snapshot(id)).toEqual(before);
  }
  await send(id, input('1', { zone_code: 'B', price: '2.01' })).expect(200);
  const changed = await snapshot(id);
  expect(
    changed.zones.find(({ zone_code }) => zone_code === 'B'),
  ).toMatchObject({
    price_minor: '201',
    price_revision: '2',
    reserved_count: 2,
    sold_count: 1,
  });
  for (const key of ['seats', 'occupations', 'reserved', 'sold'])
    expect(changed[key]).toEqual(before[key]);
  // El primer UPDATE debe preceder al rechazo del segundo. El trigger falla
  // solo si la sesión realmente ve el precio parcial en la misma transacción.
  await read(`CREATE FUNCTION app.reject_g07_probe() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.zone_code='B' AND NEW.price_minor=301 AND EXISTS (
      SELECT 1 FROM app.zone WHERE event_id=NEW.event_id AND zone_code='A' AND price_minor=302
    ) THEN RAISE EXCEPTION 'fixture rollback' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END $$`);
  await read(
    'CREATE TRIGGER reject_g07_probe BEFORE UPDATE ON app.zone FOR EACH ROW EXECUTE FUNCTION app.reject_g07_probe()',
  );
  try {
    await send(
      id,
      input(
        '2',
        { zone_code: 'A', price: '3.02' },
        { zone_code: 'B', price: '3.01' },
      ),
    ).expect(409);
    expect(await snapshot(id)).toEqual(changed);
  } finally {
    await read('DROP TRIGGER reject_g07_probe ON app.zone');
    await read('DROP FUNCTION app.reject_g07_probe()');
  }
});

async function waitForLock(prefix, event = null) {
  const until = Date.now() + 240;
  while (Date.now() < until) {
    const [rows] = await db.query(
      "SELECT wait_event_type FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND usename=current_user AND wait_event_type='Lock' AND query LIKE $1 AND ($2::text IS NULL OR wait_event=$2)",
      { bind: [prefix + '%', event] },
    );
    if (rows.length > 0) return;
    await delay(7);
  }
  throw new Error('No se observó la espera de la guarda ' + prefix);
}

it('espera en la puerta antes de bloquear zonas y reclasifica con la revisión activa', async () => {
  const id = await createEvent();
  await send(id, input('0', numbered('A'), zone('B', 10))).expect(200);
  const before = await snapshot(id);
  const gate = await fixture.transaction();
  let pending;
  try {
    await read(
      'SELECT * FROM app.event_sale WHERE event_id=$1 FOR UPDATE',
      [id],
      gate,
    );
    pending = send(id, input('1', zone('B', 11))).then((reply) => reply);
    await waitForLock('SELECT * FROM app.event_sale');
    await fixture.transaction((check) =>
      read(
        'SELECT * FROM app.zone WHERE event_id=$1 ORDER BY id FOR UPDATE NOWAIT',
        [id],
        check,
      ),
    );
    await read(
      "UPDATE app.event_sale SET gate='OPEN',generation=1,prepared_revision=1,authorized_revision=1,open_evidence='{}' WHERE event_id=$1",
      [id],
      gate,
    );
    await gate.commit();
  } finally {
    if (!gate.finished) await gate.rollback();
  }
  const reply = await pending;
  expect(reply.status).toBe(409);
  expect(reply.body.code).toBe('CRITICAL_CHANGE_REQUIRES_OPERATION');
  expectOpenApiResponse(
    openApi('gateway'),
    {
      path: inventoryOperation.path.replace(':id', '{id}'),
      method: 'put',
      security: [{ UserJwt: [] }],
      status: 409,
      code: reply.body.code,
      schema: httpErrorSchema,
    },
    reply,
  );
  const active = await snapshot(id);
  expect(active.gate).toMatchObject([{ gate: 'OPEN', config_revision: '1' }]);
  expect(active.zones).toEqual(before.zones);
  for (const critical of [
    zone('A', 2),
    { ...numbered('A'), seats: [] },
    zone('C', 2),
  ]) {
    const rejected = await send(id, input('1', critical)).expect(409);
    expect(rejected.body.code).toBe('CRITICAL_CHANGE_REQUIRES_OPERATION');
    expect(await snapshot(id)).toEqual(active);
  }
  await read("UPDATE app.event_sale SET gate='CLOSED' WHERE event_id=$1", [id]);
  const closed = await send(id, input('1', zone('B', 11))).expect(409);
  expect(closed.body.code).toBe('CRITICAL_CHANGE_REQUIRES_OPERATION');
  await send(id, input('1', { zone_code: 'B', price: '3.00' })).expect(200);
});

it('adquiere zonas y asientos de menor a mayor UUID aunque el PUT invierta el orden', async () => {
  const id = await createEvent();
  await send(id, input('0', numbered('A'), numbered('B'))).expect(200);
  const { zones, seats } = await snapshot(id);
  const reverse = zones.toReversed().map(({ zone_code }) => {
    const group = seats.filter(
      ({ zone_id }) =>
        zone_id === zones.find((zone) => zone.zone_code === zone_code).id,
    );
    return {
      ...numbered(zone_code, '2.00'),
      seats: group
        .toReversed()
        .map(({ seat_code }) => ({ seat_code, enabled: true })),
    };
  });
  for (const [table, rows] of [
    ['zone', zones],
    ['seat', seats],
  ]) {
    const blocker = await fixture.transaction();
    let pending;
    try {
      await read(
        'SELECT id FROM app.' + table + ' WHERE id=$1 FOR UPDATE',
        [rows[0].id],
        blocker,
      );
      const revision = (await snapshot(id)).gate[0].config_revision;
      pending = send(id, input(revision, ...reverse)).then((reply) => reply);
      await waitForLock('SELECT * FROM app.' + table + ' WHERE');
      await fixture.transaction((check) =>
        read(
          'SELECT id FROM app.' + table + ' WHERE id=$1 FOR UPDATE NOWAIT',
          [rows[1].id],
          check,
        ),
      );
      await blocker.commit();
    } finally {
      if (!blocker.finished) await blocker.rollback();
    }
    expect((await pending).status).toBe(200);
  }
});

it('reintenta transacciones abortadas por PostgreSQL hasta dos veces y respeta el presupuesto', async () => {
  const id = await createEvent();
  await send(id, input('0', zone('A', 5), zone('B', 5))).expect(200);
  await read('CREATE SEQUENCE app.g07_retry_count');
  await read(
    'GRANT USAGE ON SEQUENCE app.g07_retry_count TO ticketing_runtime',
  );
  await read(`CREATE FUNCTION app.g07_abort_once() RETURNS trigger LANGUAGE plpgsql AS $$
  DECLARE n bigint;
  BEGIN
    IF NEW.zone_code='B' AND NEW.price_minor IN (201,401) THEN
      n := nextval('app.g07_retry_count');
      IF n=1 THEN RAISE EXCEPTION 'fixture deadlock' USING ERRCODE='40P01'; END IF;
      IF n=2 OR NEW.price_minor=401 THEN RAISE EXCEPTION 'fixture serialization' USING ERRCODE='40001'; END IF;
    END IF;
    RETURN NEW;
  END $$`);
  await read(
    'CREATE TRIGGER g07_abort_once BEFORE UPDATE ON app.zone FOR EACH ROW EXECUTE FUNCTION app.g07_abort_once()',
  );
  try {
    await send(
      id,
      input(
        '1',
        { zone_code: 'A', price: '2.02' },
        { zone_code: 'B', price: '2.01' },
      ),
    ).expect(200);
    expect(await read('SELECT last_value FROM app.g07_retry_count')).toEqual([
      { last_value: '3' },
    ]);
    const committed = await snapshot(id);
    expect(committed.gate).toMatchObject([{ config_revision: '2' }]);
    expect(
      committed.zones.every(({ price_revision }) => price_revision === '2'),
    ).toBe(true);
    const response = await send(
      id,
      input(
        '2',
        { zone_code: 'A', price: '4.02' },
        { zone_code: 'B', price: '4.01' },
      ),
    ).expect(503);
    expect(response.body.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(await read('SELECT last_value FROM app.g07_retry_count')).toEqual([
      { last_value: '6' },
    ]);
    expect(await snapshot(id)).toEqual(committed);
  } finally {
    await read('DROP TRIGGER g07_abort_once ON app.zone');
    await read('DROP FUNCTION app.g07_abort_once()');
    await read('DROP SEQUENCE app.g07_retry_count');
  }

  const before = await snapshot(id);
  const gate = await fixture.transaction();
  try {
    await read(
      'SELECT * FROM app.event_sale WHERE event_id=$1 FOR UPDATE',
      [id],
      gate,
    );
    const timeout = await send(
      id,
      input('2', { zone_code: 'A', price: '3.00' }),
    ).expect(503);
    expect(timeout.body.code).toBe('DEPENDENCY_UNAVAILABLE');
  } finally {
    await gate.rollback();
  }
  expect(await snapshot(id)).toEqual(before);
});

it('comprueba rollback confirmado por restricción diferida y overflow de revisiones', async () => {
  const id = await createEvent();
  await send(id, input('0', zone('A', 2))).expect(200);
  const before = await snapshot(id);
  await read(`CREATE FUNCTION app.g07_deferred_check() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.price_minor=700 THEN RAISE EXCEPTION 'fixture commit' USING ERRCODE='23514'; END IF;
    RETURN NULL;
  END $$`);
  await read(
    'CREATE CONSTRAINT TRIGGER g07_deferred_check AFTER UPDATE ON app.zone DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.g07_deferred_check()',
  );
  try {
    const rejected = await send(
      id,
      input('1', { zone_code: 'A', price: '7.00' }),
    ).expect(409);
    expect(rejected.body.code).toBe('CONFLICT');
    expect(await snapshot(id)).toEqual(before);
  } finally {
    await read('DROP TRIGGER g07_deferred_check ON app.zone');
    await read('DROP FUNCTION app.g07_deferred_check()');
  }
  await read(
    'UPDATE app.zone SET price_revision=9223372036854775807 WHERE event_id=$1',
    [id],
  );
  const limit = await snapshot(id);
  await send(id, input('1', { zone_code: 'A', price: '7.00' })).expect(409);
  expect(await snapshot(id)).toEqual(limit);
  await read(
    'UPDATE app.event_sale SET config_revision=9223372036854775807 WHERE event_id=$1',
    [id],
  );
  const configLimit = await snapshot(id);
  await send(
    id,
    input('9223372036854775807', { zone_code: 'A', price: '1.00' }),
  ).expect(409);
  expect(await snapshot(id)).toEqual(configLimit);
});

function lag(origin, pause, forward) {
  return listen(async (req, res) => {
    forward.push(req.headers['x-core-budget-ms']);
    await delay(pause);
    if (res.destroyed) return;
    const upstream = request(
      origin + req.url,
      { headers: req.headers },
      (reply) => {
        res.writeHead(reply.statusCode, reply.headers);
        reply.pipe(res);
      },
    );
    upstream.once('error', () => res.destroy());
    upstream.end();
  });
}

it('trunca los saltos subordinados al presupuesto recibido sin reinicios ni reintentos', async () => {
  const id = await createEvent();
  const observed = [];
  const slowIdentity = await lag(identity.origin, 155, observed);
  const slowCatalog = await lag(catalog.origin, 200, observed);
  const target = await ticketAt({
    ...ticketConfig,
    identity: { ...ticketConfig.identity, origin: slowIdentity.origin },
    catalog: { ...ticketConfig.catalog, origin: slowCatalog.origin },
  });
  const reply = await internal(auth(target.api.put(path(id)), owner.jwt), gt)
    .set('X-Core-Budget-Ms', '285')
    .send(input('0', zone('A', 2)))
    .expect(503);
  expect(reply.body.code).toBe('DEPENDENCY_UNAVAILABLE');
  expect(observed).toHaveLength(2);
  expect(Number(observed[0])).toBeLessThanOrEqual(285);
  expect(Number(observed[1])).toBeLessThan(Number(observed[0]) - 150);
  await delay(220);
  expect(observed).toHaveLength(2);
  expect((await snapshot(id)).gate).toEqual([]);
});

it('coteja respuestas privadas de Ticketing y de autoridad Catalog sobre HTTP real', async () => {
  const id = await createEvent();
  const security = [{ UserJwt: [], ServiceId: [], ServiceToken: [] }];
  const privateInventory = openApi('ticketing');
  const privateCatalog = openApi('catalog');
  const authority = '/internal/v1/events/{id}/inventory-authority';
  const op = {
    path: inventoryOperation.path.replace(':id', '{id}'),
    method: 'put',
    security,
  };
  const header = { path: authority, method: 'get', security };
  const url = authority.replace('{id}', id);
  const own = await internal(auth(catalog.api.get(url), owner.jwt), tc).expect(
    200,
  );
  expectOpenApiResponse(
    privateCatalog,
    { ...header, status: 200, schema: inventoryAuthorityOperation.output },
    own,
  );
  expect(own.body).toEqual({ id, owner_id: owner.id, state: 'DRAFT' });
  const foreign = await internal(
    auth(catalog.api.get(url), other.jwt),
    tc,
  ).expect(404);
  expectOpenApiResponse(
    privateCatalog,
    {
      ...header,
      status: 404,
      code: 'NOT_FOUND',
      schema: internalHttpErrorSchema,
    },
    foreign,
  );
  const wrong = await internal(
    auth(catalog.api.get(url), owner.jwt),
    gc,
  ).expect(403);
  expectOpenApiResponse(
    privateCatalog,
    {
      ...header,
      status: 403,
      code: 'SERVICE_FORBIDDEN',
      schema: internalHttpErrorSchema,
    },
    wrong,
  );
  const data = input('0', zone('A', 2));
  const put = () =>
    internal(auth(ticketing.api.put(path(id)), owner.jwt), gt).send(data);
  expectOpenApiResponse(
    privateInventory,
    { ...op, status: 200, schema: inventoryOutput },
    await put().expect(200),
  );
  expectOpenApiResponse(
    privateInventory,
    { ...op, status: 409, code: 'CONFLICT', schema: internalHttpErrorSchema },
    await put().expect(409),
  );
});

it('AP-168 y AP-169 distinguen revisión de escritura, precio, generación y revisión comercial', async () => {
  const id = await createEvent();
  const complete = async () => {
    const state = await snapshot(id);
    const [commercial] = await catalogMigrator.query(
      'SELECT revision, state, coordination_sequence FROM app.event WHERE id=$1',
      { bind: [id] },
    );
    const [intents] = await catalogMigrator.query(
      'SELECT operation_id FROM app.event_intent WHERE event_id=$1 ORDER BY operation_id',
      { bind: [id] },
    );
    return { ...state, commercial, intents };
  };
  const atRevision = (state, configRevision) => ({
    ...state,
    gate: [{ ...state.gate[0], config_revision: configRevision }],
  });

  await send(id, input('0', numbered('A'), zone('B', 10))).expect(200);
  await addCompromises(id, await snapshot(id));
  const initial = await complete();
  expect(initial.commercial).toEqual([
    { revision: '1', state: 'DRAFT', coordination_sequence: '0' },
  ]);
  expect(initial.intents).toEqual([]);

  const structural = await send(id, input('1', zone('B', 12))).expect(200);
  expect(structural.body.revision).toBe('2');
  const draft = atRevision(initial, '2');
  draft.zones = draft.zones.map((row) =>
    row.zone_code === 'B' ? { ...row, capacity: 12 } : row,
  );
  expect(await complete()).toEqual(draft);

  const price = await send(
    id,
    input('2', { zone_code: 'B', price: '2.01' }),
  ).expect(200);
  expect(price.body.revision).toBe('3');
  const priced = atRevision(draft, '3');
  priced.zones = priced.zones.map((row) =>
    row.zone_code === 'B'
      ? { ...row, price_minor: '201', price_revision: '2' }
      : row,
  );
  expect(await complete()).toEqual(priced);

  const same = [
    { ...numbered('A'), seats: numbered('A').seats.toReversed() },
    zone('B', 12, '2.01'),
  ];
  const equivalent = await send(id, input('3', ...same)).expect(200);
  expect(equivalent.body.revision).toBe('4');
  const confirmed = atRevision(priced, '4');
  expect(await complete()).toEqual(confirmed);
  const stale = await send(id, input('3', ...same)).expect(409);
  expect(stale.body.code).toBe('CONFLICT');
  expect(await complete()).toEqual(confirmed);

  const incompatible = await send(id, input('4', zone('B', 2, '2.01'))).expect(
    409,
  );
  expect(incompatible.body.code).toBe('CONFLICT');
  expect(await complete()).toEqual(confirmed);

  await read(
    'UPDATE app.event_sale SET generation=9,prepared_revision=1,authorized_revision=1 WHERE event_id=$1',
    [id],
  );
  const prepared = await complete();
  const critical = await send(id, input('4', zone('B', 13, '2.01'))).expect(
    409,
  );
  expect(critical.body.code).toBe('CRITICAL_CHANGE_REQUIRES_OPERATION');
  expect(await complete()).toEqual(prepared);
}, 20_000);

it('REV-064 devuelve asientos persistidos para cambios monetarios y PUT equivalentes', async () => {
  const id = await createEvent();
  const selection = numbered('A');
  selection.seats.push({ seat_code: '03', enabled: false });
  const initialized = await send(
    id,
    input('0', selection, zone('B', 10)),
  ).expect(200);
  const before = await snapshot(id);
  const persisted = before.seats.toSorted((a, b) =>
    a.seat_code.localeCompare(b.seat_code),
  );
  await addCompromises(id, { ...before, seats: persisted });
  const committed = await snapshot(id);
  const expectedSeats = persisted.map(({ id, seat_code, enabled }) => ({
    id,
    seat_code,
    enabled,
  }));
  expect(
    initialized.body.zones.find(({ zone_code }) => zone_code === 'B'),
  ).toMatchObject({
    mode: 'GENERAL',
    capacity: 10,
    seats: [],
  });
  expect(expectedSeats).toHaveLength(3);
  const publicOp = {
    path: inventoryOperation.path.replace(':id', '{id}'),
    method: 'put',
    status: 200,
    schema: inventoryOutput,
  };
  const priceOnly = { zone_code: 'A', price: '2.01' };
  const price = await send(id, input('1', priceOnly)).expect(200);
  const afterPrice = await snapshot(id);
  expect(afterPrice).toEqual({
    ...committed,
    gate: [{ ...committed.gate[0], config_revision: '2' }],
    zones: committed.zones.map((item) =>
      item.zone_code === 'A'
        ? { ...item, price_minor: '201', price_revision: '2' }
        : item,
    ),
  });
  expect(price.body).toMatchObject({
    revision: '2',
    zones: [
      {
        zone_code: 'A',
        mode: 'NUMBERED',
        capacity: null,
        price: '2.01',
        price_revision: '2',
        seats: expectedSeats,
      },
    ],
  });
  expect(price.body.zones).toHaveLength(1);
  expectOpenApiResponse(
    openApi('gateway'),
    { ...publicOp, security: [{ UserJwt: [] }] },
    price,
  );

  const same = await internal(auth(ticketing.api.put(path(id)), owner.jwt), gt)
    .send(input('2', priceOnly))
    .expect(200);
  expect(same.body).toEqual({ ...price.body, revision: '3' });
  expect(await snapshot(id)).toEqual({
    ...afterPrice,
    gate: [{ ...afterPrice.gate[0], config_revision: '3' }],
  });
  expectOpenApiResponse(
    openApi('ticketing'),
    {
      ...publicOp,
      security: [{ UserJwt: [], ServiceId: [], ServiceToken: [] }],
    },
    same,
  );

  const rejected = await send(id, input('2', priceOnly)).expect(409);
  expect(rejected.body.code).toBe('CONFLICT');
  expect(await snapshot(id)).toEqual({
    ...afterPrice,
    gate: [{ ...afterPrice.gate[0], config_revision: '3' }],
  });
}, 20_000);

it('conserva inventario y revisiones si la representación durable excede 16 KiB', async () => {
  const id = await createEvent();
  const largeZone = (zoneCode) => ({
    ...numbered(zoneCode),
    seats: Array.from(Array(62).keys(), (index) => ({
      seat_code: ('Asiento-' + index).padEnd(50, 'é'),
      enabled: true,
    })),
  });
  const first = await send(
    id,
    input('0', largeZone('A'), zone('C', 10)),
  ).expect(200);
  const second = await send(id, input('1', largeZone('B'))).expect(200);
  const firstZone = first.body.zones.find(({ zone_code }) => zone_code === 'A');
  const initial = await snapshot(id);
  await addCompromises(id, {
    ...initial,
    zones: initial.zones.filter(({ zone_code }) => zone_code !== 'B'),
    seats: initial.seats.filter(({ zone_id }) => zone_id === firstZone.id),
  });
  const draft = await snapshot(id);
  expect(draft.seats).toHaveLength(124);
  expect(draft.occupations.map(({ state }) => state).sort()).toEqual([
    'HELD',
    'SOLD',
  ]);
  expect(draft.reserved).toHaveLength(4);
  expect(draft.sold).toHaveLength(2);
  const requested = {
    event_id: id,
    revision: '3',
    zones: [firstZone, ...second.body.zones].map((item) => ({
      ...item,
      price: '2.00',
      price_revision: '2',
    })),
  };
  const json = JSON.stringify(requested);
  expect(json.length).toBeLessThan(16 * 1024);
  expect(Buffer.byteLength(json, 'utf8')).toBeGreaterThan(16 * 1024);

  const reply = await send(
    id,
    input(
      '2',
      { zone_code: 'A', price: '2.00' },
      { zone_code: 'B', price: '2.00' },
    ),
  ).expect(400);
  expect(reply.body.code).toBe('INVALID_INPUT');
  expect(await snapshot(id)).toEqual(draft);

  const smaller = await send(
    id,
    input('2', { zone_code: 'A', price: '2.00' }),
  ).expect(200);
  expect(smaller.body.revision).toBe('3');
  expect(smaller.body.zones).toEqual([requested.zones[0]]);
  expect(smaller.text).toBe(JSON.stringify(smaller.body));
  expect(Buffer.byteLength(smaller.text, 'utf8')).toBe(
    Number(smaller.headers['content-length']),
  );
  expect(Buffer.byteLength(smaller.text, 'utf8')).toBeLessThan(16 * 1024);
  expect(await snapshot(id)).toEqual({
    ...draft,
    gate: [{ ...draft.gate[0], config_revision: '3' }],
    zones: draft.zones.map((item) =>
      item.zone_code === 'A'
        ? { ...item, price_minor: '200', price_revision: '2' }
        : item,
    ),
  });
}, 20_000);

const publicationPath = (id, operationId) =>
  routePath(publicationPut, { id, operationId });
const publish = (
  id,
  operationId,
  jwt = owner.jwt,
  revision = '1',
  via = gateway,
) =>
  auth(via.api.put(publicationPath(id, operationId)), jwt).send({
    operation: 'PUBLISH',
    expected_revision: revision,
    payload: {},
  });
const getPublication = (id, operationId, jwt = owner.jwt, via = gateway) =>
  auth(via.api.get(publicationPath(id, operationId)), jwt);
const catalogSql = async (sql, bind) =>
  (await catalogMigrator.query(sql, { bind }))[0];
async function commercialSnapshot(id) {
  const [event] = await catalogSql(
    'SELECT state,revision,coordination_sequence FROM app.event WHERE id=$1',
    [id],
  );
  const [intent] = await catalogSql(
    'SELECT * FROM app.event_intent WHERE event_id=$1 ORDER BY generation DESC LIMIT 1',
    [id],
  );
  const facts = await catalogSql(
    'SELECT event_id, revision, state, payload FROM app.outbox WHERE aggregate_id=$1 ORDER BY revision',
    [id],
  );
  const commands = await read(
    'SELECT command_id,phase,generation,result FROM app.sale_command WHERE event_id=$1 ORDER BY phase',
    [id],
  );
  return { event, intent, facts, commands, inventory: await snapshot(id) };
}
async function configured(zones) {
  const id = await createEvent();
  if (zones.length) await send(id, input('0', ...zones)).expect(200);
  return id;
}
async function drain(worker = publication, steps = 3) {
  for (let i = 0; i < steps; i++) await worker.runOnce();
}

it('G09 filtra el catálogo, acredita la visibilidad y distingue los estados de disponibilidad', async () => {
  const draft = await configured([numbered('A')]);
  const cancelled = await createEvent();
  const finished = await createEvent();
  const id = await configured([zone('A', 2)]);
  await catalogSql("UPDATE app.event SET state='CANCELLED' WHERE id=$1", [
    cancelled,
  ]);
  await catalogSql("UPDATE app.event SET state='FINISHED' WHERE id=$1", [
    finished,
  ]);
  const detail = (event) => '/api/v1/events/' + event;
  const offer = (event, via = gateway) =>
    via.api.get(detail(event) + '/availability');
  for (const event of [draft, cancelled, finished]) {
    await gateway.api.get(detail(event)).expect(404);
    await offer(event).expect(404);
    await auth(
      gateway.api.get('/api/v1/owner/events/' + event),
      owner.jwt,
    ).expect(200);
  }
  await auth(gateway.api.get(path(draft)), other.jwt).expect(404);
  await auth(gateway.api.get(path(draft)), admin).expect(200);
  await ticketing.api
    .get(
      '/internal/v1/events/' +
        id +
        '/public-inventory?revision=2&pending=false',
    )
    .expect(401);
  await catalog.api.get(detail(id)).expect(401);
  const op = randomUUID();
  await publish(id, op).expect(202);
  await drain(publication, 2);
  expect((await offer(id).expect(200)).body).toEqual({ status: 'PENDING' });
  const listing = await gateway.api.get('/api/v1/events').expect(200);
  expectOpenApiResponse(
    openApi('gateway'),
    {
      path: '/api/v1/events',
      method: 'get',
      security: [],
      status: 200,
      schema: publicList.output,
    },
    listing,
  );
  const listed = listing.body;
  expect(listed.items.map((item) => item.id)).toContain(id);
  for (const hidden of [draft, cancelled, finished])
    expect(listed.items.map((item) => item.id)).not.toContain(hidden);
  expect(
    (await gateway.api.get(detail(id)).expect(200)).body,
  ).not.toHaveProperty('owner_id');
  await drain(publication, 1);
  const opened = await offer(id).expect(200);
  expectOpenApiResponse(
    openApi('gateway'),
    {
      path: '/api/v1/events/{id}/availability',
      method: 'get',
      security: [],
      status: 200,
      schema: availability.output,
    },
    opened,
  );
  expect(opened.body).toMatchObject({
    status: 'OPEN',
    zones: [{ available: 2, price: '1.00' }],
  });
  const unavailable = await listen((req, res) => {
    if (!res.destroyed) req.socket.destroy();
  });
  expect(
    (await offer(id, await gatewayAt(unavailable)).expect(200)).body,
  ).toEqual({ status: 'UNKNOWN' });
  await offer(id, await gatewayAt(ticketing, gt, unavailable.origin)).expect(
    503,
  );
  await read("UPDATE app.event_sale SET gate='CLOSED' WHERE event_id=$1", [id]);
  expect((await offer(id).expect(200)).body).toEqual({ status: 'CLOSED' });
  await gateway.api.get(detail(id)).expect(200);
  const search = await gateway.api
    .get('/api/v1/events/search')
    .query({ category: 'musica' })
    .expect(200);
  expect(search.body.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id, state: 'PUBLISHED' }),
    ]),
  );
  const visible = search.body.items.find((item) => item.id === id);
  expect(visible).not.toHaveProperty('available');
  for (const hidden of [draft, cancelled, finished])
    expect(search.body.items.map((item) => item.id)).not.toContain(hidden);
}, 30_000);

async function sellable(zones = [zone('A', 5)]) {
  const id = await configured(zones);
  await publish(id, randomUUID()).expect(202);
  await drain();
  return id;
}
const quoteLine = (zone, quantity = 1, seat) => ({
  zone_id: zone.id,
  mode: zone.mode,
  quantity,
  price: zone.price_minor === '100' ? '1.00' : '2.00',
  price_revision: zone.price_revision,
  ...(seat ? { seat_id: seat.id } : {}),
});
const reserveAt = (id, lines, jwt = client.jwt, via = gateway) =>
  auth(via.api.post('/api/v1/events/' + id + '/reservations'), jwt).send({
    lines,
  });
const reservationPath = (id) => '/api/v1/reservations/' + id;
const confirmAt = (id, key, input, jwt = client.jwt, via = gateway) =>
  auth(via.api.post(reservationPath(id) + '/confirmation'), jwt)
    .set('Idempotency-Key', key)
    .send(input);
const pay = (simulationCase = 'APPROVAL_PATH') => ({
  attemptRef: randomUUID(),
  contractVersion: 1,
  simulationCase,
});

let waitingRuntime;
async function roomFor(receiver = ticketing, withSse = false) {
  if (!waitingRuntime) {
    const migrate = open(openWaitingDatabase, stack.waitingMigrator);
    expect(await migrateWaitingRoom(migrate)).toEqual([
      { name: '001-queue.sql', applied: true },
      { name: '002-coordination-schedule.sql', applied: true },
      { name: '003-sse.sql', applied: true },
    ]);
    expect(await migrateWaitingRoom(migrate)).toEqual([
      { name: '001-queue.sql', applied: false },
      { name: '002-coordination-schedule.sql', applied: false },
      { name: '003-sse.sql', applied: false },
    ]);
    waitingRuntime = open(openWaitingDatabase, stack.waitingRuntime);
  }
  const config = {
    allowActivation: true,
    jwt,
    identity: { origin: identity.origin, credential: wi },
    ticketing: { origin: receiver.origin, credential: wt },
    clients: [
      {
        ...gw,
        permissions: [...waitingRoomPublic, queueStream].map(
          ({ permission }) => permission,
        ),
      },
      { ...tw, permissions: [waitingPositions.permission] },
    ],
  };
  const store = queueStore(waitingRuntime);
  const channels = withSse
    ? sseChannels(
        sseStore(waitingRuntime),
        createFreshAuthorization(createInternalClient(config.identity)),
      )
    : undefined;
  const listener = await listen(
    waitingRoomApp({ config, store, channels, destination }),
  );
  return {
    store,
    listener,
    config,
    channels,
    proxy: await gatewayAt(
      receiver,
      gt,
      catalog.origin,
      undefined,
      listener.origin,
    ),
    worker: waitingReconciler(store, createInternalClient(config.ticketing)),
  };
}
const pathFor = (op, id, extra = {}) => routePath(op, { id, ...extra });
const startMode = (room, id, body, token = admin) =>
  auth(room.proxy.api.put(pathFor(modeWrite, id)), token).send(body);
const stateOf = async (room, id) =>
  (await auth(room.proxy.api.get(pathFor(modeRead, id)), admin).expect(200))
    .body;
const queueJoinAt = (room, id, user) =>
  auth(room.proxy.api.post(pathFor(queueJoin, id)), user.jwt);
const queueReadAt = (room, id, user) =>
  auth(room.proxy.api.get(pathFor(queueRead, id)), user.jwt);
const queueLeaveAt = (room, id, user) =>
  auth(room.proxy.api.delete(pathFor(queueLeave, id)), user.jwt);

it('III SSE recupera posición, oferta, reconexión y terminal propios con dos instancias y vigencia autoritativa', async () => {
  const room = await roomFor(ticketing, true);
  const second = await roomFor(ticketing, true);
  const stops = [room.channels.start(), second.channels.start()];
  const event = await sellable([zone('A', 2)]);
  const b = await register('sse-b', false);
  const outsider = await register('sse-outsider', false);
  await startMode(room, event, {
    operation_id: randomUUID(),
    expected_generation: '0',
    enabled: true,
  }).expect(202);
  await settleRoom(
    room,
    async () => (await stateOf(room, event)).mode === 'MASS',
  );
  await queueJoinAt(room, event, client).expect(201);
  await queueJoinAt(room, event, b).expect(201);
  const route = pathFor(queueStream, event);
  const controllers = [],
    openMs = [];
  async function stream(target, user, status = 200, lastId) {
    const controller = new globalThis.AbortController();
    controllers.push(controller);
    const started = globalThis.performance.now();
    const response = await globalThis.fetch(target.proxy.origin + route, {
      headers: {
        Accept: 'text/event-stream',
        Authorization: 'Bearer ' + user.jwt,
        ...(lastId ? { 'Last-Event-ID': lastId } : {}),
      },
      signal: controller.signal,
    });
    expect(response.status).toBe(status);
    if (status === 200) openMs.push(globalThis.performance.now() - started);
    if (status !== 200) return response.json();
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const reader = response.body.getReader(),
      decoder = new globalThis.TextDecoder();
    let buffer = '';
    return {
      controller,
      async next(includeHeartbeat = false) {
        for (;;) {
          const end = buffer.indexOf('\n\n');
          if (end >= 0) {
            const frame = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            if (frame.startsWith(':')) {
              if (includeHeartbeat) return 'HEARTBEAT';
              continue;
            }
            return queueSnapshot.parse(
              JSON.parse(
                frame
                  .split('\n')
                  .find((line) => line.startsWith('data: '))
                  .slice(6),
              ),
            );
          }
          const data = await reader.read();
          if (data.done) return null;
          buffer += decoder.decode(data.value, { stream: true });
        }
      },
    };
  }
  try {
    const received = await stream(room, b);
    expect(await received.next()).toMatchObject({
      state: 'WAITING',
      position: 2,
      eventId: event,
    });
    const duplicate = await stream(second, b);
    expect(await duplicate.next()).toMatchObject({
      state: 'WAITING',
      position: 2,
    });
    expect((await stream(room, b, 429)).code).toBe('SSE_LIMIT');
    expect((await stream(room, outsider, 404)).code).toBe('NOT_FOUND');
    expect((await stream(room, { jwt: 'invalid' }, 401)).code).toBe(
      'UNAUTHENTICATED',
    );
    const urlSecret = 'synthetic-url-secret-' + randomUUID();
    await room.proxy.api
      .get(route)
      .query({ token: urlSecret })
      .set('Accept', 'text/event-stream')
      .expect(401);
    await auth(
      room.proxy.api
        .get(route)
        .query({ token: urlSecret })
        .set('Accept', 'text/event-stream'),
      client.jwt,
    ).expect(400);

    const tokenAt = async (expiry) =>
      new SignJWT({ ...decodeJwt(client.jwt), iat: expiry - 900, exp: expiry })
        .setProtectedHeader({ alg: 'RS256', kid: 'one', typ: 'JWT' })
        .sign(signingKey);
    const expired = await tokenAt(Math.floor(Date.now() / 1000) - 1);
    expect((await stream(room, { jwt: expired }, 401)).code).toBe(
      'UNAUTHENTICATED',
    );
    const expiry = Math.floor(Date.now() / 1000) + 3;
    const short = await stream(room, { jwt: await tokenAt(expiry) });
    expect((await short.next()).state).toBe('WAITING');
    const closed = await short.next().catch(() => null);
    expect(closed).toBeNull();
    expect(Date.now()).toBeGreaterThanOrEqual(expiry * 1000 - 100);
    expect(Date.now()).toBeLessThanOrEqual(expiry * 1000 + 1000);

    await waitingRuntime.query(
      "UPDATE app.entry SET state='OFFERING',turn_id=gen_random_uuid(),offered_at=clock_timestamp() WHERE event_id=$1 AND customer_id=$2",
      { bind: [event, client.id] },
    );
    await waitingRuntime.query(
      'UPDATE app.queue SET revision=revision+1 WHERE event_id=$1',
      { bind: [event] },
    );
    const a = await stream(room, client);
    expect(await a.next()).toMatchObject({ state: 'OFFERING', position: 1 });
    // Un aviso perdido se recupera por lectura periódica de la revisión.
    received.controller.abort();
    duplicate.controller.abort();
    const committed = globalThis.performance.now();
    await room.worker.once();
    await settleRoom(
      room,
      async () =>
        (await queueReadAt(room, event, client).expect(200)).body.state ===
        'TURNED',
    );
    expect((await a.next()).state).toBe('TURNED');
    const positionMs = globalThis.performance.now() - committed;
    const fresh = await stream(second, b, 200, '999:999999');
    const position = await fresh.next();
    expect(position.eventId).toBe(event);
    expect(position.entryId).not.toBe(
      (await queueReadAt(room, event, client).expect(200)).body.id,
    );
    expect(position.state === 'TURNED' || position.position === 1).toBe(true);
    let heartbeat;
    do {
      heartbeat = await fresh.next(true);
    } while (heartbeat && heartbeat !== 'HEARTBEAT');
    expect(heartbeat).toBe('HEARTBEAT');
    await identityDb.query(
      'UPDATE app.users SET enabled=false,auth_version=auth_version+1 WHERE id=$1',
      { bind: [b.id] },
    );
    const started = Date.now();
    try {
      for (;;) {
        if (!(await fresh.next())) break;
      }
    } catch {
      /* El cierre por revocación termina el transporte. */
    }
    const revokedMs = Date.now() - started;
    expect(revokedMs).toBeLessThanOrEqual(15000);
    stdout.write(
      JSON.stringify({
        sseDirected: { openMs, positionMs, revokedMs, heartbeatObserved: true },
      }) + '\n',
    );
    await identityDb.query(
      'UPDATE app.users SET enabled=true,auth_version=auth_version-1 WHERE id=$1',
      { bind: [b.id] },
    );
    await queueLeaveAt(room, event, client).expect(202);
    await settleRoom(
      room,
      async () =>
        (await queueReadAt(room, event, client).expect(200)).body.state ===
        'ABANDONED',
    );
    let terminal;
    do {
      terminal = await a.next();
    } while (terminal && terminal.state !== 'ABANDONED');
    expect(terminal).toMatchObject({
      state: 'ABANDONED',
      reason: 'ENTRY_TERMINATED',
    });
    expect(terminal.turnId).toBeUndefined();
    expect(
      records.some(
        (record) =>
          record.msg === 'sse.open' && record.service === 'waiting-room',
      ),
    ).toBe(true);
    expect(
      records.some(
        (record) =>
          record.msg === 'sse.close' && record.service === 'api-gateway',
      ),
    ).toBe(true);
    const streamLogs = records.filter((record) =>
      record.msg?.startsWith('sse.'),
    );
    const serialized = JSON.stringify(records);
    for (const secret of [b.jwt, client.jwt, gw.token, wi.token, urlSecret])
      expect(serialized).not.toContain(secret);
    for (const record of streamLogs) {
      expect(record.durationMs).toBeGreaterThanOrEqual(0);
      expect(record.requestId).toMatch(/^[a-f0-9-]{36}$/);
      expect(record.correlationId).toMatch(/^[a-f0-9-]{36}$/);
    }
    const openLogs = streamLogs.filter((record) => record.msg === 'sse.open');
    expect(
      openLogs.some(
        (edge) =>
          edge.service === 'api-gateway' &&
          openLogs.some(
            (owner) =>
              owner.service === 'waiting-room' &&
              owner.correlationId === edge.correlationId &&
              owner.requestId !== edge.requestId,
          ),
      ),
    ).toBe(true);
  } finally {
    controllers.forEach((controller) => controller.abort());
    await Promise.all(stops.map((stop) => stop()));
    await operate(event, randomUUID(), 'TEMPORARY_CLOSE', '2').expect(202);
    await drain();
    await settleRoom(
      room,
      async () => (await stateOf(room, event)).mode === 'CONVENTIONAL',
    );
  }
}, 75000);

it('III SSE comparte cuotas durables y recupera leases con fence entre instancias', async () => {
  await roomFor();
  const store = sseStore(waitingRuntime);
  const second = sseStore(
    open(openWaitingDatabase, { ...stack.waitingRuntime, poolMax: 1 }),
  );
  const eventId = randomUUID(),
    actor = randomUUID(),
    entry = randomUUID();
  const instance = randomUUID(),
    gateway = randomUUID(),
    peer = randomUUID(),
    peerGateway = randomUUID();
  const fixture = randomUUID(),
    fixture2 = randomUUID();
  const exp = Math.floor(Date.now() / 1000) + 300;
  const request = (overrides = {}) => ({
    actor,
    eventId,
    instance,
    gateway,
    exp,
    connectionId: randomUUID(),
    ...overrides,
  });
  await waitingRuntime.query(
    'INSERT INTO app.queue(event_id,generation,revision) VALUES($1,1,1)',
    { bind: [eventId] },
  );
  await waitingRuntime.query(
    'INSERT INTO app.entry(id,event_id,customer_id,generation,arrival_seq) VALUES($1,$2,$3,1,1)',
    { bind: [entry, eventId, actor] },
  );
  const clear = () =>
    waitingRuntime.query(
      'DELETE FROM app.sse_lease WHERE event_id IN ($1,$2,$3)',
      { bind: [fixture, fixture2, eventId] },
    );
  const seed = (count, event, room, edge, customer = null) =>
    waitingRuntime.query(
      "INSERT INTO app.sse_lease(connection_id,instance_id,gateway_id,fence,customer_id,event_id,entry_id,generation,lease_until,deadline) SELECT gen_random_uuid(),$1,$2,gen_random_uuid(),coalesce($3::uuid,gen_random_uuid()),$4,gen_random_uuid(),1,clock_timestamp()+interval '30 seconds',clock_timestamp()+interval '5 minutes' FROM generate_series(1,$5::int)",
      { bind: [room, edge, customer, event, count] },
    );
  try {
    await seed(200, fixture, instance, gateway);
    await seed(200, fixture2, peer, peerGateway);
    await expect(
      second.admit(request({ instance: randomUUID(), gateway: randomUUID() })),
    ).rejects.toMatchObject({ code: 'SSE_LIMIT' });
    await waitingRuntime.query('DELETE FROM app.sse_lease WHERE event_id=$1', {
      bind: [fixture2],
    });
    await expect(
      second.admit(request({ gateway: peerGateway })),
    ).rejects.toMatchObject({ code: 'SSE_LIMIT' });
    await expect(
      second.admit(request({ instance: peer })),
    ).rejects.toMatchObject({ code: 'SSE_LIMIT' });
    await clear();
    await seed(125, eventId, instance, gateway);
    await seed(125, eventId, peer, peerGateway);
    await expect(
      second.admit(request({ instance: randomUUID(), gateway: randomUUID() })),
    ).rejects.toMatchObject({ code: 'SSE_LIMIT' });
    await clear();
    await seed(2, fixture, instance, gateway, actor);
    await seed(2, fixture2, peer, peerGateway, actor);
    await expect(second.admit(request())).rejects.toMatchObject({
      code: 'SSE_LIMIT',
    });
    await clear();
    const first = await store.admit(request());
    const renewed = await second.renew([first.lease]);
    expect(renewed).toHaveLength(1);
    expect(renewed[0].connection_id).toBe(first.lease.connection_id);
    await waitingRuntime.query(
      "UPDATE app.sse_lease SET lease_until=clock_timestamp()-interval '1 second' WHERE connection_id=$1",
      { bind: [first.lease.connection_id] },
    );
    expect(await store.renew([first.lease])).toEqual([]);
    expect(await second.sweep()).toBeGreaterThanOrEqual(1);
    const replacement = await second.admit(
      request({ connectionId: first.lease.connection_id }),
    );
    expect(replacement.lease.fence).not.toBe(first.lease.fence);
    expect(await store.release(first.lease)).toBe(false);
    expect(await second.release(replacement.lease)).toBe(true);
    expect(await second.release(replacement.lease)).toBe(false);
    const admissions = await Promise.all(
      Array.from(Array(21).keys(), (i) =>
        (i % 2 ? store : second).take('identity_emit'),
      ),
    );
    expect(admissions.filter(Boolean)).toHaveLength(20);
  } finally {
    await clear();
  }
}, 30000);

it('III registra trabajos durables y resuelve prefijos de reserva y confirmación con JetStream real', async () => {
  const room = await roomFor();
  const event = await sellable([zone('A', 5)]);
  const control = await sellable([zone('A', 2)]);
  const users = [
    client,
    await register('work-b', false),
    await register('work-c', false),
  ];
  for (const id of [event, control]) {
    await startMode(room, id, {
      operation_id: randomUUID(),
      expected_generation: '0',
      enabled: true,
    }).expect(202);
  }
  await settleRoom(room, async () =>
    (await Promise.all([event, control].map((id) => stateOf(room, id)))).every(
      (state) => state.mode === 'MASS',
    ),
  );
  for (const user of users) await queueJoinAt(room, event, user).expect(201);
  await queueJoinAt(room, control, client).expect(201);
  await settleRoom(room, async () =>
    (
      await Promise.all([
        ...users.map((user) => queueReadAt(room, event, user).expect(200)),
        queueReadAt(room, control, client).expect(200),
      ])
    ).every((response) => response.body.state === 'TURNED'),
  );
  const turns = await Promise.all(
    users.map(
      async (user) =>
        (await queueReadAt(room, event, user).expect(200)).body.turn_id,
    ),
  );
  const controlTurn = (await queueReadAt(room, control, client).expect(200))
    .body.turn_id;
  const [general] = (await snapshot(event)).zones;
  const [otherZone] = (await snapshot(control)).zones;
  const submit = (id, user, key, body) =>
    auth(room.proxy.api.post(pathFor(massReserve, id)), user.jwt)
      .set('Idempotency-Key', key)
      .send(body);
  const bodies = turns.map((turn_id) => ({
    turn_id,
    lines: [quoteLine(general)],
  }));
  const keys = turns.map(() => randomUUID());
  const b = await submit(event, users[1], keys[1], bodies[1]).expect(202);
  expect(
    (await submit(event, client, randomUUID(), bodies[1]).expect(409)).body
      .code,
  ).toBe('TURN_UNAVAILABLE');
  const lostResponse = await gatewayAt(await ticketAt(ticketConfig, 202));
  await auth(lostResponse.api.post(pathFor(massReserve, event)), users[2].jwt)
    .set('Idempotency-Key', keys[2])
    .send(bodies[2])
    .expect(504);
  const c = await submit(event, users[2], keys[2], bodies[2]).expect(202);
  expectOpenApiResponse(
    openApi('gateway'),
    {
      path: '/api/v1/events/{id}/mass-sale/reservation-requests',
      method: 'POST',
      security: [{ UserJwt: [] }],
      status: 202,
      schema: massReserve.output,
    },
    b,
  );
  await auth(ticketing.api.post(pathFor(massReserve, event)), users[1].jwt)
    .set('Idempotency-Key', keys[1])
    .send(bodies[1])
    .expect(401);
  expect(b.headers.location).toBe(
    '/api/v1/mass-sale/requests/' + b.body.work_id,
  );
  expect(
    (await submit(event, users[1], keys[1], bodies[1]).expect(202)).body,
  ).toEqual(b.body);
  expect(
    (await submit(event, users[1], randomUUID(), bodies[1]).expect(202)).body
      .work_id,
  ).toBe(b.body.work_id);
  await submit(event, users[1], keys[1], {
    ...bodies[1],
    turn_id: turns[0],
  }).expect(409);
  await auth(room.proxy.api.get(b.headers.location), client.jwt).expect(404);
  await reserveAt(event, bodies[0].lines).expect(409);
  const independent = await submit(control, client, randomUUID(), {
    turn_id: controlTurn,
    lines: [quoteLine(otherZone)],
  }).expect(202);
  const store = massWorkStore(db, ticketConfig);
  const worker = massWorkWorker(store, {
    fresh: createFreshAuthorization(
      createInternalClient(ticketConfig.identity),
    ),
    catalog: createInternalClient(ticketConfig.catalog),
    waiting: createInternalClient({
      origin: room.listener.origin,
      credential: tw,
    }),
  });
  const message = async (id) =>
    (
      await read(
        'SELECT o.payload FROM app.mass_work_outbox o JOIN app.mass_work w USING(message_id) WHERE w.id=$1',
        [id],
      )
    )[0].payload;
  expect(await worker.once('WORK', await message(b.body.work_id))).toBe(false);
  expect(
    await worker.once('WORK', await message(independent.body.work_id)),
  ).toBe(true);
  const a = await submit(event, client, keys[0], bodies[0]).expect(202);
  const first = await store.claim('WORK', await message(a.body.work_id));
  expect(first).not.toBeNull();
  await read(
    "UPDATE app.mass_cursor SET lease_until=clock_timestamp()-interval '1 second' WHERE event_id=$1 AND phase='RESERVATION'",
    [event],
  );
  const second = await store.claim('WORK', await message(a.body.work_id));
  expect(second.fence).not.toBe(first.fence);
  expect(await store.execute(first, null, null)).toBeNull();
  await store.release(second, { delay: 0 });
  const broker = await startJetStream();
  const pub = massWorkPublisher(store, broker.settings('mass_work_publisher'));
  const consumers = [1, 2].map(() =>
    massWorkConsumer(
      store,
      worker,
      broker.settings('mass_work_consumer'),
      (record) => stdout.write(JSON.stringify(record) + '\n'),
    ),
  );
  try {
    await pub.poll();
    expect(
      await read(
        'SELECT count(*)::int AS total FROM app.mass_work_outbox o JOIN app.mass_work w USING(message_id) WHERE w.event_id=$1 AND sent_at IS NOT NULL',
        [event],
      ),
    ).toEqual([{ total: 3 }]);
    // Dos consumidores reales, incluso cuando la primera entrega resulte posterior al prefijo.
    for (let i = 0; i < 8; i++) {
      const outcomes = await Promise.all(
        consumers.map((consumer) => consumer.poll()),
      );
      stdout.write(
        JSON.stringify({
          massWorkDelivery: outcomes,
          states: await read(
            'SELECT seq,state,attempts FROM app.mass_work WHERE event_id=$1 ORDER BY seq',
            [event],
          ),
        }) + '\n',
      );
      if (await store.messageResolved(await message(c.body.work_id))) break;
      await delay(500);
    }
    expect(await store.messageResolved(await message(a.body.work_id))).toBe(
      true,
    );
    // MaxDeliver puede agotarse en una cabecera posterior antes de recibir A.
    // El sondeo propietario recupera esos trabajos aunque el broker ya no los entregue.
    for (const request of [b, c]) {
      const reference = await message(request.body.work_id);
      if (!(await store.messageResolved(reference)))
        expect(await worker.once('WORK', reference)).toBe(true);
    }
    expect(await store.messageResolved(await message(c.body.work_id))).toBe(
      true,
    );
    const reservationsByUser = await Promise.all(
      [a, b, c].map(
        async (request, index) =>
          (
            await auth(
              room.proxy.api.get(
                routePath(massWorkRead, { workId: request.body.work_id }),
              ),
              users[index].jwt,
            ).expect(200)
          ).body,
      ),
    );
    expect(reservationsByUser.map((row) => row.state)).toEqual([
      'SUCCEEDED',
      'SUCCEEDED',
      'SUCCEEDED',
    ]);
    const confirmations = [];
    for (const index of [1, 0, 2]) {
      const record = reservationsByUser[index];
      const response = await auth(
        room.proxy.api.post(pathFor(massPurchase, record.result.id)),
        users[index].jwt,
      )
        .set('Idempotency-Key', randomUUID())
        .send({ ...pay(), turn_id: turns[index] })
        .expect(202);
      confirmations.push(response.body);
    }
    expect(confirmations.map((row) => row.seq)).toEqual(['1', '2', '3']);
    broker.stop();
    const authority = {
      id: event,
      state: 'PUBLISHED',
      revision: '2',
      pending: false,
    };
    for (const after of [false, true]) {
      const request = confirmations[after ? 1 : 0];
      const claim = await store.claim('WORK', await message(request.work_id));
      expect(claim).not.toBeNull();
      const link = await interruptCommit(stack.ticketingRuntime, after);
      const interrupted = open(openTicketingDatabase, link.connection);
      try {
        const actor = await createFreshAuthorization(
          createInternalClient(ticketConfig.identity),
        )(
          { sub: claim.work.actor_id, auth_version: claim.work.auth_version },
          { trace: { correlationId: randomUUID() }, budget: createBudget() },
        );
        await expect(
          massWorkStore(interrupted, ticketConfig).execute(
            claim,
            actor,
            authority,
          ),
        ).rejects.toMatchObject({ code: 'RESULT_UNKNOWN' });
        expect(link.observed()).toBe(
          after ? 'COMMAND_COMPLETE' : 'BEFORE_FORWARD',
        );
      } finally {
        await interrupted.close();
        await link.close();
      }
      expect(await store.messageResolved(await message(request.work_id))).toBe(
        after,
      );
      await store.release(claim, { delay: 0 });
      if (!after)
        expect(await worker.once('WORK', await message(request.work_id))).toBe(
          true,
        );
    }
    expect(
      await worker.once('WORK', await message(confirmations[2].work_id)),
    ).toBe(true);
    const journal = await read(
      'SELECT phase,seq,customer_id,outcome FROM app.mass_work_journal WHERE event_id=$1 ORDER BY phase,seq',
      [event],
    );
    expect(journal.map((row) => row.customer_id)).toEqual([
      users[1].id,
      users[0].id,
      users[2].id,
      ...users.map((user) => user.id),
    ]);
    expect(journal.every((row) => row.outcome === 'SUCCEEDED')).toBe(true);
    stdout.write(
      JSON.stringify({
        massCommercial: await read(
          'SELECT phase,count(*)::int AS resolved,extract(epoch FROM max(resolved_at)-min(started_at))*1000 AS elapsed_ms FROM app.mass_work_journal WHERE event_id=$1 GROUP BY phase ORDER BY phase',
          [event],
        ),
      }) + '\n',
    );
    expect(
      await read(
        'SELECT count(*)::int AS count FROM app.purchase WHERE event_id=$1',
        [event],
      ),
    ).toEqual([{ count: 3 }]);
    broker.restart();
    const readiness = await broker.connectAs('infra');
    await readiness.close();
    const restartedPublisher = massWorkPublisher(
      store,
      broker.settings('mass_work_publisher'),
    );
    const restartedConsumer = massWorkConsumer(
      store,
      worker,
      broker.settings('mass_work_consumer'),
    );
    const replayPublisher = natsPublisher(
      broker.settings('mass_work_publisher'),
      workSubject,
      workStream,
      (message) => message.messageId,
    );
    try {
      await restartedPublisher.poll();
      for (let index = 0; index < 4; index++) await restartedConsumer.poll();
      const replay = await message(b.body.work_id);
      const ack = await replayPublisher.publish(replay);
      expect(ack.duplicate).toBe(false);
      const before = await read(
        'SELECT count(*)::int AS total FROM app.mass_work_journal WHERE event_id=$1',
        [event],
      );
      const unavailableConsumer = await broker.connectAs('mass_work_consumer');
      try {
        const durable = await jetstream(unavailableConsumer).consumers.get(
          workStream,
          workConsumer,
        );
        const frame = await durable.next({ expires: 1000 });
        expect(frame?.json()).toEqual(replay);
        // La conexión termina sin ACK aunque la resolución comercial ya exista.
      } finally {
        await unavailableConsumer.close();
      }
      await expect
        .poll(() => restartedConsumer.poll(), {
          timeout: 13000,
          interval: 1000,
        })
        .toBe(true);
      expect(
        await read(
          'SELECT count(*)::int AS total FROM app.mass_work_journal WHERE event_id=$1',
          [event],
        ),
      ).toEqual(before);
    } finally {
      await restartedConsumer.close();
      await restartedPublisher.close();
      await replayPublisher.close();
    }
  } finally {
    await pub.close();
    await Promise.all(consumers.map((consumer) => consumer.close()));
    broker.close();
  }
  // Cerrar los dos eventos del ensayo mediante el flujo real para aislar las
  // mediciones posteriores del asignador global.
  const controlReservation = (
    await store.read(independent.body.work_id, client.id, createBudget())
  ).result.id;
  await read(
    "UPDATE app.reservation SET created_at=clock_timestamp()-interval '2 seconds',expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
    [controlReservation],
  );
  expect(
    await expiration(db).expire({ id: controlReservation, event_id: control }),
  ).toBe(true);
  for (const id of [event, control])
    await operate(id, randomUUID(), 'TEMPORARY_CLOSE', '2').expect(202);
  await drain();
  await settleRoom(room, async () =>
    (await Promise.all([event, control].map((id) => stateOf(room, id)))).every(
      (state) => state.mode === 'CONVENTIONAL',
    ),
  );
}, 90000);

it('III preserva el último asiento y cupo, devoluciones concurrentes y cierre de trabajos admitidos', async () => {
  const room = await roomFor();
  const event = await sellable([
    { ...numbered('N'), seats: [{ seat_code: '01', enabled: true }] },
    zone('G', 1),
  ]);
  const users = [
    client,
    await register('work-last-b', false),
    await register('work-last-c', false),
  ];
  await startMode(room, event, {
    operation_id: randomUUID(),
    expected_generation: '0',
    enabled: true,
  }).expect(202);
  await settleRoom(
    room,
    async () => (await stateOf(room, event)).mode === 'MASS',
  );
  for (const user of users) await queueJoinAt(room, event, user).expect(201);
  await settleRoom(room, async () =>
    (
      await Promise.all(
        users.map((user) => queueReadAt(room, event, user).expect(200)),
      )
    ).every((response) => response.body.state === 'TURNED'),
  );
  const turns = await Promise.all(
    users.map(
      async (user) =>
        (await queueReadAt(room, event, user).expect(200)).body.turn_id,
    ),
  );
  const image = await snapshot(event);
  const general = image.zones.find((item) => item.mode === 'GENERAL');
  const seatZone = image.zones.find((item) => item.mode === 'NUMBERED');
  const seat = image.seats.find((item) => item.zone_id === seatZone.id);
  const submit = async (index, lines) =>
    (
      await auth(
        room.proxy.api.post(pathFor(massReserve, event)),
        users[index].jwt,
      )
        .set('Idempotency-Key', randomUUID())
        .send({ turn_id: turns[index], lines })
        .expect(202)
    ).body;
  const b = await submit(1, [quoteLine(general), quoteLine(seatZone, 1, seat)]);
  const a = await submit(0, [quoteLine(general), quoteLine(seatZone, 1, seat)]);
  const store = massWorkStore(db, ticketConfig);
  const worker = massWorkWorker(store, {
    fresh: createFreshAuthorization(
      createInternalClient(ticketConfig.identity),
    ),
    catalog: createInternalClient(ticketConfig.catalog),
    waiting: createInternalClient({
      origin: room.listener.origin,
      credential: tw,
    }),
  });
  const ref = async (id) =>
    (
      await read(
        'SELECT o.payload FROM app.mass_work_outbox o JOIN app.mass_work w USING(message_id) WHERE w.id=$1',
        [id],
      )
    )[0].payload;
  const execute = async (record) =>
    worker.once('WORK', await ref(record.work_id));
  expect(await execute(b)).toBe(false);
  expect(await execute(a)).toBe(true);
  expect(await execute(b)).toBe(true);
  const rejected = await store.read(b.work_id, users[1].id, createBudget());
  expect(rejected.state).toBe('REJECTED');
  const booking = await store.read(a.work_id, client.id, createBudget());
  const payment = (
    await auth(
      room.proxy.api.post(pathFor(massPurchase, booking.result.id)),
      client.jwt,
    )
      .set('Idempotency-Key', randomUUID())
      .send({ ...pay(), turn_id: turns[0] })
      .expect(202)
  ).body;
  expect(await execute(payment)).toBe(true);
  const purchased = (
    await store.read(payment.work_id, client.id, createBudget())
  ).result;
  expect(purchased.ticket_count).toBe('2');
  const tickets = await read(
    'SELECT t.id FROM app.ticket t JOIN app.purchase_line p ON p.id=t.purchase_line_id WHERE p.purchase_id=$1',
    [purchased.id],
  );
  expect(tickets).toHaveLength(2);
  const refunds = await Promise.all(
    tickets.map((ticket) => requestRefund(ticket.id).expect(201)),
  );
  await Promise.all(
    refunds.flatMap((refund) => [
      decideRefund(refund.body.id).expect(200),
      decideRefund(refund.body.id).expect(200),
    ]),
  );
  expect(
    await read('SELECT sold_count,reserved_count FROM app.zone WHERE id=$1', [
      general.id,
    ]),
  ).toEqual([{ sold_count: 0, reserved_count: 0 }]);
  expect(
    await read('SELECT seat_id FROM app.seat_occupancy WHERE seat_id=$1', [
      seat.id,
    ]),
  ).toEqual([]);
  const c = await submit(2, [quoteLine(general)]);
  await operate(event, randomUUID(), 'TEMPORARY_CLOSE', '2').expect(202);
  await drain();
  expect(await execute(c)).toBe(true);
  expect((await store.read(c.work_id, users[2].id, createBudget())).state).toBe(
    'CANCELLED',
  );
  await settleRoom(
    room,
    async () => (await stateOf(room, event)).mode === 'CONVENTIONAL',
  );
  expect(
    await read(
      'SELECT count(*)::int AS count FROM app.purchase WHERE event_id=$1',
      [event],
    ),
  ).toEqual([{ count: 1 }]);
  // El evento convencional conserva su flujo y capacidad propios.
  const conventional = await sellable([zone('A', 1)]);
  const [zoneOfControl] = (await snapshot(conventional)).zones;
  const base = (
    await reserveAt(conventional, [quoteLine(zoneOfControl)]).expect(201)
  ).body;
  await confirmAt(base.id, randomUUID(), pay()).expect(201);
}, 90000);

it('III repara 51 marcadores previos al turno, espera una cabecera vigente y limita 256 solicitudes', async () => {
  const room = await roomFor();
  const event = await sellable([zone('A', 1)]);
  const b = await register('work-after-head', false);
  await startMode(room, event, {
    operation_id: randomUUID(),
    expected_generation: '0',
    enabled: true,
  }).expect(202);
  await settleRoom(
    room,
    async () => (await stateOf(room, event)).mode === 'MASS',
  );
  for (let index = 0; index < 51; index++) {
    const id = randomUUID();
    await room.store.join(
      event,
      id,
      { mode: 'MASS', generation: '1', open: true },
      createBudget(),
    );
    await room.store.leave(event, id, createBudget());
  }
  await queueJoinAt(room, event, client).expect(201);
  await queueJoinAt(room, event, b).expect(201);
  await settleRoom(room, async () =>
    (
      await Promise.all(
        [client, b].map((user) => queueReadAt(room, event, user).expect(200)),
      )
    ).every((response) => response.body.state === 'TURNED'),
  );
  const head = (await queueReadAt(room, event, client).expect(200)).body;
  const next = (await queueReadAt(room, event, b).expect(200)).body;
  const waiting = createInternalClient({
    origin: room.listener.origin,
    credential: tw,
  });
  const positions = (from_seq) =>
    waiting(waitingPositions, {
      path: routePath(waitingPositions, { id: event }),
      query: { generation: '1', from_seq },
      correlationId: randomUUID(),
      budget: createBudget(),
    });
  const page = await positions('1');
  expect(page.items).toHaveLength(50);
  expect(
    page.items.every(
      (item) => item.state === 'ABANDONED' && item.turn_id === null,
    ),
  ).toBe(true);
  expect((await positions('51')).items.map((item) => item.arrival_seq)).toEqual(
    ['51', '52', '53'],
  );
  await internal(
    room.listener.api
      .get(routePath(waitingPositions, { id: event }))
      .query({ generation: '1', from_seq: '1' }),
    gw,
  ).expect(403);
  const [general] = (await snapshot(event)).zones;
  const submitted = await auth(
    room.proxy.api.post(pathFor(massReserve, event)),
    b.jwt,
  )
    .set('Idempotency-Key', randomUUID())
    .send({ turn_id: next.turn_id, lines: [quoteLine(general)] })
    .expect(202);
  const store = massWorkStore(db, ticketConfig);
  const submittedMessage = (
    await read(
      'SELECT o.payload FROM app.mass_work_outbox o JOIN app.mass_work w USING(message_id) WHERE w.id=$1',
      [submitted.body.work_id],
    )
  )[0].payload;
  const worker = massWorkWorker(store, {
    fresh: createFreshAuthorization(
      createInternalClient(ticketConfig.identity),
    ),
    catalog: createInternalClient(ticketConfig.catalog),
    waiting,
  });
  const cursor = async () =>
    (
      await read(
        "SELECT next_seq FROM app.mass_cursor WHERE event_id=$1 AND phase='RESERVATION'",
        [event],
      )
    )[0].next_seq;
  await expect
    .poll(
      async () => {
        await worker.once('REPAIR');
        return cursor();
      },
      { timeout: 5000, interval: 100 },
    )
    .toBe('52');
  expect(await worker.once('WORK', submittedMessage)).toBe(false);
  expect(await cursor()).toBe('52');
  const expiry = await read(
    'UPDATE app.mass_permit SET valid_until=clock_timestamp() WHERE turn_id=$1 RETURNING valid_until',
    [head.turn_id],
  );
  const revoke = {
    kind: 'REVOKE',
    generation: '1',
    turn_id: head.turn_id,
    arrival_seq: '52',
    customer_id: client.id,
  };
  const [revoked] = await Promise.all([
    internal(ticketing.api.put(pathFor(permitWrite, event)), wt)
      .send({ ...revoke, digest: permitDigest(event, revoke) })
      .expect(200),
    worker.once('REPAIR'),
  ]);
  expect(revoked.body.state).toBe('EXPIRED');
  await expect
    .poll(
      async () => {
        await worker.once('REPAIR');
        return cursor();
      },
      { timeout: 5000, interval: 100 },
    )
    .toBe('53');
  const [resolved] = await read(
    "SELECT resolved_at,outcome FROM app.mass_work_journal WHERE event_id=$1 AND phase='RESERVATION' AND seq=52",
    [event],
  );
  expect(resolved.outcome).toBe('EXPIRED');
  expect(
    resolved.resolved_at.getTime() - expiry[0].valid_until.getTime(),
  ).toBeLessThanOrEqual(5000);
  expect(await worker.once('WORK', submittedMessage)).toBe(true);
  const booking = await store.read(
    submitted.body.work_id,
    b.id,
    createBudget(),
  );
  expect(booking.state).toBe('SUCCEEDED');
  const claims = decodeJwt(b.jwt);
  const actor = await createFreshAuthorization(
    createInternalClient(ticketConfig.identity),
  )(claims, { trace: { correlationId: randomUUID() }, budget: createBudget() });
  const authority = await createInternalClient(ticketConfig.catalog)(
    catalogSale,
    {
      path: routePath(catalogSale, { id: event }),
      correlationId: randomUUID(),
      budget: createBudget(),
    },
  );
  const request = {
    actor,
    authExp: claims.exp,
    eventId: event,
    resource: booking.result.id,
    phase: 'CONFIRMATION',
    authority,
  };
  const first = {
    ...request,
    key: randomUUID(),
    body: { ...pay('DECLINE_PATH'), turn_id: next.turn_id },
    trace: { requestId: randomUUID(), correlationId: randomUUID() },
  };
  const started = Date.now();
  const saved = await store.receive(first, createBudget());
  for (let index = 1; index < 256; index++)
    await store.receive(
      {
        ...first,
        key: randomUUID(),
        body: { ...pay(), turn_id: next.turn_id },
      },
      createBudget(),
    );
  const elapsed = Date.now() - started;
  const over = await auth(
    room.proxy.api.post(pathFor(massPurchase, booking.result.id)),
    b.jwt,
  )
    .set('Idempotency-Key', randomUUID())
    .send({ ...pay(), turn_id: next.turn_id })
    .expect(429);
  expect(over.body.code).toBe('WORK_BACKPRESSURE');
  expectOpenApiResponse(
    openApi('gateway'),
    {
      path: '/api/v1/reservations/{id}/mass-sale/purchase-requests',
      method: 'POST',
      security: [{ UserJwt: [] }],
      status: 429,
      code: 'WORK_BACKPRESSURE',
      schema: httpErrorSchema,
    },
    over,
  );
  expect(over.headers['retry-after']).toBe('3');
  expect((await store.receive(first, createBudget())).work_id).toBe(
    saved.work_id,
  );
  expect(
    await read(
      'SELECT count(*)::int AS total FROM app.mass_work WHERE event_id=$1 AND terminal_at IS NULL',
      [event],
    ),
  ).toEqual([{ total: 256 }]);
  const confirmationMessage = async (seq) =>
    (
      await read(
        "SELECT o.payload FROM app.mass_work_outbox o JOIN app.mass_work w USING(message_id) WHERE w.event_id=$1 AND w.phase='CONFIRMATION' AND w.seq=$2",
        [event, seq],
      )
    )[0].payload;
  expect(await worker.once('WORK', await confirmationMessage('1'))).toBe(true);
  expect(
    (await store.read(saved.work_id, b.id, createBudget())).error_code,
  ).toBe('PAYMENT_REJECTED');
  expect(await worker.once('WORK', await confirmationMessage('2'))).toBe(true);
  expect(
    await read(
      'SELECT count(*)::int AS total FROM app.purchase WHERE event_id=$1',
      [event],
    ),
  ).toEqual([{ total: 1 }]);
  stdout.write(
    JSON.stringify({
      massWork: {
        admitted: 256,
        admissionElapsedMs: elapsed,
        receiptsPerSecond: 256000 / elapsed,
        repairElapsedMs:
          resolved.resolved_at.getTime() - expiry[0].valid_until.getTime(),
      },
    }) + '\n',
  );
  // Drenar también los 254 recibos restantes conservando cada resolución.
  await operate(event, randomUUID(), 'TEMPORARY_CLOSE', '2').expect(202);
  await drain();
  const pending = await read(
    'SELECT o.payload FROM app.mass_work_outbox o JOIN app.mass_work w USING(message_id) WHERE w.event_id=$1 AND w.terminal_at IS NULL ORDER BY w.seq',
    [event],
  );
  expect(pending).toHaveLength(254);
  for (const row of pending) {
    const claim = await store.claim('WORK', row.payload);
    expect((await store.execute(claim, null, null)).state).toBe('CANCELLED');
  }
  await settleRoom(
    room,
    async () => (await stateOf(room, event)).mode === 'CONVENTIONAL',
  );
}, 90000);

async function settleRoom(room, check, worker = room.worker, max = 14) {
  for (let i = 0; i < max; i++) {
    await worker.once();
    if (await check()) return;
    await delay(520);
  }
  throw new Error('La coordinación no alcanzó el estado durable esperado.');
}

it('REV-III-009 despacha FIFO en dos eventos y prioriza terminales de REV-III-010', async () => {
  const room = await roomFor();
  const events = [await sellable(), await sellable()];
  const secondStore = queueStore(
    open(openWaitingDatabase, stack.waitingRuntime),
  );
  const call = createInternalClient(room.config.ticketing);
  for (const id of events)
    await startMode(room, id, {
      operation_id: randomUUID(),
      expected_generation: '0',
      enabled: true,
    }).expect(202);
  await settleRoom(room, async () =>
    (await Promise.all(events.map((id) => stateOf(room, id)))).every(
      (s) => s.mode === 'MASS',
    ),
  );
  const authority = { mode: 'MASS', generation: '1', open: true };
  for (const id of events)
    for (let pos = 0; pos < 12; pos++)
      await room.store.join(
        id,
        pos === 0 ? client.id : randomUUID(),
        authority,
        createBudget(),
      );
  const calls = [];
  const observed = [];
  const tracked = (op, options) => {
    calls.push({
      at: Date.now(),
      route: options.path,
      kind: options.body?.kind ?? op.method,
    });
    return call(op, options);
  };
  const workers = [
    waitingReconciler(room.store, tracked, (record) => observed.push(record)),
    waitingReconciler(secondStore, tracked, (record) => observed.push(record)),
  ];
  const counts = async () =>
    (
      await waitingRuntime.query(
        `SELECT event_id,count(*)::int AS total FROM app.entry WHERE event_id=ANY($1::uuid[]) AND state='TURNED' GROUP BY event_id`,
        { bind: [events] },
      )
    )[0];
  const started = Date.now();
  const stops = workers.map((w) => w.start());
  try {
    await expect
      .poll(async () => (await counts()).reduce((n, row) => n + row.total, 0), {
        timeout: 4363,
        interval: 50,
      })
      .toBe(24);
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThanOrEqual(4363);
    expect((await counts()).map((row) => row.total).sort()).toEqual([12, 12]);
    const installed = await read(
      'SELECT event_id,arrival_seq,valid_until FROM app.mass_permit WHERE event_id=ANY($1::uuid[]) ORDER BY event_id,arrival_seq',
      [events],
    );
    for (const event of events) {
      const rows = installed.filter((row) => row.event_id === event);
      expect(rows.map((row) => Number(row.arrival_seq))).toEqual(
        [...Array(12).keys()].map((i) => i + 1),
      );
      expect(rows.map((row) => row.valid_until.getTime())).toEqual(
        rows.map((row) => row.valid_until.getTime()).sort((a, b) => a - b),
      );
    }
    stdout.write(
      JSON.stringify({
        waitingDispatch: {
          assigned: 24,
          elapsedMs: elapsed,
          calls: calls.length,
          assignmentsPerSecond: 24000 / elapsed,
          occupied: [12, 12],
        },
      }) + '\n',
    );
  } finally {
    await Promise.all(stops.map((stop) => stop()));
  }
  const [first] = events;
  const [[issued]] = await waitingRuntime.query(
    'SELECT turn_id FROM app.entry WHERE event_id=$1 AND customer_id=$2',
    { bind: [first, client.id] },
  );
  const [[expiring]] = await waitingRuntime.query(
    'SELECT turn_id FROM app.entry WHERE event_id=$1 AND arrival_seq=2',
    { bind: [first] },
  );
  const [general] = (await snapshot(first)).zones;
  const commercial = {
    id: first,
    state: 'PUBLISHED',
    revision: '2',
    pending: false,
  };
  const booking = await reservations(db).create(
    commercial,
    client.id,
    { lines: [quoteLine(general)] },
    createBudget(),
    undefined,
    issued.turn_id,
  );
  await purchases(db).confirm({
    id: booking.id,
    eventId: first,
    actor: client.id,
    authority: commercial,
    key: randomUUID(),
    input: pay(),
    trace: { requestId: randomUUID(), correlationId: randomUUID() },
    budget: createBudget(),
    turn: issued.turn_id,
  });
  await read(
    'UPDATE app.mass_permit SET valid_until=clock_timestamp() WHERE turn_id=$1',
    [expiring.turn_id],
  );
  for (const event of events)
    await room.store.join(event, randomUUID(), authority, createBudget());
  await waitingRuntime.query(
    "UPDATE app.queue SET inspect_at=clock_timestamp()-interval '6 seconds',dispatch_at=clock_timestamp() WHERE event_id=$1",
    { bind: [first] },
  );
  expect((await room.store.debt()).overdue).toBeGreaterThanOrEqual(1);
  await expect(
    room.store.join(first, randomUUID(), authority, createBudget()),
  ).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  calls.length = 0;
  await settleRoom(
    room,
    async () => {
      const [rows] = await waitingRuntime.query(
        'SELECT state FROM app.entry WHERE event_id=$1 AND arrival_seq IN (1,2) ORDER BY arrival_seq',
        { bind: [first] },
      );
      return rows.map((row) => row.state).join(',') === 'COMPLETED,EXPIRED';
    },
    workers[0],
  );
  await settleRoom(
    room,
    async () =>
      (await counts()).some(
        (row) => row.event_id === first && row.total === 11,
      ),
    workers[0],
  );
  const firstCalls = calls.filter((c) => c.route.includes(first));
  expect(
    firstCalls.findIndex((c) => c.route.includes('/inspect')),
  ).toBeGreaterThanOrEqual(0);
  const grant = firstCalls.findIndex((c) => c.kind === 'GRANT');
  expect(grant).toBeGreaterThan(
    firstCalls.findIndex((c) => c.route.includes('/inspect')),
  );
  await settleRoom(
    room,
    async () =>
      (await counts()).some(
        (row) => row.event_id === events[1] && row.total === 13,
      ),
    workers[1],
  );
  const [occupancies] = await waitingRuntime.query(
    'SELECT event_id,occupied FROM app.queue WHERE event_id=ANY($1::uuid[])',
    { bind: [events] },
  );
  expect(occupancies.find((row) => row.event_id === first).occupied).toBe(11);
  // El fence expirado no puede planificar ni reasignar una posición.
  await waitingRuntime.query(
    'UPDATE app.queue SET dispatch_at=clock_timestamp(),next_check_at=clock_timestamp() WHERE event_id=$1',
    { bind: [first] },
  );
  const originalClaims = await room.store.claim();
  const original = originalClaims.find((claim) => claim.event_id === first);
  for (const claim of originalClaims.filter(
    (claim) => claim.event_id !== first,
  ))
    await room.store.release(claim.event_id, claim.fence, 0);
  expect(original).toBeTruthy();
  await waitingRuntime.query(
    "UPDATE app.queue SET lease_until=clock_timestamp()-interval '1 second' WHERE event_id=$1",
    { bind: [first] },
  );
  const renewedClaims = await secondStore.claim();
  const renewed = renewedClaims.find((claim) => claim.event_id === first);
  expect(renewed.fence).not.toBe(original.fence);
  expect(await room.store.plan(first, original.fence)).toBeNull();
  for (const claim of renewedClaims)
    await secondStore.release(claim.event_id, claim.fence, 0);
  // Fixtures exclusivamente del planificador: 48 cabeceras adicionales sin venta.
  const debtEvents = Array.from({ length: 48 }, () => randomUUID());
  await waitingRuntime.query(
    `INSERT INTO app.queue(event_id,generation,mode,authority_ready,next_check_at,dispatch_at)
    SELECT id,1,'MASS',true,clock_timestamp()-interval '6 seconds',clock_timestamp() FROM unnest($1::uuid[]) id`,
    { bind: [debtEvents] },
  );
  try {
    const debt = await room.store.debt();
    expect(debt.overdue).toBeGreaterThanOrEqual(48);
    await expect(
      secondStore.join(events[1], randomUUID(), authority, createBudget()),
    ).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    const rounds = await Promise.all([room.store.claim(), secondStore.claim()]);
    const claimed = rounds.flat();
    expect(claimed).toHaveLength(4);
    expect(new Set(claimed.map((c) => c.event_id)).size).toBe(4);
    expect(claimed.every((c) => debtEvents.includes(c.event_id))).toBe(true);
    expect(await secondStore.claim()).toEqual([]);
    stdout.write(
      JSON.stringify({
        waitingRepairDebt: debt,
        activeLeases: claimed.length,
      }) + '\n',
    );
    await Promise.all(
      claimed.map((c) => room.store.release(c.event_id, c.fence, 0)),
    );
  } finally {
    await waitingRuntime.query(
      "UPDATE app.queue SET mode='CONVENTIONAL',authority_ready=false,lease_until=NULL,fence=NULL WHERE event_id=ANY($1::uuid[])",
      { bind: [debtEvents] },
    );
  }
  for (const event of events)
    await startMode(room, event, {
      operation_id: randomUUID(),
      expected_generation: '1',
      enabled: false,
    }).expect(202);
  await settleRoom(
    room,
    async () =>
      (await Promise.all(events.map((id) => stateOf(room, id)))).every(
        (s) => s.mode === 'CONVENTIONAL',
      ),
    room.worker,
    35,
  );
}, 70_000);

it('III Waiting Room se aprovisiona con privilegios propietarios y cerca el drenaje convencional', async () => {
  expect(() => waitingRoomSettings({})).toThrow(
    'Configuración de Waiting Room inválida.',
  );
  const room = await roomFor();
  expect(await room.listener.api.get('/health/live').expect(200)).toMatchObject(
    { body: { status: 'ok' } },
  );
  await room.listener.api.get(pathFor(modeRead, randomUUID())).expect(401);
  await expect(
    waitingRuntime.query('CREATE TABLE app.no (id int)'),
  ).rejects.toMatchObject({ original: { code: '42501' } });
  await expect(
    waitingRuntime.query('SELECT * FROM migration."SequelizeMeta"'),
  ).rejects.toMatchObject({ original: { code: '42501' } });
  const foreign = openWaitingDatabase({
    ...stack.waitingRuntime,
    database: 'ticketing_db',
  });
  try {
    await expect(foreign.query('SELECT 1')).rejects.toThrow();
  } finally {
    await foreign.close();
  }
  const event = await sellable();
  const [general] = (await snapshot(event)).zones;
  const held = (await reserveAt(event, [quoteLine(general)]).expect(201)).body;
  const request = {
    operation_id: randomUUID(),
    expected_generation: '0',
    enabled: true,
    capacity: 2,
  };
  await startMode(room, event, request, owner.jwt).expect(403);
  const two = await Promise.all([
    startMode(room, event, request),
    startMode(room, event, { ...request, operation_id: randomUUID() }),
  ]);
  expect(two.map(({ status }) => status).sort()).toEqual([202, 409]);
  // Reproducir la ausencia de despacho al agotarse la cuota compartida.
  // La operación sigue pendiente y no se habilita MASS por ausencia de acuse.
  await waitingRuntime.query(
    'UPDATE app.coordination_quota SET admitted_at=array_fill(clock_timestamp(),ARRAY[20]) WHERE singleton',
  );
  await room.worker.once();
  expect(await massAdmission(db).status(event, createBudget())).toEqual({
    mode: 'CONVENTIONAL',
    generation: '0',
    open: true,
  });
  expect((await stateOf(room, event)).mode).toBe('PREPARING');
  await expect
    .poll(
      async () => {
        const [[row]] =
          await waitingRuntime.query(`SELECT count(*)::int AS live FROM app.coordination_quota q
      CROSS JOIN LATERAL unnest(q.admitted_at) stamp WHERE stamp>clock_timestamp()-interval '1 second'`);
        return row.live;
      },
      { timeout: 2000, interval: 50 },
    )
    .toBe(0);
  await room.worker.once();
  const fenced = await massAdmission(db).status(event, createBudget());
  expect(fenced).toEqual({ mode: 'PREPARING', generation: '1', open: true });
  expect(
    (await reserveAt(event, [quoteLine(general)]).expect(409)).body.code,
  ).toBe('MASS_FLOW_REQUIRED');
  await queueJoinAt(room, event, client).expect(409);
  await confirmAt(held.id, randomUUID(), pay()).expect(201);
  await settleRoom(
    room,
    async () => (await stateOf(room, event)).mode === 'MASS',
  );
  const accepted = two.find(({ status }) => status === 202).body.operation_id;
  expect(
    (
      await auth(
        room.proxy.api.get(
          pathFor(modeResult, event, { operationId: accepted }),
        ),
        admin,
      ).expect(200)
    ).body.status,
  ).toBe('COMPLETED');
}, 35_000);

it('III serializa capacidad, confirma FIFO tras pérdida de acuse y reanuda sobre la misma base', async () => {
  let room = await roomFor();
  const first = await sellable(),
    second = await sellable();
  const buyerB = await register('waiting-b', false);
  const buyerC = await register('waiting-c', false);
  const activate = (id, capacity) =>
    startMode(room, id, {
      operation_id: randomUUID(),
      expected_generation: '0',
      enabled: true,
      capacity,
    }).expect(202);
  await activate(first, 2);
  await activate(second, 2);
  await settleRoom(
    room,
    async () =>
      (await stateOf(room, first)).mode === 'MASS' &&
      (await stateOf(room, second)).mode === 'MASS',
  );
  const [sameA, sameB] = await Promise.all([
    queueJoinAt(room, first, client),
    queueJoinAt(room, first, client),
  ]);
  expect([sameA.status, sameB.status].sort()).toEqual([200, 201]);
  expect(sameA.body.id).toBe(sameB.body.id);
  const b = await queueJoinAt(room, first, buyerB).expect(201);
  expect(b.body.arrival_seq).toBe('2');
  const full = await queueJoinAt(room, first, buyerC).expect(429);
  expect(full.headers['retry-after']).toBe('3');
  expect(full.body.code).toBe('QUEUE_FULL');
  await queueJoinAt(room, first, buyerB).expect(200);
  await queueReadAt(room, first, buyerC).expect(404);
  await queueJoinAt(room, second, buyerC).expect(201);
  await startMode(room, first, {
    operation_id: randomUUID(),
    expected_generation: '1',
    enabled: true,
    capacity: 1,
  }).expect(409);

  let lost = false;
  const send = createInternalClient(room.config.ticketing);
  const unreliable = waitingReconciler(room.store, async (op, options) => {
    const ack = await send(op, options);
    if (!lost && op === permitWrite && options.path.includes(first)) {
      lost = true;
      throw new Error('Se perdió el acuse de instalación después del commit.');
    }
    return ack;
  });
  await settleRoom(room, () => lost, unreliable);
  const offering = (await queueReadAt(room, first, client).expect(200)).body;
  expect(offering).toMatchObject({ state: 'OFFERING', turn_id: null });
  expect((await queueReadAt(room, first, buyerB).expect(200)).body.state).toBe(
    'WAITING',
  );
  const [installed] = await read(
    'SELECT turn_id,valid_until FROM app.mass_permit WHERE event_id=$1',
    [first],
  );
  expect(installed).toBeTruthy();
  const relay = await ticketAt();
  const priorRoom = room;
  handles.delete(priorRoom.listener.server);
  await new Promise((resolve) => priorRoom.listener.server.close(resolve));
  room = await roomFor(relay);
  const concurrent = waitingReconciler(
    room.store,
    createInternalClient(room.config.ticketing),
  );
  await settleRoom(
    room,
    async () => {
      const response = await queueReadAt(room, first, buyerB).expect(200);
      return response.body.state === 'TURNED';
    },
    { once: () => Promise.all([room.worker.once(), concurrent.once()]) },
  );
  const afterA = (await queueReadAt(room, first, client).expect(200)).body;
  const afterB = (await queueReadAt(room, first, buyerB).expect(200)).body;
  expect(afterA).toMatchObject({
    state: 'TURNED',
    turn_id: installed.turn_id,
    valid_until: installed.valid_until.toISOString(),
  });
  expect(Date.parse(afterA.valid_until)).toBeLessThanOrEqual(
    Date.parse(afterB.valid_until),
  );
  expect((await queueReadAt(room, second, buyerC).expect(200)).body.state).toBe(
    'TURNED',
  );
  const started = Date.now();
  await queueLeaveAt(room, first, client).expect(202);
  await settleRoom(
    room,
    async () =>
      (await queueReadAt(room, first, client).expect(200)).body.state ===
      'ABANDONED',
  );
  expect((await queueLeaveAt(room, first, client).expect(202)).body.state).toBe(
    'ABANDONED',
  );
  const c = await queueJoinAt(room, first, buyerC).expect(201);
  expect(c.body.arrival_seq).toBe('3');
  const cancelledBeforeGrant = await queueLeaveAt(room, first, buyerC).expect(
    202,
  );
  expect(cancelledBeforeGrant.body).toMatchObject({
    state: 'ABANDONED',
    turn_id: null,
  });
  expect(
    (await queueJoinAt(room, first, buyerC).expect(201)).body.arrival_seq,
  ).toBe('4');
  stdout.write(
    JSON.stringify({ waitingRevokeObservedMs: Date.now() - started }) + '\n',
  );
}, 55_000);

it('III cerca concesiones tardías y comprueba vínculos y consumo dentro de Ticketing', async () => {
  const room = await roomFor();
  const event = await sellable([zone('A', 6)]);
  const [general] = (await snapshot(event)).zones;
  await startMode(room, event, {
    operation_id: randomUUID(),
    expected_generation: '0',
    enabled: true,
  }).expect(202);
  await settleRoom(
    room,
    async () => (await stateOf(room, event)).mode === 'MASS',
  );
  const permit = {
    turn_id: randomUUID(),
    customer_id: client.id,
    generation: '1',
    arrival_seq: '50000',
  };
  const ask = (kind) =>
    internal(ticketing.api.put(pathFor(permitWrite, event)), wt).send({
      ...permit,
      kind,
      digest: permitDigest(event, { ...permit, kind }),
    });
  await internal(ticketing.api.post(pathFor(permitRead, event)), gt)
    .send({ turn_ids: [] })
    .expect(403);
  expect((await ask('REVOKE').expect(200)).body.state).toBe('REVOKED');
  expect((await ask('GRANT').expect(200)).body.state).toBe('REVOKED');
  await queueJoinAt(room, event, client).expect(201);
  await settleRoom(
    room,
    async () =>
      (await queueReadAt(room, event, client).expect(200)).body.state ===
      'TURNED',
  );
  const issued = (await queueReadAt(room, event, client).expect(200)).body;
  const canonical = {
    id: event,
    state: 'PUBLISHED',
    revision: '2',
    pending: false,
  };
  const bookings = reservations(db, { ttlSeconds: 600 });
  const payload = { lines: [quoteLine(general)] };
  await expect(
    bookings.create(
      canonical,
      other.id,
      payload,
      createBudget(),
      undefined,
      issued.turn_id,
    ),
  ).rejects.toMatchObject({ code: 'TURN_UNAVAILABLE' });
  await expect(
    bookings.create(
      canonical,
      client.id,
      payload,
      createBudget(),
      undefined,
      permit.turn_id,
    ),
  ).rejects.toMatchObject({ code: 'TURN_UNAVAILABLE' });
  await reserveAt(event, payload.lines).expect(409);
  const records = await Promise.all(
    [1, 2].map(() =>
      bookings.create(
        canonical,
        client.id,
        payload,
        createBudget(),
        undefined,
        issued.turn_id,
      ),
    ),
  );
  expect(records[0].id).toBe(records[1].id);
  expect(Date.parse(records[0].expires_at)).toBe(
    Date.parse(issued.valid_until),
  );
  const payment = pay(),
    key = randomUUID();
  await confirmAt(records[0].id, key, payment).expect(409);
  const trace = { correlationId: randomUUID(), requestId: randomUUID() };
  const confirmation = {
    id: records[0].id,
    eventId: event,
    actor: client.id,
    authority: canonical,
    key,
    input: payment,
    trace,
    turn: issued.turn_id,
  };
  const [confirmed, duplicate] = await Promise.all(
    [1, 2].map(() =>
      purchases(db).confirm({ ...confirmation, budget: createBudget() }),
    ),
  );
  expect(confirmed.status).toBe(201);
  expect(duplicate).toEqual(confirmed);
  expect(
    await read(
      'SELECT count(*)::int AS total FROM app.purchase WHERE reservation_id=$1',
      [records[0].id],
    ),
  ).toEqual([{ total: 1 }]);
  const [outcome] = await read(
    'SELECT state FROM app.mass_permit WHERE turn_id=$1',
    [issued.turn_id],
  );
  expect(outcome.state).toBe('CONSUMED');
  await settleRoom(
    room,
    async () =>
      (await queueReadAt(room, event, client).expect(200)).body.state ===
      'COMPLETED',
  );
  const again = await queueJoinAt(room, event, client).expect(201);
  expect(again.body.arrival_seq).toBe('2');
  await settleRoom(
    room,
    async () =>
      (await queueReadAt(room, event, client).expect(200)).body.state ===
      'TURNED',
  );
  const expiration = (await queueReadAt(room, event, client).expect(200)).body;
  await read(
    'UPDATE app.mass_permit SET valid_until=clock_timestamp() WHERE turn_id=$1',
    [expiration.turn_id],
  );
  const started = Date.now();
  await expect(
    bookings.create(
      canonical,
      client.id,
      payload,
      createBudget(),
      undefined,
      expiration.turn_id,
    ),
  ).rejects.toMatchObject({ code: 'TURN_UNAVAILABLE' });
  await settleRoom(
    room,
    async () =>
      (await queueReadAt(room, event, client).expect(200)).body.state ===
      'EXPIRED',
  );
  stdout.write(
    JSON.stringify({ waitingExpiryObservedMs: Date.now() - started }) + '\n',
  );
  const close = randomUUID();
  await operate(event, close, 'TEMPORARY_CLOSE', '2').expect(202);
  await drain();
  await settleRoom(
    room,
    async () => (await stateOf(room, event)).mode === 'CONVENTIONAL',
  );
  expect(
    (await massAdmission(db).status(event, createBudget())).generation,
  ).toBe('2');
  const repeated = await purchases(db).confirm({
    id: records[0].id,
    eventId: event,
    actor: client.id,
    authority: canonical,
    key,
    input: payment,
    budget: createBudget(),
    trace,
    turn: issued.turn_id,
  });
  expect(repeated).toEqual(confirmed);
  const ownerMode = await createInternalClient(room.config.ticketing)(
    massRead,
    {
      path: pathFor(massRead, event),
      correlationId: randomUUID(),
      budget: createBudget(),
    },
  );
  expect(ownerMode.open).toBe(false);
  await waitingRuntime.query(
    "UPDATE app.entry SET terminal_at=clock_timestamp()-interval '31 days' WHERE event_id=$1 AND terminal_at IS NOT NULL",
    { bind: [event] },
  );
  await read(
    "UPDATE app.mass_permit SET terminal_at=clock_timestamp()-interval '31 days' WHERE event_id=$1 AND terminal_at IS NOT NULL",
    [event],
  );
  expect(await room.store.prune()).toBe(2);
  expect(await massAdmission(db).prune()).toBe(2);
  await ask('GRANT').expect(409);
  expect(
    await read('SELECT turn_id FROM app.mass_permit WHERE event_id=$1', [
      event,
    ]),
  ).toEqual([{ turn_id: issued.turn_id }]);

  await operate(event, randomUUID(), 'REOPEN', '2').expect(202);
  await drain();
  await startMode(room, event, {
    operation_id: randomUUID(),
    expected_generation: '2',
    enabled: true,
  }).expect(202);
  await settleRoom(
    room,
    async () => (await stateOf(room, event)).mode === 'MASS',
  );
  const fresh = await queueJoinAt(room, event, client).expect(201);
  expect(fresh.body).toMatchObject({ generation: '3', arrival_seq: '1' });
}, 55_000);

it('III repara todos los acuses de modo perdidos y conserva el cerco de fecha', async () => {
  const room = await roomFor();
  const event = await sellable();
  const [gate] = await read('SELECT * FROM app.event_sale WHERE event_id=$1', [
    event,
  ]);
  const date = {
    operation_id: randomUUID(),
    phase: 'FENCE',
    owner_id: owner.id,
    generation: gate.generation,
    old_revision: '2',
    new_revision: '3',
    old_starts_at: '2027-01-01T18:00:00.000Z',
    starts_at: '2027-01-02T18:00:00.000Z',
  };
  if (gate.refund_starts_at)
    date.old_starts_at = gate.refund_starts_at.toISOString();
  const fence = (body) =>
    internal(ticketing.api.put(pathFor(refundDateFence, event)), ct).send(body);
  await fence(date).expect(200);
  const enable = {
    operation_id: randomUUID(),
    expected_generation: '0',
    enabled: true,
  };
  await startMode(room, event, enable).expect(202);
  await room.worker.once();
  expect(await massAdmission(db).status(event, createBudget())).toMatchObject({
    mode: 'CONVENTIONAL',
  });
  expect((await stateOf(room, event)).mode).toBe('PREPARING');
  await fence({ ...date, phase: 'ABORT' }).expect(200);
  const lost = new Set();
  const contact = createInternalClient(room.config.ticketing);
  const repaired = waitingReconciler(room.store, async (op, options) => {
    const ack = await contact(op, options);
    const kind = options.body?.kind;
    if (
      op === massWrite &&
      options.path.includes(event) &&
      ack.applied &&
      !lost.has(kind)
    ) {
      lost.add(kind);
      throw new Error('Pérdida del acuse después del commit de Ticketing.');
    }
    return ack;
  });
  await settleRoom(room, () => lost.has('OPEN'), repaired, 22);
  expect((await stateOf(room, event)).mode).toBe('PREPARING');
  await queueJoinAt(room, event, client).expect(409);
  await settleRoom(
    room,
    async () => (await stateOf(room, event)).mode === 'MASS',
    repaired,
  );
  const disable = {
    operation_id: randomUUID(),
    expected_generation: '1',
    enabled: false,
  };
  await startMode(room, event, disable).expect(202);
  await settleRoom(room, () => lost.has('STOP'), repaired, 22);
  expect((await stateOf(room, event)).mode).toBe('DRAINING');
  await settleRoom(
    room,
    async () => (await stateOf(room, event)).mode === 'CONVENTIONAL',
    repaired,
  );
  expect(lost).toEqual(new Set(['PREPARE', 'OPEN', 'DRAIN', 'STOP']));
  expect(
    (await startMode(room, event, disable).expect(202)).body,
  ).toMatchObject({ mode: 'CONVENTIONAL', generation: '2' });
  const [receipt] = await read(
    'SELECT count(*)::int AS total FROM app.mass_mode_receipt WHERE event_id=$1',
    [event],
  );
  expect(receipt.total).toBe(4);
  await waitingRuntime.query(
    `UPDATE app.coordination_quota SET admitted_at=array_fill(clock_timestamp(),ARRAY[20]) WHERE singleton`,
  );
  const restarted = queueStore(waitingRuntime);
  expect(await Promise.all([room.store.quota(), restarted.quota()])).toEqual([
    false,
    false,
  ]);
  await delay(1050);
  expect(await restarted.quota()).toBe(true);
}, 55_000);

it('III sostiene el tope propietario de 24 turnos entre dos instancias de Ticketing', async () => {
  const room = await roomFor();
  const event = await sellable();
  await startMode(room, event, {
    operation_id: randomUUID(),
    expected_generation: '0',
    enabled: true,
  }).expect(202);
  await settleRoom(
    room,
    async () => (await stateOf(room, event)).mode === 'MASS',
  );
  const owners = [
    massAdmission(db),
    massAdmission(open(openTicketingDatabase, stack.ticketingRuntime)),
  ];
  const identity = (pos) => ({
    turn_id: randomUUID(),
    customer_id: randomUUID(),
    generation: '1',
    arrival_seq: String(pos),
  });
  function command(instance, record, kind = 'GRANT') {
    const payload = { ...record, kind };
    return instance.permit(
      event,
      { ...payload, digest: permitDigest(event, payload) },
      createBudget(),
    );
  }
  const first = identity(1);
  const proof = await command(owners[0], first);
  expect(proof).toMatchObject({
    state: 'INSTALLED',
    revision: '1',
    installed_revision: '1',
  });
  for (let pos = 2; pos <= 23; pos++)
    await command(owners[pos % 2], identity(pos));
  const contenders = [identity(24), identity(25)];
  const results = await Promise.allSettled(
    contenders.map((record, idx) => command(owners[idx], record)),
  );
  expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(
    1,
  );
  const loser = results.findIndex(({ status }) => status === 'rejected');
  expect(results[loser].reason).toMatchObject({ code: 'CONFLICT' });
  expect(await command(owners[1], first)).toEqual(proof);
  expect(await command(owners[1], first, 'REVOKE')).toMatchObject({
    state: 'REVOKED',
    revision: '2',
  });
  expect(await command(owners[loser], contenders[loser])).toMatchObject({
    state: 'INSTALLED',
  });
  const [summary] = await read(
    "SELECT count(*) FILTER (WHERE state='INSTALLED')::int AS live, count(*)::int AS total FROM app.mass_permit WHERE event_id=$1",
    [event],
  );
  expect(summary).toEqual({ live: 24, total: 25 });
}, 35_000);

const refundPath = (ticket) => '/api/v1/tickets/' + ticket + '/refunds';
const requestRefund = (
  ticket,
  key = randomUUID(),
  token = client.jwt,
  via = gateway,
) => auth(via.api.post(refundPath(ticket)), token).set('Idempotency-Key', key);
const decideRefund = (id, decision = 'APPROVE', token = admin, via = gateway) =>
  auth(via.api.post('/api/v1/admin/refunds/' + id + '/decision'), token).send({
    decision,
    reason: decision === 'APPROVE' ? 'ELIGIBLE' : 'NOT_ELIGIBLE',
  });

async function buyForRefund(event, lines) {
  const held = (await reserveAt(event, lines).expect(201)).body;
  const purchase = (await confirmAt(held.id, randomUUID(), pay()).expect(201))
    .body;
  const tickets = await read(
    'SELECT t.* FROM app.ticket t JOIN app.purchase_line p ON p.id=t.purchase_line_id WHERE p.purchase_id=$1 ORDER BY t.unit_ordinal,t.id',
    [purchase.id],
  );
  return { purchase, tickets };
}

it('III devuelve una unidad GENERAL propia con plazo inclusivo, retención y autorización', async () => {
  const event = await sellable([zone('A', 4)]);
  const [general] = (await snapshot(event)).zones;
  const { purchase, tickets } = await buyForRefund(event, [
    quoteLine(general, 2),
  ]);
  const [first, second] = tickets;
  const stranger = await register('refund-stranger', false);
  const at = new Date(new Date(eventInput.starts_at).getTime() - 86_400_000);
  let instant = at;
  const via = await gatewayAt(
    await ticketAt(ticketConfig, false, db, async () => instant),
  );
  const key = randomUUID();
  await requestRefund(first.id, key, stranger.jwt, via).expect(404);
  await requestRefund(first.id, key, owner.jwt, via).expect(403);
  const alternate = randomUUID();
  const replies = await Promise.all([
    requestRefund(first.id, key, client.jwt, via),
    requestRefund(first.id, alternate, client.jwt, via),
  ]);
  for (const [index, attempt] of replies.entries()) {
    if (attempt.status === 503) {
      expect(attempt.body.code).toBe('DEPENDENCY_UNAVAILABLE');
      replies[index] = await requestRefund(
        first.id,
        index === 0 ? key : alternate,
        client.jwt,
        via,
      ).expect(201);
    }
    expect(replies[index].status).toBe(201);
  }
  const [reply, concurrent] = replies;
  expect(concurrent.body.id).toBe(reply.body.id);
  expectOpenApiResponse(
    openApi('gateway'),
    {
      path: '/api/v1/tickets/{id}/refunds',
      method: 'POST',
      security: [{ UserJwt: [] }],
      status: 201,
      schema: refundRequest.output,
    },
    reply,
  );
  instant = new Date(at.getTime() + 1);
  expect(
    (await requestRefund(second.id, randomUUID(), client.jwt, via).expect(409))
      .body.code,
  ).toBe('REFUND_WINDOW_CLOSED');
  expect(
    (await requestRefund(second.id, key, client.jwt, via).expect(409)).body
      .code,
  ).toBe('IDEMPOTENCY_CONFLICT');
  await decideRefund(reply.body.id, 'REJECT', owner.jwt, via).expect(403);
  await decideRefund(reply.body.id, 'REJECT', admin, via).expect(200);
  instant = at;
  const retry = (
    await requestRefund(first.id, randomUUID(), client.jwt, via).expect(201)
  ).body;
  expect(retry.id).not.toBe(reply.body.id);
  const history = await auth(
    via.api.get(refundPath(first.id)),
    client.jwt,
  ).expect(200);
  expect(
    refundHistory.output
      .parse(history.body)
      .items.map((r) => r.state)
      .sort(),
  ).toEqual(['PENDING', 'REJECTED']);
  await send(event, {
    expected_revision: '1',
    zones: [{ zone_code: 'A', price: '2.00' }],
  }).expect(200);
  const results = await Promise.all([
    decideRefund(retry.id, 'APPROVE', admin, via),
    decideRefund(retry.id, 'APPROVE', admin, via),
  ]);
  expect(results.map((r) => r.status)).toEqual([200, 200]);
  expect(results[0].body.reimbursement).toEqual({
    amount: '1.00',
    currency: 'ARS',
    scale: 2,
  });
  expect(results[0].body).toEqual(results[1].body);
  expect((await snapshot(event)).zones[0].sold_count).toBe(1);
  expect(
    await read(
      'SELECT id,state FROM app.ticket WHERE id=ANY($1::uuid[]) ORDER BY state',
      [tickets.map(({ id }) => id)],
    ),
  ).toEqual([
    { id: second.id, state: 'ACTIVE' },
    { id: first.id, state: 'INVALIDATED' },
  ]);
  expect(
    (
      await auth(
        via.api.get('/api/v1/me/purchases/' + purchase.id),
        client.jwt,
      ).expect(200)
    ).body,
  ).toEqual(purchase);
  await auth(
    via.api.get('/api/v1/admin/refunds?status=APPROVED'),
    admin,
  ).expect(200);
}, 30_000);

it('III cerca la fecha en ambos propietarios y conserva el asiento revendido', async () => {
  const event = await configured([numbered('A')]);
  const editDate = (starts_at) =>
    auth(gateway.api.patch('/api/v1/owner/events/' + event), owner.jwt).send({
      expected_revision: '1',
      starts_at,
    });
  await obscureCommit(
    catalogRuntime,
    'UPDATE app.event SET title',
    false,
    '23514',
    () => editDate('2027-03-01T15:00:00-03:00').expect(409),
  );
  const [aborted] = await read(
    'SELECT state FROM app.refund_date_receipt WHERE event_id=$1',
    [event],
  );
  expect(aborted.state).toBe('ABORTED');
  const edit = await auth(
    gateway.api.patch('/api/v1/owner/events/' + event),
    owner.jwt,
  )
    .send({ expected_revision: '1', starts_at: '2027-02-01T15:00:00-03:00' })
    .expect(200);
  expect(edit.body.revision).toBe('2');
  const [date] = await read(
    'SELECT refund_starts_at,refund_date_revision,refund_date_operation FROM app.event_sale WHERE event_id=$1',
    [event],
  );
  expect(date.refund_starts_at.toISOString()).toBe(edit.body.starts_at);
  expect(date.refund_date_revision).toBe('2');
  expect(date.refund_date_operation).toBeNull();
  await publish(event, randomUUID(), owner.jwt, edit.body.revision).expect(202);
  await drain();
  const inventory = await snapshot(event);
  const [section] = inventory.zones;
  const [seat] = inventory.seats;
  const {
    tickets: [original],
  } = await buyForRefund(event, [quoteLine(section, 1, seat)]);
  const fence = {
    operation_id: randomUUID(),
    owner_id: owner.id,
    generation: inventory.gate[0].generation,
    old_revision: '3',
    new_revision: '4',
    old_starts_at: edit.body.starts_at,
    starts_at: '2027-02-02T18:00:00.000Z',
  };
  const fenceUrl = routePath(refundDateFence, { id: event });
  await internal(ticketing.api.put(fenceUrl), gt)
    .send({ ...fence, phase: 'FENCE' })
    .expect(403);
  await internal(ticketing.api.put(fenceUrl), ct)
    .send({ ...fence, phase: 'FENCE' })
    .expect(200);
  await requestRefund(original.id).expect(503);
  await internal(ticketing.api.put(fenceUrl), ct)
    .send({ ...fence, phase: 'ABORT' })
    .expect(200);
  const replay = await internal(ticketing.api.put(fenceUrl), ct)
    .send({ ...fence, phase: 'FENCE' })
    .expect(200);
  expect(replay.body.state).toBe('ABORTED');
  const {
    body: { id },
  } = await requestRefund(original.id).expect(201);
  const quote = quoteLine(section, 1, seat);
  const [decision, racingReservation] = await Promise.all([
    decideRefund(id),
    reserveAt(event, [quote]),
  ]);
  expect(decision.status).toBe(200);
  expect([201, 409]).toContain(racingReservation.status);
  const held =
    racingReservation.status === 201
      ? racingReservation.body
      : (await reserveAt(event, [quote]).expect(201)).body;
  const confirmed = (await confirmAt(held.id, randomUUID(), pay()).expect(201))
    .body;
  const [resold] = await read(
    'SELECT l.id AS purchase_line_id FROM app.purchase_line l WHERE l.purchase_id=$1',
    [confirmed.id],
  );
  const close = randomUUID();
  const [closing, repeated] = await Promise.all([
    operate(event, close, 'TEMPORARY_CLOSE', '3'),
    decideRefund(id),
  ]);
  expect(closing.status).toBe(202);
  expect(repeated.body).toEqual(decision.body);
  await drain();
  expect((await snapshot(event)).gate[0].gate).toBe('CLOSED');
  await decideRefund(id, 'REJECT').expect(409);
  const [live] = await read(
    'SELECT purchase_line_id,state FROM app.seat_occupancy WHERE seat_id=$1',
    [seat.id],
  );
  expect(live).toEqual({
    purchase_line_id: resold.purchase_line_id,
    state: 'SOLD',
  });
  const [count] = await read(
    'SELECT count(*)::integer AS total FROM app.refund_reimbursement WHERE refund_id=$1',
    [id],
  );
  expect(count.total).toBe(1);
}, 35_000);

it('III exige conciliación durable y revalida cantidades, ordinales e inventario', async () => {
  const event = await sellable([zone('A', 3), zone('B', 3), zone('C', 3)]);
  const zones = (await snapshot(event)).zones;
  const { tickets } = await buyForRefund(
    event,
    zones.map((section) => quoteLine(section)),
  );
  const [valid, invalid, wrongQuantity] = tickets;
  await read(
    'UPDATE app.ticket SET legacy_refund_review=true WHERE id=ANY($1::uuid[])',
    [tickets.map((ticket) => ticket.id)],
  );
  await read('UPDATE app.ticket SET unit_ordinal=2 WHERE id=$1', [invalid.id]);
  await read(
    'UPDATE app.purchase_line SET quantity=2,line_minor=unit_minor*2 WHERE id=$1',
    [wrongQuantity.purchase_line_id],
  );
  const key = randomUUID();
  const pending = await requestRefund(valid.id, key);
  expect(pending.status).toBe(503);
  expect(pending.body.code).toBe('DEPENDENCY_UNAVAILABLE');
  expect(
    await read('SELECT key FROM app.refund_request_key WHERE key=$1', [key]),
  ).toEqual([]);
  const reviews = await refundOperations(db).auditLegacy(100);
  expect(reviews).toEqual(
    expect.arrayContaining([
      { ticket_id: valid.id, outcome: 'MATCHED' },
      { ticket_id: invalid.id, outcome: 'INCONSISTENT' },
      { ticket_id: wrongQuantity.id, outcome: 'INCONSISTENT' },
    ]),
  );
  await requestRefund(invalid.id).expect(409);
  await requestRefund(wrongQuantity.id).expect(409);
  const [validLine] = await read(
    'SELECT r.zone_id FROM app.reservation_line r JOIN app.purchase_line l ON l.reservation_line_id=r.id WHERE l.id=$1',
    [valid.purchase_line_id],
  );
  await read('UPDATE app.zone SET sold_count=2 WHERE id=$1', [
    validLine.zone_id,
  ]);
  await requestRefund(valid.id, key).expect(409);
  expect(
    await read('SELECT sold_count FROM app.zone WHERE id=$1', [
      validLine.zone_id,
    ]),
  ).toEqual([{ sold_count: 2 }]);
  await read('UPDATE app.zone SET sold_count=1 WHERE id=$1', [
    validLine.zone_id,
  ]);
  await requestRefund(valid.id, key).expect(201);
  expect(
    await read('SELECT id,state FROM app.ticket WHERE id=$1', [invalid.id]),
  ).toEqual([{ id: invalid.id, state: 'ACTIVE' }]);
  expect(
    await read('SELECT id FROM app.refund_request WHERE ticket_id=$1', [
      invalid.id,
    ]),
  ).toEqual([]);
}, 25_000);

it('III revierte una conciliación interrumpida y serializa su reanudación con una solicitud', async () => {
  const event = await sellable();
  const [general] = (await snapshot(event)).zones;
  const {
    tickets: [ticket],
  } = await buyForRefund(event, [quoteLine(general)]);
  await read('UPDATE app.ticket SET legacy_refund_review=true WHERE id=$1', [
    ticket.id,
  ]);
  const reconcileDb = open(openTicketingDatabase, stack.ticketingRuntime);
  const reconciler = refundOperations(reconcileDb);
  const receipt = () =>
    read('SELECT outcome FROM app.refund_legacy_review WHERE ticket_id=$1', [
      ticket.id,
    ]);
  const key = randomUUID();
  await obscureCommit(
    reconcileDb,
    'WITH pending AS MATERIALIZED',
    false,
    '23514',
    async () => {
      await expect(reconciler.auditLegacy(100)).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    },
  );
  expect(await receipt()).toEqual([]);
  await requestRefund(ticket.id, key).expect(503);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const reachedTicketLock = Promise.withResolvers();
  const requestQuery = db.query.bind(db);
  const requestProbe = vi
    .spyOn(db, 'query')
    .mockImplementation((statement, options) => {
      if (
        typeof statement === 'string' &&
        statement.startsWith('INSERT INTO app.refund_request_key') &&
        options?.bind?.[2] === ticket.id
      )
        reachedTicketLock.resolve();
      return requestQuery(statement, options);
    });
  const query = reconcileDb.query.bind(reconcileDb);
  const pause = vi
    .spyOn(reconcileDb, 'query')
    .mockImplementation(async (statement, options) => {
      const result = await query(statement, options);
      if (
        typeof statement === 'string' &&
        statement.startsWith('WITH pending AS MATERIALIZED')
      ) {
        entered.resolve();
        await release.promise;
      }
      return result;
    });
  const resuming = reconciler.auditLegacy(100);
  let concurrent;
  try {
    await Promise.race([entered.promise, resuming]);
    expect(await receipt()).toEqual([]);
    concurrent = requestRefund(ticket.id, key).then((reply) => reply);
    const stage = await Promise.race([reachedTicketLock.promise, concurrent]);
    expect(stage).toBeUndefined();
    await waitForLock('INSERT INTO app.refund_request_key');
  } finally {
    release.resolve();
    await resuming;
    pause.mockRestore();
    requestProbe.mockRestore();
  }
  const reply = await concurrent;
  expect(reply.status).toBe(201);
  expect(await receipt()).toEqual([{ outcome: 'MATCHED' }]);
  const repeat = await requestRefund(ticket.id, key).expect(201);
  expect(repeat.body.id).toBe(reply.body.id);
}, 25_000);

it('III revierte o recupera decisión incierta y publica el hecho sin alterar el stream de II', async () => {
  const event = await sellable();
  const [general] = (await snapshot(event)).zones;
  const { purchase, tickets } = await buyForRefund(event, [
    quoteLine(general, 2),
  ]);
  const [first, second] = tickets;
  const a = (await requestRefund(first.id).expect(201)).body.id;
  const b = (await requestRefund(second.id).expect(201)).body.id;
  await obscureCommit(
    db,
    'UPDATE app.refund_request SET state',
    false,
    '23514',
    () => decideRefund(a).expect(409),
  );
  expect(
    await read(
      'SELECT refund_id FROM app.refund_reimbursement WHERE refund_id=$1',
      [a],
    ),
  ).toEqual([]);
  const race = await Promise.all([decideRefund(a), decideRefund(a, 'REJECT')]);
  expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  const result = race.find((r) => r.status === 200);
  const approved = result.body.state === 'APPROVED';
  const recover = approved
    ? b
    : (await requestRefund(first.id).expect(201)).body.id;
  await obscureCommit(
    db,
    'UPDATE app.refund_request SET state',
    true,
    '40003',
    () => decideRefund(recover).expect(504),
  );
  await decideRefund(recover).expect(200);
  if (!approved) await decideRefund(b).expect(200);
  expect((await snapshot(event)).zones[0].sold_count).toBe(0);
  const facts = await read(
    "SELECT event_id,aggregate_id FROM app.refund_outbox WHERE payload->>'purchase_id'=$1",
    [purchase.id],
  );
  expect(facts).toHaveLength(2);
  const broker = await startJetStream({ recommendations: true });
  const nc = await broker.connectAs('infra');
  const publish = natsPublisher(
    broker.settings('ticketing_publisher'),
    'core.ticketing.refund.confirmed.v1',
    'REFUND_EVENTS',
  );
  let lose = true;
  const worker = ticketingRefundOutbox(
    db,
    broker.settings('ticketing_publisher'),
    {
      close: () => publish.close(),
      async publish(fact) {
        refundConfirmed.parse(fact);
        const ack = await publish.publish(fact);
        if (lose) {
          lose = false;
          throw new Error('ACK perdido después de publicar');
        }
        return ack;
      },
    },
  );
  try {
    const manager = await jetstreamManager(nc);
    const before = await manager.streams.info('CORE_EVENTS');
    expect(await worker.poll()).toBeGreaterThanOrEqual(2);
    const dedup = await manager.streams.info('REFUND_EVENTS');
    await read(
      "UPDATE app.refund_outbox SET next_attempt_at=clock_timestamp() WHERE state='PENDING'",
    );
    await worker.poll();
    const after = await manager.streams.info('CORE_EVENTS');
    expect(after.state).toEqual(before.state);
    const stream = await manager.streams.info('REFUND_EVENTS');
    expect(stream.state).toEqual(dedup.state);
    expect(stream.state.messages).toBeGreaterThanOrEqual(2);
    for (const fact of facts)
      expect(
        (
          await read('SELECT state FROM app.refund_outbox WHERE event_id=$1', [
            fact.event_id,
          ])
        )[0].state,
      ).toBe('SENT');
  } finally {
    await publish.close();
    await nc.close();
    await broker.close();
  }
}, 45_000);

it('III conserva señales y ranking de II ante devolución parcial, total y reconstrucción', async () => {
  const event = await sellable();
  const [general] = (await snapshot(event)).zones;
  const { purchase, tickets } = await buyForRefund(event, [
    quoteLine(general, 2),
  ]);
  const broker = await startJetStream({ recommendations: true });
  const nc = await broker.connectAs('infra');
  const payment = natsPublisher(
    broker.settings('ticketing_publisher'),
    'core.ticketing.purchase.confirmed.v1',
  );
  const transport = natsPublisher(
    broker.settings('ticketing_publisher'),
    'core.ticketing.refund.confirmed.v1',
    'REFUND_EVENTS',
  );
  const refundPublisher = ticketingRefundOutbox(
    db,
    broker.settings('ticketing_publisher'),
    transport,
  );
  let recommendationConnection;
  try {
    const passwords = recommendationPasswords;
    await provisionRecommendations(stack.admin, passwords);
    await migrateRecommendations(
      open(openRecommendationsDatabase, {
        ...stack.admin,
        user: 'recommendations_migrator',
        password: passwords[0],
      }),
    );
    const runtime = open(openRecommendationsDatabase, {
      ...stack.admin,
      user: 'recommendations_runtime',
      password: passwords[1],
    });
    const projection = projectionStore(runtime);
    const manager = await jetstreamManager(nc);
    const [stored] = await read(
      'SELECT event_id,aggregate_id,correlation_id,causation_id,occurred_at,payload FROM app.outbox WHERE aggregate_id=$1',
      [purchase.id],
    );
    await payment.publish(
      purchaseConfirmed.parse({
        ...stored,
        type: 'PurchaseConfirmed',
        version: 1,
        occurred_at: stored.occurred_at.toISOString(),
        ...(stored.causation_id === null ? { causation_id: undefined } : {}),
      }),
    );
    const core = await manager.streams.info('CORE_EVENTS');
    await projection.stream({
      created: core.created,
      first: core.state.first_seq,
      last: core.state.last_seq,
    });
    recommendationConnection = await broker.connectAs('recommendations');
    const receive = async () =>
      jetstream(recommendationConnection).consumers.get(
        'CORE_EVENTS',
        'RECOMMENDATIONS',
      );
    const message = await (await receive()).next({ expires: 2500 });
    expect(parseProjectionEvent(message).data.purchase_id).toBe(purchase.id);
    await consumeProjectionMessage(projection, message, core.created);
    const cutoff = new Date(
      stored.occurred_at.getTime() + 60_000,
    ).toISOString();
    const ownerRows = async () => {
      const exact = (connection) => async (sql, bind) =>
        (await connection.query(sql, { bind }))[0];
      const purchases = await ticketingSnapshotSource(exact(db), cutoff, null);
      const catalog = await catalogSnapshotSource(
        exact(catalogRuntime),
        cutoff,
        null,
      );
      return {
        purchase: purchases
          .map(({ record }) => record)
          .filter(({ purchase_id }) => purchase_id === purchase.id),
        catalog: catalog
          .map(({ record }) => record)
          .filter(({ id }) => id === event),
      };
    };
    const reconstruct = async (source) => {
      const generation = await projection.begin(core.created);
      for (const kind of ['purchase', 'catalog'])
        await projection.load(generation, kind, source[kind]);
      await projection.replay(generation);
      expect(await projection.promote(generation, message.seq, true)).toBe(
        true,
      );
      return generation;
    };
    const signals = async (generation) => {
      const [events] = await runtime.query(
        `SELECT c.id,c.category,c.title,c.starts_at,c.state,count(p.purchase_id)::integer AS popularity,
                count(p.purchase_id) FILTER (WHERE p.customer_id=$actor)::text AS purchases
          FROM app.projected_catalog c LEFT JOIN app.projected_purchase p
            ON p.event_id=c.id AND p.generation=c.generation
          WHERE c.generation=$generation AND c.id=$event GROUP BY c.id,c.category,c.title,c.starts_at,c.state`,
        { bind: { generation, event, actor: client.id } },
      );
      return {
        events,
        rank: rankCandidates({
          evaluatedAt: cutoff,
          categories: [],
          history: events.map(({ category, purchases }) => ({
            category,
            purchases,
          })),
          candidates: events.map((row) => ({
            ...row,
            starts_at: row.starts_at.toISOString(),
          })),
        }),
      };
    };
    const original = await ownerRows();
    expect(original.purchase).toHaveLength(1);
    expect(original.catalog).toHaveLength(1);
    const active = await reconstruct(original);
    const before = await signals(active);
    expect(before.events[0]).toMatchObject({ popularity: 1, purchases: '1' });
    expect(before.rank.items).toHaveLength(1);
    const epoch = (await projection.control()).epoch;
    for (const ticket of tickets) {
      const {
        body: { id },
      } = await requestRefund(ticket.id).expect(201);
      await decideRefund(id).expect(200);
      const [fact] = await read(
        'SELECT * FROM app.refund_outbox WHERE aggregate_id=$1',
        [id],
      );
      expect(fact.state).toBe('PENDING');
      await refundPublisher.poll();
      expect((await manager.streams.info('CORE_EVENTS')).state).toEqual(
        core.state,
      );
      await recommendationConnection.close();
      recommendationConnection = await broker.connectAs('recommendations');
      const info = await (await receive()).info();
      expect(info.num_pending).toBe(0);
      expect(await projection.control()).toMatchObject({
        epoch,
        stream_seq: String(message.seq),
        healthy: true,
      });
      expect(await signals(active)).toEqual(before);
      expect(await ownerRows()).toEqual(original);
    }
    const rebuilt = await reconstruct(await ownerRows());
    expect(await signals(rebuilt)).toEqual(before);
  } finally {
    await transport.close();
    await payment.close();
    await recommendationConnection?.close();
    await nc.close();
    await broker.close();
  }
}, 65_000);

it.each([true, false])(
  'G23 reconcilia una ruptura TCP en COMMIT (PostgreSQL respondió: %s)',
  async (after) => {
    const id = await sellable();
    const buyer = await register('g23-commit-' + after, false);
    const general = (await snapshot(id)).zones[0];
    const held = (
      await reserveAt(id, [quoteLine(general)], buyer.jwt).expect(201)
    ).body;
    const link = await interruptCommit(stack.ticketingRuntime, after);
    const connection = openTicketingDatabase(link.connection);
    const key = randomUUID();
    const attempt = pay();
    try {
      const via = await gatewayAt(
        await ticketAt(ticketConfig, false, connection),
      );
      const response = await confirmAt(
        held.id,
        key,
        attempt,
        buyer.jwt,
        via,
      ).expect(504);
      expect(response.body.code).toBe('RESULT_UNKNOWN');
      expect(link.observed()).toBe(
        after ? 'COMMAND_COMPLETE' : 'BEFORE_FORWARD',
      );
    } finally {
      await connection.close();
      await link.close();
    }
    const before = await read(
      'SELECT id FROM app.purchase WHERE reservation_id=$1',
      [held.id],
    );
    expect(before).toHaveLength(after ? 1 : 0);
    const path = reservationPath(held.id) + '/attempts/' + attempt.attemptRef;
    const check = await auth(gateway.api.get(path), buyer.jwt).expect(
      after ? 200 : 404,
    );
    if (after) expect(check.body.purchase_id).toBe(before[0].id);
    else expect(check.body.code).toBe('ATTEMPT_NOT_FOUND');
    const final = (
      await confirmAt(held.id, key, attempt, buyer.jwt).expect(201)
    ).body;
    if (after) expect(final.id).toBe(before[0].id);
    expect(
      (await confirmAt(held.id, key, attempt, buyer.jwt).expect(201)).body,
    ).toEqual(final);
    expect(
      await read('SELECT id FROM app.purchase WHERE reservation_id=$1', [
        held.id,
      ]),
    ).toEqual([{ id: final.id }]);
    expect(
      await read('SELECT event_id FROM app.outbox WHERE aggregate_id=$1', [
        final.id,
      ]),
    ).toHaveLength(1);
    expect((await snapshot(id)).zones[0]).toMatchObject({
      reserved_count: 0,
      sold_count: 1,
      price_minor: '100',
    });
  },
  30_000,
);

const operate = (
  id,
  operationId,
  operation,
  revision,
  payload = {},
  jwt = owner.jwt,
) =>
  auth(gateway.api.put(publicationPath(id, operationId)), jwt).send({
    operation,
    expected_revision: revision,
    payload,
  });

it('G14 cierra, reabre y aplica cambios críticos conservando precios congelados', async () => {
  const id = await sellable();
  const general = (await snapshot(id)).zones[0];
  const held = (await reserveAt(id, [quoteLine(general)]).expect(201)).body;
  const close = randomUUID();
  await operate(id, close, 'TEMPORARY_CLOSE', '2').expect(202);
  await drain();
  expect((await getPublication(id, close).expect(200)).body).toMatchObject({
    phase: 'COMPLETED',
    catalog: { state: 'PUBLISHED', revision: '2' },
    closing: { outcome: 'APPLIED' },
    current: { gate: 'CLOSED', generation: '2' },
  });
  const denial = await confirmAt(held.id, randomUUID(), pay()).expect(409);
  expect(denial.body.code).toBe('SALE_DISABLED');
  await reserveAt(id, [quoteLine(general)]).expect(409);
  const [first] = await catalogSql(
    "SELECT * FROM app.event_intent WHERE event_id=$1 AND operation='PUBLISH'",
    [id],
  );
  const opening = commandFor(first, 'OPEN');
  const old = await internal(
    ticketing.api.put(
      routePath(commandPut, { id, commandId: opening.commandId }),
    ),
    ct,
  )
    .send(opening.command)
    .expect(200);
  expect(old.body).toMatchObject({
    receipt: { outcome: 'APPLIED', generation: '1' },
    current: { gate: 'CLOSED', generation: '2' },
  });
  const late = randomUUID();
  await internal(
    ticketing.api.put(routePath(commandPut, { id, commandId: late })),
    ct,
  )
    .send({
      ...opening.command,
      digest: saleCommandDigest(id, late, opening.command),
    })
    .expect(404);
  const reopen = randomUUID();
  await operate(id, reopen, 'REOPEN', '2').expect(202);
  await drain();
  expect(
    (await getPublication(id, reopen).expect(200)).body.current,
  ).toMatchObject({
    gate: 'OPEN',
    generation: '3',
  });
  const change = randomUUID();
  await send(id, input('1', zone('A', 6, '2.00'))).expect(409);
  await operate(
    id,
    change,
    'CRITICAL_INVENTORY_CHANGE',
    '2',
    input('1', zone('A', 6, '2.00')),
  ).expect(202);
  await drain(publication, 4);
  expect((await getPublication(id, change).expect(200)).body).toMatchObject({
    phase: 'COMPLETED',
    current: { gate: 'OPEN', generation: '4' },
  });
  const purchase = (await confirmAt(held.id, randomUUID(), pay()).expect(201))
    .body;
  expect(purchase.total).toBe('1.00');
  const previous = await commercialSnapshot(id);
  const cancel = randomUUID();
  await operate(id, cancel, 'CANCEL', '2').expect(202);
  await drain();
  const refusal = await operate(id, cancel, 'CANCEL', '2').expect(409);
  expect(refusal.body.code).toBe('EVENT_HAS_CONFIRMED_SALES');
  const after = await commercialSnapshot(id);
  expect(after.intent.phase).toBe('REJECTED');
  expect(after.inventory).toEqual(previous.inventory);
  expect(after.facts).toEqual(previous.facts);
  expect(after.event).toMatchObject({ state: 'PUBLISHED', revision: '2' });
  const finish = randomUUID();
  await operate(id, finish, 'FINISH', '2').expect(202);
  await drain();
  expect((await getPublication(id, finish).expect(200)).body).toMatchObject({
    phase: 'COMPLETED',
    catalog: { state: 'FINISHED', revision: '3' },
    current: { gate: 'CLOSED', generation: '6' },
  });
  await operate(id, randomUUID(), 'REOPEN', '3').expect(409);
  expect(
    await read('SELECT id FROM app.purchase WHERE id=$1', [purchase.id]),
  ).toEqual([{ id: purchase.id }]);
}, 45_000);

it('G14 cancela un borrador sin inventario y no concede apertura a una generación anterior', async () => {
  const id = await createEvent();
  const operationId = randomUUID();
  await operate(id, operationId, 'CANCEL', '1').expect(202);
  await drain();
  const { inventory, facts } = await commercialSnapshot(id);
  expect(inventory.gate).toMatchObject([{ gate: 'CLOSED', generation: '1' }]);
  expect(facts.at(-1).payload).toMatchObject({
    action: 'UPDATED',
    state: 'CANCELLED',
  });
  await operate(id, randomUUID(), 'PUBLISH', '2').expect(409);
  await operate(id, randomUUID(), 'REOPEN', '2').expect(409);
});

it('G14 serializa compra, cancelación, cierre y reserva en ambos órdenes de la puerta', async () => {
  const id = await sellable();
  const general = (await snapshot(id)).zones[0];
  const held = (await reserveAt(id, [quoteLine(general)]).expect(201)).body;
  const reserved = (await reserveAt(id, [quoteLine(general)]).expect(201)).body;
  const blocker = await fixture.transaction();
  let buying, closing;
  const cancelled = randomUUID();
  await operate(id, cancelled, 'CANCEL', '2').expect(202);
  try {
    await read(
      'SELECT id FROM app.zone WHERE id=$1 FOR UPDATE',
      [general.id],
      blocker,
    );
    buying = confirmAt(held.id, randomUUID(), pay()).then(
      (response) => response,
    );
    await waitForLock('SELECT * FROM app.zone WHERE event_id=$1 AND id=$2');
    closing = publication.runOnce();
    await waitForLock(
      'SELECT event_id,owner_id,generation,gate,prepared_revision,authorized_revision,open_evidence,config_revision FROM app.event_sale',
    );
  } finally {
    await blocker.rollback();
  }
  expect((await buying).status).toBe(201);
  await closing;
  expect(
    (await operate(id, cancelled, 'CANCEL', '2').expect(409)).body.code,
  ).toBe('EVENT_HAS_CONFIRMED_SALES');
  expect((await snapshot(id)).gate[0]).toMatchObject({
    gate: 'OPEN',
    generation: '1',
  });

  const operation = randomUUID();
  const lockKey = 81415023;
  await operate(id, operation, 'TEMPORARY_CLOSE', '2').expect(202);
  await read(`
    CREATE FUNCTION app.g14_barrier() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.phase='CLOSE' THEN PERFORM pg_advisory_xact_lock(${lockKey}); END IF;
      RETURN NEW;
    END; $$;
    CREATE TRIGGER g14_barrier BEFORE INSERT ON app.sale_command
      FOR EACH ROW EXECUTE FUNCTION app.g14_barrier();
  `);
  let nextReservation, nextPurchase, worker;
  const hold = await fixture.transaction();
  try {
    await read('SELECT pg_advisory_xact_lock($1)', [lockKey], hold);
    worker = publication.runOnce();
    await waitForLock('INSERT INTO app.sale_command', 'advisory');
    nextReservation = reserveAt(id, [quoteLine(general)]).then(
      (reply) => reply,
    );
    nextPurchase = confirmAt(reserved.id, randomUUID(), pay()).then(
      (reply) => reply,
    );
    await waitForLock(
      'SELECT * FROM app.event_sale WHERE event_id=$1 FOR SHARE',
    );
  } finally {
    await hold.rollback();
    try {
      await Promise.all([worker, nextReservation, nextPurchase]);
    } finally {
      await read(
        'DROP TRIGGER g14_barrier ON app.sale_command; DROP FUNCTION app.g14_barrier()',
      );
    }
  }
  for (const response of [await nextReservation, await nextPurchase])
    expect(response.body.code).toBe('SALE_DISABLED');
  expect((await snapshot(id)).zones[0]).toMatchObject({
    sold_count: 1,
    reserved_count: 1,
    price_minor: '100',
  });
  expect(
    (await getPublication(id, operation).expect(200)).body.current,
  ).toMatchObject({ gate: 'CLOSED', generation: '3' });
  const reopen = randomUUID();
  await operate(id, reopen, 'REOPEN', '2').expect(202);
  await drain();
  expect(
    (await confirmAt(reserved.id, randomUUID(), pay()).expect(201)).body.total,
  ).toBe('1.00');
}, 45_000);

it('G14 preserva el desenlace ganador entre confirmar y expirar y libera una sola vez', async () => {
  const id = await sellable();
  const general = (await snapshot(id)).zones[0];
  const first = (await reserveAt(id, [quoteLine(general)]).expect(201)).body;
  const second = (await reserveAt(id, [quoteLine(general)]).expect(201)).body;
  const worker = expiration(db);
  const blockZone = async () => {
    const lock = await fixture.transaction();
    try {
      await read(
        'SELECT id FROM app.zone WHERE id=$1 FOR UPDATE',
        [general.id],
        lock,
      );
      return lock;
    } catch (error) {
      await lock.rollback();
      throw error;
    }
  };
  const left = await blockZone();
  let buying, expiring;
  try {
    buying = confirmAt(first.id, randomUUID(), pay()).then((reply) => reply);
    await waitForLock('SELECT * FROM app.zone WHERE event_id=$1 AND id=$2');
    expiring = worker.expire({ id: first.id, event_id: id });
    await waitForLock(
      'SELECT * FROM app.reservation WHERE id=$1 AND event_id=$2 FOR UPDATE',
    );
  } finally {
    await left.rollback();
  }
  expect((await buying).status).toBe(201);
  expect(await expiring).toBe(false);
  await read(
    "UPDATE app.reservation SET created_at=clock_timestamp()-interval '2 seconds',expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
    [second.id],
  );
  const right = await blockZone();
  try {
    expiring = worker.expire({ id: second.id, event_id: id });
    await waitForLock('SELECT * FROM app.zone WHERE event_id=$1 AND id=$2');
    buying = confirmAt(second.id, randomUUID(), pay()).then((reply) => reply);
    await waitForLock(
      'SELECT * FROM app.reservation WHERE id=$1 AND customer_id=$2 FOR UPDATE',
    );
  } finally {
    await right.rollback();
  }
  expect(await expiring).toBe(true);
  const denied = await buying;
  expect(denied.status).toBe(409);
  expect(denied.body.code).toBe('RESERVATION_EXPIRED');
  expect(await worker.expire({ id: second.id, event_id: id })).toBe(false);
  expect((await snapshot(id)).zones[0]).toMatchObject({
    sold_count: 1,
    reserved_count: 0,
    price_minor: '100',
  });
}, 25_000);

it('G15 consulta recursos persistidos y bloquea a Cliente, Owner y escrituras de historial', async () => {
  const id = await sellable();
  const general = (await snapshot(id)).zones[0];
  const held = (await reserveAt(id, [quoteLine(general)]).expect(201)).body;
  const sale = (await confirmAt(held.id, randomUUID(), pay()).expect(201)).body;
  const state = await snapshot(id);
  const purchase = await read('SELECT * FROM app.purchase WHERE id=$1', [
    sale.id,
  ]);
  const user = await register('g15-user', false);
  const path = '/api/v1/admin/users/' + user.id;
  const fetch = (route, jwt = admin, via = gateway) =>
    auth(via.api.get(route), jwt);
  for (const query of [adminUsers, adminEvents, adminSales, adminOperations]) {
    for (const jwt of [client.jwt, owner.jwt])
      await fetch(query.path, jwt).expect(403);
  }
  expect((await fetch(path).expect(200)).body).toEqual({
    id: user.id,
    role: 'CLIENT',
    enabled: true,
  });
  await auth(gateway.api.patch(path + '/role'), owner.jwt)
    .send({ role: 'EVENT_OWNER' })
    .expect(403);
  expect((await fetch(path).expect(200)).body.role).toBe('CLIENT');
  await auth(gateway.api.patch(path + '/role'), admin)
    .send({ role: 'EVENT_OWNER' })
    .expect(200);
  expect((await fetch(path).expect(200)).body.role).toBe('EVENT_OWNER');
  const list = await fetch(adminUsers.path + '?limit=1').expect(200);
  const next = await fetch(adminUsers.path)
    .query({ limit: '1', cursor: list.body.next_cursor })
    .expect(200);
  expect(next.body.items[0].id).not.toBe(list.body.items[0].id);
  const sales = await fetch(adminSales.path + '?event_id=' + id).expect(200);
  expect(sales.body.items).toHaveLength(1);
  expect(sales.body.items[0]).toMatchObject({
    id: sale.id,
    event_id: id,
    total: '1.00',
  });
  expectOpenApiResponse(
    openApi('gateway'),
    {
      path: adminSales.path,
      method: 'get',
      security: [{ UserJwt: [] }],
      status: 200,
      schema: adminSales.output,
    },
    sales,
  );
  const ownedEvents = [];
  let cursor;
  do {
    const page = await fetch(adminEvents.path)
      .query({ owner_id: owner.id, ...(cursor ? { cursor } : {}) })
      .expect(200);
    expect(page.body.items.every((event) => event.owner_id === owner.id)).toBe(
      true,
    );
    ownedEvents.push(...page.body.items);
    cursor = page.body.next_cursor;
  } while (cursor && !ownedEvents.some((event) => event.id === id));
  expect(ownedEvents).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id, owner_id: owner.id }),
    ]),
  );
  const diagnostic = await fetch(adminOperations.path).expect(200);
  expect(diagnostic.body).toMatchObject({
    status: 'COMPLETE',
    catalog: { outbox: {} },
    ticketing: { expiration: {} },
  });
  const unavailable = await listen((request) => request.socket.destroy());
  const partial = await fetch(
    adminOperations.path,
    admin,
    await gatewayAt(ticketing, gt, unavailable.origin),
  ).expect(200);
  expect(partial.body).toMatchObject({
    status: 'PARTIAL',
    identity: { available: true },
    catalog: null,
  });
  for (const method of ['patch', 'delete'])
    await auth(
      gateway.api[method](adminSales.path + '/' + sale.id),
      admin,
    ).expect(404);
  expect(
    await read('SELECT * FROM app.purchase WHERE id=$1', [sale.id]),
  ).toEqual(purchase);
  expect(await snapshot(id)).toEqual(state);
}, 35_000);

async function assertGuardHeld(sql, id) {
  await expect(read(sql, [id])).rejects.toMatchObject({
    original: { code: '55P03' },
  });
}

it('Bloque A toma la puerta compartida antes de esperar la zona y reevalúa el reloj al confirmar', async () => {
  const id = await sellable();
  const general = (await snapshot(id)).zones[0];
  let pending;
  const locked = await fixture.transaction();
  try {
    await read(
      'SELECT id FROM app.zone WHERE id=$1 FOR UPDATE',
      [general.id],
      locked,
    );
    pending = reserveAt(id, [quoteLine(general)]).then((reply) => reply);
    await waitForLock('SELECT * FROM app.zone WHERE event_id=$1 AND id=$2');
    await assertGuardHeld(
      'SELECT event_id FROM app.event_sale WHERE event_id=$1 FOR UPDATE NOWAIT',
      id,
    );
  } finally {
    await locked.rollback();
  }
  expect((await pending).status).toBe(201);
  const held = (await reserveAt(id, [quoteLine(general)]).expect(201)).body;
  const gate = await fixture.transaction();
  try {
    await read(
      'SELECT event_id FROM app.event_sale WHERE event_id=$1 FOR UPDATE',
      [id],
      gate,
    );
    pending = confirmAt(held.id, randomUUID(), pay()).then((reply) => reply);
    await waitForLock(
      'SELECT * FROM app.event_sale WHERE event_id=$1 FOR SHARE',
    );
    const unlocked = await read(
      'SELECT id FROM app.reservation WHERE id=$1 FOR UPDATE NOWAIT',
      [held.id],
    );
    expect(unlocked).toEqual([{ id: held.id }]);
  } finally {
    await gate.rollback();
  }
  expect((await pending).status).toBe(201);

  const short = (await reserveAt(id, [quoteLine(general)]).expect(201)).body;
  const blocking = await fixture.transaction();
  try {
    await read(
      'SELECT id FROM app.zone WHERE id=$1 FOR UPDATE',
      [general.id],
      blocking,
    );
    await read(
      "UPDATE app.reservation SET expires_at=clock_timestamp()+interval '200 milliseconds' WHERE id=$1",
      [short.id],
    );
    pending = confirmAt(short.id, randomUUID(), pay()).then((reply) => reply);
    await waitForLock('SELECT * FROM app.zone WHERE event_id=$1 AND id=$2');
    await assertGuardHeld(
      'SELECT id FROM app.reservation WHERE id=$1 FOR UPDATE NOWAIT',
      short.id,
    );
    const [time] = await read(
      'SELECT expires_at>clock_timestamp() AS within_window FROM app.reservation WHERE id=$1',
      [short.id],
    );
    expect(time.within_window).toBe(true);
    await read(
      'SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM expires_at-clock_timestamp()))::float8) FROM app.reservation WHERE id=$1',
      [short.id],
    );
  } finally {
    await blocking.rollback();
  }
  const expired = await pending;
  expect(expired.status).toBe(409);
  expect(expired.body.code).toBe('RESERVATION_EXPIRED');
}, 35000);

it('G10 congela el precio y la vigencia efectiva, valida modalidad y rechaza cotización, rol y estados incompatibles', async () => {
  const id = await sellable([numbered('N'), zone('A', 7)]);
  const current = await snapshot(id);
  const general = current.zones.find((item) => item.mode === 'GENERAL');
  const numberedZone = current.zones.find((item) => item.mode === 'NUMBERED');
  const input = [
    quoteLine(general, 2),
    quoteLine(numberedZone, 1, current.seats[0]),
  ];
  await reserveAt(id, input, owner.jwt).expect(403);
  await reserveAt(id, [{ ...input[1], mode: 'GENERAL' }]).expect(400);
  const reply = await reserveAt(id, input).expect(201);
  expectOpenApiResponse(
    openApi('gateway'),
    {
      path: '/api/v1/events/{id}/reservations',
      method: 'post',
      security: [{ UserJwt: [] }],
      status: 201,
      schema: reserve.output,
    },
    reply,
  );
  const held = reply.body;
  expect(Date.parse(held.expires_at) - Date.parse(held.created_at)).toBe(
    600000,
  );
  expect(held.total).toBe('3.00');
  const [effective] = await read(
    'SELECT EXTRACT(EPOCH FROM expires_at-created_at)::int AS ttl FROM app.reservation WHERE id=$1',
    [held.id],
  );
  expect(effective.ttl).toBe(600);
  const alt = await gatewayAt(
    await ticketAt({ ...ticketConfig, ttlSeconds: 31 }),
  );
  const second = (
    await reserveAt(id, [quoteLine(general)], client.jwt, alt).expect(201)
  ).body;
  expect(Date.parse(second.expires_at) - Date.parse(second.created_at)).toBe(
    31000,
  );
  await send(id, {
    expected_revision: '1',
    zones: [{ zone_code: 'A', price: '2.00' }],
  }).expect(200);
  expect((await reserveAt(id, [input[0]]).expect(409)).body.code).toBe(
    'PRICE_QUOTE_STALE',
  );
  expect(
    (
      await auth(gateway.api.get(reservationPath(held.id)), client.jwt).expect(
        200,
      )
    ).body.total,
  ).toBe('3.00');
  const before = await snapshot(id);
  for (const state of ['DRAFT', 'CANCELLED', 'FINISHED', 'PUBLISHED']) {
    await catalogSql('UPDATE app.event SET state=$2 WHERE id=$1', [id, state]);
    if (state === 'PUBLISHED')
      await read("UPDATE app.event_sale SET gate='CLOSED' WHERE event_id=$1", [
        id,
      ]);
    expect((await reserveAt(id, [input[0]]).expect(409)).body.code).toBe(
      'SALE_DISABLED',
    );
  }
  const closed = await snapshot(id);
  expect({ ...closed, gate: before.gate }).toEqual(before);
  const unpublished = await configured([zone('A', 1)]);
  await catalogSql("UPDATE app.event SET state='PUBLISHED' WHERE id=$1", [
    unpublished,
  ]);
  const unprepared = await snapshot(unpublished);
  expect(
    (await reserveAt(unpublished, [quoteLine(unprepared.zones[0])]).expect(409))
      .body.code,
  ).toBe('SALE_DISABLED');
  expect(await snapshot(unpublished)).toEqual(unprepared);
}, 30000);

it('G10 serializa el último asiento y el último cupo sin bloquear recursos compatibles y revierte una reserva parcial', async () => {
  const id = await sellable([numbered('N'), zone('A', 3), zone('B', 2)]);
  const initial = await snapshot(id);
  const numberedZone = initial.zones.find(({ mode }) => mode === 'NUMBERED');
  const general = initial.zones.find(({ zone_code }) => zone_code === 'A');
  const free = initial.zones.find(({ zone_code }) => zone_code === 'B');
  const second = await register('block-a-buyer', false);
  const seat = quoteLine(numberedZone, 1, initial.seats[0]);
  const race = await Promise.all([
    reserveAt(id, [seat]),
    reserveAt(id, [seat], second.jwt),
  ]);
  expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
  const demand = await Promise.all([
    reserveAt(id, [quoteLine(general, 2)]),
    reserveAt(id, [quoteLine(general, 2)], second.jwt),
  ]);
  expect(demand.map((r) => r.status).sort()).toEqual([201, 409]);
  const independent = await Promise.all([
    reserveAt(id, [quoteLine(free)]),
    reserveAt(id, [quoteLine(numberedZone, 1, initial.seats[1])], second.jwt),
  ]);
  expect(independent.map((r) => r.status)).toEqual([201, 201]);
  const winning = race.find((r) => r.status === 201);
  const alien = race[0].status === 201 ? second.jwt : client.jwt;
  await auth(gateway.api.get(reservationPath(winning.body.id)), alien).expect(
    404,
  );
  const [beforeReservations] = await read(
    'SELECT count(*)::int AS amount FROM app.reservation WHERE event_id=$1',
    [id],
  );
  const before = await snapshot(id);
  await read(`CREATE FUNCTION app.fail_a_reserve() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.zone_id='${general.id}'::uuid THEN RAISE EXCEPTION 'fixture' USING ERRCODE='23514'; END IF; RETURN NEW; END $$`);
  await read(
    'CREATE TRIGGER fail_a_reserve BEFORE INSERT ON app.reservation_line FOR EACH ROW EXECUTE FUNCTION app.fail_a_reserve()',
  );
  try {
    await reserveAt(id, [quoteLine(free), quoteLine(general)]).expect(409);
    expect(await snapshot(id)).toEqual(before);
    expect(
      await read(
        'SELECT count(*)::int AS amount FROM app.reservation WHERE event_id=$1',
        [id],
      ),
    ).toEqual([beforeReservations]);
  } finally {
    await read('DROP TRIGGER fail_a_reserve ON app.reservation_line');
    await read('DROP FUNCTION app.fail_a_reserve()');
  }
}, 35000);

it('G11 libera una sola vez, preserva SOLD y vuelve a encontrar el trabajo revertido', async () => {
  const id = await sellable([numbered('N'), zone('A', 4)]);
  const initial = await snapshot(id);
  const numberedZone = initial.zones.find(({ mode }) => mode === 'NUMBERED');
  const general = initial.zones.find(({ mode }) => mode === 'GENERAL');
  const mixed = [
    quoteLine(general, 2),
    quoteLine(numberedZone, 1, initial.seats[0]),
  ];
  const held = (await reserveAt(id, mixed).expect(201)).body;
  const sold = (
    await reserveAt(id, [quoteLine(numberedZone, 1, initial.seats[1])]).expect(
      201,
    )
  ).body;
  await confirmAt(sold.id, randomUUID(), pay()).expect(201);
  await read(
    "UPDATE app.reservation SET created_at=clock_timestamp()-interval '20 minutes',expires_at=clock_timestamp() WHERE id=$1",
    [held.id],
  );
  const worker = expiration(db);
  const candidate = (await worker.candidates(50)).find(
    (item) => item.id === held.id,
  );
  expect(candidate.lag_seconds).toBeGreaterThanOrEqual(0);
  const before = await snapshot(id);
  await read(`CREATE FUNCTION app.fail_a_expire() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'fixture' USING ERRCODE='23514'; END $$`);
  await read(
    'CREATE TRIGGER fail_a_expire BEFORE DELETE ON app.seat_occupancy FOR EACH ROW EXECUTE FUNCTION app.fail_a_expire()',
  );
  try {
    await expect(worker.expire(candidate)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(await snapshot(id)).toEqual(before);
    expect(
      (
        await read('SELECT state FROM app.reservation WHERE id=$1', [held.id])
      )[0].state,
    ).toBe('HELD');
  } finally {
    await read('DROP TRIGGER fail_a_expire ON app.seat_occupancy');
    await read('DROP FUNCTION app.fail_a_expire()');
  }
  const restarted = expiration(
    open(openTicketingDatabase, stack.ticketingRuntime),
  );
  expect((await restarted.candidates(50)).map((item) => item.id)).toContain(
    held.id,
  );
  const lock = await fixture.transaction();
  let competing;
  try {
    await read(
      'SELECT id FROM app.zone WHERE id=$1 FOR UPDATE',
      [general.id],
      lock,
    );
    competing = [restarted.expire(candidate), worker.expire(candidate)];
    await waitForLock('SELECT * FROM app.zone WHERE event_id=$1 AND id=$2');
    await assertGuardHeld(
      'SELECT event_id FROM app.event_sale WHERE event_id=$1 FOR UPDATE NOWAIT',
      id,
    );
    await assertGuardHeld(
      'SELECT id FROM app.reservation WHERE id=$1 FOR UPDATE NOWAIT',
      held.id,
    );
  } finally {
    await lock.rollback();
  }
  expect((await Promise.all(competing)).sort()).toEqual([false, true]);
  expect(await worker.expire(candidate)).toBe(false);
  const after = await snapshot(id);
  expect(after.occupations).toEqual(
    before.occupations.filter((item) => item.state === 'SOLD'),
  );
  expect(after.zones.find(({ id }) => id === general.id).reserved_count).toBe(
    0,
  );
  expect(
    (await read('SELECT state FROM app.reservation WHERE id=$1', [held.id]))[0]
      .state,
  ).toBe('EXPIRED');
}, 35000);

it('G12 recupera intentos, confirma una sola compra, conserva precio e historial privado y deja el hecho pendiente', async () => {
  const buyer = await register('sale-history-buyer', false);
  const confirm = (id, key, data, jwt = buyer.jwt) =>
    confirmAt(id, key, data, jwt);
  const id = await sellable([zone('A', 5)]);
  const general = (await snapshot(id)).zones[0];
  const held = (
    await reserveAt(id, [quoteLine(general, 2)], buyer.jwt).expect(201)
  ).body;
  const stranger = await register('sale-history-stranger', false);
  const reject = pay('DECLINE_PATH');
  const deniedKey = randomUUID();
  await confirm(held.id, deniedKey, reject, stranger.jwt).expect(404);
  await confirm(held.id, deniedKey, reject).expect(422);
  await confirm(held.id, randomUUID(), reject).expect(422);
  await auth(
    gateway.api.get(
      reservationPath(held.id) + '/attempts/' + reject.attemptRef,
    ),
    buyer.jwt,
  ).expect(200);
  const missing = await auth(
    gateway.api.get(reservationPath(held.id) + '/attempts/' + randomUUID()),
    buyer.jwt,
  ).expect(404);
  expect(missing.body.code).toBe('ATTEMPT_NOT_FOUND');
  const old = await snapshot(id);
  expect(old.zones[0]).toMatchObject({ reserved_count: 2, sold_count: 0 });
  await send(id, {
    expected_revision: '1',
    zones: [{ zone_code: 'A', price: '2.00' }],
  }).expect(200);
  const approval = pay();
  expect(
    (await confirm(held.id, deniedKey, approval).expect(409)).body.code,
  ).toBe('IDEMPOTENCY_CONFLICT');
  expect(
    (
      await confirm(held.id, randomUUID(), {
        ...reject,
        simulationCase: 'APPROVAL_PATH',
      }).expect(409)
    ).body.code,
  ).toBe('ATTEMPT_CONFLICT');
  const broker = 'ticketera-g08-' + randomUUID().slice(0, 12);
  const compose = await readFile(
    new URL('../../../infra/compose.yaml', import.meta.url),
    'utf8',
  );
  const image = /image: (nats:[^\s]+)/.exec(compose)[1];
  dockerG08(['run', '-d', '--name', broker, image, '-js']);
  let response;
  const key = randomUUID();
  try {
    dockerG08(['stop', broker]);
    expect(
      dockerG08(['inspect', '--format', '{{.State.Running}}', broker]),
    ).toBe('false');
    const race = await Promise.all([
      confirm(held.id, key, approval),
      confirm(held.id, key, approval),
    ]);
    for (const item of race) expect(item.status).toBe(201);
    expect(race[0].body).toEqual(race[1].body);
    response = race[0];
  } finally {
    dockerG08(['rm', '-f', broker]);
  }
  expectOpenApiResponse(
    openApi('gateway'),
    {
      path: '/api/v1/reservations/{id}/confirmation',
      method: 'post',
      security: [{ UserJwt: [] }],
      status: 201,
      schema: confirmPurchase.output,
    },
    response,
  );
  const purchase = response.body;
  expect(purchase).toMatchObject({ total: '2.00', ticket_count: '2' });
  const facts = await read('SELECT * FROM app.outbox WHERE aggregate_id=$1', [
    purchase.id,
  ]);
  expect(facts).toHaveLength(1);
  const [fact] = facts;
  expect(fact.state).toBe('PENDING');
  expect(
    purchaseConfirmed.safeParse({
      event_id: fact.event_id,
      type: fact.type,
      version: fact.version,
      aggregate_id: fact.aggregate_id,
      occurred_at: fact.occurred_at.toISOString(),
      correlation_id: fact.correlation_id,
      causation_id: fact.causation_id,
      payload: fact.payload,
    }).success,
  ).toBe(true);
  expect(
    (await confirm(held.id, randomUUID(), pay()).expect(409)).body.code,
  ).toBe('RESERVATION_ALREADY_PURCHASED');
  await read("UPDATE app.event_sale SET gate='CLOSED' WHERE event_id=$1", [id]);
  await catalogSql("UPDATE app.event SET state='FINISHED' WHERE id=$1", [id]);
  const same = (await confirm(held.id, key, approval).expect(201)).body;
  expect(same).toEqual(purchase);
  const unavailable = await listen((req, res) => {
    if (!res.destroyed) req.socket.destroy();
  });
  const disconnected = await gatewayAt(
    await ticketAt({
      ...ticketConfig,
      catalog: { ...ticketConfig.catalog, origin: unavailable.origin },
    }),
  );
  const recovered = await confirmAt(
    held.id,
    key,
    approval,
    buyer.jwt,
    disconnected,
  ).expect(201);
  expect(recovered.body).toEqual(purchase);
  await read(
    "UPDATE app.idempotency SET created_at=clock_timestamp()-interval '26 hours',completed_at=clock_timestamp()-interval '25 hours',retain_until=clock_timestamp()-interval '1 hour' WHERE actor_id=$1 AND key=$2",
    [buyer.id, key],
  );
  expect(await purchases(db).prune(50)).toContainEqual({ actor_id: buyer.id });
  expect((await confirm(held.id, key, approval).expect(201)).body).toEqual(
    purchase,
  );
  const tickets = (
    await auth(gateway.api.get('/api/v1/me/tickets?limit=1'), buyer.jwt).expect(
      200,
    )
  ).body;
  expect(tickets.items).toHaveLength(1);
  expect(tickets.items[0].purchase_id).toBe(purchase.id);
  const page = (
    await auth(
      gateway.api
        .get('/api/v1/me/tickets')
        .query({ cursor: tickets.next_cursor }),
      buyer.jwt,
    ).expect(200)
  ).body;
  expect(page.items).toHaveLength(1);
  expect(page.items[0].id).not.toBe(tickets.items[0].id);
  await auth(
    gateway.api.get('/api/v1/me/tickets/' + tickets.items[0].id),
    stranger.jwt,
  ).expect(404);
  await auth(
    gateway.api.get('/api/v1/me/purchases/' + purchase.id),
    stranger.jwt,
  ).expect(404);
  await auth(
    gateway.api.get(
      reservationPath(held.id) + '/attempts/' + approval.attemptRef,
    ),
    stranger.jwt,
  ).expect(404);
  await auth(gateway.api.get(reservationPath(held.id)), stranger.jwt).expect(
    404,
  );
  expect(
    (
      await auth(gateway.api.get(reservationPath(held.id)), buyer.jwt).expect(
        200,
      )
    ).body.purchase,
  ).toEqual(purchase);
  expect(
    (
      await read('SELECT * FROM app.outbox WHERE aggregate_id=$1', [
        purchase.id,
      ])
    )[0],
  ).toEqual(fact);
  // El broker aislado recibe todos los hechos pendientes de esta suite.
  // El límite se deriva del conjunto durable, incluidos los nuevos recorridos masivos.
  const [{ total: pendingFacts }] = await read(
    "SELECT count(*)::int AS total FROM app.outbox WHERE state<>'SENT'",
  );
  const delivery = await startJetStream({ recommendations: true });
  let consumerConnection,
    recommendationConnection,
    recommendationDb,
    recommendationMigrator;
  try {
    const publisher = ticketingOutbox(
      db,
      delivery.settings('ticketing_publisher'),
    );
    const stop = publisher.start();
    try {
      consumerConnection = await delivery.connectAs('core_integration');
      const consumer = await jetstream(consumerConnection).consumers.get(
        'CORE_EVENTS',
        'CORE_INTEGRATION',
      );
      let received;
      for (let i = 0; i < pendingFacts; i++) {
        const message = await consumer.next({ expires: 2500 });
        expect(message).toBeTruthy();
        const envelope = purchaseConfirmed.parse(message.json());
        expect(message.headers.get('Nats-Msg-Id')).toBe(envelope.event_id);
        expect(await message.ackAck()).toBe(true);
        if (envelope.event_id === fact.event_id) {
          received = envelope;
          break;
        }
      }
      expect(received).toMatchObject({
        event_id: fact.event_id,
        aggregate_id: purchase.id,
        payload: fact.payload,
      });
    } finally {
      await stop();
    }
    expect(
      (
        await read('SELECT state FROM app.outbox WHERE event_id=$1', [
          fact.event_id,
        ])
      )[0].state,
    ).toBe('SENT');
    expect(
      await read('SELECT id FROM app.purchase WHERE reservation_id=$1', [
        held.id,
      ]),
    ).toEqual([{ id: purchase.id }]);

    const passwords = recommendationPasswords;
    await provisionRecommendations(stack.admin, passwords);
    recommendationMigrator = openRecommendationsDatabase({
      ...stack.admin,
      user: 'recommendations_migrator',
      password: passwords[0],
    });
    await migrateRecommendations(recommendationMigrator);
    recommendationDb = openRecommendationsDatabase({
      ...stack.admin,
      user: 'recommendations_runtime',
      password: passwords[1],
    });
    const projection = projectionStore(recommendationDb);
    const generation = await projection.begin();
    recommendationConnection = await delivery.connectAs('recommendations');
    const consumer = await jetstream(recommendationConnection).consumers.get(
      'CORE_EVENTS',
      'RECOMMENDATIONS',
    );
    let recovered;
    for (let i = 0; i < pendingFacts; i++) {
      const message = await consumer.next({ expires: 2500 });
      expect(message).toBeTruthy();
      const parsed = parseProjectionEvent(message);
      if (parsed.id === fact.event_id) {
        await projection.capture(message.seq, parsed);
        message.nak();
        const retry = await consumer.next({ expires: 2500 });
        expect(retry.info.deliveryCount).toBeGreaterThan(1);
        await consumeProjectionMessage(projection, retry);
        recovered = retry.seq;
        break;
      }
      await consumeProjectionMessage(projection, message);
    }
    expect(recovered).toBeTruthy();
    await projection.replay(generation);
    expect(await projection.promote(generation, recovered, true)).toBe(true);
    expect(
      (
        await recommendationDb.query(
          'SELECT purchase_id FROM app.projected_purchase WHERE generation=$generation AND purchase_id=$id',
          { bind: { generation, id: purchase.id } },
        )
      )[0],
    ).toEqual([{ purchase_id: purchase.id }]);
  } finally {
    await consumerConnection?.close();
    await recommendationConnection?.close();
    await recommendationDb?.close();
    await recommendationMigrator?.close();
    delivery.close();
  }
}, 65000);

it('G12 emite compras GENERAL grandes por lotes acotados sin perder ordinales ni duplicar tickets', async () => {
  const id = await sellable([zone('A', 3000), zone('B', 30)]);
  const buyer = await register('bounded-sale-buyer', false);
  const { zones } = await snapshot(id);
  const held = (
    await reserveAt(
      id,
      [
        quoteLine(
          zones.find((item) => item.zone_code === 'A'),
          2049,
        ),
        quoteLine(
          zones.find((item) => item.zone_code === 'B'),
          17,
        ),
      ],
      buyer.jwt,
    ).expect(201)
  ).body;
  await read(`CREATE FUNCTION app.check_ticket_batch() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF (SELECT count(*) FROM issued) > 512 THEN RAISE EXCEPTION 'fixture: lote excesivo'; END IF;
      RETURN NULL;
    END $$`);
  await read(
    'CREATE TRIGGER check_ticket_batch AFTER INSERT ON app.ticket REFERENCING NEW TABLE AS issued FOR EACH STATEMENT EXECUTE FUNCTION app.check_ticket_batch()',
  );
  try {
    const key = randomUUID();
    const input = pay();
    const purchase = (
      await confirmAt(held.id, key, input, buyer.jwt).expect(201)
    ).body;
    expect(purchase.ticket_count).toBe('2066');
    const ordinalRanges = await read(
      'SELECT l.quantity,count(t.id)::int AS issued,min(t.unit_ordinal) AS first,max(t.unit_ordinal) AS last FROM app.purchase_line l JOIN app.ticket t ON t.purchase_line_id=l.id WHERE l.purchase_id=$1 GROUP BY l.id,l.quantity ORDER BY l.quantity',
      [purchase.id],
    );
    expect(ordinalRanges).toEqual([
      { quantity: 17, issued: 17, first: 1, last: 17 },
      { quantity: 2049, issued: 2049, first: 1, last: 2049 },
    ]);
    expect(
      (await confirmAt(held.id, key, input, buyer.jwt).expect(201)).body,
    ).toEqual(purchase);
    expect(
      await read(
        'SELECT count(*)::int AS amount FROM app.outbox WHERE aggregate_id=$1',
        [purchase.id],
      ),
    ).toEqual([{ amount: 1 }]);
  } finally {
    await read('DROP TRIGGER check_ticket_batch ON app.ticket');
    await read('DROP FUNCTION app.check_ticket_batch()');
  }
});

it('G12 revierte una compra GENERAL al agotar el presupuesto de PostgreSQL tras insertar lotes parciales', async () => {
  const id = await sellable([zone('A', 2147483647)]);
  const [general] = (await snapshot(id)).zones;
  const held = (
    await reserveAt(id, [quoteLine(general, 2147483647)]).expect(201)
  ).body;
  const before = await snapshot(id);
  await read('CREATE SEQUENCE app.ticket_batch_probe');
  await read(`CREATE FUNCTION app.delayed_ticket_batch() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF (SELECT count(*) FROM issued) > 512 THEN RAISE EXCEPTION 'fixture: lote excesivo'; END IF;
      PERFORM nextval('app.ticket_batch_probe');
      IF EXISTS (SELECT 1 FROM issued WHERE unit_ordinal > 512) THEN PERFORM pg_sleep(1.5); END IF;
      RETURN NULL;
    END $$`);
  await read(
    'GRANT USAGE ON SEQUENCE app.ticket_batch_probe TO ticketing_runtime',
  );
  await read(
    'CREATE TRIGGER delayed_ticket_batch AFTER INSERT ON app.ticket REFERENCING NEW TABLE AS issued FOR EACH STATEMENT EXECUTE FUNCTION app.delayed_ticket_batch()',
  );
  const key = randomUUID();
  const input = pay();
  try {
    const response = await confirmAt(held.id, key, input).expect(503);
    expect(response.body.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(
      await read(
        'SELECT last_value::int AS batches FROM app.ticket_batch_probe',
      ),
    ).toEqual([{ batches: 2 }]);
    const withoutReply = await gatewayAt(await ticketAt(ticketConfig, 503));
    const lost = await confirmAt(
      held.id,
      key,
      input,
      client.jwt,
      withoutReply,
    ).expect(504);
    expect(lost.body.code).toBe('RESULT_UNKNOWN');
    const correlationId = lost.headers['x-correlation-id'];
    const timeouts = records.filter(
      (record) =>
        record.correlationId === correlationId &&
        record.service === 'ticketing',
    );
    expect(timeouts.map(({ status }) => status)).toEqual([503, 503]);
    expect(new Set(timeouts.map(({ requestId }) => requestId)).size).toBe(2);
    expect(
      await read(
        'SELECT last_value::int AS batches FROM app.ticket_batch_probe',
      ),
    ).toEqual([{ batches: 6 }]);
    expect(await snapshot(id)).toEqual(before);
    expect(
      await read('SELECT state FROM app.reservation WHERE id=$1', [held.id]),
    ).toEqual([{ state: 'HELD' }]);
    expect(
      await read('SELECT id FROM app.payment_attempt WHERE reservation_id=$1', [
        held.id,
      ]),
    ).toEqual([]);
    expect(
      await read('SELECT id FROM app.purchase WHERE reservation_id=$1', [
        held.id,
      ]),
    ).toEqual([]);
    expect(
      await read(
        'SELECT key FROM app.idempotency WHERE actor_id=$1 AND key=$2',
        [client.id, key],
      ),
    ).toEqual([]);
    expect(
      await read(
        'SELECT t.id FROM app.ticket t JOIN app.purchase_line l ON l.id=t.purchase_line_id WHERE l.reservation_id=$1',
        [held.id],
      ),
    ).toEqual([]);
    expect(
      await read(
        "SELECT event_id FROM app.outbox WHERE payload->>'event_id'=$1",
        [id],
      ),
    ).toEqual([]);
  } finally {
    await read('DROP TRIGGER delayed_ticket_batch ON app.ticket');
    await read('DROP FUNCTION app.delayed_ticket_batch()');
    await read('DROP SEQUENCE app.ticket_batch_probe');
  }
  const natural = await internal(
    auth(
      ticketing.api.post(reservationPath(held.id) + '/confirmation'),
      client.jwt,
    ),
    gt,
  )
    .set('Idempotency-Key', key)
    .send(input)
    .expect(503);
  expect(natural.body.code).toBe('DEPENDENCY_UNAVAILABLE');
  expect(await snapshot(id)).toEqual(before);
  expect(
    await read('SELECT state FROM app.reservation WHERE id=$1', [held.id]),
  ).toEqual([{ state: 'HELD' }]);
  expect(
    await read('SELECT key FROM app.idempotency WHERE actor_id=$1 AND key=$2', [
      client.id,
      key,
    ]),
  ).toEqual([]);
  expect(
    await read('SELECT id FROM app.payment_attempt WHERE reservation_id=$1', [
      held.id,
    ]),
  ).toEqual([]);
  expect(
    await read('SELECT id FROM app.purchase WHERE reservation_id=$1', [
      held.id,
    ]),
  ).toEqual([]);
});

it('G12 revierte antes del commit, recupera una respuesta perdida y aísla claves por actor y operación', async () => {
  const id = await sellable([zone('A', 6), zone('B', 3)]);
  const inventory = (await snapshot(id)).zones;
  const general = inventory.find(({ zone_code }) => zone_code === 'A');
  const separateZone = inventory.find(({ zone_code }) => zone_code === 'B');
  const another = await register('sale-scope-stranger', false);
  const held = (await reserveAt(id, [quoteLine(general)]).expect(201)).body;
  const otherHeld = (
    await reserveAt(id, [quoteLine(separateZone)], another.jwt).expect(201)
  ).body;
  const stillHeld = (await reserveAt(id, [quoteLine(general)]).expect(201))
    .body;
  const approval = pay();
  const key = randomUUID();
  const original = await snapshot(id);
  await read(`CREATE FUNCTION app.fail_a_purchase() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'fixture' USING ERRCODE='23514'; END $$`);
  await read(
    'CREATE TRIGGER fail_a_purchase BEFORE INSERT ON app.outbox FOR EACH ROW EXECUTE FUNCTION app.fail_a_purchase()',
  );
  try {
    await confirmAt(held.id, key, approval).expect(409);
    expect(await snapshot(id)).toEqual(original);
    expect(
      await read('SELECT * FROM app.payment_attempt WHERE reservation_id=$1', [
        held.id,
      ]),
    ).toEqual([]);
    expect(
      await read(
        'SELECT key FROM app.idempotency WHERE actor_id=$1 AND key=$2',
        [client.id, key],
      ),
    ).toEqual([]);
    expect(
      await read('SELECT id FROM app.purchase WHERE reservation_id=$1', [
        held.id,
      ]),
    ).toEqual([]);
  } finally {
    await read('DROP TRIGGER fail_a_purchase ON app.outbox');
    await read('DROP FUNCTION app.fail_a_purchase()');
  }
  const dropped = await gatewayAt(await ticketAt(ticketConfig, 201));
  const lost = await confirmAt(
    held.id,
    key,
    approval,
    client.jwt,
    dropped,
  ).expect(504);
  expect(lost.body.code).toBe('RESULT_UNKNOWN');
  const [durable] = await read(
    'SELECT id FROM app.purchase WHERE reservation_id=$1',
    [held.id],
  );
  expect((await confirmAt(held.id, key, approval).expect(201)).body.id).toBe(
    durable.id,
  );
  expect(
    (await confirmAt(otherHeld.id, key, pay(), another.jwt).expect(201)).body
      .id,
  ).not.toBe(durable.id);
  const testOperation = 'ticketing.confirmation.fixture.v2';
  const newScope = await purchases(db).confirm({
    id: stillHeld.id,
    eventId: id,
    actor: client.id,
    authority: { id, state: 'PUBLISHED', revision: '2' },
    key,
    input: pay(),
    budget: createBudget(),
    trace: { requestId: randomUUID(), correlationId: randomUUID() },
    operation: testOperation,
  });
  expect(newScope.status).toBe(201);
  expect(
    await read(
      'SELECT operation FROM app.idempotency WHERE actor_id=$1 AND key=$2 ORDER BY operation',
      [client.id, key],
    ),
  ).toEqual([
    { operation: testOperation },
    { operation: 'ticketing.confirmation.v1' },
  ]);
  expect(
    (
      await read(
        'SELECT count(*)::int AS amount FROM app.purchase WHERE event_id=$1',
        [id],
      )
    )[0].amount,
  ).toBe(3);
}, 50000);

it('G12 deniega intentos nuevos en estados comerciales excluidos o reserva vencida sin alterar compromisos', async () => {
  const id = await sellable();
  const general = (await snapshot(id)).zones[0];
  const held = (await reserveAt(id, [quoteLine(general)]).expect(201)).body;
  const initial = await snapshot(id);
  for (const state of ['DRAFT', 'CANCELLED', 'FINISHED']) {
    await catalogSql('UPDATE app.event SET state=$2 WHERE id=$1', [id, state]);
    expect(
      (await confirmAt(held.id, randomUUID(), pay()).expect(409)).body.code,
    ).toBe('SALE_DISABLED');
  }
  await catalogSql(
    "UPDATE app.event SET state='PUBLISHED',revision=3 WHERE id=$1",
    [id],
  );
  expect(
    (await confirmAt(held.id, randomUUID(), pay()).expect(409)).body.code,
  ).toBe('SALE_DISABLED');
  await catalogSql('UPDATE app.event SET revision=2 WHERE id=$1', [id]);
  await read("UPDATE app.event_sale SET gate='CLOSED' WHERE event_id=$1", [id]);
  expect(
    (await confirmAt(held.id, randomUUID(), pay()).expect(409)).body.code,
  ).toBe('SALE_DISABLED');
  await read("UPDATE app.event_sale SET gate='OPEN' WHERE event_id=$1", [id]);
  await read(
    "UPDATE app.reservation SET created_at=clock_timestamp()-interval '20 minutes',expires_at=clock_timestamp() WHERE id=$1",
    [held.id],
  );
  expect(
    (await confirmAt(held.id, randomUUID(), pay()).expect(409)).body.code,
  ).toBe('RESERVATION_EXPIRED');
  expect(await snapshot(id)).toEqual(initial);
  expect(
    await read('SELECT * FROM app.payment_attempt WHERE reservation_id=$1', [
      held.id,
    ]),
  ).toEqual([]);
  expect(
    await read('SELECT id FROM app.purchase WHERE reservation_id=$1', [
      held.id,
    ]),
  ).toEqual([]);
}, 35000);
it('4.4 rechaza disponibilidad obsoleta de Redis y confirma sobre PostgreSQL durante su caída', async () => {
  const id = await sellable([numbered('A'), zone('B', 3)]);
  const inventory = await snapshot(id);
  const ordered = inventory.zones.find(({ mode }) => mode === 'NUMBERED');
  const general = inventory.zones.find(({ mode }) => mode === 'GENERAL');
  const [sold, expiring] = inventory.seats;
  const first = (await reserveAt(id, [quoteLine(ordered, 1, sold)]).expect(201))
    .body;
  await confirmAt(first.id, randomUUID(), pay()).expect(201);
  const held = (
    await reserveAt(id, [quoteLine(ordered, 1, expiring)]).expect(201)
  ).body;
  await read(
    "UPDATE app.reservation SET created_at=clock_timestamp()-interval '20 minutes',expires_at=clock_timestamp() WHERE id=$1",
    [held.id],
  );
  const redis = await startRedis();
  try {
    const key = 'rc:fixture:inventory:' + id;
    const fixture = JSON.stringify({ free: [sold.id], valid: [held.id] });
    expect(redis.cli('SET', key, fixture, 'EX', '60')).toBe('OK');
    expect(redis.cli('GET', key)).toBe(fixture);
    const before = await snapshot(id);
    const tickets = () =>
      read(
        'SELECT t.id FROM app.ticket t JOIN app.purchase_line l ON l.id=t.purchase_line_id JOIN app.purchase p ON p.id=l.purchase_id WHERE p.event_id=$1 ORDER BY t.id',
        [id],
      );
    const issued = await tickets();
    expect(issued).toHaveLength(1);
    const reject = async () => {
      await reserveAt(id, [quoteLine(ordered, 1, sold)]).expect(409);
      expect(
        (await confirmAt(held.id, randomUUID(), pay()).expect(409)).body.code,
      ).toBe('RESERVATION_EXPIRED');
      expect(await snapshot(id)).toEqual(before);
      expect(await tickets()).toEqual(issued);
      expect(
        await read('SELECT id FROM app.purchase WHERE reservation_id=$1', [
          held.id,
        ]),
      ).toEqual([]);
    };
    await reject();
    redis.stop();
    await reject();
    const available = (await reserveAt(id, [quoteLine(general)]).expect(201))
      .body;
    const idempotency = randomUUID();
    const payment = pay();
    const confirmed = (
      await confirmAt(available.id, idempotency, payment).expect(201)
    ).body;
    expect(
      (await confirmAt(available.id, idempotency, payment).expect(201)).body.id,
    ).toBe(confirmed.id);
    expect(await tickets()).toHaveLength(2);
    expect(
      await read(
        'SELECT reservation_id FROM app.purchase WHERE event_id=$1 ORDER BY reservation_id',
        [id],
      ),
    ).toHaveLength(2);
  } finally {
    redis.close();
  }
}, 40_000);

function newWorker(target = ticketing.origin) {
  return publicationWorkflow(
    publicationStore(catalogRuntime),
    createInternalClient({ origin: target, credential: ct }),
  );
}
function checkPublicReply(reply, method, status) {
  expectOpenApiResponse(
    openApi('gateway'),
    {
      path: '/api/v1/owner/events/{id}/operations/{operationId}',
      method,
      security: [{ UserJwt: [] }],
      status,
      schema: publicationResponse,
    },
    reply,
  );
}

const commandRoute = '/internal/v1/events/{id}/commands/{commandId}';

it('REV-067 conserva el rechazo de B cuando A ya obtuvo autorización y espera fuera de la transacción', async () => {
  const id = await createEvent();
  const operationId = randomUUID();
  const before = await commercialSnapshot(id);
  expect(before.inventory.gate).toEqual([]);
  await publish(id, operationId).expect(202);
  const accepted = await commercialSnapshot(id);
  const { commandId, command } = commandFor(accepted.intent, 'PREPARE');
  const url = routePath(commandPut, { id, commandId });
  await internal(ticketing.api.put(url), gt).send(command).expect(403);
  expect((await commercialSnapshot(id)).inventory.gate).toEqual([]);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const commands = saleCommands(db);
  const delayed = await listen(
    ticketingApp({
      config: ticketConfig,
      inventory: ticketingInventory(db),
      commands: {
        ...commands,
        put(eventId, nextId, body, options) {
          return commands.put(eventId, nextId, body, {
            ...options,
            async authorize(op) {
              const grant = await options.authorize(op);
              entered.resolve(grant.command_id);
              await release.promise;
              return grant;
            },
          });
        },
      },
      destination,
    }),
  );
  const running = newWorker(delayed.origin).runOnce();
  let afterB;
  try {
    expect(await entered.promise).toBe(commandId);
    await publication.runOnce();
    afterB = await commercialSnapshot(id);
    await send(id, input('0', zone('A', 1))).expect(200);
  } finally {
    release.resolve();
    await running;
  }
  const afterA = await commercialSnapshot(id);
  expect({
    outcomeB: afterB.commands[0]?.result.outcome,
    outcomeA: afterA.commands[0]?.result.outcome,
    phase: afterA.intent.results.step,
    state: afterA.event.state,
    generation: afterA.inventory.gate[0].generation,
    prepared_revision: afterA.inventory.gate[0].prepared_revision,
  }).toEqual({
    outcomeB: 'REJECTED',
    outcomeA: 'REJECTED',
    phase: 'REJECTED',
    state: 'DRAFT',
    generation: '0',
    prepared_revision: null,
  });
  expect(afterB.inventory.gate).toEqual([
    {
      event_id: id,
      owner_id: owner.id,
      gate: 'CLOSED',
      generation: '0',
      config_revision: '0',
      authorized_revision: null,
      prepared_revision: null,
      open_evidence: null,
      refund_starts_at: null,
      refund_date_revision: null,
      refund_date_operation: null,
    },
  ]);
  expect(afterB.inventory.zones).toEqual([]);
  expect(afterA.commands).toEqual(afterB.commands);
  expect(afterA.facts).toEqual(before.facts);
  const replay = await internal(ticketing.api.put(url), ct)
    .send(command)
    .expect(200);
  expectOpenApiResponse(
    openApi('ticketing'),
    {
      path: commandRoute,
      method: 'put',
      security: [{ ServiceId: [], ServiceToken: [] }],
      status: 200,
      schema: commandPut.output,
    },
    replay,
  );
  expect(replay.body.receipt).toEqual(afterB.commands[0].result);
  const reply = await getPublication(id, operationId).expect(200);
  checkPublicReply(reply, 'get', 200);
  expect(reply.body.preparation).toEqual(replay.body.receipt);
  const repeated = await publish(id, operationId).expect(200);
  expect(repeated.body).toEqual(reply.body);
  expect(await commercialSnapshot(id)).toEqual(afterA);

  const next = randomUUID();
  await publish(id, next).expect(202);
  await drain();
  const completed = await commercialSnapshot(id);
  expect(completed.event).toMatchObject({ state: 'PUBLISHED', revision: '2' });
  expect(completed.inventory.gate[0]).toMatchObject({
    gate: 'OPEN',
    generation: '2',
    config_revision: '1',
  });
  expect(completed.commands).toHaveLength(3);
  expect(
    completed.commands.find((row) => row.command_id === commandId),
  ).toEqual(afterB.commands[0]);
  expect(completed.facts).toHaveLength(before.facts.length + 1);
});

it('REV-067 conserva el conflicto genérico pendiente y recupera la misma preparación', async () => {
  const id = await configured([zone('A', 1)]);
  const op = randomUUID();
  await publish(id, op).expect(202);
  const original = await commercialSnapshot(id);
  const otherId = await configured([zone('B', 1)]);
  const otherOperation = randomUUID();
  await publish(otherId, otherOperation).expect(202);
  await read('UPDATE app.event_sale SET generation=1 WHERE event_id=$1', [id]);
  const [cycleStart] = await catalogSql('SELECT clock_timestamp() AS observed');
  await publication.runOnce();
  const conflict = await commercialSnapshot(id);
  const [cycleEnd] = await catalogSql('SELECT clock_timestamp() AS observed');
  expect(conflict.intent).toMatchObject({
    phase: 'ACTIVE',
    last_error: 'CONFLICT',
    results: { step: 'PREPARING', attempt: 1 },
  });
  expect(conflict.intent.next_attempt_at).toBeInstanceOf(Date);
  expect(conflict.intent.next_attempt_at.getTime()).toBeGreaterThanOrEqual(
    cycleStart.observed.getTime() + 1000,
  );
  expect(conflict.intent.next_attempt_at.getTime()).toBeLessThan(
    cycleEnd.observed.getTime() + 2000,
  );
  expect((await commercialSnapshot(otherId)).intent.results.step).toBe(
    'PREPARED',
  );
  expect(conflict.commands).toEqual([]);
  expect(conflict.facts).toEqual(original.facts);
  expect((await getPublication(id, op).expect(200)).body).toMatchObject({
    phase: 'PREPARING',
    preparation: null,
  });
  await read('UPDATE app.event_sale SET generation=0 WHERE event_id=$1', [id]);
  await catalogSql(
    'UPDATE app.event_intent SET next_attempt_at=clock_timestamp() WHERE operation_id=$1',
    [op],
  );
  await drain();
  const result = await commercialSnapshot(id);
  expect(result.intent.results.step).toBe('COMPLETED');
  expect(result.intent.command_ids).toEqual(original.intent.command_ids);
  expect(result.commands).toHaveLength(2);
  expect(result.facts).toHaveLength(2);
  expect(
    (await getPublication(otherId, otherOperation).expect(200)).body.phase,
  ).toBe('COMPLETED');
});

it('REV-067 recupera el mismo rechazo cuando se pierden las respuestas HTTP de Ticketing', async () => {
  const id = await createEvent();
  const op = randomUUID();
  await publish(id, op).expect(202);
  const unreachableReply = await ticketAt(ticketConfig, true);
  await newWorker(unreachableReply.origin).runOnce();
  const lost = await commercialSnapshot(id);
  expect(lost.intent).toMatchObject({
    phase: 'ACTIVE',
    last_error: 'RESULT_UNKNOWN',
    results: { step: 'PREPARING' },
  });
  expect(lost.commands).toHaveLength(1);
  expect(lost.commands[0].result.outcome).toBe('REJECTED');
  await send(id, input('0', zone('A', 1))).expect(200);
  await catalogSql(
    'UPDATE app.event_intent SET next_attempt_at=clock_timestamp() WHERE operation_id=$1',
    [op],
  );
  await publication.runOnce();
  const recovered = await commercialSnapshot(id);
  expect(recovered.intent.results.step).toBe('REJECTED');
  expect(recovered.intent.results.preparation).toEqual(lost.commands[0].result);
  expect(recovered.commands).toEqual(lost.commands);
  expect(recovered.event).toEqual(lost.event);
  expect(recovered.facts).toEqual(lost.facts);
  expect(recovered.inventory.gate[0]).toMatchObject({
    gate: 'CLOSED',
    generation: '0',
    config_revision: '1',
    prepared_revision: null,
  });
});

it('REV-067 serializa una configuración inicial válida antes de preparar sin duplicar la puerta', async () => {
  const id = await createEvent();
  const op = randomUUID();
  await publish(id, op).expect(202);
  const prefix = 'INSERT INTO app.event_sale';
  await read(`CREATE FUNCTION app.pause_initial_g081() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_advisory_xact_lock(130681); RETURN NEW; END $$`);
  await read(`CREATE TRIGGER pause_initial_g081 AFTER INSERT ON app.event_sale
    FOR EACH ROW WHEN (NEW.event_id='${id}'::uuid) EXECUTE FUNCTION app.pause_initial_g081()`);
  const blocker = await fixture.transaction();
  let configuration, preparing;
  try {
    await read('SELECT pg_advisory_xact_lock(130681)', [], blocker);
    configuration = send(id, input('0', zone('A', 1))).then((reply) => reply);
    await waitForLock(prefix, 'advisory');
    preparing = publication.runOnce();
    await waitForLock(prefix, 'transactionid');
    await blocker.commit();
    expect((await configuration).status).toBe(200);
    await preparing;
    const state = await commercialSnapshot(id);
    expect(state.inventory.gate).toHaveLength(1);
    expect(state.inventory.gate[0]).toMatchObject({
      gate: 'CLOSED',
      generation: '1',
      config_revision: '1',
      prepared_revision: '2',
    });
    expect(state.inventory.zones[0].capacity).toBe(1);
    expect(state.commands).toHaveLength(1);
    expect(state.commands[0].result.outcome).toBe('APPLIED');
    await drain(publication, 2);
    expect((await getPublication(id, op).expect(200)).body.phase).toBe(
      'COMPLETED',
    );
  } finally {
    if (!blocker.finished) await blocker.rollback();
    try {
      await Promise.all([configuration, preparing]);
    } finally {
      await read('DROP TRIGGER pause_initial_g081 ON app.event_sale');
      await read('DROP FUNCTION app.pause_initial_g081()');
    }
  }
});

async function numberedFixture(id, state, occupation, seat) {
  const target = seat ?? (await snapshot(id)).seats[0];
  const reservationId = randomUUID();
  const lineId = randomUUID();
  await fixture.transaction(async (transaction) => {
    await read(
      "INSERT INTO app.reservation(id,event_id,customer_id,state,created_at,expires_at) VALUES($1,$2,$3,$4,now()-interval '20 minutes',now()-interval '10 minutes')",
      [reservationId, id, client.id, state],
      transaction,
    );
    await read(
      "INSERT INTO app.reservation_line(id,reservation_id,event_id,zone_id,mode,quantity,seat_id,price_revision,unit_minor) VALUES($1,$2,$3,$4,'NUMBERED',1,$5,1,109)",
      [lineId, reservationId, id, target.zone_id, target.id],
      transaction,
    );
    if (occupation)
      await read(
        "INSERT INTO app.seat_occupancy(seat_id,reservation_line_id,state) VALUES($1,$2,'HELD')",
        [target.id, lineId],
        transaction,
      );
  });
  return lineId;
}

it.each([
  ['A · HELD coherente', 'HELD', true, false, true],
  ['B · HELD sin ocupación', 'HELD', false, false, false],
  ['C · CONFIRMED sin SOLD', 'CONFIRMED', false, false, false],
  ['D · CONFIRMED con ocupación HELD', 'CONFIRMED', true, false, false],
  ['E · EXPIRED sin ocupación', 'EXPIRED', false, false, true],
  [
    'F · otra zona disponible con compromiso incompatible',
    'HELD',
    false,
    true,
    false,
  ],
  ['G · HELD y SOLD coherentes con oferta global', 'mixed', true, true, true],
  ['H · EXPIRED con ocupación activa residual', 'EXPIRED', true, true, false],
])('REV-068 %s', async (label, state, occupation, general, accepted) => {
  const seats = numbered('A');
  if (state !== 'mixed' && !(state === 'HELD' && occupation))
    seats.seats = seats.seats.slice(0, 1);
  const id = await configured(general ? [seats, zone('B', 4)] : [seats]);
  if (state === 'mixed') await addCompromises(id, await snapshot(id));
  else await numberedFixture(id, state, occupation);
  const reservations = () =>
    read('SELECT * FROM app.reservation WHERE event_id=$1 ORDER BY id', [id]);
  const prevReservations = await reservations();
  const before = await commercialSnapshot(id);
  const op = randomUUID();
  await publish(id, op).expect(202);
  const intent = (await commercialSnapshot(id)).intent;
  await drain();
  const after = await commercialSnapshot(id);
  const { commandId } = commandFor(intent, 'PREPARE');
  expect({
    phase: after.intent.results.step,
    state: after.event.state,
    gate: after.inventory.gate[0].gate,
    effective: after.inventory.gate[0].generation,
    prepared: after.inventory.gate[0].prepared_revision,
    revision: after.event.revision,
    prepare: after.commands.find(({ command_id }) => command_id === commandId)
      ?.result.outcome,
    facts: after.facts.length - before.facts.length,
  }).toEqual(
    accepted
      ? {
          phase: 'COMPLETED',
          state: 'PUBLISHED',
          gate: 'OPEN',
          effective: '1',
          prepared: '2',
          revision: '2',
          prepare: 'APPLIED',
          facts: 1,
        }
      : {
          phase: 'REJECTED',
          state: 'DRAFT',
          gate: 'CLOSED',
          effective: '0',
          prepared: null,
          revision: '1',
          prepare: 'REJECTED',
          facts: 0,
        },
  );
  expect(after.facts[0]).toEqual(before.facts[0]);
  for (const key of ['zones', 'seats', 'occupations', 'reserved', 'sold'])
    expect(after.inventory[key]).toEqual(before.inventory[key]);
  expect(await reservations()).toEqual(prevReservations);
  expect(after.commands, label).toHaveLength(accepted ? 2 : 1);
});

it.each([
  ['HELD', true],
  ['SOLD', true],
  ['HELD', false],
  ['SOLD', false],
])(
  'REV-068 conserva historial EXPIRED con ocupación posterior %s y oferta en otra zona %s',
  async (occupation, available) => {
    const id = await configured([numbered('A'), zone('B', available ? 4 : 3)]);
    const initial = await snapshot(id);
    const seat = initial.seats[occupation === 'HELD' ? 0 : 1];
    const expiredLine = await numberedFixture(id, 'EXPIRED', false, seat);
    await addCompromises(id, initial);
    const before = await commercialSnapshot(id);
    const history = () =>
      read('SELECT * FROM app.reservation WHERE event_id=$1 ORDER BY id', [id]);
    const reservations = await history();
    const current = before.inventory.occupations.find(
      ({ seat_id }) => seat_id === seat.id,
    );
    expect(current.state).toBe(occupation);
    expect(current.reservation_line_id).not.toBe(expiredLine);
    const historical = before.inventory.reserved.find(
      ({ id: lineId }) => lineId === expiredLine,
    );
    expect(historical.seat_id).toBe(current.seat_id);
    const live = before.inventory.reserved.find(
      ({ id: lineId }) => lineId === current.reservation_line_id,
    );
    const expired = reservations.find(
      ({ id: reservationId }) => reservationId === historical.reservation_id,
    );
    const active = reservations.find(
      ({ id: reservationId }) => reservationId === live.reservation_id,
    );
    expect(expired.state).toBe('EXPIRED');
    expect(active.state).toBe(occupation === 'HELD' ? 'HELD' : 'CONFIRMED');
    expect(expired.expires_at.getTime()).toBeLessThan(
      active.created_at.getTime(),
    );

    await publish(id, randomUUID()).expect(202);
    await drain();
    const after = await commercialSnapshot(id);
    expect(after.intent.results.step).toBe(
      available ? 'COMPLETED' : 'REJECTED',
    );
    expect(after.intent.results.preparation.outcome).toBe(
      available ? 'APPLIED' : 'REJECTED',
    );
    expect(after.inventory.gate[0].gate).toBe(available ? 'OPEN' : 'CLOSED');
    expect(after.event.revision).toBe(available ? '2' : '1');
    expect(after.facts).toHaveLength(available ? 2 : 1);
    for (const key of ['zones', 'seats', 'occupations', 'reserved', 'sold'])
      expect(after.inventory[key]).toEqual(before.inventory[key]);
    expect(await history()).toEqual(reservations);
  },
);

it('G08 verifica autorización, transiciones, acuse histórico y repetición compatible', async () => {
  const id = await configured([zone('A', 2)]);
  const op = randomUUID();
  await publish(id, op, other.jwt).expect(404);
  await publish(id, op, client.jwt).expect(403);
  await publish(id, op, owner.old).expect(401);
  await publish(id, op, owner.jwt, '2').expect(409);
  expect((await commercialSnapshot(id)).intent).toBeUndefined();
  const accepted = await publish(id, op).expect(202);
  checkPublicReply(accepted, 'put', 202);
  checkPublicReply(await publish(id, op, admin).expect(202), 'put', 202);
  const incompatible = await publish(id, op, owner.jwt, '2').expect(409);
  expect(incompatible.body.code).toBe('OPERATION_CONFLICT');
  const pending = await commercialSnapshot(id);
  const { commandId: opening, command: early } = commandFor(
    pending.intent,
    'OPEN',
  );
  const direct = () =>
    internal(
      ticketing.api.put(routePath(commandPut, { id, commandId: opening })),
      ct,
    ).send(early);
  await direct().expect(404);
  await ticketing.api
    .put(routePath(commandPut, { id, commandId: opening }))
    .send(early)
    .expect(401);
  await gateway.api
    .put(routePath(commandPut, { id, commandId: opening }))
    .send(early)
    .expect(404);
  expect(await commercialSnapshot(id)).toEqual(pending);

  await drain(publication, 1);
  const prepared = await commercialSnapshot(id);
  expect(prepared.event).toMatchObject({ state: 'DRAFT', revision: '1' });
  expect(prepared.inventory.gate[0]).toMatchObject({
    gate: 'CLOSED',
    generation: '1',
    prepared_revision: '2',
    config_revision: '1',
  });
  expect(prepared.commands).toHaveLength(1);
  expect(prepared.commands[0].result.outcome).toBe('APPLIED');
  await drain(publication, 1);
  const published = await commercialSnapshot(id);
  expect(published.event).toMatchObject({ state: 'PUBLISHED', revision: '2' });
  expect(published.inventory.gate[0].gate).toBe('CLOSED');
  expect(published.facts).toHaveLength(2);
  expect(published.facts[1]).toMatchObject({
    revision: '2',
    state: 'PENDING',
    payload: { action: 'PUBLISHED', state: 'PUBLISHED' },
  });
  await drain(publication, 1);
  const completed = await getPublication(id, op).expect(200);
  checkPublicReply(completed, 'get', 200);
  expect(completed.body).toMatchObject({
    phase: 'COMPLETED',
    current: { gate: 'OPEN', authorized_revision: '2', prepared_revision: '2' },
  });
  const durable = await commercialSnapshot(id);
  await publish(id, op, admin).expect(200);
  await drain();
  expect(await commercialSnapshot(id)).toEqual(durable);
  expect(durable.intent.requester_id).toBe(owner.id);
  expect(durable.commands).toHaveLength(2);

  await read(
    "UPDATE app.event_sale SET gate='CLOSED',generation=2,prepared_revision=NULL,authorized_revision=NULL,open_evidence=NULL WHERE event_id=$1",
    [id],
  );
  const historic = await direct().expect(200);
  expect(historic.body.receipt).toEqual(completed.body.opening);
  expect(historic.body.current).toMatchObject({
    gate: 'CLOSED',
    generation: '2',
  });
  expect((await getPublication(id, op).expect(200)).body.current.gate).toBe(
    'CLOSED',
  );
  const lookup = await internal(
    ticketing.api.get(routePath(commandGet, { id, commandId: opening })),
    ct,
  ).expect(200);
  expect(lookup.body).toEqual(historic.body);
}, 30_000);

it('AP-191 evalúa disponibilidad de todo el evento bajo la guarda de preparación', async () => {
  const none = { ...numbered('A'), seats: [] };
  const disabled = {
    ...numbered('A'),
    seats: [{ seat_code: 'D', enabled: false }],
  };
  const cases = [
    ['A', [], false],
    ['B', [zone('A', 0)], false],
    ['C', [none], false],
    ['D', [disabled], false],
    ['E', [zone('A', 1)], true],
    ['F', [{ ...numbered('A'), seats: numbered('A').seats.slice(0, 1) }], true],
    ['G', [zone('A', 1), zone('B', 0)], true],
    ['H', [numbered('B'), disabled], true],
    ['I', [zone('B', 1), none], true],
    ['J', [numbered('A'), zone('B', 3)], false, true],
    ['K', [numbered('A'), zone('B', 3), zone('C', 1)], true, true],
    ['L', [zone('A', 1)], true],
    ['M', [numbered('A'), zone('B', 3), zone('C', 1)], false, true],
  ];
  for (const [label, zones, valid, committed] of cases) {
    const id = await configured(zones);
    if (committed) {
      const initial = await snapshot(id);
      await addCompromises(id, {
        ...initial,
        zones: initial.zones.filter(({ zone_code }) => zone_code !== 'C'),
      });
      if (label === 'M')
        await read('UPDATE app.seat SET enabled=false WHERE id=$1', [
          initial.seats[0].id,
        ]);
    }
    if (label === 'L') {
      const original = await snapshot(id);
      const bad = read(
        "INSERT INTO app.zone(id,event_id,zone_code,mode,price_minor,capacity,reserved_count,sold_count) VALUES($1,$2,'invalid','GENERAL',0,1,0,0)",
        [randomUUID(), id],
      );
      await expect(bad).rejects.toMatchObject({ original: { code: '23514' } });
      expect(await snapshot(id)).toEqual(original);
    }
    const before = await snapshot(id);
    const op = randomUUID();
    await publish(id, op).expect(202);
    await drain();
    const result = await commercialSnapshot(id);
    expect(result.intent.phase, label).toBe(valid ? 'COMPLETED' : 'REJECTED');
    expect(result.event.state, label).toBe(valid ? 'PUBLISHED' : 'DRAFT');
    expect(result.event.revision, label).toBe(valid ? '2' : '1');
    expect(result.facts, label).toHaveLength(valid ? 2 : 1);
    if (!valid) {
      expect(result.commands, label).toHaveLength(1);
      expect(result.commands[0].result.outcome, label).toBe('REJECTED');
      if (label === 'A') {
        expect(result.inventory.gate[0], label).toMatchObject({
          gate: 'CLOSED',
          generation: '0',
          config_revision: '0',
          prepared_revision: null,
          authorized_revision: null,
          open_evidence: null,
        });
        expect({ ...result.inventory, gate: [] }, label).toEqual(before);
      } else expect(result.inventory, label).toEqual(before);
    } else
      expect(result.inventory.gate[0], label).toMatchObject({
        gate: 'OPEN',
        generation: '1',
      });
  }
}, 80_000);

it('G08 recupera la autorización y los acuses después de perder sus respuestas', async () => {
  const id = await configured([zone('A', 3)]),
    op = randomUUID();
  const publicationApp = catalogApp({
    config: {
      jwt,
      identity: { origin: identity.origin, credential: ci },
      clients: [
        {
          ...gc,
          permissions: ['catalog:publication:write'],
        },
      ],
    },
    publication,
    destination,
  });
  const droppingCatalog = await listen(publicationApp, 202);
  const uncertain = await publish(
    id,
    op,
    owner.jwt,
    '1',
    await gatewayAt(ticketing, gt, droppingCatalog.origin),
  ).expect(504);
  expect(uncertain.body.code).toBe('RESULT_UNKNOWN');
  const accepted = await commercialSnapshot(id);
  expect(accepted.intent.results.step).toBe('PREPARING');
  await publish(id, op).expect(202);
  expect(await commercialSnapshot(id)).toEqual(accepted);
  const unreachableReply = await ticketAt(ticketConfig, true);
  const interrupted = newWorker(unreachableReply.origin);
  await drain(interrupted, 1);
  const lostPrepare = await commercialSnapshot(id);
  expect(lostPrepare.intent.results.step).toBe('PREPARING');
  expect(lostPrepare.intent.last_error).toBe('RESULT_UNKNOWN');
  expect(lostPrepare.commands).toHaveLength(1);
  expect(lostPrepare.inventory.gate[0].gate).toBe('CLOSED');

  const restoredTicketing = await ticketAt();
  const revived = newWorker(restoredTicketing.origin);
  const [previousUser] = await identityDb.query(
    'SELECT enabled,auth_version FROM app.users WHERE id=$1',
    { bind: [owner.id] },
  );
  try {
    await identityDb.query(
      'UPDATE app.users SET enabled=false,auth_version=auth_version+1 WHERE id=$1',
      { bind: [owner.id] },
    );
    await publish(id, op).expect(401);
    await getPublication(id, op).expect(401);
    await catalogSql(
      'UPDATE app.event_intent SET next_attempt_at=clock_timestamp() WHERE operation_id=$1',
      [op],
    );
    await drain(revived, 2);
    const published = await commercialSnapshot(id);
    expect(published.event.state).toBe('PUBLISHED');
    expect(published.intent.results.step).toBe('PUBLISHED');
    expect(published.commands[0]).toEqual(lostPrepare.commands[0]);
    await drain(interrupted, 1);
    const lostOpen = await commercialSnapshot(id);
    expect(lostOpen.inventory.gate[0].gate).toBe('OPEN');
    expect(lostOpen.intent.results.step).toBe('PUBLISHED');
    expect(lostOpen.intent.last_error).toBe('RESULT_UNKNOWN');
    expect(lostOpen.commands).toHaveLength(2);
    await catalogSql(
      'UPDATE app.event_intent SET next_attempt_at=clock_timestamp() WHERE operation_id=$1',
      [op],
    );
    await drain(revived, 1);
    const recovered = await commercialSnapshot(id);
    expect(recovered.commands).toEqual(lostOpen.commands);
    expect(recovered.intent.results.step).toBe('COMPLETED');
    expect(recovered.intent.requester_id).toBe(lostOpen.intent.requester_id);
    expect(recovered.intent.auth_version).toBe(lostOpen.intent.auth_version);
    expect(recovered.intent.authorized_at).toEqual(
      lostOpen.intent.authorized_at,
    );
    expect(recovered.facts).toEqual(lostOpen.facts);
  } finally {
    await identityDb.query(
      'UPDATE app.users SET enabled=$2,auth_version=$3 WHERE id=$1',
      {
        bind: [owner.id, previousUser[0].enabled, previousUser[0].auth_version],
      },
    );
  }
  const beforeDelivery = await commercialSnapshot(id);
  const terminalReplyLost = await listen(publicationApp, 200);
  const lost = await publish(
    id,
    op,
    owner.jwt,
    '1',
    await gatewayAt(ticketing, gt, terminalReplyLost.origin),
  ).expect(504);
  expect(lost.body.code).toBe('RESULT_UNKNOWN');
  const recovered = await getPublication(id, op).expect(200);
  expect(recovered.body.phase).toBe('COMPLETED');
  expect((await publish(id, op).expect(200)).body).toEqual(recovered.body);
  expect(await commercialSnapshot(id)).toEqual(beforeDelivery);
}, 30_000);

it('G08 revierte la autorización inicial y el commit de publicación cuando PostgreSQL confirma el aborto', async () => {
  const id = await configured([zone('A', 3)]),
    op = randomUUID();
  await catalogSql(`CREATE FUNCTION app.reject_g08_intent() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN RAISE EXCEPTION 'fixture' USING ERRCODE='23514'; END $$`);
  await catalogSql(
    'CREATE TRIGGER reject_g08_intent BEFORE INSERT ON app.event_intent FOR EACH ROW EXECUTE FUNCTION app.reject_g08_intent()',
  );
  try {
    const before = await commercialSnapshot(id);
    await publish(id, op).expect(500);
    expect(await commercialSnapshot(id)).toEqual(before);
  } finally {
    await catalogSql('DROP TRIGGER reject_g08_intent ON app.event_intent');
    await catalogSql('DROP FUNCTION app.reject_g08_intent()');
  }
  await publish(id, op).expect(202);
  await drain(publication, 1);
  const prepared = await commercialSnapshot(id);
  await catalogSql(`CREATE FUNCTION app.reject_g08_publish() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN IF NEW.state='PUBLISHED' THEN RAISE EXCEPTION 'fixture' USING ERRCODE='23514'; END IF; RETURN NULL; END $$`);
  await catalogSql(
    'CREATE CONSTRAINT TRIGGER reject_g08_publish AFTER UPDATE ON app.event DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.reject_g08_publish()',
  );
  try {
    await drain(publication, 1);
    const rolledBack = await commercialSnapshot(id);
    expect(rolledBack.event).toEqual(prepared.event);
    expect(rolledBack.facts).toEqual(prepared.facts);
    expect(rolledBack.commands).toEqual(prepared.commands);
    expect(rolledBack.inventory).toEqual(prepared.inventory);
    expect(rolledBack.intent.results.step).toBe('PREPARED');
  } finally {
    await catalogSql('DROP TRIGGER reject_g08_publish ON app.event');
    await catalogSql('DROP FUNCTION app.reject_g08_publish()');
  }
  await catalogSql(
    'UPDATE app.event_intent SET next_attempt_at=clock_timestamp() WHERE operation_id=$1',
    [op],
  );
  await drain(publication, 1);
  const published = await commercialSnapshot(id);
  expect(published.intent.results.step).toBe('PUBLISHED');
  await read(`CREATE FUNCTION app.reject_g08_open() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN IF NEW.phase='OPEN' THEN RAISE EXCEPTION 'fixture' USING ERRCODE='23514'; END IF; RETURN NULL; END $$`);
  await read(
    'CREATE CONSTRAINT TRIGGER reject_g08_open AFTER INSERT ON app.sale_command DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.reject_g08_open()',
  );
  try {
    await drain(publication, 1);
    const rolledBack = await commercialSnapshot(id);
    expect(rolledBack.event).toEqual(published.event);
    expect(rolledBack.facts).toEqual(published.facts);
    expect(rolledBack.commands).toEqual(published.commands);
    expect(rolledBack.inventory).toEqual(published.inventory);
    expect(rolledBack.intent.results.step).toBe('PUBLISHED');
    expect(rolledBack.intent.last_error).toBe('CONFLICT');
  } finally {
    await read('DROP TRIGGER reject_g08_open ON app.sale_command');
    await read('DROP FUNCTION app.reject_g08_open()');
  }
  await catalogSql(
    'UPDATE app.event_intent SET next_attempt_at=clock_timestamp() WHERE operation_id=$1',
    [op],
  );
  await drain(publication, 1);
  const reply = await getPublication(id, op).expect(200);
  expect(reply.body.phase).toBe('COMPLETED');
  expect(reply.body.current.gate).toBe('OPEN');
}, 25_000);

async function obscureCommit(connection, statementPrefix, durable, code, act) {
  const query = connection.query.bind(connection);
  let reachedCommit = false;
  const spy = vi
    .spyOn(connection, 'query')
    .mockImplementation(async (statement, options) => {
      const result = await query(statement, options);
      if (
        typeof statement === 'string' &&
        statement.startsWith(statementPrefix)
      ) {
        const transaction = options.transaction;
        const commit = transaction.commit.bind(transaction);
        transaction.commit = async () => {
          reachedCommit = true;
          if (durable) await commit();
          else await transaction.rollback();
          throw Object.assign(
            new Error('Confirmación ocultada por la prueba'),
            {
              original: { code },
            },
          );
        };
      }
      return result;
    });
  try {
    const result = await act();
    expect(reachedCommit).toBe(true);
    return result;
  } finally {
    spy.mockRestore();
  }
}

it.each([
  { label: 'sin efecto durable', durable: false, code: '08006' },
  { label: 'con efecto durable', durable: true, code: '40003' },
])(
  'AP-193 reconcilia COMMIT indeterminado $label en los cuatro puntos',
  async ({ durable, code }) => {
    const id = await configured([zone('A', 3)]);
    const op = randomUUID();
    const before = await commercialSnapshot(id);
    const uncertain = await obscureCommit(
      catalogRuntime,
      'INSERT INTO app.event_intent',
      durable,
      code,
      () => publish(id, op).expect(504),
    );
    expect(uncertain.body.code).toBe('RESULT_UNKNOWN');
    const afterAcceptance = await commercialSnapshot(id);
    if (durable) {
      expect(afterAcceptance.intent.operation_id).toBe(op);
      expect(afterAcceptance.intent.results.step).toBe('PREPARING');
    } else expect(afterAcceptance).toEqual(before);
    await publish(id, op).expect(202);
    const accepted = await commercialSnapshot(id);
    expect(accepted.event).toMatchObject({
      revision: '1',
      coordination_sequence: '1',
    });
    expect(accepted.intent.operation_id).toBe(op);
    expect(accepted.facts).toEqual(before.facts);
    if (durable) expect(accepted).toEqual(afterAcceptance);

    const putCommand = async (phase) => {
      const { commandId, command } = commandFor(accepted.intent, phase);
      const url = routePath(commandPut, { id, commandId });
      const response = await obscureCommit(
        db,
        'INSERT INTO app.sale_command',
        durable,
        code,
        () => internal(ticketing.api.put(url), ct).send(command).expect(504),
      );
      expect(response.body.code).toBe('RESULT_UNKNOWN');
      const state = await commercialSnapshot(id);
      const readReceipt = internal(ticketing.api.get(url), ct);
      if (durable) {
        const reply = await readReceipt.expect(200);
        expect(reply.body.receipt.command_id).toBe(commandId);
        expect(reply.body.receipt).toEqual(
          state.commands.find((entry) => entry.command_id === commandId).result,
        );
      } else {
        await readReceipt.expect(404);
        expect(
          state.commands.some((entry) => entry.command_id === commandId),
        ).toBe(false);
      }
      return state;
    };

    const preparation = await putCommand('PREPARE');
    expect(preparation.event).toEqual(accepted.event);
    expect(preparation.facts).toEqual(accepted.facts);
    expect(preparation.inventory.gate[0]).toMatchObject({
      gate: 'CLOSED',
      generation: durable ? '1' : '0',
      prepared_revision: durable ? '2' : null,
    });
    await drain(publication, 1);
    const prepared = await commercialSnapshot(id);
    expect(prepared.intent.results.step).toBe('PREPARED');
    expect(prepared.commands).toHaveLength(1);
    if (durable) expect(prepared.commands).toEqual(preparation.commands);

    await obscureCommit(
      catalogRuntime,
      "UPDATE app.event SET state='PUBLISHED'",
      durable,
      code,
      () => drain(publication, 1),
    );
    const commercial = await commercialSnapshot(id);
    expect(commercial.inventory).toEqual(prepared.inventory);
    expect(commercial.commands).toEqual(prepared.commands);
    expect(commercial.intent.results.step).toBe(
      durable ? 'PUBLISHED' : 'PREPARED',
    );
    if (durable) {
      expect(commercial.event).toMatchObject({
        state: 'PUBLISHED',
        revision: '2',
      });
      expect(commercial.facts).toHaveLength(2);
    } else {
      expect(commercial.event).toEqual(prepared.event);
      expect(commercial.facts).toEqual(prepared.facts);
      expect(commercial.intent.last_error).toBe('RESULT_UNKNOWN');
      await catalogSql(
        'UPDATE app.event_intent SET next_attempt_at=clock_timestamp() WHERE operation_id=$1',
        [op],
      );
      await drain(publication, 1);
    }
    const published = await commercialSnapshot(id);
    expect(published.intent.results.step).toBe('PUBLISHED');
    expect(published.event).toMatchObject({
      state: 'PUBLISHED',
      revision: '2',
    });
    expect(published.facts).toHaveLength(2);
    if (durable) expect(published.facts).toEqual(commercial.facts);

    const opening = await putCommand('OPEN');
    expect(opening.inventory.gate[0]).toMatchObject({
      gate: durable ? 'OPEN' : 'CLOSED',
      generation: '1',
      prepared_revision: '2',
      authorized_revision: durable ? '2' : null,
      config_revision: '1',
    });
    expect(opening.facts).toEqual(published.facts);
    await drain(publication, 1);
    const complete = await commercialSnapshot(id);
    expect(complete.intent.results.step).toBe('COMPLETED');
    expect(complete.intent.command_ids).toEqual(accepted.intent.command_ids);
    expect(complete.intent.authorized_at).toEqual(
      accepted.intent.authorized_at,
    );
    expect(complete.inventory.gate[0].gate).toBe('OPEN');
    expect(complete.event).toEqual(published.event);
    expect(complete.facts).toEqual(published.facts);
    expect(complete.commands).toHaveLength(2);
    if (durable) expect(complete.commands).toEqual(opening.commands);
    expect((await publish(id, op).expect(200)).body.phase).toBe('COMPLETED');
    expect(await commercialSnapshot(id)).toEqual(complete);
  },
  35_000,
);

it('G08 prepara según el orden real de la puerta frente a la configuración local concurrente', async () => {
  for (const prepareFirst of [false, true]) {
    const id = await configured([zone('A', prepareFirst ? 1 : 0)]),
      op = randomUUID();
    await publish(id, op).expect(202);
    const blocker = await fixture.transaction();
    const change = () =>
      send(id, input('1', zone('A', prepareFirst ? 2 : 1))).then(
        (reply) => reply,
      );
    const worker = () => publication.runOnce();
    const configPrefix = 'SELECT * FROM app.event_sale';
    const commandPrefix =
      'SELECT event_id,owner_id,generation,gate,prepared_revision,authorized_revision,open_evidence,config_revision FROM app.event_sale';
    let configuredReply, commandResult;
    try {
      await read(
        'SELECT event_id FROM app.event_sale WHERE event_id=$1 FOR UPDATE',
        [id],
        blocker,
      );
      if (prepareFirst) {
        commandResult = worker();
        await waitForLock(commandPrefix);
        configuredReply = change();
        await waitForLock(configPrefix);
      } else {
        configuredReply = change();
        await waitForLock(configPrefix);
        commandResult = worker();
        await waitForLock(commandPrefix);
      }
      await blocker.commit();
    } finally {
      if (!blocker.finished) await blocker.rollback();
    }
    await commandResult;
    const response = await configuredReply;
    expect(response.status).toBe(prepareFirst ? 409 : 200);
    if (prepareFirst)
      expect(response.body.code).toBe('CRITICAL_CHANGE_REQUIRES_OPERATION');
    const prepared = await commercialSnapshot(id);
    expect(prepared.inventory.zones[0].capacity).toBe(1);
    expect(prepared.inventory.gate[0]).toMatchObject({
      gate: 'CLOSED',
      generation: '1',
      config_revision: prepareFirst ? '1' : '2',
    });
    const configRevision = prepared.inventory.gate[0].config_revision;
    await send(id, input(configRevision, zone('A', 1, '2.00'))).expect(200);
    await drain(publication, 2);
    await getPublication(id, op).expect(200);
    const opened = await commercialSnapshot(id);
    expect(opened.inventory.gate[0]).toMatchObject({
      gate: 'OPEN',
      generation: '1',
      config_revision: (BigInt(configRevision) + 1n).toString(),
      prepared_revision: '2',
      authorized_revision: '2',
    });
    expect(opened.inventory.zones[0]).toMatchObject({
      capacity: 1,
      price_minor: '200',
      price_revision: '2',
    });
  }
}, 25_000);

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) =>
    server.listen(0, '127.0.0.1', resolve).once('error', reject),
  );
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function runService(file, vars) {
  const child = spawn(execPath, [file], {
    env: { ...env, ...vars },
    stdio: 'ignore',
    windowsHide: true,
  });
  const finished = once(child, 'exit');
  const origin = 'http://127.0.0.1:' + vars.PORT;
  const api = supertest(origin);
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await finished;
  }
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null)
        throw new Error('Falló proceso de integración ' + file);
      try {
        if ((await api.get('/health/live').timeout(300)).status === 200)
          return { api, origin, stop, pid: child.pid };
      } catch {
        // El proceso aún no escucha.
      }
      await delay(100);
    }
    throw new Error('No respondió el proceso ' + file);
  } catch (error) {
    await stop();
    throw error;
  }
}
function serviceVars(prefix, dbConfig, port, serviceToken) {
  return {
    PORT: String(port),
    [prefix + '_DB_HOST']: dbConfig.host,
    [prefix + '_DB_PORT']: String(dbConfig.port),
    [prefix + '_RUNTIME_PASSWORD']: dbConfig.password,
    [prefix + '_JWT_ISSUER']: jwt.issuer,
    [prefix + '_JWT_AUDIENCE']: jwt.audience,
    [prefix + '_JWT_PUBLIC_KEYS']: JSON.stringify(jwt.keys),
    [prefix + '_IDENTITY_ORIGIN']: identity.origin,
    [prefix + '_IDENTITY_SERVICE_TOKEN']: serviceToken.token,
  };
}
function dockerG08(args) {
  const reply = spawnSync('docker', args, {
    encoding: 'utf8',
    timeout: 90_000,
    windowsHide: true,
  });
  if (reply.status !== 0)
    throw new Error('Error de Docker en el ensayo NATS G08: ' + args[0]);
  return reply.stdout.trim();
}

it('G08 reanuda tras reiniciar procesos reales de Catalog y Ticketing con NATS detenido', async () => {
  const id = await configured([zone('A', 2)]),
    op = randomUUID();
  const cp = await freePort(),
    tp = await freePort();
  const corigin = 'http://127.0.0.1:' + cp,
    torigin = 'http://127.0.0.1:' + tp;
  const catVars = {
    ...serviceVars('CATALOG', stack.catalogRuntime, cp, ci),
    CATALOG_TICKETING_ORIGIN: torigin,
    CATALOG_TICKETING_SERVICE_TOKEN: ct.token,
    CATALOG_INTERNAL_CLIENTS: JSON.stringify([
      {
        ...gc,
        permissions: ['catalog:publication:write', 'catalog:publication:read'],
      },
      {
        ...tc,
        permissions: [
          'catalog:inventory:authority',
          'catalog:command:authorize',
        ],
      },
    ]),
  };
  const tickVars = {
    ...serviceVars('TICKETING', stack.ticketingRuntime, tp, ti),
    TICKETING_CATALOG_ORIGIN: corigin,
    TICKETING_CATALOG_SERVICE_TOKEN: tc.token,
    TICKETING_INTERNAL_CLIENTS: JSON.stringify([
      {
        ...ct,
        permissions: [
          'ticketing:command:write',
          'ticketing:command:read',
          'ticketing:sale:read',
        ],
      },
    ]),
  };
  const compose = await readFile(
    new URL('../../../infra/compose.yaml', import.meta.url),
    'utf8',
  );
  const image = /image: (nats:[^\s]+)/.exec(compose)?.[1];
  expect(image).toBeDefined();
  const broker = 'ticketera-g08-' + randomUUID().slice(0, 12);
  let startedBroker = false;
  let firstCat, firstTick, nextCat, nextTick, privilegeChanged;
  const [privilege] = await identityDb.query(
    'SELECT role,auth_version FROM app.users WHERE id=$1',
    { bind: [owner.id] },
  );
  try {
    dockerG08(['run', '-d', '--name', broker, image, '-js']);
    startedBroker = true;
    expect(
      dockerG08(['inspect', '--format', '{{.State.Running}}', broker]),
    ).toBe('true');
    dockerG08(['stop', broker]);
    expect(
      dockerG08(['inspect', '--format', '{{.State.Running}}', broker]),
    ).toBe('false');
    firstCat = await runService('services/catalog/src/server.js', catVars);
    firstTick = await runService('services/ticketing/src/server.js', tickVars);
    await firstTick.stop(); // La intención se acepta sin que Ticketing pueda responder.
    const publicEntry = await gatewayAt(ticketing, gt, corigin);
    await publish(id, op, owner.jwt, '1', publicEntry).expect(202);
    const initial = await commercialSnapshot(id);
    expect(initial.intent.results.step).toBe('PREPARING');
    expect(initial.commands).toHaveLength(0);
    await firstCat.stop();
    await identityDb.query(
      "UPDATE app.users SET role='CLIENT',auth_version=auth_version+1 WHERE id=$1",
      { bind: [owner.id] },
    );
    privilegeChanged = true;
    nextCat = await runService('services/catalog/src/server.js', catVars);
    nextTick = await runService('services/ticketing/src/server.js', tickVars);
    expect(nextCat.pid).not.toBe(firstCat.pid);
    expect(nextTick.pid).not.toBe(firstTick.pid);
    await getPublication(id, op, owner.jwt, publicEntry).expect(401);
    const fresh = await gateway.api
      .post('/api/v1/auth/login')
      .send({ email: 'g07-owner@example.invalid', password })
      .expect(200);
    await getPublication(id, op, fresh.body.token, publicEntry).expect(403);
    let state;
    for (let i = 0; i < 90; i++) {
      state = (await getPublication(id, op, admin, publicEntry).expect(200))
        .body;
      if (state.phase === 'COMPLETED') break;
      await delay(150);
    }
    expect(state).toMatchObject({
      phase: 'COMPLETED',
      current: { gate: 'OPEN' },
    });
    const recovered = await commercialSnapshot(id);
    expect(recovered.intent.command_ids).toEqual(initial.intent.command_ids);
    expect(recovered.intent.authorized_at).toEqual(
      initial.intent.authorized_at,
    );
    expect(recovered.intent.requester_role).toBe('EVENT_OWNER');
    expect(recovered.intent.auth_version).toBe(initial.intent.auth_version);
    expect(recovered.commands).toHaveLength(2);
    expect(recovered.facts).toHaveLength(2);
    expect(recovered.facts[1]).toMatchObject({
      state: 'PENDING',
      payload: { action: 'PUBLISHED' },
    });
    expect(
      dockerG08(['inspect', '--format', '{{.State.Running}}', broker]),
    ).toBe('false');
  } finally {
    try {
      await Promise.all([
        firstCat?.stop(),
        firstTick?.stop(),
        nextCat?.stop(),
        nextTick?.stop(),
      ]);
    } finally {
      if (privilegeChanged)
        await identityDb.query(
          'UPDATE app.users SET role=$2,auth_version=$3 WHERE id=$1',
          { bind: [owner.id, privilege[0].role, privilege[0].auth_version] },
        );
      if (startedBroker) dockerG08(['rm', '-f', broker]);
    }
  }
}, 60_000);

it('G08 preserva pruebas de alcance, exclusión y consultas cuando la autoridad o la puerta cambian', async () => {
  const id = await configured([zone('A', 2)]),
    op = randomUUID(),
    alien = await configured([zone('B', 1)]);
  const accepted = await publish(id, op).expect(202);
  const stale = await gatewayAt(
    ticketing,
    gt,
    catalog.origin,
    () => Date.now() + 1_000_000,
  );
  await getPublication(id, op, owner.jwt, stale).expect(401);
  await publish(alien, op).expect(409);
  await publish(id, randomUUID()).expect(409);
  const initial = await commercialSnapshot(id);
  const { commandId, command } = commandFor(initial.intent, 'PREPARE');
  const commandUrl = routePath(commandPut, { id, commandId });
  const authUrl = routePath(commandAuthorization, {
    id,
    operationId: op,
    commandId,
  });
  const put = (listener = ticketing, body = command) =>
    internal(listener.api.put(commandUrl), ct).send(body);
  const scope = await internal(catalog.api.get(authUrl), tc).expect(200);
  expectOpenApiResponse(
    openApi('catalog'),
    {
      path: '/internal/v1/events/{id}/operations/{operationId}/commands/{commandId}/authorization',
      method: 'get',
      security: [{ ServiceId: [], ServiceToken: [] }],
      status: 200,
      schema: commandAuthorization.output,
    },
    scope,
  );
  expect(scope.body.command).toEqual(command);
  expect(scope.body.requester_id).toBe(owner.id);
  expect(scope.body.publication).toBeNull();
  await internal(catalog.api.get(authUrl), gc).expect(403);
  await internal(
    catalog.api.get(authUrl.replace(commandId, randomUUID())),
    tc,
  ).expect(404);
  await internal(ticketing.api.put(commandUrl), gt).send(command).expect(403);
  await put(ticketing, { ...command, digest: '0'.repeat(64) }).expect(409);

  const unavailable = await listen((req, res) =>
    req.socket.destroy(res.errored ?? undefined),
  );
  const disconnected = await ticketAt({
    ...ticketConfig,
    catalog: { ...ticketConfig.catalog, origin: unavailable.origin },
  });
  await put(disconnected).expect(503);
  expect(await commercialSnapshot(id)).toEqual(initial);
  await read('UPDATE app.event_sale SET generation=2 WHERE event_id=$1', [id]);
  await put().expect(409);
  expect((await commercialSnapshot(id)).commands).toHaveLength(0);
  await read('UPDATE app.event_sale SET generation=0 WHERE event_id=$1', [id]);

  await Promise.all([publication.runOnce(), newWorker().runOnce()]);
  const durable = await put(disconnected).expect(200);
  expect(durable.body.receipt.outcome).toBe('APPLIED');
  const commandReply = await internal(ticketing.api.get(commandUrl), ct).expect(
    200,
  );
  const contract = {
    path: '/internal/v1/events/{id}/commands/{commandId}',
    method: 'get',
    security: [{ ServiceId: [], ServiceToken: [] }],
    status: 200,
    schema: commandGet.output,
  };
  expectOpenApiResponse(openApi('ticketing'), contract, commandReply);
  const changed = openApi('ticketing');
  changed.document.paths[contract.path].get.responses[200].content[
    'application/json'
  ].schema = { type: 'string' };
  expect(() => expectOpenApiResponse(changed, contract, commandReply)).toThrow(
    /esquema OpenAPI/,
  );
  await Promise.all([publication.runOnce(), newWorker().runOnce()]);
  const afterPublish = await commercialSnapshot(id);
  expect(afterPublish.intent.results.step).toBe('PUBLISHED');
  const opening = commandFor(afterPublish.intent, 'OPEN');
  const open = () =>
    internal(
      ticketing.api.put(
        routePath(commandPut, { id, commandId: opening.commandId }),
      ),
      ct,
    ).send(opening.command);
  await read(
    'UPDATE app.event_sale SET prepared_revision=NULL WHERE event_id=$1',
    [id],
  );
  await open().expect(409);
  await read(
    'UPDATE app.event_sale SET prepared_revision=3 WHERE event_id=$1',
    [id],
  );
  await open().expect(409);
  await read(
    'UPDATE app.event_sale SET prepared_revision=2,generation=2 WHERE event_id=$1',
    [id],
  );
  await open().expect(409);
  expect((await commercialSnapshot(id)).commands).toHaveLength(1);
  await read('UPDATE app.event_sale SET generation=1 WHERE event_id=$1', [id]);
  await Promise.all([publication.runOnce(), newWorker().runOnce()]);
  const final = await commercialSnapshot(id);
  expect(final.inventory.gate[0].gate).toBe('OPEN');
  expect(final.commands).toHaveLength(2);
  expect(final.facts).toHaveLength(2);
  expect(final.intent.requester_id).toBe(owner.id);
  expect(final.intent.results.step).toBe('COMPLETED');

  const flow = records.filter(
    ({ correlationId }) =>
      correlationId === accepted.headers['x-correlation-id'],
  );
  expect(new Set(flow.map(({ requestId }) => requestId)).size).toBe(
    flow.length,
  );
  expect(flow.map(({ service }) => service)).toEqual(
    expect.arrayContaining(['api-gateway', 'catalog', 'ticketing', 'identity']),
  );
  for (const log of flow) expect(beforeSend.get(log.requestId)).toEqual([log]);
}, 30_000);
