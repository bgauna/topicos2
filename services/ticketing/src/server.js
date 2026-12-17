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
  const app = createApp({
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
