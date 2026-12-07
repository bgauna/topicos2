import { randomUUID as id } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { jetstream, jetstreamManager } from '@ticketera/messaging/jetstream';
import { natsPublisher, outboxPublisher } from '@ticketera/messaging';
import {
  catalogEventRevised,
  catalogSubject,
} from '@ticketera/contracts/catalog';
import {
  purchaseConfirmed,
  purchaseConfirmedSubject,
} from '@ticketera/contracts/sales';
import { startPostgres } from '../../identity/test/support/postgres.js';
import { openCatalogDatabase } from '../src/database.js';
import { migrateCatalog } from '../src/migrations.js';
import { catalogEvents } from '../src/events.js';
import { startJetStream } from './support/jetstream.js';

let postgres, migrator, runtime, broker;
const trace = { correlationId: id(), requestId: id() };
const create = () =>
  catalogEvents(runtime).create(
    { id: id() },
    {
      title: 'Teatro',
      description: 'Obra',
      category: 'Teatro',
      organizer: 'Sala',
      venue: 'Plaza',
      starts_at: '2027-01-05T15:00:00.000Z',
      display_tz: 'UTC',
      participants: ['Elenco'],
    },
    trace,
  );
const query = async (statement, bind = []) =>
  (await runtime.query(statement, { bind }))[0];
const read = async (event) =>
  (
    await query('SELECT * FROM app.outbox WHERE aggregate_id = $1', [event.id])
  )[0];

beforeAll(async () => {
  postgres = await startPostgres();
  migrator = openCatalogDatabase(postgres.catalogMigrator);
  runtime = openCatalogDatabase(postgres.catalogRuntime);
  await migrateCatalog(migrator);
  broker = await startJetStream();
}, 140_000);
afterAll(async () => {
  try {
    await Promise.all([migrator?.close(), runtime?.close()]);
  } finally {
    try {
      broker?.close();
    } finally {
      postgres?.close();
    }
  }
});

it('recupera el hecho confirmado con broker caído y ACK perdido, aun fuera de la ventana', async () => {
  const settings = broker.settings('catalog_publisher');
  const offline = natsPublisher(settings, catalogSubject);
  let publisher, replacement, competing;
  const build = (transport) =>
    outboxPublisher({
      contract: catalogEventRevised,
      publisher: transport,
      claim: () => query('SELECT * FROM app.claim_outbox(8)'),
      settle: async (...bind) =>
        (await query('SELECT app.settle_outbox($1,$2,$3) AS settled', bind))[0]
          .settled,
    });
  const worker = build(offline);
  let integration, admin;
  try {
    broker.stop();
    const event = await create();
    const before = await read(event);
    expect(before).toMatchObject({ state: 'PENDING', attempts: 0 });
    expect(await worker.poll()).toBe(1);
    expect(await read(event)).toMatchObject({ state: 'PENDING', attempts: 1 });
    broker.restart();
    admin = await broker.connectAs('infra');
    let runningSettings = broker.settings('catalog_publisher');
    publisher = natsPublisher(runningSettings, catalogSubject);
    let manager = await jetstreamManager(admin);
    async function due() {
      await migrator.query(
        'UPDATE app.outbox SET next_attempt_at = clock_timestamp() WHERE event_id = $1',
        { bind: [before.event_id] },
      );
    }
    await due();
    let accepted;
    const lostAck = build({
      async publish(fact) {
        accepted = await publisher.publish(fact);
        throw Error('ACK descartado por la prueba');
      },
    });
    expect(await lostAck.poll()).toBe(1);
    expect(accepted).toMatchObject({ stream: 'CORE_EVENTS', seq: 1 });
    expect(await read(event)).toMatchObject({ state: 'PENDING', attempts: 2 });
    expect((await manager.streams.info('CORE_EVENTS')).state.messages).toBe(1);
    await publisher.close();
    await admin.close();
    broker.stop();
    broker.restart();
    admin = await broker.connectAs('infra');
    manager = await jetstreamManager(admin);
    expect((await manager.streams.info('CORE_EVENTS')).state.messages).toBe(1);
    runningSettings = broker.settings('catalog_publisher');
    replacement = natsPublisher(runningSettings, catalogSubject);
    competing = natsPublisher(runningSettings, catalogSubject);
    await setTimeout(600);
    await due();
    const counts = await Promise.all([
      build(replacement).poll(),
      build(competing).poll(),
    ]);
    expect(counts.sort()).toEqual([0, 1]);
    expect(await read(event)).toMatchObject({
      event_id: before.event_id,
      payload: before.payload,
      state: 'SENT',
      sent_at: expect.any(Date),
      attempts: 3,
      claim_token: null,
    });
    expect((await manager.streams.info('CORE_EVENTS')).state.messages).toBe(2);

    const ticketing = natsPublisher(
      broker.settings('ticketing_publisher'),
      purchaseConfirmedSubject,
    );
    const aggregate = id();
    const fact = purchaseConfirmed.parse({
      event_id: id(),
      type: 'PurchaseConfirmed',
      version: 1,
      aggregate_id: aggregate,
      occurred_at: new Date().toISOString(),
      correlation_id: trace.correlationId,
      payload: {
        purchase_id: aggregate,
        event_id: event.id,
        customer_id: id(),
        purchase_lines: [id()],
      },
    });
    try {
      const first = await ticketing.publish(fact);
      const repeated = await ticketing.publish(fact);
      expect(first).toMatchObject({ stream: 'CORE_EVENTS', duplicate: false });
      expect(repeated).toMatchObject({ duplicate: true, seq: first.seq });
    } finally {
      await ticketing.close();
    }
    const denied = natsPublisher(runningSettings, purchaseConfirmedSubject);
    try {
      await expect(denied.publish(fact)).rejects.toThrow();
    } finally {
      await denied.close();
    }
    integration = await broker.connectAs('core_integration');
    const consumer = await jetstream(integration).consumers.get(
      'CORE_EVENTS',
      'CORE_INTEGRATION',
    );
    const received = [];
    for (let i = 0; i < 3; i++) {
      const message = await consumer.next({ expires: 2500 });
      expect(message).toBeTruthy();
      const decoded = message.json();
      expect(message.headers.get('Nats-Msg-Id')).toBe(decoded.event_id);
      const contract =
        message.subject === catalogSubject
          ? catalogEventRevised
          : purchaseConfirmed;
      received.push(contract.parse(decoded));
      expect(await message.ackAck()).toBe(true);
    }
    expect(received.map(({ event_id }) => event_id)).toEqual([
      before.event_id,
      before.event_id,
      fact.event_id,
    ]);
    expect(new Set(received.map(({ event_id }) => event_id)).size).toBe(2);
  } finally {
    await Promise.all([
      offline.close(),
      publisher?.close(),
      replacement?.close(),
      competing?.close(),
      admin?.close(),
      integration?.close(),
    ]);
  }
}, 40_000);
