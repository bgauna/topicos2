import process from 'node:process';
import { createInternalClient } from '@ticketera/contracts/transport';
import { listenService } from '@ticketera/contracts/listener';
import { waitingRoomSettings } from './config.js';
import { openWaitingDatabase } from './database.js';
import { queueStore } from './queue-store.js';
import { waitingRoomApp } from './app.js';
import { waitingReconciler } from './reconciler.js';
import { createFreshAuthorization } from '@ticketera/contracts/authorization';
import { sseStore } from './sse-store.js';
import { sseChannels } from './sse-channels.js';
import { startQueueNotifications } from './sse-notifications.js';

let connection, sseConnection, stop, stopChannels, stopNotifications;
async function fail() {
  await stop?.();
  await stopChannels?.();
  await stopNotifications?.();
  await sseConnection?.close();
  await connection?.close();
  process.stderr.write(
    'Waiting Room no pudo iniciar. Compruebe configuración y migraciones.\n',
  );
  process.exitCode = 1;
}
try {
  const config = waitingRoomSettings();
  connection = openWaitingDatabase(config.database);
  await connection.query(
    'SELECT singleton FROM app.coordination_quota WHERE singleton',
  );
  const store = queueStore(connection);
  sseConnection = openWaitingDatabase({ ...config.database, poolMax: 1 });
  const channels = sseChannels(
    sseStore(sseConnection),
    createFreshAuthorization(createInternalClient(config.identity)),
  );
  const app = waitingRoomApp({ config, store, channels });
  const reconciler = waitingReconciler(
    store,
    createInternalClient(config.ticketing),
    (event) =>
      process.stdout.write(
        JSON.stringify({ service: 'waiting-room', ...event }) + '\n',
      ),
  );
  const server = listenService(app, config.port);
  server.once('error', fail);
  server.once('listening', () => {
    stop = reconciler.start();
    stopChannels = channels.start();
    stopNotifications = startQueueNotifications(
      config.database,
      channels.notify,
    );
  });
  server.once('close', async () => {
    await stop?.();
    await stopChannels?.();
    await stopNotifications?.();
    await sseConnection.close();
    await connection.close();
  });
} catch {
  await fail();
}
