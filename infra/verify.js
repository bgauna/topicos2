import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import process from 'node:process';

const owners = ['identity', 'catalog', 'ticketing'];
const stream = 'G02_PILOT';
const subject = 'g02.pilot.storage';
const roles = ['migrator', 'runtime'];
const log = (message) => process.stdout.write(message + '\n');

function sql(client, args, query, options) {
  return client.postgres(args, { input: query + '\n', ...options });
}

function instance(client, service) {
  const id = client.compose(['ps', '-q', service]).stdout;
  assert.ok(id, service + ' está ausente');
  const state = client.docker([
    'inspect',
    '--format',
    '{{json .State}}',
    id,
  ]).stdout;
  const summary = JSON.parse(state);
  assert.equal(summary.Health.Status, 'healthy');
  return { id, started: summary.StartedAt };
}

function restart(client, service, observeOther) {
  const before = instance(client, service);
  client.compose(['restart', service]);
  observeOther();
  client.compose([
    'up',
    '-d',
    '--no-deps',
    '--wait',
    '--wait-timeout',
    '90',
    service,
  ]);
  const after = instance(client, service);
  assert.equal(
    after.id,
    before.id,
    service + ' fue recreado durante la prueba',
  );
  assert.notEqual(after.started, before.started);
}

function recordMessage(client, marker) {
  const list = JSON.parse(client.nats(['stream', 'ls', '--json']).stdout) ?? [];
  if (!list.some((entry) => (entry.config?.name ?? entry) === stream)) {
    client.nats([
      'stream',
      'add',
      stream,
      '--subjects',
      subject,
      '--storage',
      'file',
      '--replicas',
      '1',
      '--max-msgs',
      '100',
      '--defaults',
    ]);
  }
  const info = JSON.parse(
    client.nats(['stream', 'info', stream, '--json']).stdout,
  );
  assert.deepEqual(info.config.subjects, [subject]);
  assert.equal(info.config.storage, 'file');
  client.nats(['pub', '--jetstream', subject, marker]);
  return JSON.parse(client.nats(['stream', 'info', stream, '--json']).stdout)
    .state.last_seq;
}

function readMessage(client, sequence, marker) {
  const response = client.nats([
    'stream',
    'get',
    stream,
    String(sequence),
    '--json',
  ]).stdout;
  const message = JSON.parse(response);
  assert.equal(Buffer.from(message.data, 'base64').toString(), marker);
}

export function checkStorage(client) {
  const marker = randomUUID();
  const postgres = ['admin', 'postgres'];
  sql(
    client,
    postgres,
    'CREATE TABLE IF NOT EXISTS public.g02_storage_pilot (marker text PRIMARY KEY);' +
      " INSERT INTO public.g02_storage_pilot VALUES ('" +
      marker +
      "');",
  );
  const readPostgres = () =>
    assert.equal(
      sql(
        client,
        postgres,
        "SELECT marker FROM public.g02_storage_pilot WHERE marker = '" +
          marker +
          "';",
      ).stdout,
      marker,
    );

  const sequence = recordMessage(client, marker);
  const readNats = () => readMessage(client, sequence, marker);
  readPostgres();
  readNats();
  log(
    'Antes: PostgreSQL=presente; JetStream=presente (secuencia ' +
      sequence +
      ').',
  );

  const natsBefore = instance(client, 'nats');
  restart(client, 'postgres', readNats);
  assert.deepEqual(instance(client, 'nats'), natsBefore);
  readPostgres();
  log(
    'Reinicio PostgreSQL: fila recuperada; JetStream respondió sin reinicio.',
  );

  const pgBefore = instance(client, 'postgres');
  restart(client, 'nats', readPostgres);
  assert.deepEqual(instance(client, 'postgres'), pgBefore);
  readNats();
  log('Reinicio NATS: mensaje recuperado; PostgreSQL respondió sin reinicio.');
}

