import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import { SignJWT, UnsecuredJWT } from 'jose';
import { createHttpApp } from '@ticketera/contracts/http';
import {
  emptyQuerySchema,
  httpErrorSchema,
  internalHttpErrorSchema,
} from '@ticketera/contracts/http-contract';
import {
  authorizationSchema,
  identityPaths,
  loginSchema,
  registrationSchema,
} from '@ticketera/contracts/identity';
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
import { expectOpenApiResponse, openApi } from './openapi-response.js';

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
const gatewayContract = openApi('gateway');
const identityContract = openApi('identity');
const operationsByName = {
  register: {
    path: identityPaths.register,
    method: 'post',
    output: registrationSchema,
  },
  login: { path: identityPaths.login, method: 'post', output: loginSchema },
  promote: {
    path: identityPaths.promote.replace(':id', '{id}'),
    method: 'patch',
    output: authorizationSchema,
    jwt: true,
  },
};
const serviceSecurity = { ServiceId: [], ServiceToken: [] };
const userSecurity = { UserJwt: [] };

function expectContract(contract, operation, status, reply, code) {
  const definition = operationsByName[operation];
  const internal = contract.url.href === identityContract.url.href;
  const security = internal ? { ...serviceSecurity } : {};
  if (definition.jwt) Object.assign(security, userSecurity);
  expectOpenApiResponse(
    contract,
    {
      ...definition,
      security: Object.keys(security).length ? [security] : [],
      status,
      code,
      schema: code
        ? internal
          ? internalHttpErrorSchema
          : httpErrorSchema
        : definition.output,
    },
    reply,
  );
}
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
    expectContract(
      gatewayContract,
      'register',
      503,
      response,
      'DEPENDENCY_UNAVAILABLE',
    );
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
    expectContract(
      gatewayContract,
      'register',
      504,
      response,
      'RESULT_UNKNOWN',
    );
    const requestId = response.headers['x-request-id'];
    expect(response.body).toMatchObject({ code: 'RESULT_UNKNOWN', requestId });
    expect(JSON.stringify(response.body)).not.toContain(password);
    expect(requests).toBe(1);
    expect(beforeHeaders.get(requestId)).toEqual([
      expect.objectContaining({ requestId, status: 504 }),
    ]);
  });
});

