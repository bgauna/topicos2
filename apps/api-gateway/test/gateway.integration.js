import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import { SignJWT, UnsecuredJWT } from 'jose';
import { createHttpApp } from '@ticketera/contracts/http';
import { emptyQuerySchema } from '@ticketera/contracts/http-contract';
import {
  createFreshAuthorization,
  requireResourceAccess,
} from '@ticketera/contracts/authorization';
import { createInternalClient } from '@ticketera/contracts/transport';
import {
  createServiceAuthentication,
  serviceCredentialHeaders,
  userBearer,
} from '@ticketera/contracts/trust';
import { createJwtVerifier } from '@ticketera/contracts/jwt';
import { createApp as createIdentity } from '../../../services/identity/src/app.js';
import { openDatabase } from '../../../services/identity/src/database.js';
import { migrateIdentity } from '../../../services/identity/src/migrations.js';
import {
  createOperations,
  seedAdmin,
} from '../../../services/identity/src/operations.js';
import { createTokens } from '../../../services/identity/src/tokens.js';
import { createUsers } from '../../../services/identity/src/users.js';
import { startPostgres } from '../../../services/identity/test/support/postgres.js';
import { createApp } from '../src/app.js';

const credential = (id) => ({
  id,
  token: randomBytes(32).toString('base64url'),
});
const gateway = credential('api-gateway');
const owner = credential('owner-fixture');
const caller = credential('fixture-caller');
const denied = credential('without-permission');
const register = '/api/v1/auth/register';
const login = '/api/v1/auth/login';
const promote = (id) => '/api/v1/admin/users/' + id + '/role';
const authorization = (id) => '/internal/v1/users/' + id + '/authorization';
const password = randomBytes(24).toString('hex');
const admin = { email: 'g05-admin@example.invalid', password };
const logs = [];
const beforeHeaders = new Map();
const servers = new Set();
const captured = [];
let stack, runtime, migrator, identity, api, publicConfig, key, tokens;
let customer, adminToken, clientToken;
let effects = 0;

async function listener(app, observe, checkLog = false) {
  const server = createServer((request, response) => {
    observe?.(request);
    if (checkLog) {
      const writeHead = response.writeHead;
      response.writeHead = function (status, responseHeaders) {
        const id = responseHeaders['x-request-id'];
        beforeHeaders.set(
          id,
          logs.filter(({ requestId }) => requestId === id),
        );
        return writeHead.call(this, status, responseHeaders);
      };
    }
    app(request, response);
  });
  servers.add(server);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    server,
    origin: 'http://127.0.0.1:' + server.address().port,
    test: supertest(server),
  };
}

async function stop(server) {
  servers.delete(server);
  await new Promise((resolve) => server.close(resolve));
}

const logTo = { write: (line) => logs.push(JSON.parse(line)) };
const quiet = { write() {} };
const headers = (test, settings) =>
  test.set(serviceCredentialHeaders(settings));
const bearer = (test, token) => test.set('Authorization', 'Bearer ' + token);

async function newCustomer(label) {
  const details = { email: label + '@example.invalid', password };
  const result = await api.test.post(register).send(details).expect(201);
  const auth = await api.test.post(login).send(details).expect(200);
  return { ...details, id: result.body.id, token: auth.body.token };
}

beforeAll(async () => {
  stack = await startPostgres();
  runtime = openDatabase(stack.runtime);
  migrator = openDatabase(stack.migrator);
  await migrateIdentity(migrator);
  const users = createUsers(runtime);
  await seedAdmin(users, admin);
  key = generateKeyPairSync('rsa', { modulusLength: 2048 });
  publicConfig = {
    issuer: 'g05-identity',
    audience: 'g05-core',
    keys: {
      current: key.publicKey.export({ type: 'spki', format: 'pem' }),
    },
  };
  tokens = createTokens({
    ...publicConfig,
    activeKid: 'current',
    privateKey: key.privateKey.export({ type: 'pkcs8', format: 'pem' }),
  });
  identity = await listener(
    createIdentity({
      operations: await createOperations(users, tokens),
      clients: [
        {
          ...gateway,
          permissions: [
            'identity:register',
            'identity:login',
            'identity:promote',
          ],
        },
        { ...owner, permissions: ['identity:authorization:read'] },
        { ...denied, permissions: [] },
      ],
      destination: logTo,
    }),
    (request) =>
      captured.push({ method: request.method, headers: request.headers }),
    true,
  );
  api = await listener(
    createApp({
      config: {
        identityOrigin: identity.origin,
        credential: gateway,
        jwt: publicConfig,
      },
      destination: logTo,
    }),
    undefined,
    true,
  );
  customer = await newCustomer('g05-initial');
  clientToken = customer.token;
  adminToken = (await api.test.post(login).send(admin).expect(200)).body.token;
}, 140_000);

