import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout } from 'node:timers/promises';
import { URL, fileURLToPath } from 'node:url';

const image =
  'redis:8.4.0-alpine@sha256:e9a8794f6d9d48751f76eeff9b8402405e208d043b35602a33ea415e7cff347c';
const script = fileURLToPath(
  new URL('../../../../infra/redis/recommendations.sh', import.meta.url),
).replaceAll('\\', '/');

export async function startRedis() {
  const name = 'ticketera-redis-' + randomUUID().slice(0, 12);
  const reservation = createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise((resolve, reject) =>
    reservation.close((error) => (error ? reject(error) : resolve())),
  );
  const password = randomBytes(24).toString('hex');
  const environment = {
    ...env,
    RECOMMENDATIONS_REDIS_PASSWORD: password,
    REDISCLI_AUTH: password,
  };
  function docker(...args) {
    const result = spawnSync('docker', args, {
      encoding: 'utf8',
      env: environment,
      timeout: 120_000,
    });
    if (result.status !== 0)
      throw new Error(
        'Redis de pruebas falló en ' +
          args[0] +
          ' (' +
          (result.error?.code ?? result.status) +
          ').',
      );
    return result.stdout.trim();
  }
  docker(
    'run',
    '-d',
    '--name',
    name,
    '-p',
    '127.0.0.1:' + port + ':6379',
    '--user',
    'redis',
    '-e',
    'RECOMMENDATIONS_REDIS_PASSWORD',
    '-e',
    'REDISCLI_AUTH',
    '--mount',
    'type=bind,source=' +
      script +
      ',target=/etc/redis/recommendations.sh,readonly',
    '--entrypoint',
    'sh',
    image,
    '/etc/redis/recommendations.sh',
  );
  const cli = (...args) =>
    docker(
      'exec',
      name,
      'redis-cli',
      '--raw',
      '--user',
      'recommendations',
      ...args,
    );
  const close = () => docker('rm', '-f', name);
  try {
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        if (cli('PING') === 'PONG') break;
      } catch {
        if (attempt === 19) throw new Error('Redis no escuchó.');
      }
      await setTimeout(150);
    }
    return {
      password,
      url: 'redis://127.0.0.1:' + port,
      cli,
      close,
      stop: () => docker('stop', name),
      restart: () => docker('start', name),
    };
  } catch (error) {
    close();
    throw error;
  }
}
