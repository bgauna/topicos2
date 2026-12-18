import { spawnSync } from 'node:child_process';
import { randomUUID, randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { env } from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { setTimeout } from 'node:timers/promises';

const image =
  'postgres:17.12-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7';
const files = [
  ['infra/postgres/', '/opt/g02/postgres'],
  ['services/identity/migrations/', '/opt/g02/migrations/identity'],
  ['services/catalog/migrations/', '/opt/g02/migrations/catalog'],
  ['services/ticketing/migrations/', '/opt/g02/migrations/ticketing'],
];

export async function startPostgres({
  queryStats = false,
  restartable = false,
  waitingRoom = false,
} = {}) {
  let hostPort = '';
  if (restartable) {
    const reservation = createServer().listen(0, '127.0.0.1');
    await once(reservation, 'listening');
    hostPort = String(reservation.address().port);
    await new Promise((resolve, reject) =>
      reservation.close((error) => (error ? reject(error) : resolve())),
    );
  }
  const name = 'ticketera-i009-' + randomUUID().slice(0, 12);
  const secret = () => randomBytes(24).toString('hex');
  const variables = {
    POSTGRES_USER: 'core_admin',
    POSTGRES_DB: 'postgres',
    POSTGRES_PASSWORD: secret(),
    IDENTITY_MIGRATION_PASSWORD: secret(),
    IDENTITY_RUNTIME_PASSWORD: secret(),
    CATALOG_MIGRATION_PASSWORD: secret(),
    CATALOG_RUNTIME_PASSWORD: secret(),
    TICKETING_MIGRATION_PASSWORD: secret(),
    TICKETING_RUNTIME_PASSWORD: secret(),
    ...(waitingRoom
      ? {
          WAITING_ROOM_MIGRATION_PASSWORD: secret(),
          WAITING_ROOM_RUNTIME_PASSWORD: secret(),
        }
      : {}),
  };
  function docker(args, options = {}) {
    const result = spawnSync('docker', args, {
      env: { ...env, ...variables },
      encoding: 'utf8',
      timeout: 120_000,
      ...options,
    });
    if (result.status !== 0)
      throw new Error(
        'Docker de I-009 falló en ' +
          args[0] +
          ' (' +
          (result.error?.code ?? result.status) +
          ').',
      );
    return result.stdout.trim();
  }
  const mounts = files.flatMap(([source, target]) => [
    '--mount',
    'type=bind,source=' +
      fileURLToPath(
        new URL('../../../../' + source, import.meta.url),
      ).replaceAll('\\', '/') +
      ',target=' +
      target +
      ',readonly',
  ]);
  docker([
    'run',
    '-d',
    ...(!restartable ? ['--rm'] : []),
    '--name',
    name,
    '-p',
    '127.0.0.1:' + hostPort + ':5432',
    ...Object.keys(variables).flatMap((key) => ['-e', key]),
    ...mounts,
    image,
    ...(queryStats
      ? ['-c', 'shared_preload_libraries=pg_stat_statements']
      : []),
  ]);
  let running = true;
  const close = () => {
    if (running) {
      docker(restartable ? ['rm', '-f', '-v', name] : ['stop', name]);
      running = false;
    }
  };
  function run(...args) {
    return docker([
      'exec',
      '-i',
      name,
      'sh',
      '/opt/g02/postgres/run.sh',
      ...args,
    ]);
  }
  async function ready() {
    const deadline = Date.now() + 60_000;
    for (;;) {
      try {
        docker([
          'exec',
          name,
          'pg_isready',
          '-h',
          '127.0.0.1',
          '-U',
          'core_admin',
        ]);
        break;
      } catch (error) {
        if (Date.now() >= deadline) throw error;
        await setTimeout(250);
      }
    }
  }
  try {
    await ready();
    run('bootstrap');
    run('migrate');
    const host = '127.0.0.1';
    const endpoint = docker(['port', name, '5432/tcp']);
    const match = /^127\.0\.0\.1:([0-9]+)$/.exec(endpoint);
    if (!match) throw new Error('Puerto de prueba fuera del loopback.');
    const port = Number(match[1]);
    const config = (user, password) => ({ host, port, user, password });
    return {
      name,
      close,
      ...(restartable
        ? {
            async restart() {
              docker(['restart', name]);
              await ready();
            },
          }
        : {}),
      admin: config(variables.POSTGRES_USER, variables.POSTGRES_PASSWORD),
      migrator: config(
        'identity_migrator',
        variables.IDENTITY_MIGRATION_PASSWORD,
      ),
      runtime: config('identity_runtime', variables.IDENTITY_RUNTIME_PASSWORD),
      catalogMigrator: config(
        'catalog_migrator',
        variables.CATALOG_MIGRATION_PASSWORD,
      ),
      ticketingMigrator: config(
        'ticketing_migrator',
        variables.TICKETING_MIGRATION_PASSWORD,
      ),
      ticketingRuntime: config(
        'ticketing_runtime',
        variables.TICKETING_RUNTIME_PASSWORD,
      ),
      catalogRuntime: config(
        'catalog_runtime',
        variables.CATALOG_RUNTIME_PASSWORD,
      ),
      ...(waitingRoom
        ? {
            waitingMigrator: config(
              'waiting_room_migrator',
              variables.WAITING_ROOM_MIGRATION_PASSWORD,
            ),
            waitingRuntime: config(
              'waiting_room_runtime',
              variables.WAITING_ROOM_RUNTIME_PASSWORD,
            ),
          }
        : {}),
    };
  } catch (error) {
    close();
    throw error;
  }
}
