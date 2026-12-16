import process from 'node:process';
import { listenService } from '@ticketera/contracts/listener';
import { createApp } from './app.js';
import { recommendationsSettings } from './config.js';
import { openRecommendationsDatabase } from './database.js';
import { preferencesStore } from './preferences.js';
import { rankingStore } from './ranking-store.js';
import { projectionStore } from './projection-store.js';
import { startProjection } from './projection-worker.js';

let connection, stopProjection;
async function fail() {
  await stopProjection?.();
  await connection?.close();
  process.stderr.write(
    'Recommendations no pudo iniciar. Compruebe su configuración.\n',
  );
  process.exitCode = 1;
}
try {
  const config = recommendationsSettings();
  connection = openRecommendationsDatabase(config.database);
  const store = projectionStore(connection);
  const app = createApp({
    config,
    preferences: preferencesStore(connection),
    ranking: rankingStore(connection),
    categoryDirectory: store,
  });
  if (config.projection) {
    if (
      config.clients.some(({ token }) =>
        Object.values(config.projection.owners).some(
          ({ credential }) => credential.token === token,
        ),
      )
    )
      throw new Error('Credenciales repetidas.');
    stopProjection = await startProjection(store, config.projection, (event) =>
      process.stdout.write(
        JSON.stringify({ service: 'recommendations', event }) + '\n',
      ),
    );
  }
  listenService(app, config.port)
    .once('error', fail)
    .once('close', async () => {
      await stopProjection?.();
      await connection.close();
    });
} catch {
  await fail();
}
