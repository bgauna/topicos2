import { afterAll, beforeAll, expect, it } from 'vitest';
import { GenericContainer, Wait } from 'testcontainers';
import { openTicketingDatabase } from '../../../services/ticketing/src/database.js';
import {
  connect,
  jetstream,
  jetstreamManager,
} from '@ticketera/messaging/jetstream';
import { randomBytes, randomUUID } from 'node:crypto';
import { TextEncoder } from 'node:util';

let postgres, nats, db, connection;
const password = randomBytes(24).toString('hex');
beforeAll(async () => {
  postgres = await new GenericContainer(
    'postgres:17.12-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7',
  )
    .withEnvironment({
      POSTGRES_USER: 'core_test',
      POSTGRES_PASSWORD: password,
      POSTGRES_DB: 'core_test',
    })
    .withExposedPorts(5432)
    .withHealthCheck({
      test: ['CMD-SHELL', 'pg_isready -h 127.0.0.1 -U core_test'],
      interval: 500,
      timeout: 3000,
      retries: 20,
    })
    .withWaitStrategy(Wait.forHealthCheck())
    .start();
  nats = await new GenericContainer(
    'nats:2.14.10-alpine@sha256:311da47e2f31c26e99c623cd78d486a1e8ab039c49b32652770bb91a4f70512e',
  )
    .withCommand(['-js'])
    .withExposedPorts(4222)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();
  db = openTicketingDatabase({
    host: postgres.getHost(),
    port: postgres.getMappedPort(5432),
    database: 'core_test',
    user: 'core_test',
    password,
  });
  connection = await connect({
    servers: 'nats://' + nats.getHost() + ':' + nats.getMappedPort(4222),
    timeout: 1000,
  });
}, 150_000);
afterAll(async () => {
  try {
    await Promise.all([connection?.close(), db?.close()]);
  } finally {
    await Promise.all([nats?.stop(), postgres?.stop()]);
  }
}, 60_000);

it('comprueba PostgreSQL y el ACK de JetStream en contenedores gestionados por Testcontainers', async () => {
  expect((await db.query('SELECT 1 AS ok'))[0]).toEqual([{ ok: 1 }]);
  const manager = await jetstreamManager(connection);
  await manager.streams.add({ name: 'CORE_TEST', subjects: ['core.test'] });
  const id = randomUUID();
  const payload = new TextEncoder().encode('fixture');
  const first = await jetstream(connection).publish('core.test', payload, {
    msgID: id,
  });
  const repeated = await jetstream(connection).publish('core.test', payload, {
    msgID: id,
  });
  expect(repeated).toMatchObject({
    stream: 'CORE_TEST',
    duplicate: true,
    seq: first.seq,
  });
});