afterAll(async () => {
  try {
    await Promise.all([...servers].map(stop));
    await Promise.all([runtime?.close(), migrator?.close()]);
  } finally {
    stack?.close();
  }
});

describe('5.1 Gateway e Identity por HTTP real', () => {
  it('persiste el alta, emite por Identity y promueve con JWT sin clave privada en Gateway', async () => {
    const [rows] = await migrator.query(
      'SELECT id, role FROM app.users WHERE email=$1',
      { bind: [customer.email] },
    );
    expect(rows).toEqual([{ id: customer.id, role: 'CLIENT' }]);
    const response = await bearer(
      api.test.patch(promote(customer.id)),
      adminToken,
    )
      .send({ role: 'EVENT_OWNER' })
      .expect(200);
    expect(response.body).toMatchObject({
      id: customer.id,
      role: 'EVENT_OWNER',
      auth_version: '2',
    });
    const current = await headers(
      identity.test.get(authorization(customer.id)),
      owner,
    ).expect(200);
    expect(current.body).toEqual(response.body);
    const relogin = (
      await api.test
        .post(login)
        .send({ email: customer.email, password })
        .expect(200)
    ).body.token;
    expect((await tokens.verify(relogin)).auth_version).toBe('2');
  });

  it('rechaza entrada, variantes de ruta y JWT inválidos antes de delegar', async () => {
    const calls = captured.length;
    await api.test
      .post(register)
      .send({ ...admin, role: 'ADMIN' })
      .expect(400);
    await api.test
      .post(register)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ ...admin, garbage: 'x'.repeat(16384) }))
      .expect(413);
    await api.test
      .post(register + '?destination=http%3A%2F%2Flocalhost')
      .send(admin)
      .expect(400);
    await api.test.get(authorization(customer.id)).expect(404);
    await api.test.get(register).expect(404);
    await api.test
      .post(register + '/')
      .send(admin)
      .expect(404);
    await api.test.post('/api/v1/auth/%72egister').send(admin).expect(404);
    await api.test.get('/missing').expect(404);
    await api.test.head('/health/live').expect(200);
    await api.test
      .patch(promote(customer.id))
      .send({ role: 'EVENT_OWNER' })
      .expect(401);
    const replaced = adminToken.slice(0, -12) + 'AAAAAAAAAAAA';
    const issued = Math.floor(Date.now() / 1000) - 1000;
    const expired = await new SignJWT({ auth_version: '1' })
      .setProtectedHeader({ alg: 'RS256', kid: 'current', typ: 'JWT' })
      .setSubject(customer.id)
      .setIssuer(publicConfig.issuer)
      .setAudience(publicConfig.audience)
      .setIssuedAt(issued)
      .setExpirationTime(issued + 900)
      .sign(key.privateKey);
    const otherIssuer = await createTokens({
      ...publicConfig,
      issuer: 'other',
      activeKid: 'current',
      privateKey: key.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }).issue({ id: customer.id, authVersion: '1' });
    const unsecured = new UnsecuredJWT({
      sub: customer.id,
      auth_version: '1',
    }).encode();
    for (const token of [replaced, expired, unsecured, otherIssuer.token])
      await bearer(api.test.patch(promote(customer.id)), token)
        .send({ role: 'EVENT_OWNER' })
        .expect(401);
    await api.test
      .patch(promote(customer.id))
      .set('Authorization', ['Bearer ' + adminToken, 'Bearer ' + clientToken])
      .send({ role: 'EVENT_OWNER' })
      .expect(401);
    expect(captured).toHaveLength(calls);
  });

  it('descarta identidad, forwarding, credenciales y traza públicas y correlaciona ambos saltos', async () => {
    const external = randomUUID();
    const result = await api.test
      .post(login)
      .set({
        ...serviceCredentialHeaders(denied),
        'x-user-id': customer.id,
        'x-role': 'ADMIN',
        'x-enabled': 'true',
        'x-auth-version': '999',
        'x-core-budget-ms': '1',
        'x-request-id': external,
        'x-correlation-id': external,
        'x-forwarded-for': '203.0.113.2',
        forwarded: 'host=example.invalid',
      })
      .send(admin)
      .expect(200);
    const outbound = captured.at(-1).headers;
    for (const name of [
      'x-user-id',
      'x-role',
      'x-enabled',
      'x-auth-version',
      'x-forwarded-for',
      'forwarded',
      'authorization',
    ])
      expect(outbound[name]).toBeUndefined();
    expect(outbound['x-identity-service-token']).toBe(gateway.token);
    expect(outbound['x-request-id']).not.toBe(result.headers['x-request-id']);
    expect(outbound['x-correlation-id']).toBe(
      result.headers['x-correlation-id'],
    );
    expect(outbound['x-correlation-id']).not.toBe(external);
    expect(Number(outbound['x-core-budget-ms'])).toBeGreaterThan(1);
    const records = logs.filter(
      (entry) => entry.correlationId === result.headers['x-correlation-id'],
    );
    expect(records.map(({ service }) => service)).toEqual([
      'identity',
      'api-gateway',
    ]);
    expect(records[0].requestId).toBe(outbound['x-request-id']);
    for (const record of records) {
      expect(beforeHeaders.get(record.requestId)).toEqual([record]);
    }
    for (const secret of [
      password,
      result.body.token,
      gateway.token,
      owner.token,
    ])
      expect(JSON.stringify(records)).not.toContain(secret);
  });
});

