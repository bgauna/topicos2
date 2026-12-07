import process from 'node:process';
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
import { ticketingOutbox } from './outbox.js';

let connection, stopOutbox;
async function fail() {
  await stopOutbox?.();
  await connection?.close();
  process.stderr.write(
    'Ticketing no pudo iniciar. Compruebe la configuración y las migraciones.\n',
  );
  process.exitCode = 1;
}
try {
  const config = ticketingSettings();
  connection = openTicketingDatabase(config.database);
  const purchasing = purchases(connection);
  const app = createApp({
    config,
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
  server.once('listening', () => {
    if (config.outbox) {
      stopOutbox = ticketingOutbox(connection, config.outbox).start();
      server.once('close', stopOutbox);
    }
    const stop = startSalesMaintenance({
      worker: expiration(connection),
      batch: config.expirationBatch,
      intervalMs: config.expirationIntervalMs,
      prune: purchasing.prune,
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
