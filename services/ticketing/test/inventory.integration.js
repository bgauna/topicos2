import { Buffer } from 'node:buffer';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { createServer, request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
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
  tc = credential('ticketing');
const denied = credential('unused'),
  password = randomBytes(24).toString('hex');
const bootstrap = { email: 'g07-admin@example.invalid', password };
const clone = (data) => JSON.parse(JSON.stringify(data));
const handles = new Set(),
  databases = [];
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
  catalogMigrator;

async function listen(app, drop = false) {
  const server = createServer((req, res) => {
    const write = res.writeHead;
    res.writeHead = function (status, headers) {
      const id = headers['x-request-id'];
      beforeSend.set(
        id,
        records.filter((record) => record.requestId === id),
      );
      if (drop && status === 200) {
        req.socket.destroy();
        return res;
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
const ticketAt = (config = ticketConfig, drop = false) =>
  listen(
    ticketingApp({ config, inventory: ticketingInventory(db), destination }),
    drop,
  );
const gatewayAt = (target, cred = gt) =>
  listen(
    gatewayApp({
      config: {
        jwt,
        identityOrigin: identity.origin,
        credential: gi,
        catalog: { origin: catalog.origin, credential: gc },
        ticketing: { origin: target.origin, credential: cred },
      },
      destination,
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
  stack = await startPostgres();
  identityDb = open(openDatabase, stack.migrator);
  const ids = open(openDatabase, stack.runtime);
  catalogMigrator = open(openCatalogDatabase, stack.catalogMigrator);
  const cat = open(openCatalogDatabase, stack.catalogRuntime);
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
          ],
        },
        ...[ci, ti].map((item) => ({
          ...item,
          permissions: ['identity:authorization:read'],
        })),
      ],
      destination,
    }),
  );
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
            ],
          },
          { ...tc, permissions: ['catalog:inventory:authority'] },
        ],
      },
      events: catalogEvents(cat),
      destination,
    }),
  );
  ticketConfig = {
    jwt,
    identity: { origin: identity.origin, credential: ti },
    catalog: { origin: catalog.origin, credential: tc },
    clients: [
      { ...gt, permissions: [inventoryOperation.permission] },
      { ...denied, permissions: [] },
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
      "INSERT INTO app.payment_attempt VALUES($1,$2,$3,'fixture',1,'fixture','APPROVED',now())",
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

async function waitForLock(prefix) {
  const until = Date.now() + 240;
  while (Date.now() < until) {
    const [rows] = await db.query(
      "SELECT wait_event_type FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND usename=current_user AND wait_event_type='Lock' AND query LIKE $1",
      { bind: [prefix + '%'] },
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