describe('5.2 ACL y autorización vigente', () => {
  it('rechaza el acceso directo y separa credenciales por operación y destino', async () => {
    const fakeTrace = randomUUID();
    const rejected = await identity.test
      .post(register)
      .set('x-correlation-id', fakeTrace)
      .send(admin)
      .expect(401);
    expect(rejected.headers['x-correlation-id']).not.toBe(fakeTrace);
    await headers(identity.test.post(register), {
      ...gateway,
      token: denied.token,
    })
      .send(admin)
      .expect(401);
    await headers(identity.test.post(register), caller).send(admin).expect(401);
    await headers(identity.test.post(register), owner).send(admin).expect(403);
    await headers(
      identity.test.get(authorization(customer.id)),
      gateway,
    ).expect(403);
    await headers(identity.test.get(authorization(customer.id)), denied).expect(
      403,
    );
    await identity.test
      .get(authorization(customer.id))
      .set('x-identity-service-id', [owner.id, owner.id])
      .set('x-identity-service-token', owner.token)
      .expect(401);
    await bearer(identity.test.patch(promote(customer.id)), adminToken)
      .send({ role: 'EVENT_OWNER' })
      .expect(401);
    await headers(identity.test.patch(promote(customer.id)), gateway)
      .send({ role: 'EVENT_OWNER' })
      .expect(401);
    await bearer(api.test.patch(promote(customer.id)), clientToken)
      .send({ role: 'EVENT_OWNER' })
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('AUTH_VERSION_STALE'));
  });

  it('comprueba rol, titularidad, estado y fallo de Identity antes del primer efecto', async () => {
    const other = await newCustomer('g05-owner-fixture');
    const sameRole = await newCustomer('g05-other-client');
    const verify = createJwtVerifier(publicConfig);
    const fixtureAuth = createServiceAuthentication(
      'fixture',
      [{ ...caller, permissions: ['touch'] }],
      {
        'fixture.effect': {
          receiver: 'fixture',
          method: 'PATCH',
          senders: [caller.id],
          permission: 'touch',
        },
      },
    );
    let subject = other.id;
    let roles = ['CLIENT'];
    const rejectingOrigin = await listener((request, response) => {
      response.writeHead(200, {
        'content-type': 'application/json',
        'x-request-id': request.headers['x-request-id'],
        'x-correlation-id': request.headers['x-correlation-id'],
      });
      response.end('{}');
    });
    const stoppedOrigin = await listener((request, response) => {
      request.resume();
      response.end();
    });
    await stop(stoppedOrigin.server);
    const makeFixture = async (origin) => {
      const fresh = createFreshAuthorization(
        createInternalClient({ origin, credential: owner }),
      );
      return listener(
        createHttpApp({
          service: 'catalog',
          destination: quiet,
          routes: [
            {
              path: '/fixture',
              method: 'patch',
              name: 'fixture.effect',
              authenticateService: fixtureAuth,
              input: { query: emptyQuerySchema },
              authenticate: async (request, trace, budget) =>
                fresh(await verify(userBearer(request)), { trace, budget }),
              authorize: (user) => requireResourceAccess(user, roles, subject),
              handle: () => ({ status: 200, body: { effects: ++effects } }),
            },
          ],
        }),
      );
    };
    const req = (service, token) =>
      bearer(headers(service.test.patch('/fixture'), caller), token);
    const service = await makeFixture(identity.origin);
    const refused = await makeFixture(stoppedOrigin.origin);
    const invalid = await makeFixture(rejectingOrigin.origin);
    await req(service, other.token).expect(200);
    await req(service, sameRole.token)
      .set({ 'x-user-id': other.id, 'x-role': 'ADMIN' })
      .expect(404);
    roles = ['EVENT_OWNER'];
    await req(service, other.token).expect(403);
    await bearer(api.test.patch(promote(other.id)), adminToken)
      .send({ role: 'EVENT_OWNER' })
      .expect(200);
    await req(service, other.token)
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('AUTH_VERSION_STALE'));
    const promoted = (
      await api.test
        .post(login)
        .send({ email: other.email, password })
        .expect(200)
    ).body.token;
    await req(service, promoted).expect(200);
    subject = randomUUID();
    await req(service, promoted).expect(404);
    roles = ['ADMIN'];
    subject = (await tokens.verify(adminToken)).sub;
    await req(service, adminToken).expect(200);
    await req(refused, adminToken).expect(503);
    await req(invalid, adminToken).expect(503);
    await migrator.query(
      'UPDATE app.users SET enabled=false, auth_version=auth_version+1 WHERE id=$1',
      { bind: [other.id] },
    );
    await req(service, promoted).expect(401);
    expect(effects).toBe(3);
  });

  it('acota la guarda y ejecución SQL real de Identity y conserva el estado al rechazar', async () => {
    const target = await newCustomer('g05-locked');
    const guard = await migrator.transaction();
    try {
      await migrator.query('SELECT id FROM app.users WHERE id=$1 FOR UPDATE', {
        transaction: guard,
        bind: [target.id],
      });
      const result = await bearer(
        api.test.patch(promote(target.id)),
        adminToken,
      )
        .send({ role: 'EVENT_OWNER' })
        .expect(503);
      expect(result.body.code).toBe('DEPENDENCY_UNAVAILABLE');
    } finally {
      await guard.rollback();
    }
    const [rows] = await migrator.query(
      'SELECT role FROM app.users WHERE id=$1',
      { bind: [target.id] },
    );
    expect(rows).toEqual([{ role: 'CLIENT' }]);
    await expect(runtime.query('SELECT pg_sleep(1)')).rejects.toMatchObject({
      original: { code: '57014' },
    });
    const [config] = await runtime.query(
      "SELECT current_setting('lock_timeout') AS guard, current_setting('statement_timeout') AS statement",
    );
    expect(config).toEqual([{ guard: '300ms', statement: '700ms' }]);
  });
});

