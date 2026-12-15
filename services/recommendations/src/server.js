import process from 'node:process';
import { listenService } from '@ticketera/contracts/listener';
import { createApp } from './app.js';
import { recommendationsSettings } from './config.js';
import { openRecommendationsDatabase } from './database.js';
import { preferencesStore } from './preferences.js';

let connection;
async function fail() {
  await connection?.close();
  process.stderr.write(
    'Recommendations no pudo iniciar. Compruebe su configuración.\n',
  );
  process.exitCode = 1;
}
try {
  const config = recommendationsSettings();
  connection = openRecommendationsDatabase(config.database);
  const app = createApp({ config, preferences: preferencesStore(connection) });
  listenService(app, config.port).once('error', fail);
} catch {
  await fail();
}