function roleArgs(owner, role, database = owner + '_db') {
  return ['role', owner, role, database];
}

function denied(client, args, query, reason) {
  const result = sql(client, args, '\\set VERBOSITY verbose\n' + query, {
    allowFailure: true,
  });
  assert.notEqual(result.status, 0, 'Se aceptó una operación prohibida');
  assert.match(result.stderr, reason);
}

function readOwner(client, owner) {
  assert.equal(
    sql(
      client,
      roleArgs(owner, 'runtime'),
      "SELECT marker FROM app.g02_pilot WHERE marker = 'g02-" + owner + "';",
    ).stdout,
    'g02-' + owner,
  );
  assert.equal(
    sql(
      client,
      roleArgs(owner, 'migrator'),
      'SELECT count(*) FROM migration."SequelizeMeta";',
    ).stdout,
    '1',
  );
}

export function checkOwners(client) {
  const databases = sql(
    client,
    ['admin', 'postgres'],
    'SELECT datname FROM pg_database WHERE NOT datistemplate AND datname <> current_database() ORDER BY datname;',
  );
  assert.deepEqual(databases.stdout.split(/\r?\n/), [
    'catalog_db',
    'identity_db',
    'ticketing_db',
  ]);
  for (const owner of owners) {
    const migrator = roleArgs(owner, 'migrator');
    const runtime = roleArgs(owner, 'runtime');
    sql(
      client,
      migrator,
      "BEGIN; ALTER TABLE app.g02_pilot ALTER COLUMN marker SET DEFAULT 'g02-ddl'; ROLLBACK;",
    );
    sql(
      client,
      runtime,
      "INSERT INTO app.g02_pilot (marker) VALUES ('g02-" +
        owner +
        "') ON CONFLICT (marker) DO NOTHING;" +
        " BEGIN; INSERT INTO app.g02_pilot (marker) VALUES ('g02-dml-check');" +
        " UPDATE app.g02_pilot SET marker = 'g02-dml-check-updated' WHERE marker = 'g02-dml-check';" +
        " DELETE FROM app.g02_pilot WHERE marker = 'g02-dml-check-updated'; ROLLBACK;",
    );
    readOwner(client, owner);
    denied(
      client,
      runtime,
      'CREATE TABLE app.g02_runtime_denied (id integer);',
      /42501/,
    );
    denied(
      client,
      runtime,
      'SELECT name FROM migration."SequelizeMeta";',
      /42501/,
    );
    for (const role of roles) {
      const privilege = sql(
        client,
        roleArgs(owner, role),
        'SELECT NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)' +
          ' AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member = roles.oid)' +
          ' FROM pg_roles AS roles WHERE rolname = current_user;',
      );
      assert.equal(
        privilege.stdout,
        't',
        owner + ' ' + role + ' tiene privilegios no autorizados',
      );
      for (const target of owners.filter((entry) => entry !== owner)) {
        denied(
          client,
          roleArgs(owner, role, target + '_db'),
          "INSERT INTO app.g02_pilot (marker) VALUES ('g02-foreign-denied');",
          /does not have CONNECT privilege/i,
        );
      }
    }
    log(
      owner +
        '_db: DDL migrador, DML ejecución y separación de roles verificados; dos bases ajenas rechazadas para ambos roles.',
    );
  }
}

export function checkRecovery(client) {
  for (const owner of owners) readOwner(client, owner);
  client.postgres(['bootstrap']);
  client.postgres(['migrate']);
  for (const owner of owners) readOwner(client, owner);
  log(
    'Bootstrap y migraciones repetidos: 1 versión por propietario y datos conservados.',
  );
  const before = instance(client, 'nats');
  restart(client, 'postgres', () => instance(client, 'nats'));
  assert.deepEqual(instance(client, 'nats'), before);
  checkOwners(client);
  log(
    'Después del reinicio: se conservan los tres marcadores, versiones y permisos.',
  );
}
