import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { env } from 'node:process';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { connect, jetstreamManager } from '@ticketera/messaging/jetstream';

const files = new URL('../../../../infra/nats/', import.meta.url);
const json = async (name) =>
  JSON.parse(await readFile(new URL(name, files), 'utf8'));

export async function startJetStream({ recommendations = false } = {}) {
  const image =
    'nats:2.14.10-alpine@sha256:311da47e2f31c26e99c623cd78d486a1e8ab039c49b32652770bb91a4f70512e';
  const name = 'ticketera-g13-' + randomUUID().slice(0, 12);
  const names = {
    infra: 'NATS_INFRA_PASSWORD',
    catalog_publisher: 'CATALOG_NATS_PASSWORD',
    ticketing_publisher: 'TICKETING_NATS_PASSWORD',
    mass_work_publisher: 'MASS_WORK_PUBLISHER_PASSWORD',
    mass_work_consumer: 'MASS_WORK_CONSUMER_PASSWORD',
    core_integration: 'CORE_INTEGRATION_NATS_PASSWORD',
    ...(recommendations
      ? { recommendations: 'RECOMMENDATIONS_NATS_PASSWORD' }
      : {}),
  };
  const secrets = Object.fromEntries(
    Object.values(names).map((key) => [key, randomBytes(24).toString('hex')]),
  );
  function docker(...args) {
    const result = spawnSync('docker', args, {
      env: { ...env, ...secrets },
      encoding: 'utf8',
      timeout: 120_000,
    });
    if (result.status !== 0) throw new Error('Docker G13 falló en ' + args[0]);
    return result.stdout.trim();
  }
  docker(
    'run',
    '-d',
    '--name',
    name,
    '-p',
    '127.0.0.1::4222',
    ...Object.keys(secrets).flatMap((key) => ['-e', key]),
    '--mount',
    'type=bind,source=' +
      fileURLToPath(
        new URL(recommendations ? 'recommendations.conf' : 'nats.conf', files),
      ).replaceAll('\\', '/') +
      ',target=/etc/nats/nats.conf,readonly',
    image,
    '--config',
    '/etc/nats/nats.conf',
  );
  const close = () => docker('rm', '-f', name);
  const settings = (user) => ({
    servers: 'nats://' + docker('port', name, '4222/tcp'),
    user,
    pass: secrets[names[user]],
    inboxPrefix: '_INBOX.' + user,
    timeout: 500,
    maxReconnectAttempts: 0,
  });
  async function connectAs(user) {
    const config = settings(user);
    for (let attempt = 0; ; attempt++) {
      try {
        return await connect(config);
      } catch (error) {
        if (attempt >= 20) throw error;
        await setTimeout(250);
      }
    }
  }
  try {
    const admin = await connectAs('infra');
    try {
      const manager = await jetstreamManager(admin);
      const config = await json('core-events.json');
      // A short broker window exercises the same path in an isolated test.
      await manager.streams.add({ ...config, duplicate_window: 500_000_000 });
      await manager.streams.add(await json('refund-events.json'));
      await manager.streams.add({
        ...(await json('mass-sale-work.json')),
        duplicate_window: 500_000_000,
      });
      await manager.consumers.add(
        'MASS_SALE_WORK',
        await json('mass-sale-workers.json'),
      );
      await manager.consumers.add(
        config.name,
        await json('core-integration.json'),
      );
      if (recommendations)
        await manager.consumers.add(
          config.name,
          await json('recommendations-consumer.json'),
        );
    } finally {
      await admin.close();
    }
    return {
      settings,
      connectAs,
      close,
      stop: () => docker('stop', name),
      restart: () => docker('start', name),
    };
  } catch (error) {
    close();
    throw error;
  }
}
