import process from 'node:process';
import { configureSnapshot } from '@ticketera/owner-snapshot';
import { catalogSnapshotSource } from './snapshot-source.js';
import { listenService } from '@ticketera/contracts/listener';
import { createApp } from './app.js';
import { catalogSettings } from './config.js';
import { openCatalogDatabase } from './database.js';
import { createInternalClient } from '@ticketera/contracts/transport';
import { publicationStore } from './publication-store.js';
import { publicationWorkflow } from './publication-workflow.js';
import { catalogEvents } from './events.js';
import { catalogOutbox } from './outbox.js';
import { catalogRefundDates } from './refund-date.js';

let connection, snapshots, stop, stopOutbox;
async function fail() {
  stop?.();
  await stopOutbox?.();
  await connection?.close();
  await snapshots?.stop();
  process.stderr.write(
    'Catalog no pudo iniciar. Compruebe la configuración y las migraciones.\n',
  );
  process.exitCode = 1;
}
try {
  const config = catalogSettings();
  connection = openCatalogDatabase(config.database);
  snapshots = configureSnapshot(
    'catalog',
    config,
    openCatalogDatabase,
    catalogSnapshotSource,
  );
  const publication =
    config.ticketing &&
    publicationWorkflow(
      publicationStore(connection),
      createInternalClient(config.ticketing),
    );
  const events = catalogEvents(connection);
  const refundDates =
    config.ticketing &&
    catalogRefundDates(
      connection,
      events,
      createInternalClient(config.ticketing),
    );
  const app = createApp({
    config,
    snapshot: snapshots?.store,
    events,
    refundDates,
    publication,
  });
  stop = publication?.start();
  const server = listenService(app, config.port).once('error', fail);
  if (snapshots) server.once('close', snapshots.stop);
  if (refundDates)
    server.once(
      'close',
      refundDates.start((record) =>
        process.stdout.write(
          JSON.stringify({ service: 'catalog', ...record }) + '\n',
        ),
      ),
    );
  if (config.outbox) {
    server.once('listening', () => {
      stopOutbox = catalogOutbox(connection, config.outbox).start();
      server.once('close', stopOutbox);
    });
  }
} catch {
  await fail();
}
