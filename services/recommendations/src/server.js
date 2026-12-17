import process from 'node:process';
import { listenService } from '@ticketera/contracts/listener';
import { createApp } from './app.js';
import { recommendationsSettings } from './config.js';
import { openRecommendationsDatabase } from './database.js';
import { preferencesStore } from './preferences.js';
import { openRankingPool, rankingAdmission } from './ranking-admission.js';
import { connectRankingCache } from './ranking-cache.js';
import { rankingMetrics } from './ranking-metrics.js';
import { rankingStore } from './ranking-store.js';
import { projectionStore } from './projection-store.js';
import { startProjection } from './projection-worker.js';

let connection, rankPool, stopProjection, cache, metrics;
async function fail() {
  await stopProjection?.();
  await cache?.stop();
  await rankPool?.end();
  metrics?.stop();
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
  rankPool = openRankingPool(config.rankDatabase);
  metrics = rankingMetrics((record) =>
    process.stdout.write(
      JSON.stringify({ service: 'recommendations', ...record }) + '\n',
    ),
  );
  if (config.redis)
    cache = connectRankingCache(config.redis, connection, metrics.observe);
  const app = createApp({
    config,
    preferences: preferencesStore(connection),
    ranking: rankingStore(
      rankingAdmission(rankPool, metrics.observe),
      cache,
      config.ttls,
      metrics.observe,
    ),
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
      await cache?.stop();
      await rankPool.end();
      metrics.stop();
      await connection.close();
    });
} catch {
  await fail();
}
