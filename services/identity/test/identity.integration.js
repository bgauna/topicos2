import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env, execPath } from 'node:process';
import { URL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import { SignJWT, UnsecuredJWT, jwtVerify } from 'jose';
import bcrypt from 'bcrypt';
import {
  authorizationSchema,
  identityPaths,
  loginSchema,
  registrationSchema,
} from '@ticketera/contracts/identity';
import { httpErrorSchema } from '@ticketera/contracts/http-contract';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';
import {
  migrateIdentity,
  migrateVersions,
  pilotVersion,
} from '../src/migrations.js';
import { createOperations, seedAdmin } from '../src/operations.js';
import { createTokens } from '../src/tokens.js';
import { createUsers } from '../src/users.js';
import { startPostgres } from './support/postgres.js';

const password = randomBytes(24).toString('hex');
const otherPassword = randomBytes(24).toString('hex');
const admin = { email: 'initial@example.invalid', password };
const serviceSecret = randomBytes(32).toString('base64url');
const deniedSecret = randomBytes(32).toString('base64url');
const gatewaySecret = randomBytes(32).toString('base64url');
const clients = [
  {
    id: 'api-gateway',
    token: gatewaySecret,
    permissions: ['identity:register', 'identity:login', 'identity:promote'],
  },
  {
    id: 'authorized',
    token: serviceSecret,
    permissions: ['identity:authorization:read'],
  },
  { id: 'denied', token: deniedSecret, permissions: [] },
];
const fixedTime = new Date('2026-01-01T12:00:00Z').getTime();
const missingId = '9cff65ba-eadb-4936-8717-a89a75807477';
const authPath = (id) => identityPaths.authorization.replace(':id', id);
const promotionPath = (id) => identityPaths.promote.replace(':id', id);
const key = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = ({ publicKey }) =>
  publicKey.export({ type: 'spki', format: 'pem' });
const privatePem = ({ privateKey }) =>
  privateKey.export({ type: 'pkcs8', format: 'pem' });
let stack,
  migrator,
  runtime,
  users,
  client,
  signing,
  jwtConfig,
  firstMigration,
  seeded,
  beforeSeed;
let clock = fixedTime;
const secrets = [
  password,
  otherPassword,
  serviceSecret,
  deniedSecret,
  gatewaySecret,
];
const observed = [];

function watchApp(operations, options = {}) {
  const app = createApp({
    operations,
    clients,
    destination: {
      write(line) {
        observed.push({ type: 'log', log: JSON.parse(line) });
      },
    },
    ...options,
  });
  const test = supertest(
    createServer((request, response) => {
      const writeHead = response.writeHead;
      response.writeHead = function (...args) {
        observed.push({ type: 'headers', sent: response.headersSent });
        return writeHead.apply(this, args);
      };
      const end = response.end;
      response.end = function (...args) {
        observed.push({ type: 'end', sent: response.headersSent });
        return end.apply(this, args);
      };
      app(request, response);
    }),
  );
  return {
    post: (path) => internal(test.post(path), 'api-gateway', gatewaySecret),
    patch: (path) => internal(test.patch(path), 'api-gateway', gatewaySecret),
    get: (path) => test.get(path),
  };
}

function authenticate(request, token) {
  return request.set('Authorization', 'Bearer ' + token);
}
function internal(request, id = 'authorized', token = serviceSecret) {
  return request
    .set('X-Identity-Service-Id', id)
    .set('X-Identity-Service-Token', token);
}
const takeRows = async (query, bind) =>
  (await migrator.query(query, { bind }))[0];
const history = () =>
  takeRows('SELECT name FROM migration."SequelizeMeta" ORDER BY name');
const byEmail = async (email) =>
  (await takeRows('SELECT * FROM app.users WHERE email=$1', [email]))[0];
const byId = async (id) =>
  (await takeRows('SELECT * FROM app.users WHERE id=$1', [id]))[0];

async function register(email, inputPassword = password) {
  const reply = await client
    .post(identityPaths.register)
    .send({ email, password: inputPassword })
    .expect(201);
  return registrationSchema.parse(reply.body);
}
async function login(email, inputPassword = password) {
  const response = await client
    .post(identityPaths.login)
    .send({ email, password: inputPassword })
    .expect(200);
  const data = loginSchema.parse(response.body);
  secrets.push(data.token);
  return data;
}
async function promote(id, token, role = 'EVENT_OWNER') {
  return authenticate(client.patch(promotionPath(id)), token).send({ role });
}
function assertObservation(response, expectedClass) {
  const events = observed.splice(0);
  expect(events.map(({ type }) => type)).toEqual(['log', 'headers', 'end']);
  expect(events[1].sent).toBe(false);
  expect(events[2].sent).toBe(true);
  expect(events[0].log).toMatchObject({
    status: response.status,
    errorClass: expectedClass,
    requestId: response.headers['x-request-id'],
    correlationId: response.headers['x-correlation-id'],
  });
  expect(events[0].log.durationMs).toBeGreaterThanOrEqual(0);
  for (const secret of secrets) {
    expect(JSON.stringify(events[0].log)).not.toContain(secret);
    if (response.body?.token) {
      const { token, ...safe } = response.body;
      expect(token).not.toBe('');
      expect(JSON.stringify(safe)).not.toContain(secret);
    } else expect(response.text).not.toContain(secret);
  }
  expect(response.text).not.toContain('password_hash');
  expect(JSON.stringify(events[0].log)).not.toContain('password_hash');
}

beforeAll(async () => {
  stack = await startPostgres();
  migrator = openDatabase(stack.migrator);
  runtime = openDatabase(stack.runtime);
  await runtime.query(
    "INSERT INTO app.g02_pilot (marker) VALUES ('identity-business-pilot')",
  );
  const pilotOnly = await migrateIdentity(migrator, { pilotOnly: true });
  expect(pilotOnly).toEqual([{ name: pilotVersion, applied: false }]);
  firstMigration = await migrateIdentity(migrator);
  beforeSeed = await takeRows('SELECT id FROM app.users');
  users = createUsers(runtime);
  seeded = await seedAdmin(users, admin);
  signing = key();
  jwtConfig = {
    issuer: 'identity-test',
    audience: 'core-test',
    activeKid: 'current',
    privateKey: privatePem(signing),
    keys: { current: publicPem(signing) },
  };
  const operations = await createOperations(
    users,
    createTokens(jwtConfig, () => clock),
  );
  client = watchApp(operations);
}, 140_000);

afterAll(async () => {
  try {
    await Promise.all([migrator?.close(), runtime?.close()]);
  } finally {
    stack?.close();
  }
});
describe('4.1 PostgreSQL, migraciones, bcrypt, registro y seed', () => {
  it('aplica una vez la migración de negocio y conserva el piloto y su historial', async () => {
    const expected = [pilotVersion, '002-create-identity-users.sql'];
    expect(firstMigration).toEqual([
      { name: expected[0], applied: false },
      { name: expected[1], applied: true },
    ]);
    expect(await migrateIdentity(migrator)).toEqual(
      expected.map((name) => ({ name, applied: false })),
    );
    expect(await history()).toEqual(expected.map((name) => ({ name })));
    expect(
      (await runtime.query('SELECT marker FROM app.g02_pilot'))[0],
    ).toEqual([{ marker: 'identity-business-pilot' }]);
    await expect(
      runtime.query('SELECT name FROM migration."SequelizeMeta"'),
    ).rejects.toMatchObject({ original: { code: '42501' } });
    await expect(
      runtime.query('CREATE TABLE app.disallowed(id int)'),
    ).rejects.toMatchObject({ original: { code: '42501' } });
  });

  it('revierte DDL e historial de una migración fallida y reintenta la misma versión', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'identity-migration-'));
    const path = join(directory, 'probe.sql');
    const version = 'test-rollback.sql';
    const initial = await history();
    try {
      await writeFile(
        path,
        'CREATE TABLE app.i009_probe (id int); INSERT INTO app.i009_probe VALUES (1); SELECT 1 / 0;',
      );
      await expect(
        migrateVersions(migrator, [[version, path]]),
      ).rejects.toMatchObject({ original: { code: '22012' } });
      expect(await history()).toEqual(initial);
      expect(
        await takeRows("SELECT to_regclass('app.i009_probe') AS relation"),
      ).toEqual([{ relation: null }]);
      await writeFile(
        path,
        'CREATE TABLE app.i009_probe (id int); INSERT INTO app.i009_probe VALUES (1);',
      );
      expect(await migrateVersions(migrator, [[version, path]])).toEqual([
        { name: version, applied: true },
      ]);
      expect(await migrateVersions(migrator, [[version, path]])).toEqual([
        { name: version, applied: false },
      ]);
      expect(await takeRows('SELECT id FROM app.i009_probe')).toEqual([
        { id: 1 },
      ]);
      expect(
        (await history()).filter(({ name }) => name === version),
      ).toHaveLength(1);
      await migrator.transaction(async (transaction) => {
        await migrator.query('DROP TABLE app.i009_probe', { transaction });
        await migrator.query(
          'DELETE FROM migration."SequelizeMeta" WHERE name=$1',
          { bind: [version], transaction },
        );
      });
      expect(await history()).toEqual(initial);
    } finally {
      await rm(path, { force: true });
      await rmdir(directory);
    }
  });

  it('impone restricciones SQL de nulabilidad, rol, email, hash y versión', async () => {
    const seed = await byEmail(admin.email);
    for (const [sql, code] of [
      ['UPDATE app.users SET email=NULL WHERE id=$1', '23502'],
      ["UPDATE app.users SET role='UNDEFINED' WHERE id=$1", '23514'],
      [
        "UPDATE app.users SET email=' UPCASE@example.invalid ' WHERE id=$1",
        '23514',
      ],
      ["UPDATE app.users SET password_hash='plaintext' WHERE id=$1", '23514'],
      ['UPDATE app.users SET auth_version=0 WHERE id=$1', '23514'],
    ])
      await expect(
        runtime.query(sql, { bind: [seed.id] }),
      ).rejects.toMatchObject({ original: { code } });
  });

  it('crea un Admin en base limpia y repite sin sobrescribir; rechaza colisiones', async () => {
    expect(beforeSeed).toEqual([]);
    expect(seeded).toEqual({ created: true });
    const before = await byEmail(admin.email);
    expect(before.role).toBe('ADMIN');
    expect(bcrypt.getRounds(before.password_hash)).toBe(12);
    expect(await bcrypt.compare(password, before.password_hash)).toBe(true);
    expect(
      await seedAdmin(users, { ...admin, email: ' INITIAL@example.invalid ' }),
    ).toEqual({ created: false });
    await expect(
      seedAdmin(users, { ...admin, password: otherPassword }),
    ).rejects.toThrow();
    await expect(
      seedAdmin(users, { ...admin, email: 'another-admin@example.invalid' }),
    ).rejects.toThrow();
    await register('seed-collision@example.invalid');
    await expect(
      seedAdmin(users, { ...admin, email: 'seed-collision@example.invalid' }),
    ).rejects.toThrow();
    expect((await byEmail('seed-collision@example.invalid')).role).toBe(
      'CLIENT',
    );
    expect(await byEmail(admin.email)).toEqual(before);
    expect(
      await takeRows("SELECT id FROM app.users WHERE role='ADMIN'"),
    ).toEqual([{ id: before.id }]);
  });

  it('los entrypoints de migración y seed reconocen el estado ya aplicado', () => {
    const settings = {
      ...env,
      IDENTITY_DB_HOST: stack.runtime.host,
      IDENTITY_DB_PORT: String(stack.runtime.port),
      IDENTITY_MIGRATION_PASSWORD: stack.migrator.password,
      IDENTITY_RUNTIME_PASSWORD: stack.runtime.password,
      IDENTITY_SEED_EMAIL: admin.email,
      IDENTITY_SEED_PASSWORD: admin.password,
    };
    for (const [path, expected] of [
      [
        'services/identity/scripts/migrate.js',
        '002-create-identity-users.sql ya registrada',
      ],
      [
        'services/identity/scripts/seed.js',
        'Administrador inicial preservado.',
      ],
    ]) {
      const result = spawnSync(execPath, [path], {
        env: settings,
        encoding: 'utf8',
        timeout: 10000,
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(expected);
      expect(result.stdout + result.stderr).not.toContain(admin.password);
    }
  });

  it('crea solo Cliente, normaliza email y guarda exclusivamente un hash bcrypt', async () => {
    const body = await register('  REGISTER@Example.Invalid ');
    const row = await byEmail('register@example.invalid');
    expect(row).toMatchObject({
      id: body.id,
      role: 'CLIENT',
      enabled: true,
      auth_version: '1',
    });
    expect(bcrypt.getRounds(row.password_hash)).toBe(12);
    expect(await bcrypt.compare(password, row.password_hash)).toBe(true);
    expect(await bcrypt.compare(otherPassword, row.password_hash)).toBe(false);
    expect(JSON.stringify(row)).not.toContain(password);
    expect(Object.keys(body).sort()).toEqual(['id', 'role']);
    await client
      .post(identityPaths.register)
      .send({ email: 'register@example.invalid', password })
      .expect(409);
    await client
      .post(identityPaths.register)
      .send({ email: 'REGISTER@EXAMPLE.INVALID', password })
      .expect(409);
  });

  it.each([
    { email: 'invalid' },
    { password: '' },
    { password: 'a'.repeat(73) },
    { password: 'é'.repeat(37) },
    { role: 'ADMIN' },
    { role: 'EVENT_OWNER' },
    { enabled: false },
    { auth_version: '0' },
    { extra: 'x' },
  ])('rechaza entrada inválida o privilegiada %#', async (override) => {
    const input = { email: 'blocked@example.invalid', password, ...override };
    const response = await client
      .post(identityPaths.register)
      .send(input)
      .expect(400);
    expect(response.body.code).toBe('INVALID_INPUT');
    expect(await byEmail('blocked@example.invalid')).toBeUndefined();
  });

  it('acepta 72 bytes UTF-8 y conserva espacios de contraseña', async () => {
    const exact = ' ' + 'é'.repeat(35) + ' ';
    await register('bytes@example.invalid', exact);
    const row = await byEmail('bytes@example.invalid');
    expect(await bcrypt.compare(exact, row.password_hash)).toBe(true);
    expect(await bcrypt.compare(exact.trim(), row.password_hash)).toBe(false);
  });

  it('resuelve dos registros simultáneos contra UNIQUE real', async () => {
    const results = await Promise.all([
      client
        .post(identityPaths.register)
        .send({ email: '  RACE@example.invalid', password }),
      client
        .post(identityPaths.register)
        .send({ email: 'race@EXAMPLE.invalid  ', password }),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(
      await takeRows(
        "SELECT email FROM app.users WHERE email='race@example.invalid'",
      ),
    ).toEqual([{ email: 'race@example.invalid' }]);
  });
});

describe('4.2 JWT y autenticación real', () => {
  it('autentica al Admin inicial y emite un token de 15 minutos con claims exactos', async () => {
    const data = await login(' INITIAL@EXAMPLE.INVALID ');
    const { payload, protectedHeader } = await jwtVerify(
      data.token,
      signing.publicKey,
      {
        algorithms: ['RS256'],
        issuer: jwtConfig.issuer,
        audience: jwtConfig.audience,
        currentDate: new Date(clock),
      },
    );
    expect(protectedHeader).toMatchObject({
      alg: 'RS256',
      kid: 'current',
      typ: 'JWT',
    });
    const row = await byEmail(admin.email);
    expect(payload).toMatchObject({
      sub: row.id,
      auth_version: '1',
      iat: fixedTime / 1000,
      exp: fixedTime / 1000 + 900,
    });
    expect(data.expires_at).toBe(new Date(fixedTime + 900_000).toISOString());
    expect(JSON.stringify(payload)).not.toContain(admin.email);
  });

  it('rechaza contraseña incorrecta, falta de cuenta y cuenta deshabilitada con el mismo mensaje', async () => {
    const user = await register('disabled@example.invalid');
    await migrator.query('UPDATE app.users SET enabled=false WHERE id=$1', {
      bind: [user.id],
    });
    const inputs = [
      { email: admin.email, password: otherPassword },
      { email: 'missing@example.invalid', password },
      { email: 'disabled@example.invalid', password },
    ];
    const responses = await Promise.all(
      inputs.map((input) =>
        client.post(identityPaths.login).send(input).expect(401),
      ),
    );
    expect(new Set(responses.map(({ body }) => body.message)).size).toBe(1);
    for (const { body, text } of responses) {
      expect(body.code).toBe('UNAUTHENTICATED');
      for (const secret of [password, otherPassword])
        expect(text).not.toContain(secret);
    }
  });

  it('comprueba frontera exacta de vigencia y tolerancia con reloj controlado', async () => {
    const token = (await login(admin.email)).token;
    try {
      clock = fixedTime + 929_000;
      await promote(missingId, token).then((response) =>
        expect(response.status).toBe(404),
      );
      clock = fixedTime + 930_000;
      const reply = await promote(missingId, token);
      expect(reply.status).toBe(401);
      expect(reply.body.code).toBe('UNAUTHENTICATED');
    } finally {
      clock = fixedTime;
    }
  });

  it('valida ausencias, JWT malformado, alteración, firma, algoritmo, iss, aud, kid y claims', async () => {
    const user = await byEmail(admin.email);
    const tick = fixedTime / 1000;
    const payload = {
      sub: user.id,
      iss: jwtConfig.issuer,
      aud: jwtConfig.audience,
      iat: tick,
      exp: tick + 900,
      auth_version: '1',
    };
    const sign = (
      data,
      keyMaterial = signing.privateKey,
      kid = 'current',
      alg = 'RS256',
    ) =>
      new SignJWT(data)
        .setProtectedHeader({ alg, kid, typ: 'JWT' })
        .sign(keyMaterial);
    const valid = await sign(payload);
    const [header, content, signature] = valid.split('.');
    const altered =
      header +
      '.' +
      content +
      '.' +
      (signature[0] === 'A' ? 'B' : 'A') +
      signature.slice(1);
    const invalid = [
      'invalid',
      new UnsecuredJWT({}).encode(),
      altered,
      await sign(payload, key().privateKey),
      await sign(payload, randomBytes(32), 'current', 'HS256'),
      await sign(payload, signing.privateKey, 'unknown'),
      await sign({ ...payload, iss: 'different' }),
      await sign({ ...payload, aud: 'different' }),
      await sign({ ...payload, auth_version: 1 }),
      await sign({ ...payload, sub: 'invalid' }),
      await sign({ ...payload, exp: undefined }),
      await sign({ ...payload, iat: tick + 31, exp: tick + 931 }),
    ];
    for (const token of invalid) {
      const response = await promote(missingId, token);
      expect(response.status).toBe(401);
      expect(response.body.code).toBe('UNAUTHENTICATED');
    }
    await client
      .patch(promotionPath(missingId))
      .send({ role: 'EVENT_OWNER' })
      .expect(401);
    await client
      .patch(promotionPath(missingId))
      .set('Authorization', ['Bearer ' + valid, 'Bearer ' + valid])
      .send({ role: 'EVENT_OWNER' })
      .expect(401);
    expect((await promote(missingId, valid)).status).toBe(404);
  });

  it('conserva un BIGINT superior al rango seguro de Number entre PostgreSQL y el JWT', async () => {
    const email = 'precise@example.invalid';
    const { id } = await register(email);
    const exact = '9007199254740993';
    await migrator.query('UPDATE app.users SET auth_version=$1 WHERE id=$2', {
      bind: [exact, id],
    });
    const { token } = await login(email);
    const { payload } = await jwtVerify(token, signing.publicKey, {
      currentDate: new Date(clock),
    });
    expect(payload.auth_version).toBe(exact);
    const snapshot = await internal(client.get(authPath(id))).expect(200);
    expect(snapshot.body.auth_version).toBe(exact);
  });

  it('rechaza material de firma inválido y una clave activa que no coincide', () => {
    const invalid = 'pem-fixture-invalida';
    for (const config of [
      { ...jwtConfig, privateKey: invalid },
      { ...jwtConfig, activeKid: 'unknown' },
      { ...jwtConfig, keys: { current: publicPem(key()) } },
    ]) {
      expect(() => createTokens(config, () => clock)).toThrow(
        'Configuración criptográfica de Identity inválida.',
      );
    }
  });

  it('rota dos pares de claves reales y retira la anterior al terminar la vigencia', async () => {
    const replacement = key();
    const overlapping = {
      ...jwtConfig,
      keys: { ...jwtConfig.keys, next: publicPem(replacement) },
    };
    const before = createTokens(overlapping, () => clock);
    const next = createTokens(
      {
        ...overlapping,
        activeKid: 'next',
        privateKey: privatePem(replacement),
      },
      () => clock,
    );
    const user = {
      id: (await byEmail(admin.email)).id,
      authVersion: '9007199254740993',
    };
    const oldJwt = await before.issue(user);
    const newJwt = await next.issue(user);
    expect((await next.verify(oldJwt.token)).auth_version).toBe(
      user.authVersion,
    );
    expect((await before.verify(newJwt.token)).auth_version).toBe(
      user.authVersion,
    );
    const retired = createTokens(
      {
        ...overlapping,
        activeKid: 'next',
        privateKey: privatePem(replacement),
        keys: { next: publicPem(replacement) },
      },
      () => clock,
    );
    try {
      clock = fixedTime + 930_000;
      await expect(next.verify(oldJwt.token)).rejects.toMatchObject({
        code: 'UNAUTHENTICATED',
      });
      await expect(retired.verify(oldJwt.token)).rejects.toMatchObject({
        code: 'UNAUTHENTICATED',
      });
      expect(
        (await retired.verify((await retired.issue(user)).token)).sub,
      ).toBe(user.id);
    } finally {
      clock = fixedTime;
    }
  });
});

describe('4.3 promoción, consulta interna y observabilidad', () => {
  it('promueve una vez ante concurrencia, rechaza el JWT obsoleto y emite la versión vigente', async () => {
    const email = 'promotion@example.invalid';
    const { id } = await register(email);
    const previous = (await login(email)).token;
    const supervisor = (await login(admin.email)).token;
    const results = await Promise.all([
      promote(id, supervisor),
      promote(id, supervisor),
    ]);
    for (const response of results) {
      expect(response.status).toBe(200);
      expect(authorizationSchema.parse(response.body)).toEqual({
        id,
        role: 'EVENT_OWNER',
        enabled: true,
        auth_version: '2',
      });
    }
    expect((await promote(id, supervisor)).body.auth_version).toBe('2');
    expect((await byId(id)).auth_version).toBe('2');
    const stale = await promote(id, previous);
    expect(stale.status).toBe(401);
    expect(stale.body.code).toBe('AUTH_VERSION_STALE');
    const current = (await login(email)).token;
    const { payload } = await jwtVerify(current, signing.publicKey, {
      currentDate: new Date(clock),
    });
    expect(payload.auth_version).toBe('2');
    expect((await promote(id, current)).status).toBe(403);
    expect((await byId(id)).auth_version).toBe('2');
  });

  it('rechaza autopromoción, privilegios declarados, estado deshabilitado y transiciones incompatibles sin persistir', async () => {
    const target = await register('protected@example.invalid');
    const current = await byId(target.id);
    const token = (await login(current.email)).token;
    const adminToken = (await login(admin.email)).token;
    const owner = await register('owner@example.invalid');
    await promote(owner.id, adminToken);
    const ownerToken = (await login('owner@example.invalid')).token;
    for (const role of ['EVENT_OWNER', 'ADMIN'])
      expect((await promote(target.id, token, role)).status).toBe(403);
    expect((await promote(target.id, ownerToken)).status).toBe(403);
    await authenticate(client.patch(promotionPath(target.id)), token)
      .set('X-User-Role', 'ADMIN')
      .send({ role: 'EVENT_OWNER' })
      .expect(403);
    const tick = fixedTime / 1000;
    const claim = await new SignJWT({ role: 'ADMIN', auth_version: '1' })
      .setIssuer(jwtConfig.issuer)
      .setAudience(jwtConfig.audience)
      .setSubject(target.id)
      .setIssuedAt(tick)
      .setExpirationTime(tick + 900)
      .setProtectedHeader({ alg: 'RS256', kid: 'current', typ: 'JWT' })
      .sign(signing.privateKey);
    expect((await promote(target.id, claim)).status).toBe(403);
    const adminRow = await byEmail(admin.email);
    expect((await promote(adminRow.id, adminToken)).status).toBe(403);
    expect((await promote(target.id, adminToken, 'ADMIN')).status).toBe(409);
    expect((await promote(owner.id, adminToken, 'CLIENT')).status).toBe(409);
    expect((await promote(target.id, adminToken, 'INVALID')).status).toBe(400);
    await migrator.query('UPDATE app.users SET auth_version=2 WHERE id=$1', {
      bind: [adminRow.id],
    });
    try {
      const stale = await promote(target.id, adminToken);
      expect(stale.status).toBe(401);
      expect(stale.body.code).toBe('AUTH_VERSION_STALE');
    } finally {
      await migrator.query('UPDATE app.users SET auth_version=1 WHERE id=$1', {
        bind: [adminRow.id],
      });
    }
    expect(await byId(target.id)).toEqual(current);
    await migrator.query('UPDATE app.users SET enabled=false WHERE id=$1', {
      bind: [target.id],
    });
    expect((await promote(target.id, token)).status).toBe(401);
    expect((await byId(target.id)).role).toBe('CLIENT');
    expect((await byId(target.id)).auth_version).toBe('1');
  });

  it('revierte rol y versión ante un fallo real de persistencia', async () => {
    const { id } = await register('rollback@example.invalid');
    const supervisor = (await login(admin.email)).token;
    const before = await byId(id);
    await migrator.query(
      'ALTER TABLE app.users ADD CONSTRAINT i009_promotion_probe CHECK (id <> ' +
        migrator.escape(id) +
        " OR role = 'CLIENT')",
    );
    try {
      const response = await promote(id, supervisor);
      expect(response.status).toBe(500);
      expect(response.body.code).toBe('INTERNAL_ERROR');
      expect(await byId(id)).toEqual(before);
    } finally {
      await migrator.query(
        'ALTER TABLE app.users DROP CONSTRAINT i009_promotion_probe',
      );
    }
  });

  it('consulta únicamente privilegios vigentes y deniega credenciales ausentes, inválidas o no autorizadas', async () => {
    const { id } = await register('internal@example.invalid');
    expect(() =>
      createApp({
        operations: {},
        clients: [clients[1], { ...clients[2], token: serviceSecret }],
      }),
    ).toThrow('Configuración de clientes internos duplicada.');
    await client.get(authPath(id)).expect(401);
    await internal(
      client.get(authPath(id)),
      'authorized',
      serviceSecret + 'x',
    ).expect(401);
    await internal(client.get(authPath(id)), 'denied', deniedSecret).expect(
      403,
    );
    await internal(client.get(authPath(missingId))).expect(404);
    const response = await internal(client.get(authPath(id))).expect(200);
    expect(authorizationSchema.parse(response.body)).toEqual({
      id,
      role: 'CLIENT',
      enabled: true,
      auth_version: '1',
    });
    for (const secret of secrets) expect(response.text).not.toContain(secret);
    expect(response.text).not.toContain('internal@example.invalid');
    await migrator.query('UPDATE app.users SET enabled=false WHERE id=$1', {
      bind: [id],
    });
    const disabled = await internal(client.get(authPath(id))).expect(200);
    expect(disabled.body.enabled).toBe(false);
  });

  it('emite un solo log previo en registro, login, rechazos, conflicto y promoción', async () => {
    observed.length = 0;
    const registration = await client
      .post(identityPaths.register)
      .send({ email: 'logging@example.invalid', password })
      .expect(201);
    secrets.push((await byId(registration.body.id)).password_hash);
    secrets.push((await byEmail(admin.email)).password_hash);
    assertObservation(registration, null);
    const signed = await client
      .post(identityPaths.login)
      .send(admin)
      .expect(200);
    secrets.push(signed.body.token);
    assertObservation(signed, null);
    const invalid = await client
      .post(identityPaths.login)
      .send({ ...admin, password: otherPassword })
      .expect(401);
    assertObservation(invalid, 'authentication');
    const denied = await client
      .patch(promotionPath(registration.body.id))
      .send({ role: 'EVENT_OWNER' })
      .expect(401);
    assertObservation(denied, 'authentication');
    const owner = await login('logging@example.invalid');
    observed.length = 0;
    const forbidden = await promote(registration.body.id, owner.token);
    expect(forbidden.status).toBe(403);
    assertObservation(forbidden, 'authorization');
    const success = await promote(registration.body.id, signed.body.token);
    expect(success.status).toBe(200);
    assertObservation(success, null);
    const conflict = await client
      .post(identityPaths.register)
      .send({ email: 'logging@example.invalid', password })
      .expect(409);
    assertObservation(conflict, 'business');
  });

  it('contrasta el OpenAPI con las respuestas reales de las cuatro operaciones y un rechazo', async () => {
    const contract = JSON.parse(
      await readFile(
        new URL(
          '../../../packages/contracts/openapi/identity.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    const email = 'contract@example.invalid';
    const registration = await client
      .post(identityPaths.register)
      .send({ email, password })
      .expect(201);
    const loginReply = await client
      .post(identityPaths.login)
      .send({ email, password })
      .expect(200);
    const supervisor = (await login(admin.email)).token;
    const promoted = await promote(registration.body.id, supervisor);
    const privileges = await internal(
      client.get(authPath(registration.body.id)),
    ).expect(200);
    const unauthenticated = await client
      .get(authPath(registration.body.id))
      .expect(401);
    for (const [path, method, status, name, definition, reply] of [
      [
        identityPaths.register,
        'post',
        201,
        'Registration',
        registrationSchema,
        registration,
      ],
      [identityPaths.login, 'post', 200, 'Login', loginSchema, loginReply],
      [
        identityPaths.promote,
        'patch',
        200,
        'Authorization',
        authorizationSchema,
        promoted,
      ],
      [
        identityPaths.authorization,
        'get',
        200,
        'Authorization',
        authorizationSchema,
        privileges,
      ],
      [
        identityPaths.authorization,
        'get',
        401,
        'Error',
        httpErrorSchema,
        unauthenticated,
      ],
    ]) {
      const declared =
        contract.paths[path.replace(':id', '{id}')][method].responses[status];
      expect(reply.status).toBe(status);
      expect(reply.headers['content-type']).toBe(
        'application/json; charset=utf-8',
      );
      expect(declared.content['application/json'].schema.$ref).toBe(
        '#/components/schemas/' + name,
      );
      expect(definition.safeParse(reply.body).success).toBe(true);
      expect(reply.headers['x-request-id']).toBeTruthy();
      expect(reply.headers['x-correlation-id']).toBeTruthy();
    }
  });

  it('deniega temporalmente la consulta y los efectos protegidos al fallar la conexión PostgreSQL', async () => {
    const supervisor = (await login(admin.email)).token;
    const { id } = await register('unavailable@example.invalid');
    const before = await byId(id);
    const unavailableConnection = openDatabase({
      ...stack.runtime,
      password: 'invalid-fixture-secret',
    });
    try {
      const down = await createOperations(
        createUsers(unavailableConnection),
        createTokens(jwtConfig, () => clock),
      );
      const failingClient = watchApp(down);
      observed.length = 0;
      const internalReply = await internal(
        failingClient.get(authPath(id)),
      ).expect(503);
      assertObservation(internalReply, 'dependency');
      const protectedReply = await authenticate(
        failingClient.patch(promotionPath(id)),
        supervisor,
      )
        .send({ role: 'EVENT_OWNER' })
        .expect(503);
      assertObservation(protectedReply, 'dependency');
      expect(await byId(id)).toEqual(before);
    } finally {
      await unavailableConnection.close();
    }
  });
  it('devuelve 503 cuando el motor PostgreSQL del ensayo está detenido', async () => {
    const isolatedRuntime = openDatabase(stack.runtime);
    stack.close();
    try {
      const down = await createOperations(
        createUsers(isolatedRuntime),
        createTokens(jwtConfig, () => clock),
      );
      const stoppedClient = watchApp(down);
      observed.length = 0;
      const response = await internal(
        stoppedClient.get(authPath(missingId)),
      ).expect(503);
      assertObservation(response, 'dependency');
    } finally {
      await isolatedRuntime.close();
    }
  });
});
