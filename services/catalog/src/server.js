import process from 'node:process';
import { createApp } from './app.js';
import { catalogSettings } from './config.js';
import { openCatalogDatabase } from './database.js';
import { createInternalClient } from '@ticketera/contracts/transport';
import { publicationStore } from './publication-store.js';
import { publicationWorkflow } from './publication-workflow.js';
import { catalogEvents } from './events.js';

let connection, stop;
async function fail() {
  stop?.();
  await connection?.close();
  process.stderr.write(
    'Catalog no pudo iniciar. Compruebe la configuración y las migraciones.\n',
  );
  process.exitCode = 1;
}
try {
  const config = catalogSettings();
  connection = openCatalogDatabase(config.database);
  const publication =
    config.ticketing &&
    publicationWorkflow(
      publicationStore(connection),
      createInternalClient(config.ticketing),
    );
  const app = createApp({
    config,
    events: catalogEvents(connection),
    publication,
  });
  stop = publication?.start();
  app.listen(config.port, '127.0.0.1').once('error', fail);
} catch {
  await fail();
}