describe('5.3 Incertidumbre en la frontera pública', () => {
  it('distingue el rechazo del salto por credencial inválida de una escritura incierta', async () => {
    const rejected = await listener(
      createApp({
        config: {
          identityOrigin: identity.origin,
          credential: { ...gateway, token: denied.token },
          jwt: publicConfig,
        },
        destination: logTo,
      }),
    );
    const response = await rejected.test
      .post(register)
      .send({ email: 'no-effect@example.invalid', password })
      .expect(503);
    expect(response.body.code).toBe('DEPENDENCY_UNAVAILABLE');
    const [rows] = await migrator.query(
      "SELECT id FROM app.users WHERE email='no-effect@example.invalid'",
    );
    expect(rows).toEqual([]);
  });

  it('devuelve 504 sanitizado cuando pierde la respuesta de una escritura enviada una sola vez', async () => {
    let requests = 0;
    const dropped = await listener((request) => {
      request.resume();
      request.once('end', () => {
        requests++;
        request.socket.destroy();
      });
    });
    const isolated = await listener(
      createApp({
        config: {
          identityOrigin: dropped.origin,
          credential: gateway,
          jwt: publicConfig,
        },
        destination: logTo,
      }),
      undefined,
      true,
    );
    const response = await isolated.test.post(register).send(admin).expect(504);
    const requestId = response.headers['x-request-id'];
    expect(response.body).toMatchObject({ code: 'RESULT_UNKNOWN', requestId });
    expect(JSON.stringify(response.body)).not.toContain(password);
    expect(requests).toBe(1);
    expect(beforeHeaders.get(requestId)).toEqual([
      expect.objectContaining({ requestId, status: 504 }),
    ]);
  });
});