describe('REV-061 y REV-062 · clasificación y contratos reales', () => {
  it('traduce las tres denegaciones de ACL sin efectos, JWT ni reintentos', async () => {
    const requests = [];
    const limitedIdentity = await listener(
      createIdentity({
        operations: await createOperations(createUsers(runtime), tokens),
        clients: [{ ...gateway, permissions: [] }],
        destination: logTo,
      }),
      (request) => requests.push(request.method + ' ' + request.url),
      true,
    );
    const limitedGateway = await listener(
      createApp({
        config: {
          identityOrigin: limitedIdentity.origin,
          credential: gateway,
          jwt: publicConfig,
        },
        destination: logTo,
      }),
      undefined,
      true,
    );
    const target = await newCustomer('rev061-acl-target');
    const email = 'rev061-acl-no-effect@example.invalid';
    const queryRole = async () =>
      (
        await migrator.query(
          'SELECT role, auth_version FROM app.users WHERE id=$1',
          {
            bind: [target.id],
          },
        )
      )[0];
    const roleBefore = await queryRole();
    const cases = [
      ['register', (test) => test.post(register).send({ email, password })],
      ['login', (test) => test.post(login).send(admin)],
      [
        'promote',
        (test) =>
          bearer(test.patch(promote(target.id)), adminToken).send({
            role: 'EVENT_OWNER',
          }),
      ],
    ];
    for (const [operation, send] of cases) {
      const before = requests.length;
      const reply = await send(limitedGateway.test);
      expectContract(
        gatewayContract,
        operation,
        503,
        reply,
        'DEPENDENCY_UNAVAILABLE',
      );
      expect(requests).toHaveLength(before + 1);
      expect(reply.body).not.toHaveProperty('token');
      const records = logs.filter(
        ({ correlationId }) =>
          correlationId === reply.headers['x-correlation-id'],
      );
      expect(records.map(({ service, status }) => [service, status])).toEqual([
        ['identity', 403],
        ['api-gateway', 503],
      ]);
      expect(new Set(records.map(({ requestId }) => requestId)).size).toBe(2);
      expect(records[1].requestId).toBe(reply.headers['x-request-id']);
      for (const record of records)
        expect(beforeHeaders.get(record.requestId)).toEqual([record]);
      for (const secret of [
        password,
        gateway.token,
        adminToken,
        target.token,
      ]) {
        expect(JSON.stringify(records)).not.toContain(secret);
        expect(reply.text).not.toContain(secret);
      }
      const direct = await headers(send(limitedIdentity.test), gateway);
      expectContract(
        identityContract,
        operation,
        403,
        direct,
        'SERVICE_FORBIDDEN',
      );
    }
    const [registered] = await migrator.query(
      'SELECT id FROM app.users WHERE email=$1',
      {
        bind: [email],
      },
    );
    expect(registered).toEqual([]);
    expect(await queryRole()).toEqual(roleBefore);
  });

  it('contrasta el OpenAPI público con altas, sesiones y promociones reales', async () => {
    const email = 'rev062-openapi@example.invalid';
    const input = { email, password };
    const result = await api.test.post(register).send(input);
    expectContract(gatewayContract, 'register', 201, result);
    const target = result.body.id;
    const logged = await api.test.post(login).send(input);
    expectContract(gatewayContract, 'login', 200, logged);
    expectContract(
      gatewayContract,
      'register',
      409,
      await api.test.post(register).send(input),
      'CONFLICT',
    );
    expectContract(
      gatewayContract,
      'login',
      401,
      await api.test.post(login).send({ ...input, password: password + 'x' }),
      'UNAUTHENTICATED',
    );
    const before = captured.length;
    expectContract(
      gatewayContract,
      'register',
      400,
      await api.test.post(register).send({ ...input, role: 'ADMIN' }),
      'INVALID_INPUT',
    );
    expectContract(
      gatewayContract,
      'register',
      413,
      await api.test
        .post(register)
        .send({ ...input, extra: 'x'.repeat(16384) }),
      'BODY_TOO_LARGE',
    );
    const change = { role: 'EVENT_OWNER' };
    expectContract(
      gatewayContract,
      'promote',
      401,
      await api.test.patch(promote(target)).send(change),
      'UNAUTHENTICATED',
    );
    const tampered = 'a' + adminToken.slice(1);
    expectContract(
      gatewayContract,
      'promote',
      401,
      await bearer(api.test.patch(promote(target)), tampered).send(change),
      'UNAUTHENTICATED',
    );
    expect(captured).toHaveLength(before);
    const [[rowBefore]] = await migrator.query(
      'SELECT role, auth_version FROM app.users WHERE id=$1',
      { bind: [target] },
    );
    expectContract(
      gatewayContract,
      'promote',
      403,
      await bearer(api.test.patch(promote(target)), logged.body.token).send(
        change,
      ),
      'FORBIDDEN',
    );
    const [[rowAfter]] = await migrator.query(
      'SELECT role, auth_version FROM app.users WHERE id=$1',
      { bind: [target] },
    );
    expect(rowAfter).toEqual(rowBefore);
    expectContract(
      gatewayContract,
      'promote',
      404,
      await bearer(api.test.patch(promote(randomUUID())), adminToken).send(
        change,
      ),
      'NOT_FOUND',
    );
    const success = await bearer(
      api.test.patch(promote(target)),
      adminToken,
    ).send(change);
    expectContract(gatewayContract, 'promote', 200, success);
    expect(success.body).toMatchObject({
      id: target,
      role: 'EVENT_OWNER',
      auth_version: '2',
    });
    expectContract(
      gatewayContract,
      'promote',
      401,
      await bearer(api.test.patch(promote(target)), logged.body.token).send(
        change,
      ),
      'AUTH_VERSION_STALE',
    );

    const missingStatus = JSON.parse(JSON.stringify(gatewayContract.document));
    delete missingStatus.paths[register].post.responses['201'];
    expect(() =>
      expectContract(
        { ...gatewayContract, document: missingStatus },
        'register',
        201,
        result,
      ),
    ).toThrow('OpenAPI status 201');
    const incompatibleSchema = JSON.parse(
      JSON.stringify(gatewayContract.document),
    );
    incompatibleSchema.paths[register].post.responses['201'].content[
      'application/json'
    ].schema = {
      type: 'object',
      properties: { id: { type: 'integer' } },
      required: ['id'],
    };
    expect(() =>
      expectContract(
        { ...gatewayContract, document: incompatibleSchema },
        'register',
        201,
        result,
      ),
    ).toThrow('esquema OpenAPI');
  });

  it('distingue una respuesta incompatible de una dependencia no disponible antes del envío', async () => {
    let attempts = 0;
    const origin = await listener((request, response) => {
      attempts++;
      request.resume();
      response.writeHead(201, {
        'content-type': 'application/json',
        'x-request-id': request.headers['x-request-id'],
        'x-correlation-id': request.headers['x-correlation-id'],
      });
      response.end(JSON.stringify({ invalid: 'detalle interno de prueba' }));
    });
    const local = await listener(
      createApp({
        config: {
          identityOrigin: origin.origin,
          credential: gateway,
          jwt: publicConfig,
        },
        destination: logTo,
      }),
      undefined,
      true,
    );
    const invalid = await local.test.post(register).send(admin);
    expectContract(gatewayContract, 'register', 504, invalid, 'RESULT_UNKNOWN');
    expect(invalid.text).not.toContain('detalle interno de prueba');
    expect(attempts).toBe(1);
    await stop(origin.server);
    const unavailable = await local.test.post(register).send(admin);
    expectContract(
      gatewayContract,
      'register',
      503,
      unavailable,
      'DEPENDENCY_UNAVAILABLE',
    );
    expect(attempts).toBe(1);
  });
});
