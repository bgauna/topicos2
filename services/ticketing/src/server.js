import process from 'node:process';
import { configureSnapshot } from '@ticketera/owner-snapshot';
import { ticketingSnapshotSource } from './snapshot-source.js';
import { listenService } from '@ticketera/contracts/listener';
import { createApp } from './app.js';
import { ticketingSettings } from './config.js';
import { openTicketingDatabase } from './database.js';
import { saleCommands } from './sale-commands.js';
import { ticketingInventory } from './inventory.js';
import { inventoryReads } from './inventory-reads.js';
import { reservations } from './reservations.js';
import { purchases } from './purchases.js';
import { salesHistory } from './sales-history.js';
import { expiration, startSalesMaintenance } from './expiration.js';
import { ticketingOutbox, ticketingRefundOutbox } from './outbox.js';
import { refundOperations } from './refunds.js';
import { ticketingRefundDates } from './refund-date.js';
import { massAdmission } from './mass-admission.js';
import { massWorkStore } from './mass-work-store.js';
import { massWorkWorker } from './mass-work-worker.js';
import { massWorkPublisher, massWorkConsumer } from './mass-work-broker.js';
import { createInternalClient } from '@ticketera/contracts/transport';
import { createFreshAuthorization } from '@ticketera/contracts/authorization';

let connection, snapshots, stopOutbox;
async function fail() {
  await stopOutbox?.();
  await connection?.close();
  await snapshots?.stop();
  process.stderr.write(
    'Ticketing no pudo iniciar. Compruebe la configuración y las migraciones.\n',
  );
  process.exitCode = 1;
}
try {
  const config = ticketingSettings();
  connection = openTicketingDatabase(config.database);
  snapshots = configureSnapshot(
    'ticketing',
    config,
    openTicketingDatabase,
    ticketingSnapshotSource,
  );
  const purchasing = purchases(connection);
  const admission = massAdmission(connection);
  const refunds = refundOperations(connection);
  const workEnabled = [
    config.waitingRoom,
    config.workPublisher,
    config.workConsumer,
  ];
  if (workEnabled.some(Boolean) && !workEnabled.every(Boolean))
    throw new Error('Configuración incompleta de trabajo masivo.');
  const massWork = workEnabled.every(Boolean)
    ? massWorkStore(connection, config)
    : undefined;
  const app = createApp({
    massWork,
    config,
    snapshot: snapshots?.store,
    refunds,
    refundDates: ticketingRefundDates(connection),
    massAdmission: admission,
    inventory: ticketingInventory(connection),
    reads: inventoryReads(connection),
    sales: {
      reservations: reservations(connection, config),
      purchases: purchasing,
      history: salesHistory(connection),
    },
    commands: saleCommands(connection),
  });
  const server = listenService(app, config.port).once('error', fail);
  if (snapshots) server.once('close', snapshots.stop);
  server.once('listening', () => {
    if (massWork) {
      const observe = (record) =>
        process.stdout.write(
          JSON.stringify({ service: 'ticketing', ...record }) + '\n',
        );
      const worker = massWorkWorker(massWork, {
        fresh: createFreshAuthorization(createInternalClient(config.identity)),
        catalog: createInternalClient(config.catalog),
        waiting: createInternalClient(config.waitingRoom),
        observe,
      });
      const stops = [
        worker.start(),
        massWorkPublisher(massWork, config.workPublisher, { observe }).start(),
        ...Array.from({ length: 2 }, () =>
          massWorkConsumer(
            massWork,
            worker,
            config.workConsumer,
            observe,
          ).start(),
        ),
      ];
      server.once('close', () => Promise.all(stops.map((stop) => stop())));
    }
    if (config.outbox) {
      const stops = [
        ticketingOutbox(connection, config.outbox).start(),
        ticketingRefundOutbox(connection, config.outbox).start(),
      ];
      stopOutbox = () => Promise.all(stops.map((stop) => stop()));
      server.once('close', stopOutbox);
    }
    const stop = startSalesMaintenance({
      worker: expiration(connection),
      batch: config.expirationBatch,
      intervalMs: config.expirationIntervalMs,
      prune: async (batch) => {
        await purchasing.prune(batch);
        await admission.prune();
        await refunds.prune(batch);
        const review = await refunds.auditLegacy(batch);
        if (review.length)
          process.stdout.write(
            JSON.stringify({
              service: 'ticketing',
              task: 'refund-legacy-review',
              checked: review.length,
              inconsistent: review.filter(
                ({ outcome }) => outcome === 'INCONSISTENT',
              ).length,
            }) + '\n',
          );
      },
      observe: (record) =>
        process.stdout.write(
          JSON.stringify({ service: 'ticketing', ...record }) + '\n',
        ),
    });
    server.once('close', stop);
  });
} catch {
  await fail();
}
